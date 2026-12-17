import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import { recordAuditLog, requireAuth, requireRoles } from '../auth.ts';
import { broadcastBranchEvent } from '../realtime.ts';
import { deductRecipeStockForOrder } from './inventoryRoutes.ts';

export const ordersRouter = Router();

const ORDER_TYPES = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const;
const TICKET_STATUSES = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'] as const;
const TICKET_PRIORITIES = ['NORMAL', 'HIGH', 'RUSH'] as const;

const submitOrderSchema = z.object({
  tableId: z.string().trim().min(1).nullable().optional(),
  orderType: z.enum(ORDER_TYPES),
  guestCount: z.number().int().min(1).max(40).default(1),
  waiterName: z.string().trim().max(80).optional(),
  customerName: z.string().trim().max(120).optional(),
  priority: z.enum(TICKET_PRIORITIES).default('NORMAL'),
  items: z
    .array(
      z.object({
        menuItemId: z.string().trim().min(1),
        quantity: z.number().int().min(1).max(99),
        variantId: z.string().trim().optional(),
        variantName: z.string().trim().optional(),
        modifiers: z
          .array(
            z.object({
              id: z.string().trim().optional(),
              name: z.string().trim().min(1),
            })
          )
          .default([]),
        notes: z.string().trim().max(250).optional(),
      })
    )
    .min(1, 'Select at least one dish before submitting to kitchen'),
});

const updateTicketStatusSchema = z.object({
  status: z.enum(TICKET_STATUSES),
});

const updateTicketPrioritySchema = z.object({
  priority: z.enum(TICKET_PRIORITIES),
});

const updateOrderCustomerSchema = z.object({
  guestCount: z.number().int().min(1, 'At least 1 customer is required').max(40),
  customerName: z.string().trim().max(120).optional(),
});

const fromPaisa = (paisa: number) => Math.round(paisa / 100);

function parseMySqlTimestamp(
  value: unknown
): { displayTime: string; elapsedMinutes: number; createdAtMs: number } | null {
  if (!value) return null;
  let parsedMs = Number.NaN;
  if (value instanceof Date) {
    parsedMs = value.getTime();
  } else {
    const str = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
      parsedMs = Date.parse(str.replace(' ', 'T') + 'Z');
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
      parsedMs = Date.parse(str);
    }
  }
  if (Number.isNaN(parsedMs)) return null;
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - parsedMs) / 60000));
  const displayTime = new Date(parsedMs).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Karachi',
  });
  return { displayTime, elapsedMinutes, createdAtMs: parsedMs };
}

function formatCurrentKarachiTime(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Karachi',
  });
}

function nextSequentialCode(
  values: string[],
  prefix: string,
  minBase: number
): string {
  let maxNum = minBase;
  for (const val of values) {
    if (!val.startsWith(prefix)) continue;
    const n = Number.parseInt(val.slice(prefix.length), 10);
    if (Number.isFinite(n) && n > maxNum) {
      maxNum = n;
    }
  }
  return `${prefix}${maxNum + 1}`;
}

export async function recalculateOrderInvoice(
  tx: ReturnType<typeof getMySqlDb>,
  orderId: string
): Promise<void> {
  const orderRow = await tx
    .prepare(
      `SELECT id, order_number, discount_bps, tax_bps, service_charge_bps
       FROM orders WHERE id = ?`
    )
    .get(orderId) as
    | {
        id: string;
        order_number: string;
        discount_bps: number;
        tax_bps: number;
        service_charge_bps: number;
      }
    | undefined;
  if (!orderRow) return;

  const items = await tx
    .prepare(`SELECT id, quantity, unit_price_paisa FROM order_items WHERE order_id = ?`)
    .all(orderId) as { id: string; quantity: number; unit_price_paisa: number }[];

  const mods = await tx
    .prepare(
      `SELECT oim.order_item_id, oim.price_paisa
       FROM order_item_modifiers oim
       JOIN order_items oi ON oi.id = oim.order_item_id
       WHERE oi.order_id = ?`
    )
    .all(orderId) as { order_item_id: string; price_paisa: number }[];

  const modTotals = new Map<string, number>();
  for (const m of mods) {
    modTotals.set(m.order_item_id, (modTotals.get(m.order_item_id) ?? 0) + m.price_paisa);
  }

  let subtotalPaisa = 0;
  for (const item of items) {
    const itemModPaisa = modTotals.get(item.id) ?? 0;
    subtotalPaisa += (item.unit_price_paisa + itemModPaisa) * item.quantity;
  }

  const discountPaisa = Math.round((subtotalPaisa * orderRow.discount_bps) / 10000);
  const taxablePaisa = Math.max(0, subtotalPaisa - discountPaisa);
  const taxPaisa = Math.round((taxablePaisa * orderRow.tax_bps) / 10000);
  const serviceChargePaisa = Math.round((taxablePaisa * orderRow.service_charge_bps) / 10000);
  const grandTotalPaisa = taxablePaisa + taxPaisa + serviceChargePaisa;

  const existingInv = await tx
    .prepare(`SELECT id FROM invoices WHERE order_id = ?`)
    .get(orderId) as { id: string } | undefined;

  if (existingInv) {
    await tx.prepare(
      `UPDATE invoices
       SET subtotal_paisa = ?, discount_paisa = ?, tax_paisa = ?, service_charge_paisa = ?, grand_total_paisa = ?
       WHERE id = ?`
    ).run(subtotalPaisa, discountPaisa, taxPaisa, serviceChargePaisa, grandTotalPaisa, existingInv.id);
    return;
  }

  const allInvNums = await tx
    .prepare(`SELECT invoice_number FROM invoices`)
    .all() as { invoice_number: string }[];
  const year = new Date().getFullYear();
  const invNum = nextSequentialCode(
    allInvNums.map((r) => r.invoice_number),
    `INV-${year}-`,
    4100
  );
  const invId = `inv-${crypto.randomUUID().slice(0, 8)}`;

  await tx.prepare(
    `INSERT INTO invoices (id, order_id, invoice_number, subtotal_paisa, discount_paisa, tax_paisa, service_charge_paisa, grand_total_paisa)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    invId,
    orderId,
    invNum,
    subtotalPaisa,
    discountPaisa,
    taxPaisa,
    serviceChargePaisa,
    grandTotalPaisa
  );
}

export async function loadOrdersAndKitchenSnapshot(branchId = 'br-gulberg') {
  const db = getMySqlDb();

  const orderRows = await db
    .prepare(
      `SELECT o.id, o.order_number, o.table_id, rt.table_number, o.order_type,
              o.guest_count, u.name AS waiter_name, o.customer_name,
              o.discount_bps, o.tax_bps, o.service_charge_bps, o.paid_paisa,
              o.tendered_paisa, o.change_paisa,
              o.status, o.created_at, inv.invoice_number
       FROM orders o
       LEFT JOIN restaurant_tables rt ON rt.id = o.table_id
       LEFT JOIN users u ON u.id = o.waiter_id
       LEFT JOIN invoices inv ON inv.order_id = o.id
       WHERE o.branch_id = ? AND o.deleted_at IS NULL
       ORDER BY CAST(REPLACE(o.order_number, 'ORD-', '') AS UNSIGNED) DESC, o.created_at DESC`
    )
    .all(branchId) as {
      id: string;
      order_number: string;
      table_id: string | null;
      table_number: string | null;
      order_type: string;
      guest_count: number;
      waiter_name: string | null;
      customer_name: string | null;
      discount_bps: number;
      tax_bps: number;
      service_charge_bps: number;
      paid_paisa: number;
      tendered_paisa: number;
      change_paisa: number;
      status: string;
      created_at: string;
      invoice_number: string | null;
    }[];

  const orderItemRows = await db
    .prepare(
      `SELECT oi.id, oi.order_id, oi.product_id, oi.kitchen_ticket_id,
              oi.item_name, oi.variant_name, oi.station, oi.quantity,
              oi.unit_price_paisa, oi.notes, oi.status, kt.ticket_number,
              COALESCE(p.prep_minutes, 12) AS prep_minutes
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       LEFT JOIN kitchen_tickets kt ON kt.id = oi.kitchen_ticket_id
       LEFT JOIN products p ON p.id = oi.product_id
       WHERE o.branch_id = ? AND o.deleted_at IS NULL
       ORDER BY oi.created_at, oi.id`
    )
    .all(branchId) as {
      id: string;
      order_id: string;
      product_id: string;
      kitchen_ticket_id: string | null;
      item_name: string;
      variant_name: string | null;
      station: string;
      quantity: number;
      unit_price_paisa: number;
      notes: string | null;
      status: string;
      ticket_number: string | null;
      prep_minutes: number;
    }[];

  const modRows = await db
    .prepare(
      `SELECT oim.order_item_id, oim.name, oim.price_paisa
       FROM order_item_modifiers oim
       JOIN order_items oi ON oi.id = oim.order_item_id
       JOIN orders o ON o.id = oi.order_id
       WHERE o.branch_id = ? AND o.deleted_at IS NULL`
    )
    .all(branchId) as {
      order_item_id: string;
      name: string;
      price_paisa: number;
    }[];

  const itemsByOrder = new Map<string, typeof orderItemRows>();
  const itemsByTicket = new Map<string, typeof orderItemRows>();
  for (const oi of orderItemRows) {
    const orderList = itemsByOrder.get(oi.order_id);
    if (orderList) orderList.push(oi);
    else itemsByOrder.set(oi.order_id, [oi]);

    if (oi.kitchen_ticket_id) {
      const ticketList = itemsByTicket.get(oi.kitchen_ticket_id);
      if (ticketList) ticketList.push(oi);
      else itemsByTicket.set(oi.kitchen_ticket_id, [oi]);
    }
  }

  const modsByItem = new Map<string, typeof modRows>();
  for (const m of modRows) {
    const list = modsByItem.get(m.order_item_id);
    if (list) list.push(m);
    else modsByItem.set(m.order_item_id, [m]);
  }

  const orders = orderRows.map((o) => {
    const parsedTime = parseMySqlTimestamp(o.created_at);
    const paidAmountRs = fromPaisa(o.paid_paisa);
    const tenderedAmountRs = o.tendered_paisa > 0 ? fromPaisa(o.tendered_paisa) : paidAmountRs;
    const changeAmountRs = fromPaisa(o.change_paisa);
    return {
      id: o.id,
      orderNumber: o.order_number,
      tableId: o.table_id ?? undefined,
      tableNumber: o.table_number ?? undefined,
      orderType: o.order_type,
      guestCount: o.guest_count,
      waiterName: o.waiter_name ?? 'Staff',
      customerName: o.customer_name ?? undefined,
      discountPercent: Math.round(o.discount_bps / 100),
      taxPercent: Math.round(o.tax_bps / 100),
      serviceChargePercent: Math.round(o.service_charge_bps / 100),
      paidAmountRs,
      tenderedAmountRs,
      changeAmountRs,
      status: o.status,
      createdAt: parsedTime ? parsedTime.displayTime : o.created_at,
      invoiceNumber: o.invoice_number ?? undefined,
      items: (itemsByOrder.get(o.id) ?? []).map((oi) => ({
        id: oi.id,
        menuItemId: oi.product_id,
        name: oi.item_name,
        station: oi.station,
        quantity: oi.quantity,
        unitPriceRs: fromPaisa(oi.unit_price_paisa),
        variantName: oi.variant_name ?? undefined,
        notes: oi.notes ?? undefined,
        status: oi.status,
        ticketNumber: oi.ticket_number ?? undefined,
        modifiers: (modsByItem.get(oi.id) ?? []).map((m) => ({
          name: m.name,
          priceRs: fromPaisa(m.price_paisa),
        })),
      })),
    };
  });

  const ticketRows = await db
    .prepare(
      `SELECT kt.id, kt.ticket_number, kt.order_id, o.order_number,
              COALESCE(
                rt.table_number,
                CASE o.order_type WHEN 'TAKEAWAY' THEN 'Takeaway' WHEN 'DELIVERY' THEN 'Delivery' ELSE 'Counter' END
              ) AS table_number,
              o.order_type, COALESCE(u.name, 'Staff') AS waiter_name,
              o.customer_name, o.guest_count,
              kt.station, kt.status, kt.priority, kt.created_at, kt.prep_started_at, kt.elapsed_minutes
       FROM kitchen_tickets kt
       JOIN orders o ON o.id = kt.order_id
       LEFT JOIN restaurant_tables rt ON rt.id = o.table_id
       LEFT JOIN users u ON u.id = o.waiter_id
       WHERE o.branch_id = ? AND o.deleted_at IS NULL AND o.status != 'VOIDED'
       ORDER BY
         CASE kt.status WHEN 'NEW' THEN 1 WHEN 'ACCEPTED' THEN 2 WHEN 'PREPARING' THEN 3 WHEN 'READY' THEN 4 ELSE 5 END,
         CAST(REPLACE(kt.ticket_number, 'KOT-', '') AS UNSIGNED) DESC`
    )
    .all(branchId) as {
      id: string;
      ticket_number: string;
      order_id: string;
      order_number: string;
      table_number: string;
      order_type: string;
      waiter_name: string;
      customer_name: string | null;
      guest_count: number;
      station: string;
      status: string;
      priority: string;
      created_at: string;
      prep_started_at: string | null;
      elapsed_minutes: number;
    }[];

  const kitchenTickets = ticketRows.map((kt) => {
    const parsedTime = parseMySqlTimestamp(kt.created_at);
    const parsedPrepStart = kt.prep_started_at
      ? parseMySqlTimestamp(kt.prep_started_at)
      : null;
    const elapsedTime =
      kt.status === 'PREPARING' ? parsedPrepStart ?? parsedTime : parsedTime;
    const items = (itemsByTicket.get(kt.id) ?? []).map((oi) => ({
      id: oi.id,
      name: oi.item_name,
      quantity: oi.quantity,
      variantName: oi.variant_name ?? undefined,
      modifiers: (modsByItem.get(oi.id) ?? []).map((m) => m.name),
      notes: oi.notes ?? undefined,
      ready: oi.status === 'READY' || oi.status === 'SERVED',
      station: oi.station,
      prepMinutes: oi.prep_minutes,
    }));

    return {
      id: kt.id,
      ticketNumber: kt.ticket_number,
      orderId: kt.order_id,
      orderNumber: kt.order_number,
      tableNumber: kt.table_number,
      orderType: kt.order_type,
      waiterName: kt.waiter_name,
      customerName: kt.customer_name ?? undefined,
      guestCount: kt.guest_count,
      station: kt.station,
      status: kt.status,
      priority: kt.priority,
      createdAt: parsedTime ? parsedTime.displayTime : kt.created_at,
      createdAtMs: parsedTime ? parsedTime.createdAtMs : undefined,
      prepStartedAtMs: parsedPrepStart ? parsedPrepStart.createdAtMs : undefined,
      elapsedMinutes: elapsedTime ? elapsedTime.elapsedMinutes : kt.elapsed_minutes,
      items,
    };
  });

  return { orders, kitchenTickets };
}

ordersRouter.use(requireAuth);

ordersRouter.get('/orders', async (req, res) => {
  try {
    const snap = await loadOrdersAndKitchenSnapshot(req.authUser?.branchId ?? 'br-gulberg');
    res.json(snap);
  } catch (error) {
    console.error('Load orders error:', error);
    res.status(500).json({ error: 'Unable to load orders.' });
  }
});

ordersRouter.post(
  '/orders',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'CASHIER'),
  async (req, res) => {
    const parsed = submitOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid order submission payload.',
      });
      return;
    }

    const actor = req.authUser!;
    const {
      tableId,
      orderType,
      guestCount,
      waiterName,
      customerName,
      priority,
      items,
    } = parsed.data;

    if (orderType === 'DINE_IN' && !tableId) {
      res.status(400).json({ error: 'Select a dining table for Dine-In orders.' });
      return;
    }

    try {
      const result = await withMySqlTransaction(async (tx) => {
        let tableRow:
          | { id: string; table_number: string; status: string; active_order_id: string | null }
          | undefined;

        if (orderType === 'DINE_IN' && tableId) {
          tableRow = await tx
            .prepare(
              `SELECT id, table_number, status, active_order_id
               FROM restaurant_tables
               WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
            )
            .get(tableId, actor.branchId) as
            | { id: string; table_number: string; status: string; active_order_id: string | null }
            | undefined;

          if (!tableRow) {
            throw new Error('TABLE_NOT_FOUND');
          }
        }

        const canAssignTableWaiter =
          actor.role === 'OWNER' || actor.role === 'ADMIN' || actor.role === 'MANAGER';

        let waiterId = actor.id;
        let resolvedWaiterName = actor.name;
        let assignedWaiterRowId: string | null = null;
        if (canAssignTableWaiter && waiterName) {
          const waiterRow = await tx
            .prepare(
              `SELECT id, name FROM users WHERE branch_id = ? AND lower(name) = ? AND is_active = 1 AND deleted_at IS NULL`
            )
            .get(actor.branchId, waiterName.toLowerCase()) as
            | { id: string; name: string }
            | undefined;
          if (waiterRow) {
            waiterId = waiterRow.id;
            resolvedWaiterName = waiterRow.name;
            assignedWaiterRowId = waiterRow.id;
          }
        }

        const restaurantRow = await tx
          .prepare(`SELECT tax_bps, service_charge_bps FROM restaurants WHERE id = 'rest-1'`)
          .get() as { tax_bps: number; service_charge_bps: number } | undefined;

        const taxBps = restaurantRow?.tax_bps ?? 1600;
        const serviceChargeBps =
          orderType === 'DINE_IN' ? (restaurantRow?.service_charge_bps ?? 500) : 0;

        // Authoritative server-side menu pricing lookup
        const resolvedItems: {
          productId: string;
          variantId: string | null;
          itemName: string;
          variantName: string | null;
          station: string;
          quantity: number;
          unitPricePaisa: number;
          notes: string | null;
          modifiers: { optionId: string | null; name: string; pricePaisa: number }[];
        }[] = [];

        for (const reqItem of items) {
          const prod = await tx
            .prepare(
              `SELECT id, name, station, price_paisa, is_available
               FROM products
               WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
            )
            .get(reqItem.menuItemId, actor.branchId) as
            | {
                id: string;
                name: string;
                station: string;
                price_paisa: number;
                is_available: number;
              }
            | undefined;

          if (!prod) {
            throw new Error(`PRODUCT_NOT_FOUND:${reqItem.menuItemId}`);
          }
          if (!prod.is_available) {
            throw new Error(`PRODUCT_UNAVAILABLE:${prod.name}`);
          }

          let variantRow:
            | { id: string; name: string; price_delta_paisa: number }
            | undefined;
          if (reqItem.variantId) {
            variantRow = await tx
              .prepare(
                `SELECT id, name, price_delta_paisa
                 FROM product_variants
                 WHERE id = ? AND product_id = ?`
              )
              .get(reqItem.variantId, prod.id) as
              | { id: string; name: string; price_delta_paisa: number }
              | undefined;
          } else if (reqItem.variantName) {
            variantRow = await tx
              .prepare(
                `SELECT id, name, price_delta_paisa
                 FROM product_variants
                 WHERE product_id = ? AND lower(name) = ?`
              )
              .get(prod.id, reqItem.variantName.toLowerCase()) as
              | { id: string; name: string; price_delta_paisa: number }
              | undefined;
          }

          const unitPricePaisa = Math.max(
            0,
            prod.price_paisa + (variantRow?.price_delta_paisa ?? 0)
          );

          const resolvedMods: { optionId: string | null; name: string; pricePaisa: number }[] = [];
          for (const reqMod of reqItem.modifiers) {
            let optRow: { id: string; name: string; price_paisa: number } | undefined;
            if (reqMod.id) {
              optRow = await tx
                .prepare(
                  `SELECT mo.id, mo.name, mo.price_paisa
                   FROM modifier_options mo
                   JOIN product_modifiers pm ON pm.modifier_id = mo.modifier_id
                   WHERE mo.id = ? AND pm.product_id = ?`
                )
                .get(reqMod.id, prod.id) as
                | { id: string; name: string; price_paisa: number }
                | undefined;
            }
            if (!optRow) {
              optRow = await tx
                .prepare(
                  `SELECT mo.id, mo.name, mo.price_paisa
                   FROM modifier_options mo
                   JOIN product_modifiers pm ON pm.modifier_id = mo.modifier_id
                   WHERE pm.product_id = ? AND lower(mo.name) = ?`
                )
                .get(prod.id, reqMod.name.toLowerCase()) as
                | { id: string; name: string; price_paisa: number }
                | undefined;
            }
            if (!optRow) {
              throw new Error(`INVALID_MODIFIER:${reqMod.name}`);
            }
            resolvedMods.push({
              optionId: optRow.id,
              name: optRow.name,
              pricePaisa: optRow.price_paisa,
            });
          }

          resolvedItems.push({
            productId: prod.id,
            variantId: variantRow?.id ?? null,
            itemName: prod.name,
            variantName: variantRow?.name ?? null,
            station: prod.station,
            quantity: reqItem.quantity,
            unitPricePaisa,
            notes: reqItem.notes || null,
            modifiers: resolvedMods,
          });
        }

        const existingOrder =
          orderType === 'DINE_IN' && tableRow && tableRow.active_order_id
            ? (await tx
                .prepare(
                  `SELECT id, order_number, customer_name
                   FROM orders
                   WHERE id = ? AND table_id = ? AND branch_id = ?
                     AND status IN ('OPEN', 'BILLING', 'HELD')
                     AND deleted_at IS NULL
                   LIMIT 1`
                )
                .get(tableRow.active_order_id, tableRow.id, actor.branchId) as
                | { id: string; order_number: string; customer_name: string | null }
                | undefined)
            : undefined;

        let orderId: string;
        let orderNumber: string;
        let appended = false;

        if (existingOrder) {
          orderId = existingOrder.id;
          orderNumber = existingOrder.order_number;
          appended = true;
          const nextCustomerName =
            customerName !== undefined ? customerName.trim() || null : existingOrder.customer_name;
          await tx
            .prepare(
              `UPDATE orders
               SET guest_count = ?, customer_name = ?, updated_at = CURRENT_TIMESTAMP(3)
               WHERE id = ?`
            )
            .run(guestCount, nextCustomerName, orderId);
          const seatedLabel = formatCurrentKarachiTime();
          if (tableRow) {
            if (canAssignTableWaiter && assignedWaiterRowId) {
              await tx
                .prepare(
                  `UPDATE restaurant_tables
                   SET status = CASE WHEN status = 'BILLING' THEN 'BILLING' ELSE 'OCCUPIED' END,
                       guest_count = ?,
                       assigned_waiter_id = ?,
                       active_order_id = ?,
                       seated_at = CASE
                         WHEN status IN ('AVAILABLE', 'PAID', 'CLEANING', 'RESERVED') OR seated_at IS NULL THEN ?
                         ELSE seated_at
                       END,
                       updated_at = CURRENT_TIMESTAMP(3)
                   WHERE id = ?`
                )
                .run(guestCount, assignedWaiterRowId, orderId, seatedLabel, tableRow.id);
            } else {
              await tx
                .prepare(
                  `UPDATE restaurant_tables
                   SET status = CASE WHEN status = 'BILLING' THEN 'BILLING' ELSE 'OCCUPIED' END,
                       guest_count = ?,
                       active_order_id = ?,
                       seated_at = CASE
                         WHEN status IN ('AVAILABLE', 'PAID', 'CLEANING', 'RESERVED') OR seated_at IS NULL THEN ?
                         ELSE seated_at
                       END,
                       updated_at = CURRENT_TIMESTAMP(3)
                   WHERE id = ?`
                )
                .run(guestCount, orderId, seatedLabel, tableRow.id);
            }
          }
        } else {
          const allOrderNums = await tx
            .prepare(`SELECT order_number FROM orders`)
            .all() as { order_number: string }[];
          orderNumber = nextSequentialCode(
            allOrderNums.map((r) => r.order_number),
            'ORD-',
            1044
          );
          orderId = `ord-${crypto.randomUUID().slice(0, 8)}`;

          await tx.prepare(
            `INSERT INTO orders (
               id, branch_id, order_number, table_id, waiter_id, order_type,
               guest_count, customer_name, discount_bps, tax_bps, service_charge_bps,
               paid_paisa, status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'OPEN')`
          ).run(
            orderId,
            actor.branchId,
            orderNumber,
            tableRow?.id ?? null,
            waiterId,
            orderType,
            guestCount,
            customerName || null,
            taxBps,
            serviceChargeBps
          );

          if (tableRow) {
            const seatedLabel = formatCurrentKarachiTime();
            if (canAssignTableWaiter && assignedWaiterRowId) {
              await tx.prepare(
                `UPDATE restaurant_tables
                 SET status = CASE WHEN status = 'BILLING' THEN 'BILLING' ELSE 'OCCUPIED' END,
                     guest_count = ?,
                     assigned_waiter_id = ?,
                     active_order_id = ?,
                     seated_at = CASE
                       WHEN status IN ('AVAILABLE', 'PAID', 'CLEANING', 'RESERVED') OR seated_at IS NULL THEN ?
                       ELSE seated_at
                     END,
                     updated_at = CURRENT_TIMESTAMP(3)
                 WHERE id = ?`
              ).run(guestCount, assignedWaiterRowId, orderId, seatedLabel, tableRow.id);
            } else {
              await tx.prepare(
                `UPDATE restaurant_tables
                 SET status = CASE WHEN status = 'BILLING' THEN 'BILLING' ELSE 'OCCUPIED' END,
                     guest_count = ?,
                     active_order_id = ?,
                     seated_at = CASE
                       WHEN status IN ('AVAILABLE', 'PAID', 'CLEANING', 'RESERVED') OR seated_at IS NULL THEN ?
                       ELSE seated_at
                     END,
                     updated_at = CURRENT_TIMESTAMP(3)
                 WHERE id = ?`
              ).run(guestCount, orderId, seatedLabel, tableRow.id);
            }

            await tx.prepare(
              `UPDATE reservations
               SET status = 'SEATED', updated_at = CURRENT_TIMESTAMP(3)
               WHERE table_id = ? AND status = 'CONFIRMED'`
            ).run(tableRow.id);
          }
        }

        // Create Kitchen Ticket for this submission
        const allTicketNums = await tx
          .prepare(`SELECT ticket_number FROM kitchen_tickets`)
          .all() as { ticket_number: string }[];
        const ticketNumber = nextSequentialCode(
          allTicketNums.map((r) => r.ticket_number),
          'KOT-',
          893
        );
        const ticketId = `kt-${crypto.randomUUID().slice(0, 8)}`;
        const primaryStation = resolvedItems[0]?.station ?? 'General';

        await tx.prepare(
          `INSERT INTO kitchen_tickets (id, order_id, ticket_number, station, status, priority, elapsed_minutes)
           VALUES (?, ?, ?, ?, 'NEW', ?, 0)`
        ).run(ticketId, orderId, ticketNumber, primaryStation, priority);

        const insertOI = tx.prepare(
          `INSERT INTO order_items (
             id, order_id, product_id, variant_id, kitchen_ticket_id,
             item_name, variant_name, station, quantity, unit_price_paisa, notes, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW')`
        );
        const insertOIM = tx.prepare(
          `INSERT INTO order_item_modifiers (id, order_item_id, modifier_option_id, name, price_paisa)
           VALUES (?, ?, ?, ?, ?)`
        );
        const insertKTI = tx.prepare(
          `INSERT INTO kitchen_ticket_items (id, kitchen_ticket_id, order_item_id, is_ready)
           VALUES (?, ?, ?, 0)`
        );

        for (const item of resolvedItems) {
          const oiId = `oi-${crypto.randomUUID().slice(0, 8)}`;
          await insertOI.run(
            oiId,
            orderId,
            item.productId,
            item.variantId,
            ticketId,
            item.itemName,
            item.variantName,
            item.station,
            item.quantity,
            item.unitPricePaisa,
            item.notes
          );
          await insertKTI.run(`kti-${crypto.randomUUID().slice(0, 8)}`, ticketId, oiId);

          for (const mod of item.modifiers) {
            await insertOIM.run(
              `oim-${crypto.randomUUID().slice(0, 8)}`,
              oiId,
              mod.optionId,
              mod.name,
              mod.pricePaisa
            );
          }
        }

        await deductRecipeStockForOrder(
          tx,
          actor.branchId,
          orderNumber,
          resolvedItems.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          actor.id
        );

        await recalculateOrderInvoice(tx, orderId);

        return {
          orderId,
          orderNumber,
          ticketId,
          ticketNumber,
          appended,
          tableLabel: tableRow ? tableRow.table_number : orderType,
          waiterName: resolvedWaiterName,
          lineCount: resolvedItems.length,
        };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: result.appended ? 'APPEND_WAITER_ORDER' : 'CREATE_WAITER_ORDER',
        entityType: 'Order',
        entityId: result.orderId,
        details: `${result.orderNumber} (${result.tableLabel}) sent ${result.ticketNumber} (${result.lineCount} item lines, Waiter: ${result.waiterName})`,
      });

      broadcastBranchEvent(actor.branchId, 'orders');
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'TABLE_NOT_FOUND') {
          res.status(404).json({ error: 'Selected table was not found.' });
          return;
        }
        if (error.message.startsWith('PRODUCT_NOT_FOUND:')) {
          res.status(404).json({ error: 'One or more selected menu dishes no longer exist.' });
          return;
        }
        if (error.message.startsWith('PRODUCT_UNAVAILABLE:')) {
          const dish = error.message.slice('PRODUCT_UNAVAILABLE:'.length);
          res.status(409).json({ error: `"${dish}" is currently marked Out of Stock (86'd).` });
          return;
        }
        if (error.message.startsWith('INVALID_MODIFIER:')) {
          const modName = error.message.slice('INVALID_MODIFIER:'.length);
          res.status(400).json({ error: `Modifier "${modName}" is not valid for that dish.` });
          return;
        }
      }
      console.error('Submit waiter order error:', error);
      res.status(500).json({ error: 'Unable to submit order to kitchen.' });
    }
  }
);

ordersRouter.patch(
  '/orders/:id/customer-details',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'CASHIER'),
  async (req, res) => {
    const parsed = updateOrderCustomerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid customer details.',
      });
      return;
    }

    const actor = req.authUser!;
    const { guestCount, customerName } = parsed.data;

    try {
      const info = await withMySqlTransaction(async (tx) => {
        const order = await tx
          .prepare(
            `SELECT id, order_number, table_id, status
             FROM orders
             WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | { id: string; order_number: string; table_id: string | null; status: string }
          | undefined;

        if (!order) throw new Error('NOT_FOUND');
        if (order.status === 'PAID' || order.status === 'VOIDED') {
          throw new Error('LOCKED_STATUS');
        }

        await tx
          .prepare(
            `UPDATE orders
             SET guest_count = ?, customer_name = ?, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`
          )
          .run(guestCount, customerName ? customerName : null, order.id);

        if (order.table_id) {
          await tx
            .prepare(
              `UPDATE restaurant_tables
               SET guest_count = ?, updated_at = CURRENT_TIMESTAMP(3)
               WHERE id = ? AND active_order_id = ?`
            )
            .run(guestCount, order.table_id, order.id);
        }

        return order;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'UPDATE_ORDER_CUSTOMER_DETAILS',
        entityType: 'Order',
        entityId: info.id,
        details: `${info.order_number} updated customer details (${guestCount} customers${
          customerName ? `, Customer: ${customerName}` : ''
        })`,
      });

      broadcastBranchEvent(actor.branchId, 'orders');
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (error instanceof Error && error.message === 'LOCKED_STATUS') {
        res.status(409).json({ error: 'Cannot update details on a settled or voided order.' });
        return;
      }
      console.error('Update order customer details error:', error);
      res.status(500).json({ error: 'Unable to update customer details.' });
    }
  }
);

ordersRouter.get('/kitchen/tickets', async (req, res) => {
  try {
    const snap = await loadOrdersAndKitchenSnapshot(req.authUser?.branchId ?? 'br-gulberg');
    res.json({ kitchenTickets: snap.kitchenTickets });
  } catch (error) {
    console.error('Load kitchen tickets error:', error);
    res.status(500).json({ error: 'Unable to load kitchen tickets.' });
  }
});

ordersRouter.patch(
  '/kitchen/tickets/:id/status',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN', 'WAITER'),
  async (req, res) => {
    const parsed = updateTicketStatusSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid kitchen ticket status.' });
      return;
    }

    const actor = req.authUser!;
    const nextStatus = parsed.data.status;

    try {
      const info = await withMySqlTransaction(async (tx) => {
        const ticket = await tx
          .prepare(
            `SELECT kt.id, kt.ticket_number, o.order_number
             FROM kitchen_tickets kt
             JOIN orders o ON o.id = kt.order_id
             WHERE kt.id = ? AND o.branch_id = ? AND o.deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | { id: string; ticket_number: string; order_number: string }
          | undefined;

        if (!ticket) throw new Error('NOT_FOUND');

        await tx.prepare(
          `UPDATE kitchen_tickets
           SET status = ?,
               prep_started_at = CASE
                 WHEN ? = 'PREPARING' AND prep_started_at IS NULL THEN CURRENT_TIMESTAMP(3)
                 ELSE prep_started_at
               END,
               updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(nextStatus, nextStatus, ticket.id);

        await tx.prepare(
          `UPDATE order_items SET status = ? WHERE kitchen_ticket_id = ?`
        ).run(nextStatus, ticket.id);

        const itemReadyFlag = nextStatus === 'READY' || nextStatus === 'SERVED' ? 1 : 0;
        await tx.prepare(
          `UPDATE kitchen_ticket_items SET is_ready = ? WHERE kitchen_ticket_id = ?`
        ).run(itemReadyFlag, ticket.id);

        return ticket;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'ADVANCE_KITCHEN_TICKET',
        entityType: 'KitchenTicket',
        entityId: info.id,
        details: `${info.ticket_number} (${info.order_number}) moved to ${nextStatus}`,
      });

      broadcastBranchEvent(actor.branchId, 'kitchen');
      res.json({ ok: true, status: nextStatus });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Kitchen ticket not found.' });
        return;
      }
      console.error('Advance kitchen ticket error:', error);
      res.status(500).json({ error: 'Unable to update kitchen ticket status.' });
    }
  }
);

ordersRouter.patch(
  '/kitchen/tickets/:id/items/:itemId/toggle',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    const actor = req.authUser!;

    try {
      const info = await withMySqlTransaction(async (tx) => {
        const ticket = await tx
          .prepare(
            `SELECT kt.id, kt.ticket_number, kt.status
             FROM kitchen_tickets kt
             JOIN orders o ON o.id = kt.order_id
             WHERE kt.id = ? AND o.branch_id = ? AND o.deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | { id: string; ticket_number: string; status: string }
          | undefined;

        if (!ticket) throw new Error('TICKET_NOT_FOUND');

        const item = await tx
          .prepare(
            `SELECT id, item_name, status
             FROM order_items
             WHERE id = ? AND kitchen_ticket_id = ?`
          )
          .get(req.params.itemId, ticket.id) as
          | { id: string; item_name: string; status: string }
          | undefined;

        if (!item) throw new Error('ITEM_NOT_FOUND');

        const currentlyReady = item.status === 'READY' || item.status === 'SERVED';
        const nextItemStatus = currentlyReady ? 'PREPARING' : 'READY';

        await tx.prepare(`UPDATE order_items SET status = ? WHERE id = ?`).run(nextItemStatus, item.id);
        await tx.prepare(
          `UPDATE kitchen_ticket_items SET is_ready = ? WHERE kitchen_ticket_id = ? AND order_item_id = ?`
        ).run(currentlyReady ? 0 : 1, ticket.id, item.id);

        const siblingStatuses = await tx
          .prepare(`SELECT status FROM order_items WHERE kitchen_ticket_id = ?`)
          .all(ticket.id) as { status: string }[];

        const allReady =
          siblingStatuses.length > 0 &&
          siblingStatuses.every((s) => s.status === 'READY' || s.status === 'SERVED');

        let nextTicketStatus = ticket.status;
        if (allReady && ticket.status !== 'SERVED') {
          nextTicketStatus = 'READY';
        } else if (
          !allReady &&
          (ticket.status === 'NEW' ||
            ticket.status === 'ACCEPTED' ||
            ticket.status === 'READY')
        ) {
          nextTicketStatus = 'PREPARING';
        }

        if (nextTicketStatus !== ticket.status) {
          await tx.prepare(
            `UPDATE kitchen_tickets
             SET status = ?,
                 prep_started_at = CASE
                   WHEN ? = 'PREPARING' AND prep_started_at IS NULL THEN CURRENT_TIMESTAMP(3)
                   ELSE prep_started_at
                 END,
                 updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`
          ).run(nextTicketStatus, nextTicketStatus, ticket.id);
        }

        return {
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
          itemName: item.item_name,
          ready: !currentlyReady,
          ticketStatus: nextTicketStatus,
        };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'TOGGLE_KITCHEN_ITEM',
        entityType: 'KitchenTicket',
        entityId: info.ticketId,
        details: `${info.ticketNumber}: marked "${info.itemName}" ${info.ready ? 'READY' : 'PREPARING'}`,
      });

      broadcastBranchEvent(actor.branchId, 'kitchen');
      res.json(info);
    } catch (error) {
      if (error instanceof Error && error.message === 'TICKET_NOT_FOUND') {
        res.status(404).json({ error: 'Kitchen ticket not found.' });
        return;
      }
      if (error instanceof Error && error.message === 'ITEM_NOT_FOUND') {
        res.status(404).json({ error: 'Order item not found on this ticket.' });
        return;
      }
      console.error('Toggle kitchen item error:', error);
      res.status(500).json({ error: 'Unable to toggle kitchen item state.' });
    }
  }
);

ordersRouter.patch(
  '/kitchen/tickets/:id/priority',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    const parsed = updateTicketPrioritySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ticket priority.' });
      return;
    }

    const actor = req.authUser!;
    const db = getMySqlDb();
    const ticket = await db
      .prepare(
        `SELECT kt.id, kt.ticket_number
         FROM kitchen_tickets kt
         JOIN orders o ON o.id = kt.order_id
         WHERE kt.id = ? AND o.branch_id = ? AND o.deleted_at IS NULL`
      )
      .get(req.params.id, actor.branchId) as { id: string; ticket_number: string } | undefined;

    if (!ticket) {
      res.status(404).json({ error: 'Kitchen ticket not found.' });
      return;
    }

    await db.prepare(
      `UPDATE kitchen_tickets SET priority = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
    ).run(parsed.data.priority, ticket.id);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_TICKET_PRIORITY',
      entityType: 'KitchenTicket',
      entityId: ticket.id,
      details: `${ticket.ticket_number} priority set to ${parsed.data.priority}`,
    });

    broadcastBranchEvent(actor.branchId, 'kitchen');
    res.json({ ok: true, priority: parsed.data.priority });
  }
);
