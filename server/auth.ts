import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getMySqlDb } from '../db/mysql/client.ts';

export type UserRoleCode = 'OWNER' | 'ADMIN' | 'MANAGER' | 'WAITER' | 'KITCHEN' | 'CASHIER';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRoleCode;
  roleName: string;
  branchId: string;
  branchName: string;
  permissions: string[];
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      authToken?: string;
    }
  }
}

const SESSION_SIGNING_KEY =
  process.env.AUTH_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_HOURS = 12;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex || expectedHex.length !== 128) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyTimingSafeText(input: string, secret: string): boolean {
  const inputDigest = crypto.createHash('sha256').update(input).digest();
  const secretDigest = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(inputDigest, secretDigest);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function signSessionPayload(sessionId: string): string {
  const hmac = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(sessionId).digest('hex');
  return `${sessionId}.${hmac}`;
}

function verifySignedToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [sessionId, sigHex] = parts;
  if (!sessionId || !sigHex) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(sessionId).digest('hex');
  const actualBuf = Buffer.from(sigHex, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;
  return sessionId;
}

export function hasEnvAdminPasscode(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE?.trim());
}

export function getEnvAdminPasscode(): string | null {
  const val = process.env.ADMIN_PASSCODE?.trim();
  return val && val.length > 0 ? val : null;
}

export async function needsFirstRunAdminSetup(): Promise<boolean> {
  if (hasEnvAdminPasscode()) return false;
  const db = getMySqlDb();
  const row = await db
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
  return Number(row?.c ?? 0) === 0;
}

export async function createSession(
  userId: string
): Promise<{ token: string; sessionId: string; expiresAt: string }> {
  const db = getMySqlDb();
  const sessionId = `sess-${crypto.randomUUID()}`;
  const token = signSessionPayload(sessionId);
  const tokenHash = sha256Hex(token);

  await db.prepare(
    `INSERT INTO user_sessions (id, user_id, token_hash, expires_at)
     VALUES (?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR))`
  ).run(sessionId, userId, tokenHash, SESSION_TTL_HOURS);

  const row = await db
    .prepare(`SELECT expires_at FROM user_sessions WHERE id = ?`)
    .get(sessionId) as { expires_at: string };

  return { token, sessionId, expiresAt: row.expires_at };
}

export async function revokeSessionByToken(token: string): Promise<void> {
  const db = getMySqlDb();
  const tokenHash = sha256Hex(token);
  await db.prepare(
    `UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE token_hash = ? AND revoked_at IS NULL`
  ).run(tokenHash);
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  const db = getMySqlDb();
  await db.prepare(
    `UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL`
  ).run(userId);
}

export async function getUserWithPermissions(
  userId: string
): Promise<Omit<AuthenticatedUser, 'sessionId'> | null> {
  const db = getMySqlDb();
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.email, r.code AS role, r.name AS role_name,
              u.branch_id, b.name AS branch_name, u.role_id, u.is_active, u.deleted_at
       FROM users u
       JOIN roles r ON r.id = u.role_id
       JOIN branches b ON b.id = u.branch_id
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        id: string;
        name: string;
        email: string;
        role: UserRoleCode;
        role_name: string;
        branch_id: string;
        branch_name: string;
        role_id: string;
        is_active: number;
        deleted_at: string | null;
      }
    | undefined;

  if (!row || !row.is_active || row.deleted_at) return null;

  const permRows = await db
    .prepare(
      `SELECT p.code
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = ?
       ORDER BY p.code`
    )
    .all(row.role_id) as { code: string }[];

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    roleName: row.role_name,
    branchId: row.branch_id,
    branchName: row.branch_name,
    permissions: permRows.map((p) => p.code),
  };
}

export async function recordAuditLog(params: {
  branchId?: string | null;
  actorId?: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string;
}): Promise<void> {
  const db = getMySqlDb();
  await db.prepare(
    `INSERT INTO audit_logs (id, branch_id, actor_id, actor_name, action, entity_type, entity_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `audit-${crypto.randomUUID()}`,
    params.branchId ?? 'br-gulberg',
    params.actorId ?? null,
    params.actorName,
    params.action,
    params.entityType,
    params.entityId,
    params.details ?? null
  );
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const token = authHeader.slice(7).trim();
    const signedSessionId = verifySignedToken(token);
    if (!signedSessionId) {
      res.status(401).json({ error: 'Invalid session token.' });
      return;
    }

    const db = getMySqlDb();
    const tokenHash = sha256Hex(token);
    const session = await db
      .prepare(
        `SELECT id, user_id, revoked_at, expires_at
         FROM user_sessions
         WHERE id = ? AND token_hash = ?
           AND revoked_at IS NULL
           AND expires_at > CURRENT_TIMESTAMP(3)`
      )
      .get(signedSessionId, tokenHash) as
      | { id: string; user_id: string; revoked_at: string | null; expires_at: string }
      | undefined;

    if (!session) {
      res.status(401).json({ error: 'Session expired or revoked. Please sign in again.' });
      return;
    }

    const user = await getUserWithPermissions(session.user_id);
    if (!user) {
      res.status(401).json({ error: 'Account is inactive or unavailable.' });
      return;
    }

    req.authUser = { ...user, sessionId: session.id };
    req.authToken = token;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRoles(...allowedRoles: UserRoleCode[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Forbidden: requires ${allowedRoles.join(' or ')} permissions.`,
      });
      return;
    }
    next();
  };
}
