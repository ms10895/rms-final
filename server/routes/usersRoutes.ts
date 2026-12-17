import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import {
  hashPassword,
  recordAuditLog,
  requireAuth,
  requireRoles,
  revokeAllUserSessions,
} from '../auth.ts';
import type { UserRoleCode } from '../auth.ts';
import { broadcastBranchEvent } from '../realtime.ts';

export const usersRouter = Router();

const ROLE_CODES: [UserRoleCode, ...UserRoleCode[]] = [
  'OWNER',
  'ADMIN',
  'MANAGER',
  'WAITER',
  'KITCHEN',
  'CASHIER',
];

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required').max(80),
  email: z.string().trim().email('Valid email is required').max(120),
  roleCode: z.enum(ROLE_CODES),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  designation: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(32).optional(),
  shiftLabel: z.string().trim().max(60).optional(),
  monthlySalaryRs: z.number().min(0).max(5_000_000).optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  roleCode: z.enum(ROLE_CODES).optional(),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128).optional(),
  designation: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(32).optional(),
  shiftLabel: z.string().trim().max(60).optional(),
  monthlySalaryRs: z.number().min(0).max(5_000_000).optional(),
});

usersRouter.use(requireAuth);

usersRouter.get('/users', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (_req, res) => {
  try {
    const db = getMySqlDb();
    const rows = await db
      .prepare(
        `SELECT u.id, u.name, u.email, u.is_active, u.created_at, u.password_hash,
                r.code AS role_code, r.name AS role_name,
                b.name AS branch_name,
                e.id AS employee_id, e.designation, e.phone, e.shift_label, e.monthly_salary_paisa
         FROM users u
         JOIN roles r ON r.id = u.role_id
         JOIN branches b ON b.id = u.branch_id
         LEFT JOIN employees e ON e.user_id = u.id
         WHERE u.deleted_at IS NULL
         ORDER BY
           CASE r.code
             WHEN 'OWNER' THEN 1
             WHEN 'ADMIN' THEN 2
             WHEN 'MANAGER' THEN 3
             WHEN 'CASHIER' THEN 4
             WHEN 'KITCHEN' THEN 5
             ELSE 6
           END,
           u.name`
      )
      .all() as {
        id: string;
        name: string;
        email: string;
        is_active: number;
        created_at: string;
        password_hash: string;
        role_code: UserRoleCode;
        role_name: string;
        branch_name: string;
        employee_id: string | null;
        designation: string | null;
        phone: string | null;
        shift_label: string | null;
        monthly_salary_paisa: number | null;
      }[];

    const users = rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role_code,
      roleName: r.role_name,
      branchName: r.branch_name,
      isActive: Boolean(r.is_active),
      passwordSet: r.password_hash !== 'PHASE3_PENDING_HASH' && r.password_hash.includes(':'),
      createdAt: r.created_at,
      employeeId: r.employee_id ?? undefined,
      designation: r.designation ?? r.role_name,
      phone: r.phone ?? '',
      shiftLabel: r.shift_label ?? 'Standard Shift',
      monthlySalaryRs: Math.round((r.monthly_salary_paisa ?? 0) / 100),
    }));

    res.json({ users });
  } catch (error) {
    console.error('List users error:', error);
    res.status(500).json({ error: 'Unable to load staff accounts.' });
  }
});

usersRouter.post('/users', requireRoles('OWNER', 'ADMIN'), async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user payload.' });
    return;
  }

  const actor = req.authUser!;
  const { name, email, roleCode, password, designation, phone, shiftLabel, monthlySalaryRs } =
    parsed.data;

  if (roleCode === 'OWNER' && actor.role !== 'OWNER') {
    res.status(403).json({ error: 'Only an Owner can provision another Owner account.' });
    return;
  }

  const normalizedEmail = email.toLowerCase();
  const db = getMySqlDb();

  const existing = await db
    .prepare(`SELECT id FROM users WHERE lower(email) = ?`)
    .get(normalizedEmail) as { id: string } | undefined;
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const roleRow = await db
    .prepare(`SELECT id, name FROM roles WHERE code = ?`)
    .get(roleCode) as { id: string; name: string } | undefined;
  if (!roleRow) {
    res.status(400).json({ error: 'Invalid role selected.' });
    return;
  }

  const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
  const empId = `emp-${crypto.randomUUID().slice(0, 8)}`;
  const passwordHash = hashPassword(password);
  const salaryPaisa = Math.round((monthlySalaryRs ?? 0) * 100);

  try {
    await withMySqlTransaction(async (tx) => {
      await tx.prepare(
        `INSERT INTO users (id, branch_id, role_id, name, email, password_hash, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).run(userId, actor.branchId, roleRow.id, name, normalizedEmail, passwordHash);

      await tx.prepare(
        `INSERT INTO employees (id, user_id, branch_id, full_name, designation, phone, monthly_salary_paisa, shift_label)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        empId,
        userId,
        actor.branchId,
        name,
        designation || roleRow.name,
        phone || '',
        salaryPaisa,
        shiftLabel || 'Evening Rush (3 PM - 12 AM)'
      );
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_USER',
      entityType: 'User',
      entityId: userId,
      details: `Created ${roleCode} account for ${name} (${normalizedEmail})`,
    });

    broadcastBranchEvent(actor.branchId, 'system');
    res.status(201).json({ id: userId });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Unable to create user account.' });
  }
});

usersRouter.patch('/users/:id', requireRoles('OWNER', 'ADMIN'), async (req, res) => {
  const targetId = req.params.id;
  const parsed = updateUserSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload.' });
    return;
  }

  const actor = req.authUser!;
  const db = getMySqlDb();
  const target = await db
    .prepare(
      `SELECT u.id, u.name, u.email, u.is_active, u.role_id, r.code AS role_code
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? AND u.deleted_at IS NULL`
    )
    .get(targetId) as
    | {
        id: string;
        name: string;
        email: string;
        is_active: number;
        role_id: string;
        role_code: UserRoleCode;
      }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const data = parsed.data;

  if (target.role_code === 'OWNER' && actor.role !== 'OWNER') {
    res.status(403).json({ error: 'Only an Owner can modify an Owner account.' });
    return;
  }

  if (data.roleCode === 'OWNER' && actor.role !== 'OWNER') {
    res.status(403).json({ error: 'Only an Owner can assign the Owner role.' });
    return;
  }

  if (target.id === actor.id && data.isActive === false) {
    res.status(400).json({ error: 'You cannot deactivate your own active account.' });
    return;
  }

  if (
    target.role_code === 'OWNER' &&
    ((data.roleCode && data.roleCode !== 'OWNER') || data.isActive === false)
  ) {
    const activeOwners = await db
      .prepare(
        `SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.code = 'OWNER' AND u.is_active = 1 AND u.deleted_at IS NULL`
      )
      .get() as { c: number };
    if (Number(activeOwners?.c ?? 0) <= 1) {
      res.status(400).json({ error: 'At least one active Owner account must remain.' });
      return;
    }
  }

  try {
    await withMySqlTransaction(async (tx) => {
      let nextRoleId = target.role_id;
      if (data.roleCode) {
        const roleRow = await tx
          .prepare(`SELECT id FROM roles WHERE code = ?`)
          .get(data.roleCode) as { id: string } | undefined;
        if (!roleRow) {
          throw new Error('INVALID_ROLE');
        }
        nextRoleId = roleRow.id;
      }

      const nextName = data.name ?? target.name;
      const nextActive = data.isActive === undefined ? target.is_active : data.isActive ? 1 : 0;

      if (data.newPassword) {
        const nextHash = hashPassword(data.newPassword);
        await tx.prepare(
          `UPDATE users
           SET name = ?, role_id = ?, is_active = ?, password_hash = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(nextName, nextRoleId, nextActive, nextHash, target.id);
      } else {
        await tx.prepare(
          `UPDATE users
           SET name = ?, role_id = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(nextName, nextRoleId, nextActive, target.id);
      }

      if (
        data.name !== undefined ||
        data.designation !== undefined ||
        data.phone !== undefined ||
        data.shiftLabel !== undefined ||
        data.monthlySalaryRs !== undefined ||
        data.isActive !== undefined
      ) {
        const existingEmp = await tx
          .prepare(`SELECT id, designation, phone, shift_label, monthly_salary_paisa FROM employees WHERE user_id = ?`)
          .get(target.id) as
          | {
              id: string;
              designation: string;
              phone: string | null;
              shift_label: string | null;
              monthly_salary_paisa: number;
            }
          | undefined;

        if (existingEmp) {
          await tx.prepare(
            `UPDATE employees
             SET full_name = ?, designation = ?, phone = ?, shift_label = ?,
                 monthly_salary_paisa = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`
          ).run(
            nextName,
            data.designation ?? existingEmp.designation,
            data.phone ?? existingEmp.phone ?? '',
            data.shiftLabel ?? existingEmp.shift_label ?? 'Standard Shift',
            data.monthlySalaryRs !== undefined
              ? Math.round(data.monthlySalaryRs * 100)
              : existingEmp.monthly_salary_paisa,
            nextActive,
            existingEmp.id
          );
        }
      }
    });

    if (data.isActive === false || data.newPassword || (data.roleCode && data.roleCode !== target.role_code)) {
      await revokeAllUserSessions(target.id);
    }

    const changes: string[] = [];
    if (data.roleCode && data.roleCode !== target.role_code) changes.push(`role -> ${data.roleCode}`);
    if (data.isActive !== undefined) changes.push(data.isActive ? 'activated' : 'deactivated');
    if (data.newPassword) changes.push('password reset');
    if (data.name && data.name !== target.name) changes.push(`renamed -> ${data.name}`);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_USER',
      entityType: 'User',
      entityId: target.id,
      details: `Updated ${target.email}: ${changes.join(', ') || 'profile details'}`,
    });

    broadcastBranchEvent(actor.branchId, 'system');
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === 'INVALID_ROLE') {
      res.status(400).json({ error: 'Invalid role code.' });
      return;
    }
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Unable to update user account.' });
  }
});

usersRouter.get('/roles', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (_req, res) => {
  try {
    const db = getMySqlDb();
    const roles = await db
      .prepare(`SELECT id, code, name, description FROM roles ORDER BY id`)
      .all() as { id: string; code: UserRoleCode; name: string; description: string | null }[];

    const permissions = await db
      .prepare(`SELECT id, code, module, description FROM permissions ORDER BY module, code`)
      .all() as { id: string; code: string; module: string; description: string | null }[];

    const mappings = await db
      .prepare(
        `SELECT rp.role_id, p.code
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id`
      )
      .all() as { role_id: string; code: string }[];

    const enrichedRoles = roles.map((role) => ({
      ...role,
      permissions: mappings.filter((m) => m.role_id === role.id).map((m) => m.code),
    }));

    res.json({ roles: enrichedRoles, permissions });
  } catch (error) {
    console.error('List roles error:', error);
    res.status(500).json({ error: 'Unable to load roles and permissions matrix.' });
  }
});

usersRouter.get('/audit-logs', requireRoles('OWNER', 'ADMIN'), async (_req, res) => {
  try {
    const db = getMySqlDb();
    const logs = await db
      .prepare(
        `SELECT id, branch_id, actor_id, actor_name, action, entity_type, entity_id, details, created_at
         FROM audit_logs
         ORDER BY created_at DESC, id DESC
         LIMIT 100`
      )
      .all() as {
        id: string;
        branch_id: string | null;
        actor_id: string | null;
        actor_name: string;
        action: string;
        entity_type: string;
        entity_id: string;
        details: string | null;
        created_at: string;
      }[];

    res.json({ logs });
  } catch (error) {
    console.error('Audit logs error:', error);
    res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});
