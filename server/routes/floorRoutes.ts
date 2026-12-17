import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import { recordAuditLog, requireAuth, requireRoles } from '../auth.ts';
import { broadcastBranchEvent } from '../realtime.ts';

export const floorRouter = Router();

const TABLE_STATUSES = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'BILLING', 'PAID', 'CLEANING'] as const;
const RESERVATION_STATUSES = ['CONFIRMED', 'SEATED', 'CANCELLED', 'NO_SHOW'] as const;

const createTableSchema = z.object({
  tableNumber: z.string().trim().min(1, 'Table number is required').max(20),
  diningAreaId: z.string().trim().optional(),
  diningAreaName: z.string().trim().min(1).max(60).optional(),
  capacity: z.number().int().min(1).max(40),
});

const updateTableSchema = z.object({
  status: z.enum(TABLE_STATUSES).optional(),
  assignedWaiter: z.string().trim().nullable().optional(),
  guestCount: z.number().int().min(0).max(40).optional(),
  seatedAt: z.string().trim().nullable().optional(),
});

const transferTableSchema = z.object({
  targetTableId: z.string().trim().min(1, 'Target table is required'),
});

const mergeTablesSchema = z.object({
  primaryTableId: z.string().trim().min(1),
  secondaryTableId: z.string().trim().min(1),
});

const createReservationSchema = z.object({
  tableId: z.string().trim().min(1, 'Select a table'),
  guestName: z.string().trim().min(2, 'Guest name is required').max(80),
  guestPhone: z.string().trim().min(5, 'Valid phone number is required').max(30),
  partySize: z.number().int().min(1).max(30),
  reservedTime: z.string().trim().min(2, 'Reservation time is required').max(40),
  notes: z.string().trim().max(250).optional(),
});

const updateReservationSchema = z.object({
  status: z.enum(RESERVATION_STATUSES),
});

const createCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Guest name is required').max(80),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email('Invalid email address').or(z.literal('')).optional(),
  notes: z.string().trim().max(250).optional(),
});

export async function loadFloorSnapshot(branchId = 'br-gulberg') {
  const db = getMySqlDb();

  const diningAreas = await db
    .prepare(
      `SELECT id, name, sort_order
       FROM dining_areas
       WHERE branch_id = ?
       ORDER BY sort_order, name`
    )
    .all(branchId) as { id: string; name: string; sort_order: number }[];

  const waitersRows = await db
    .prepare(
      `SELECT u.id, u.name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.branch_id = ? AND u.deleted_at IS NULL AND u.is_active = 1
         AND r.code IN ('WAITER', 'MANAGER')
       ORDER BY u.name`
    )
    .all(branchId) as { id: string; name: string }[];

  const tablesRows = await db
    .prepare(
      `SELECT rt.id, rt.table_number, da.name AS area, rt.dining_area_id,
              rt.capacity, rt.guest_count, rt.status,
              u.name AS assigned_waiter, rt.active_order_id, rt.seated_at
       FROM restaurant_tables rt
       JOIN dining_areas da ON da.id = rt.dining_area_id
       LEFT JOIN users u ON u.id = rt.assigned_waiter_id AND u.is_active = 1 AND u.deleted_at IS NULL
       WHERE rt.branch_id = ? AND rt.deleted_at IS NULL
       ORDER BY da.sort_order, rt.table_number`
    )
    .all(branchId) as {
      id: string;
      table_number: string;
      area: string;
      dining_area_id: string;
      capacity: number;
      guest_count: number;
      status: string;
      assigned_waiter: string | null;
      active_order_id: string | null;
      seated_at: string | null;
    }[];

  const reservationRows = await db
    .prepare(
      `SELECT r.id, r.table_id, rt.table_number, da.name AS area,
              r.customer_id, r.guest_name, r.guest_phone,
              r.party_size, r.reserved_time, r.status, r.created_at
       FROM reservations r
       JOIN restaurant_tables rt ON rt.id = r.table_id
       JOIN dining_areas da ON da.id = rt.dining_area_id
       WHERE r.branch_id = ?
       ORDER BY
         CASE r.status WHEN 'CONFIRMED' THEN 1 WHEN 'SEATED' THEN 2 ELSE 3 END,
         r.created_at DESC`
    )
    .all(branchId) as {
      id: string;
      table_id: string;
      table_number: string;
      area: string;
      customer_id: string | null;
      guest_name: string;
      guest_phone: string;
      party_size: number;
      reserved_time: string;
      status: string;
      created_at: string;
    }[];

  const confirmedResMap = new Map(
    reservationRows.filter((r) => r.status === 'CONFIRMED').map((r) => [r.table_id, r])
  );

  const tables = tablesRows.map((t) => {
    const res = confirmedResMap.get(t.id);
    return {
      id: t.id,
      number: t.table_number,
      area: t.area,
      areaId: t.dining_area_id,
      capacity: t.capacity,
      guestCount: t.guest_count,
      status: t.status,
      assignedWaiter: t.assigned_waiter ?? undefined,
      activeOrderId: t.active_order_id ?? undefined,
      seatedAt: t.seated_at ?? undefined,
      reservation: res
        ? {
            id: res.id,
            guestName: res.guest_name,
            phone: res.guest_phone,
            partySize: res.party_size,
            time: res.reserved_time,
          }
        : undefined,
    };
  });

  return {
    diningAreas: diningAreas.map((d) => ({
      id: d.id,
      name: d.name,
      sortOrder: d.sort_order,
    })),
    waiters: waitersRows.map((w) => w.name),
    tables,
    reservations: reservationRows.map((r) => ({
      id: r.id,
      tableId: r.table_id,
      tableNumber: r.table_number,
      area: r.area,
      customerId: r.customer_id ?? undefined,
      guestName: r.guest_name,
      guestPhone: r.guest_phone,
      partySize: r.party_size,
      reservedTime: r.reserved_time,
      status: r.status,
      createdAt: r.created_at,
    })),
  };
}

floorRouter.use(requireAuth);

floorRouter.get('/floor', async (req, res) => {
  try {
    res.json(await loadFloorSnapshot(req.authUser?.branchId ?? 'br-gulberg'));
  } catch (error) {
    console.error('Load floor error:', error);
    res.status(500).json({ error: 'Unable to load floor snapshot.' });
  }
});

floorRouter.post('/floor/tables', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = createTableSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid table payload.' });
    return;
  }

  const actor = req.authUser!;
  const db = getMySqlDb();
  const { tableNumber, diningAreaId, diningAreaName, capacity } = parsed.data;

  let resolvedAreaId = diningAreaId?.trim() || '';
  if (resolvedAreaId) {
    const areaExists = await db
      .prepare(`SELECT id FROM dining_areas WHERE id = ? AND branch_id = ?`)
      .get(resolvedAreaId, actor.branchId) as { id: string } | undefined;
    if (!areaExists) {
      res.status(400).json({ error: 'Selected dining area does not exist.' });
      return;
    }
  } else {
    const targetAreaName = (diningAreaName?.trim() || 'Main Dining').slice(0, 60);
    const existingArea = await db
      .prepare(`SELECT id FROM dining_areas WHERE branch_id = ? AND lower(name) = ?`)
      .get(actor.branchId, targetAreaName.toLowerCase()) as { id: string } | undefined;
    if (existingArea) {
      resolvedAreaId = existingArea.id;
    } else {
      resolvedAreaId = `area-${crypto.randomUUID().slice(0, 8)}`;
      const countRow = await db
        .prepare(`SELECT COUNT(*) AS c FROM dining_areas WHERE branch_id = ?`)
        .get(actor.branchId) as { c: number };
      await db
        .prepare(`INSERT INTO dining_areas (id, branch_id, name, sort_order) VALUES (?, ?, ?, ?)`)
        .run(resolvedAreaId, actor.branchId, targetAreaName, Number(countRow?.c ?? 0) + 1);
    }
  }

  const dup = await db
    .prepare(
      `SELECT id FROM restaurant_tables WHERE branch_id = ? AND lower(table_number) = ? AND deleted_at IS NULL`
    )
    .get(actor.branchId, tableNumber.toLowerCase()) as { id: string } | undefined;
  if (dup) {
    res.status(409).json({ error: `Table ${tableNumber} already exists.` });
    return;
  }

  const id = `tbl-${crypto.randomUUID().slice(0, 8)}`;
  await db.prepare(
    `INSERT INTO restaurant_tables (id, branch_id, dining_area_id, table_number, capacity, guest_count, status)
     VALUES (?, ?, ?, ?, ?, 0, 'AVAILABLE')`
  ).run(id, actor.branchId, resolvedAreaId, tableNumber, capacity);

  await recordAuditLog({
    branchId: actor.branchId,
    actorId: actor.id,
    actorName: actor.name,
    action: 'CREATE_TABLE',
    entityType: 'Table',
    entityId: id,
    details: `Created table ${tableNumber} (${capacity} seats)`,
  });

  broadcastBranchEvent(actor.branchId, 'floor');
  res.status(201).json({ id });
});

floorRouter.patch(
  '/floor/tables/:id',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'CASHIER'),
  async (req, res) => {
    const parsed = updateTableSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid table update.' });
      return;
    }

    const actor = req.authUser!;
    const db = getMySqlDb();
    const table = await db
      .prepare(
        `SELECT id, table_number, status, guest_count, assigned_waiter_id, active_order_id, seated_at
         FROM restaurant_tables
         WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
      )
      .get(req.params.id, actor.branchId) as
      | {
          id: string;
          table_number: string;
          status: string;
          guest_count: number;
          assigned_waiter_id: string | null;
          active_order_id: string | null;
          seated_at: string | null;
        }
      | undefined;

    if (!table) {
      res.status(404).json({ error: 'Table not found.' });
      return;
    }

    const data = parsed.data;
    const canAssignWaiter =
      actor.role === 'OWNER' || actor.role === 'ADMIN' || actor.role === 'MANAGER';

    if (data.assignedWaiter !== undefined && !canAssignWaiter) {
      res.status(403).json({
        error: 'Only Floor Manager, Administrator, or Owner can assign a waiter to a table.',
      });
      return;
    }

    let nextWaiterId = table.assigned_waiter_id;

    if (data.assignedWaiter !== undefined) {
      if (!data.assignedWaiter) {
        nextWaiterId = null;
      } else {
        const waiterRow = await db
          .prepare(
            `SELECT id FROM users WHERE branch_id = ? AND lower(name) = ? AND is_active = 1 AND deleted_at IS NULL`
          )
          .get(actor.branchId, data.assignedWaiter.toLowerCase()) as { id: string } | undefined;
        if (!waiterRow) {
          res.status(400).json({ error: 'Selected waiter account not found or inactive.' });
          return;
        }
        nextWaiterId = waiterRow.id;
      }
    }

    const nextStatus = data.status ?? table.status;
    const isClearing =
      nextStatus === 'AVAILABLE' || nextStatus === 'CLEANING' || nextStatus === 'PAID';

    const nextGuestCount =
      nextStatus === 'AVAILABLE' || isClearing
        ? 0
        : data.guestCount !== undefined
          ? data.guestCount
          : table.guest_count || 2;

    const nextSeatedAt =
      nextStatus === 'AVAILABLE'
        ? null
        : data.seatedAt !== undefined
          ? data.seatedAt
          : nextStatus === 'OCCUPIED' && !table.seated_at
            ? 'Just now'
            : table.seated_at;

    const nextActiveOrderId = isClearing ? null : table.active_order_id;
    if (
      (data.status === 'AVAILABLE' || data.status === 'CLEANING') &&
      data.assignedWaiter === undefined
    ) {
      nextWaiterId = null;
    }

    await withMySqlTransaction(async (tx) => {
      await tx.prepare(
        `UPDATE restaurant_tables
         SET status = ?, guest_count = ?, assigned_waiter_id = ?, active_order_id = ?, seated_at = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`
      ).run(nextStatus, nextGuestCount, nextWaiterId, nextActiveOrderId, nextSeatedAt, table.id);

      if (nextStatus === 'BILLING') {
        if (table.active_order_id) {
          await tx.prepare(
            `UPDATE orders
             SET status = 'BILLING', updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ? AND status = 'OPEN' AND deleted_at IS NULL`
          ).run(table.active_order_id);
        } else {
          await tx.prepare(
            `UPDATE orders
             SET status = 'BILLING', updated_at = CURRENT_TIMESTAMP(3)
             WHERE table_id = ? AND branch_id = ? AND status = 'OPEN' AND deleted_at IS NULL`
          ).run(table.id, actor.branchId);
        }
      }

      if (table.status === 'RESERVED' && nextStatus === 'OCCUPIED') {
        await tx.prepare(
          `UPDATE reservations SET status = 'SEATED', updated_at = CURRENT_TIMESTAMP(3)
           WHERE table_id = ? AND status = 'CONFIRMED'`
        ).run(table.id);
      }
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_TABLE',
      entityType: 'Table',
      entityId: table.id,
      details: `Table ${table.table_number} updated (${nextStatus}${data.assignedWaiter ? `, Waiter: ${data.assignedWaiter}` : ''})`,
    });

    broadcastBranchEvent(actor.branchId, 'floor');
    res.json({ ok: true });
  }
);

floorRouter.post(
  '/floor/tables/:id/transfer',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER'),
  async (req, res) => {
    const parsed = transferTableSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Target table ID is required.' });
      return;
    }

    const actor = req.authUser!;
    const fromId = req.params.id;
    const toId = parsed.data.targetTableId;

    if (fromId === toId) {
      res.status(400).json({ error: 'Cannot transfer a table to itself.' });
      return;
    }

    try {
      const summary = await withMySqlTransaction(async (tx) => {
        const source = await tx
          .prepare(
            `SELECT id, table_number, status, guest_count, assigned_waiter_id, active_order_id, seated_at
             FROM restaurant_tables WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(fromId, actor.branchId) as
          | {
              id: string;
              table_number: string;
              status: string;
              guest_count: number;
              assigned_waiter_id: string | null;
              active_order_id: string | null;
              seated_at: string | null;
            }
          | undefined;

        const target = await tx
          .prepare(
            `SELECT id, table_number, status FROM restaurant_tables WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(toId, actor.branchId) as { id: string; table_number: string; status: string } | undefined;

        if (!source || !target) throw new Error('NOT_FOUND');
        if (target.status !== 'AVAILABLE') throw new Error('TARGET_BUSY');

        await tx.prepare(
          `UPDATE restaurant_tables
           SET status = ?, guest_count = ?, assigned_waiter_id = ?, active_order_id = ?, seated_at = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(
          source.status === 'AVAILABLE' ? 'OCCUPIED' : source.status,
          source.guest_count,
          source.assigned_waiter_id,
          source.active_order_id,
          source.seated_at ?? 'Transferred',
          target.id
        );

        await tx.prepare(
          `UPDATE restaurant_tables
           SET status = 'CLEANING', guest_count = 0, assigned_waiter_id = NULL, active_order_id = NULL, seated_at = 'Transferred', updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(source.id);

        if (source.active_order_id) {
          await tx.prepare(`UPDATE orders SET table_id = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(
            target.id,
            source.active_order_id
          );
        }

        return { fromNum: source.table_number, toNum: target.table_number };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'TRANSFER_TABLE',
        entityType: 'Table',
        entityId: toId,
        details: `Transferred table ${summary.fromNum} to ${summary.toNum}`,
      });

      broadcastBranchEvent(actor.branchId, 'floor');
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Source or target table not found.' });
        return;
      }
      if (error instanceof Error && error.message === 'TARGET_BUSY') {
        res.status(409).json({ error: 'Target table must be Available.' });
        return;
      }
      console.error('Transfer table error:', error);
      res.status(500).json({ error: 'Unable to transfer table.' });
    }
  }
);

floorRouter.post(
  '/floor/tables/merge',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER'),
  async (req, res) => {
    const parsed = mergeTablesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Select both primary and secondary tables to merge.' });
      return;
    }

    const { primaryTableId, secondaryTableId } = parsed.data;
    if (primaryTableId === secondaryTableId) {
      res.status(400).json({ error: 'Select two different tables to merge.' });
      return;
    }

    const actor = req.authUser!;
    try {
      const info = await withMySqlTransaction(async (tx) => {
        const primary = await tx
          .prepare(
            `SELECT id, table_number, status, guest_count, active_order_id, assigned_waiter_id
             FROM restaurant_tables WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(primaryTableId, actor.branchId) as
          | {
              id: string;
              table_number: string;
              status: string;
              guest_count: number;
              active_order_id: string | null;
              assigned_waiter_id: string | null;
            }
          | undefined;

        const secondary = await tx
          .prepare(
            `SELECT id, table_number, status, guest_count, active_order_id, assigned_waiter_id
             FROM restaurant_tables WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(secondaryTableId, actor.branchId) as
          | {
              id: string;
              table_number: string;
              status: string;
              guest_count: number;
              active_order_id: string | null;
              assigned_waiter_id: string | null;
            }
          | undefined;

        if (!primary || !secondary) throw new Error('NOT_FOUND');

        const combinedGuests = (primary.guest_count || 0) + (secondary.guest_count || 0);
        let finalOrderId = primary.active_order_id;

        if (secondary.active_order_id) {
          if (primary.active_order_id) {
            await tx.prepare(`UPDATE order_items SET order_id = ? WHERE order_id = ?`).run(
              primary.active_order_id,
              secondary.active_order_id
            );
            await tx.prepare(`UPDATE kitchen_tickets SET order_id = ? WHERE order_id = ?`).run(
              primary.active_order_id,
              secondary.active_order_id
            );
            await tx.prepare(`UPDATE orders SET guest_count = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(
              combinedGuests || 2,
              primary.active_order_id
            );
            await tx.prepare(`UPDATE orders SET status = 'VOIDED', updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(
              secondary.active_order_id
            );
          } else {
            finalOrderId = secondary.active_order_id;
            await tx.prepare(`UPDATE orders SET table_id = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(
              primary.id,
              finalOrderId
            );
          }
        }

        await tx.prepare(
          `UPDATE restaurant_tables
           SET status = ?, guest_count = ?, active_order_id = ?, assigned_waiter_id = COALESCE(assigned_waiter_id, ?), updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(
          finalOrderId || primary.status === 'OCCUPIED' ? 'OCCUPIED' : primary.status,
          combinedGuests,
          finalOrderId,
          secondary.assigned_waiter_id,
          primary.id
        );

        await tx.prepare(
          `UPDATE restaurant_tables
           SET status = 'CLEANING', guest_count = 0, active_order_id = NULL, assigned_waiter_id = NULL, seated_at = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(`Merged -> ${primary.table_number}`, secondary.id);

        return { primaryNum: primary.table_number, secondaryNum: secondary.table_number };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'MERGE_TABLES',
        entityType: 'Table',
        entityId: primaryTableId,
        details: `Merged ${info.secondaryNum} into ${info.primaryNum}`,
      });

      broadcastBranchEvent(actor.branchId, 'floor');
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Selected tables not found.' });
        return;
      }
      console.error('Merge tables error:', error);
      res.status(500).json({ error: 'Unable to merge tables.' });
    }
  }
);

floorRouter.get('/floor/reservations', async (req, res) => {
  try {
    const snap = await loadFloorSnapshot(req.authUser?.branchId ?? 'br-gulberg');
    res.json({ reservations: snap.reservations });
  } catch (error) {
    console.error('Load reservations error:', error);
    res.status(500).json({ error: 'Unable to load reservations.' });
  }
});

floorRouter.post(
  '/floor/reservations',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'CASHIER'),
  async (req, res) => {
    const parsed = createReservationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reservation details.' });
      return;
    }

    const actor = req.authUser!;
    const { tableId, guestName, guestPhone, partySize, reservedTime, notes } = parsed.data;
    const resId = `res-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const tableNum = await withMySqlTransaction(async (tx) => {
        const tbl = await tx
          .prepare(
            `SELECT id, table_number, status FROM restaurant_tables WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(tableId, actor.branchId) as { id: string; table_number: string; status: string } | undefined;
        if (!tbl) throw new Error('TABLE_NOT_FOUND');

        let customer = await tx
          .prepare(`SELECT id FROM customers WHERE branch_id = ? AND phone = ? AND deleted_at IS NULL`)
          .get(actor.branchId, guestPhone) as { id: string } | undefined;

        if (!customer) {
          const custId = `cust-${crypto.randomUUID().slice(0, 8)}`;
          await tx.prepare(
            `INSERT INTO customers (id, branch_id, name, phone, notes) VALUES (?, ?, ?, ?, ?)`
          ).run(custId, actor.branchId, guestName, guestPhone, notes ?? null);
          customer = { id: custId };
        }

        await tx.prepare(
          `INSERT INTO reservations (id, branch_id, table_id, customer_id, guest_name, guest_phone, party_size, reserved_time, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED')`
        ).run(resId, actor.branchId, tbl.id, customer.id, guestName, guestPhone, partySize, reservedTime);

        if (tbl.status === 'AVAILABLE' || tbl.status === 'CLEANING') {
          await tx.prepare(
            `UPDATE restaurant_tables SET status = 'RESERVED', guest_count = 0, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
          ).run(tbl.id);
        }

        return tbl.table_number;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'CREATE_RESERVATION',
        entityType: 'Reservation',
        entityId: resId,
        details: `Reserved ${tableNum} for ${guestName} (${partySize} guests at ${reservedTime})`,
      });

      broadcastBranchEvent(actor.branchId, 'floor');
      res.status(201).json({ id: resId });
    } catch (error) {
      if (error instanceof Error && error.message === 'TABLE_NOT_FOUND') {
        res.status(404).json({ error: 'Selected table not found.' });
        return;
      }
      console.error('Create reservation error:', error);
      res.status(500).json({ error: 'Unable to create reservation.' });
    }
  }
);

floorRouter.patch(
  '/floor/reservations/:id',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'CASHIER'),
  async (req, res) => {
    const parsed = updateReservationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reservation status.' });
      return;
    }

    const actor = req.authUser!;
    const nextStatus = parsed.data.status;

    try {
      const info = await withMySqlTransaction(async (tx) => {
        const row = await tx
          .prepare(
            `SELECT r.id, r.table_id, r.guest_name, r.party_size, rt.table_number, rt.status AS table_status, rt.active_order_id
             FROM reservations r
             JOIN restaurant_tables rt ON rt.id = r.table_id
             WHERE r.id = ? AND r.branch_id = ?`
          )
          .get(req.params.id, actor.branchId) as
          | {
              id: string;
              table_id: string;
              guest_name: string;
              party_size: number;
              table_number: string;
              table_status: string;
              active_order_id: string | null;
            }
          | undefined;

        if (!row) throw new Error('NOT_FOUND');

        await tx.prepare(`UPDATE reservations SET status = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(
          nextStatus,
          row.id
        );

        if (nextStatus === 'SEATED') {
          await tx.prepare(
            `UPDATE restaurant_tables
             SET status = 'OCCUPIED', guest_count = ?, seated_at = 'Just now', updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`
          ).run(row.party_size, row.table_id);
        } else if (
          (nextStatus === 'CANCELLED' || nextStatus === 'NO_SHOW') &&
          row.table_status === 'RESERVED' &&
          !row.active_order_id
        ) {
          await tx.prepare(
            `UPDATE restaurant_tables
             SET status = 'AVAILABLE', guest_count = 0, seated_at = NULL, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`
          ).run(row.table_id);
        }

        return row;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'UPDATE_RESERVATION',
        entityType: 'Reservation',
        entityId: info.id,
        details: `Reservation for ${info.guest_name} (${info.table_number}) marked ${nextStatus}`,
      });

      broadcastBranchEvent(actor.branchId, 'floor');
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Reservation not found.' });
        return;
      }
      console.error('Update reservation error:', error);
      res.status(500).json({ error: 'Unable to update reservation.' });
    }
  }
);

floorRouter.get('/customers', async (req, res) => {
  try {
    const db = getMySqlDb();
    const branchId = req.authUser?.branchId ?? 'br-gulberg';
    const rows = await db
      .prepare(
        `SELECT c.id, c.name, c.phone, c.email, c.notes, c.created_at,
                (SELECT COUNT(*) FROM reservations r WHERE r.customer_id = c.id) AS reservation_count,
                (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.deleted_at IS NULL) AS order_count
         FROM customers c
         WHERE c.branch_id = ? AND c.deleted_at IS NULL
         ORDER BY c.created_at DESC, c.name`
      )
      .all(branchId) as {
        id: string;
        name: string;
        phone: string | null;
        email: string | null;
        notes: string | null;
        created_at: string;
        reservation_count: number;
        order_count: number;
      }[];

    res.json({
      customers: rows.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone ?? '',
        email: c.email ?? '',
        notes: c.notes ?? '',
        reservationCount: Number(c.reservation_count ?? 0),
        orderCount: Number(c.order_count ?? 0),
        createdAt: c.created_at,
      })),
    });
  } catch (error) {
    console.error('Load customers error:', error);
    res.status(500).json({ error: 'Unable to load customer directory.' });
  }
});

floorRouter.post(
  '/customers',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'CASHIER'),
  async (req, res) => {
    const parsed = createCustomerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid guest payload.' });
      return;
    }

    const actor = req.authUser!;
    const db = getMySqlDb();
    const { name, phone, email, notes } = parsed.data;
    const id = `cust-${crypto.randomUUID().slice(0, 8)}`;

    await db.prepare(
      `INSERT INTO customers (id, branch_id, name, phone, email, notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, actor.branchId, name, phone || null, email || null, notes || null);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_CUSTOMER',
      entityType: 'Customer',
      entityId: id,
      details: `Added guest profile for ${name}`,
    });

    res.status(201).json({ id });
  }
);
