import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import { getDatabaseStatus, seedDatabase } from '../../db/seed.ts';
import {
  getEnvAdminPasscode,
  recordAuditLog,
  requireAuth,
  requireRoles,
  verifyPassword,
  verifyTimingSafeText,
} from '../auth.ts';

export const systemRouter = Router();

const seedBodySchema = z.object({
  reset: z.boolean().optional(),
});

const systemResetSchema = z.object({
  password: z.string().min(1, 'Owner password is required.').max(128),
  confirmText: z
    .string()
    .trim()
    .refine((val) => val.toUpperCase() === 'RESET', {
      message: 'Type RESET to confirm full system data wipe.',
    }),
});

systemRouter.get('/db/status', requireAuth, requireRoles('OWNER', 'ADMIN'), async (_req, res) => {
  try {
    res.json(await getDatabaseStatus());
  } catch (error) {
    console.error('DB status error:', error);
    res.status(500).json({ error: 'Unable to read MySQL database status.' });
  }
});

systemRouter.post('/db/seed', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res) => {
  const parsed = seedBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid seed request payload.' });
    return;
  }
  try {
    const reset = parsed.data.reset ?? false;
    if (reset && req.authUser?.role !== 'OWNER') {
      res.status(403).json({
        error: 'Forbidden: only the Owner can reset the database.',
      });
      return;
    }
    const status = await seedDatabase({ reset });
    if (req.authUser) {
      await recordAuditLog({
        branchId: req.authUser.branchId,
        actorId: req.authUser.id,
        actorName: req.authUser.name,
        action: reset ? 'RESET_AND_SEED_DATABASE' : 'VERIFY_SEED_DATABASE',
        entityType: 'Restaurant',
        entityId: 'rest-1',
        details: `Triggered MySQL ${reset ? 'reset & re-seed' : 'verification'}.`,
      });
    }
    res.json({ status });
  } catch (error) {
    console.error('DB seed error:', error);
    res.status(500).json({ error: 'Unable to seed local database.' });
  }
});

systemRouter.post('/db/system-reset', requireAuth, requireRoles('OWNER'), async (req, res) => {
  const parsed = systemResetSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid system reset confirmation payload.',
    });
    return;
  }

  const actor = req.authUser!;
  const db = getMySqlDb();

  try {
    const ownerAccount = await db
      .prepare(
        `SELECT u.id, u.password_hash, u.is_active, u.deleted_at, r.code AS role
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = ?`
      )
      .get(actor.id) as
      | {
          id: string;
          password_hash: string;
          is_active: number;
          deleted_at: string | null;
          role: string;
        }
      | undefined;

    if (
      !ownerAccount ||
      ownerAccount.deleted_at ||
      !ownerAccount.is_active ||
      ownerAccount.role !== 'OWNER'
    ) {
      res.status(403).json({ error: 'Only an active Owner account can perform a system reset.' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    const envPasscodeMatches =
      envPasscode !== null && verifyTimingSafeText(parsed.data.password, envPasscode);
    const scryptMatches = verifyPassword(parsed.data.password, ownerAccount.password_hash);

    if (!envPasscodeMatches && !scryptMatches) {
      res.status(401).json({ error: 'Incorrect Owner password. System reset aborted.' });
      return;
    }

    await withMySqlTransaction(async (tx) => {
      // Clear all operational, menu, floor, inventory, financial, customer, and audit tables in FK-safe order
      const tablesToWipe = [
        'audit_logs',
        'expenses',
        'purchase_items',
        'purchase_orders',
        'stock_movements',
        'recipe_items',
        'recipes',
        'ingredients',
        'suppliers',
        'payments',
        'cash_sessions',
        'invoices',
        'kitchen_ticket_items',
        'order_item_modifiers',
        'order_items',
        'kitchen_tickets',
        'orders',
        'reservations',
        'customers',
        'product_modifiers',
        'modifier_options',
        'modifiers',
        'product_variants',
        'products',
        'categories',
      ];
      for (const tbl of tablesToWipe) {
        await tx.prepare(`DELETE FROM ${tbl}`).run();
      }

      // Reset all restaurant tables to available, clearing waiters, guest counts, and active orders
      await tx.prepare(
        `UPDATE restaurant_tables
         SET status = 'AVAILABLE',
             guest_count = 0,
             assigned_waiter_id = NULL,
             active_order_id = NULL,
             seated_at = NULL`
      ).run();

      // Preserve all active OWNER credentials; remove all non-owner staff & employee records
      const ownerRows = await tx
        .prepare(
          `SELECT u.id
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.code = 'OWNER' AND u.deleted_at IS NULL`
        )
        .all() as { id: string }[];

      const ownerIds = new Set(ownerRows.map((row) => row.id));
      ownerIds.add(actor.id);

      // Remove all sessions except the acting Owner's current session so they remain signed in
      const allSessions = await tx
        .prepare(`SELECT id, user_id FROM user_sessions`)
        .all() as { id: string; user_id: string }[];
      for (const sess of allSessions) {
        if (sess.id !== actor.sessionId) {
          await tx.prepare(`DELETE FROM user_sessions WHERE id = ?`).run(sess.id);
        }
      }

      // Remove all non-owner employees
      const allEmployees = await tx
        .prepare(`SELECT id, user_id FROM employees`)
        .all() as { id: string; user_id: string | null }[];
      for (const emp of allEmployees) {
        if (!emp.user_id || !ownerIds.has(emp.user_id)) {
          await tx.prepare(`DELETE FROM employees WHERE id = ?`).run(emp.id);
        }
      }

      // Remove all non-owner users (including soft-deleted staff)
      const allUsers = await tx
        .prepare(`SELECT id FROM users`)
        .all() as { id: string }[];
      for (const usr of allUsers) {
        if (!ownerIds.has(usr.id)) {
          await tx.prepare(`DELETE FROM users WHERE id = ?`).run(usr.id);
        }
      }

      // Record single fresh audit trail entry noting Owner factory reset
      await tx
        .prepare(
          `INSERT INTO audit_logs (id, branch_id, actor_id, actor_name, action, entity_type, entity_id, details)
           VALUES (?, ?, ?, ?, 'SYSTEM_FACTORY_RESET', 'System', 'rest-1', ?)`
        )
        .run(
          `audit-${crypto.randomUUID()}`,
          actor.branchId,
          actor.id,
          actor.name,
          `Owner ${actor.email} reset all system data while preserving Owner credentials.`
        );
    });

    const status = await getDatabaseStatus();
    res.json({ ok: true, status });
  } catch (error) {
    console.error('System reset error:', error);
    res.status(500).json({ error: 'Unable to reset system data.' });
  }
});
