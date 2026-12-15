import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import {
  createSession,
  getEnvAdminPasscode,
  getUserWithPermissions,
  hashPassword,
  hasEnvAdminPasscode,
  needsFirstRunAdminSetup,
  recordAuditLog,
  requireAuth,
  revokeSessionByToken,
  verifyPassword,
  verifyTimingSafeText,
} from '../auth.ts';
import type { UserRoleCode } from '../auth.ts';

export const authRouter = Router();

const claimAdminSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters').max(80),
  email: z.string().trim().email('Enter a valid email address').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required').max(128),
});

authRouter.get('/status', async (_req, res) => {
  try {
    res.json({
      needsFirstRunSetup: await needsFirstRunAdminSetup(),
      hasEnvPasscode: hasEnvAdminPasscode(),
    });
  } catch (error) {
    console.error('Auth status error:', error);
    res.status(500).json({ error: 'Unable to check authentication status.' });
  }
});

authRouter.post('/claim-admin', async (req, res) => {
  const parsed = claimAdminSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid owner setup details.',
    });
    return;
  }

  if (!await needsFirstRunAdminSetup()) {
    res.status(409).json({
      error: 'Owner account is already initialized. Please sign in with your credentials.',
    });
    return;
  }

  const { name, email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase();
  const passwordHash = hashPassword(password);

  try {
    const ownerId = await withMySqlTransaction(async (tx) => {
      // Re-check inside exclusive transaction to prevent race conditions
      const claimedCount = await tx
        .prepare(
          `SELECT COUNT(*) AS c
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.code IN ('OWNER', 'ADMIN')
             AND u.deleted_at IS NULL
             AND u.is_active = 1
             AND u.password_hash != 'PHASE3_PENDING_HASH'
             AND INSTR(u.password_hash, ':') > 0`
        )
        .get() as { c: number };

      if (Number(claimedCount?.c ?? 0) > 0) {
        throw new Error('ALREADY_CLAIMED');
      }

      const conflict = await tx
        .prepare(`SELECT id FROM users WHERE lower(email) = ? AND id != 'usr-owner'`)
        .get(normalizedEmail) as { id: string } | undefined;
      if (conflict) {
        throw new Error('EMAIL_CONFLICT');
      }

      const existingOwner = await tx
        .prepare(`SELECT id FROM users WHERE id = 'usr-owner'`)
        .get() as { id: string } | undefined;

      if (existingOwner) {
        await tx.prepare(
          `UPDATE users
           SET name = ?, email = ?, password_hash = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = 'usr-owner'`
        ).run(name, normalizedEmail, passwordHash);

        await tx.prepare(
          `UPDATE employees
           SET full_name = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE user_id = 'usr-owner'`
        ).run(name);

        return 'usr-owner';
      }

      const newId = 'usr-owner';
      await tx.prepare(
        `INSERT INTO users (id, branch_id, role_id, name, email, password_hash, is_active)
         VALUES (?, 'br-gulberg', 'role-owner', ?, ?, ?, 1)`
      ).run(newId, name, normalizedEmail, passwordHash);
      return newId;
    });

    const user = await getUserWithPermissions(ownerId);
    if (!user) {
      res.status(500).json({ error: 'Unable to load claimed owner profile.' });
      return;
    }

    const session = await createSession(ownerId);
    await recordAuditLog({
      branchId: user.branchId,
      actorId: user.id,
      actorName: user.name,
      action: 'CLAIM_OWNER_ACCOUNT',
      entityType: 'User',
      entityId: user.id,
      details: `First-run Owner credentials initialized for ${user.email}`,
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'ALREADY_CLAIMED') {
      res.status(409).json({ error: 'Owner account has already been claimed.' });
      return;
    }
    if (error instanceof Error && error.message === 'EMAIL_CONFLICT') {
      res.status(409).json({ error: 'That email belongs to another staff account.' });
      return;
    }
    console.error('Claim admin error:', error);
    res.status(500).json({ error: 'Failed to initialize owner credentials.' });
  }
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid login credentials.',
    });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const password = parsed.data.password;

  try {
    const db = getMySqlDb();
    const row = await db
      .prepare(
        `SELECT u.id, u.name, u.email, u.password_hash, u.is_active, u.deleted_at,
                u.branch_id, r.code AS role
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE lower(u.email) = ?`
      )
      .get(normalizedEmail) as
      | {
          id: string;
          name: string;
          email: string;
          password_hash: string;
          is_active: number;
          deleted_at: string | null;
          branch_id: string;
          role: UserRoleCode;
        }
      | undefined;

    if (!row || row.deleted_at) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!row.is_active) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    const isAdminOrOwner = row.role === 'OWNER' || row.role === 'ADMIN';
    const envPasscodeMatches =
      envPasscode !== null && isAdminOrOwner && verifyTimingSafeText(password, envPasscode);
    const scryptMatches = verifyPassword(password, row.password_hash);

    if (!envPasscodeMatches && !scryptMatches) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = await getUserWithPermissions(row.id);
    if (!user) {
      res.status(401).json({ error: 'Unable to authenticate user profile.' });
      return;
    }

    const session = await createSession(user.id);
    await recordAuditLog({
      branchId: user.branchId,
      actorId: user.id,
      actorName: user.name,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: user.id,
      details: `Signed in as ${user.role} (${user.email})`,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Unable to complete login.' });
  }
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  try {
    if (req.authToken) {
      await revokeSessionByToken(req.authToken);
    }
    if (req.authUser) {
      await recordAuditLog({
        branchId: req.authUser.branchId,
        actorId: req.authUser.id,
        actorName: req.authUser.name,
        action: 'USER_LOGOUT',
        entityType: 'User',
        entityId: req.authUser.id,
        details: `Signed out from session ${req.authUser.sessionId}`,
      });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Unable to revoke session.' });
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});
