import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import { recordAuditLog, requireAuth, requireRoles } from '../auth.ts';

export const financeRouter = Router();

const EXPENSE_CATEGORIES = [
  'Utilities & Gas',
  'Rent & Facility',
  'Kitchen Fuel',
  'Packaging & Supplies',
  'Maintenance',
  'Staff Welfare',
  'Marketing',
  'Other',
] as const;

const createExpenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  title: z.string().trim().min(2, 'Expense description is required').max(120),
  amountRs: z.number().positive('Amount must be greater than zero').max(50_000_000),
  expenseDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date (YYYY-MM-DD)'),
});

const updateSettingsSchema = z.object({
  name: z.string().trim().min(2, 'Restaurant name is required').max(100),
  taxPercent: z.number().int().min(0).max(35),
  serviceChargePercent: z.number().int().min(0).max(25),
  ntn: z.string().trim().max(40).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(200).optional(),
});

const toPaisa = (rupees: number) => Math.round(rupees * 100);
const fromPaisa = (paisa: number) => Math.round(paisa / 100);

async function getDateBounds(
  rangeRaw: string,
  fromRaw?: string,
  toRaw?: string
): Promise<{ startDate: string; endDate: string; label: string }> {
  const db = getMySqlDb();
  const todayRow = await db.prepare(`SELECT CURRENT_DATE AS d`).get() as { d: string };
  const today = todayRow.d;

  const shiftDate = async (daysDelta: number) => {
    const row = await db
      .prepare(`SELECT DATE_ADD(CURRENT_DATE, INTERVAL ? DAY) AS d`)
      .get(daysDelta) as { d: string };
    return row.d;
  };

  switch (rangeRaw) {
    case 'TODAY':
      return { startDate: today, endDate: today, label: 'Today' };
    case 'YESTERDAY': {
      const y = await shiftDate(-1);
      return { startDate: y, endDate: y, label: 'Yesterday' };
    }
    case '30D':
      return { startDate: await shiftDate(-29), endDate: today, label: 'Last 30 Days' };
    case 'MONTH': {
      const mRow = await db.prepare(`SELECT DATE_FORMAT(CURRENT_DATE, '%Y-%m-01') AS d`).get() as { d: string };
      return { startDate: mRow.d, endDate: today, label: 'This Month' };
    }
    case 'CUSTOM': {
      const validFrom = fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : await shiftDate(-6);
      const validTo = toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? toRaw : today;
      return validFrom <= validTo
        ? { startDate: validFrom, endDate: validTo, label: `${validFrom} to ${validTo}` }
        : { startDate: validTo, endDate: validFrom, label: `${validTo} to ${validFrom}` };
    }
    case '7D':
    default:
      return { startDate: await shiftDate(-6), endDate: today, label: 'Last 7 Days' };
  }
}

function normalizeRecordDate(rawCreatedAt: string, fallbackToday: string): string {
  const m = rawCreatedAt.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : fallbackToday;
}

financeRouter.use(requireAuth);

// --- Operating Expenses ---
financeRouter.get('/expenses', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const db = getMySqlDb();
    const branchId = req.authUser?.branchId ?? 'br-gulberg';
    const rows = await db
      .prepare(
        `SELECT e.id, e.category, e.title, e.amount_paisa, e.expense_date,
                COALESCE(u.name, 'System') AS recorded_by, e.created_at
         FROM expenses e
         LEFT JOIN users u ON u.id = e.recorded_by_id
         WHERE e.branch_id = ?
         ORDER BY e.expense_date DESC, e.created_at DESC`
      )
      .all(branchId) as {
        id: string;
        category: string;
        title: string;
        amount_paisa: number;
        expense_date: string;
        recorded_by: string;
        created_at: string;
      }[];

    const expenses = rows.map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      amountRs: fromPaisa(r.amount_paisa),
      expenseDate: r.expense_date,
      recordedBy: r.recorded_by,
      createdAt: r.created_at,
    }));

    const totalPaisa = rows.reduce((s, r) => s + r.amount_paisa, 0);
    const byCategory = new Map<string, number>();
    for (const r of rows) {
      byCategory.set(r.category, (byCategory.get(r.category) ?? 0) + r.amount_paisa);
    }

    res.json({
      categories: EXPENSE_CATEGORIES,
      totalRs: fromPaisa(totalPaisa),
      categoryTotals: Array.from(byCategory.entries()).map(([category, paisa]) => ({
        category,
        totalRs: fromPaisa(paisa),
      })),
      expenses,
    });
  } catch (error) {
    console.error('Load expenses error:', error);
    res.status(500).json({ error: 'Unable to load operating expenses.' });
  }
});

financeRouter.post('/expenses', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = createExpenseSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid expense details.',
    });
    return;
  }

  const actor = req.authUser!;
  const { category, title, amountRs, expenseDate } = parsed.data;
  const id = `exp-${crypto.randomUUID().slice(0, 8)}`;

  try {
    const db = getMySqlDb();
    await db.prepare(
      `INSERT INTO expenses (id, branch_id, category, title, amount_paisa, expense_date, recorded_by_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, actor.branchId, category, title, toPaisa(amountRs), expenseDate, actor.id);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_EXPENSE',
      entityType: 'Expense',
      entityId: id,
      details: `Recorded ${category} expense "${title}" for Rs. ${Math.round(amountRs)} (${expenseDate})`,
    });

    res.status(201).json({ id });
  } catch (error) {
    console.error('Create expense error:', error);
    res.status(500).json({ error: 'Unable to save expense.' });
  }
});

financeRouter.delete('/expenses/:id', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const actor = req.authUser!;
  const db = getMySqlDb();

  const existing = await db
    .prepare(`SELECT id, title, amount_paisa FROM expenses WHERE id = ? AND branch_id = ?`)
    .get(req.params.id, actor.branchId) as
    | { id: string; title: string; amount_paisa: number }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Expense entry not found.' });
    return;
  }

  await db.prepare(`DELETE FROM expenses WHERE id = ?`).run(existing.id);

  await recordAuditLog({
    branchId: actor.branchId,
    actorId: actor.id,
    actorName: actor.name,
    action: 'DELETE_EXPENSE',
    entityType: 'Expense',
    entityId: existing.id,
    details: `Removed expense "${existing.title}" (Rs. ${fromPaisa(existing.amount_paisa)})`,
  });

  res.json({ ok: true });
});

// --- Financial & Analytics Summary ---
financeRouter.get(
  '/reports/summary',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    try {
      const db = getMySqlDb();
      const branchId = req.authUser?.branchId ?? 'br-gulberg';
      const range = String(req.query.range ?? '7D').toUpperCase();
      const from = typeof req.query.from === 'string' ? req.query.from : undefined;
      const to = typeof req.query.to === 'string' ? req.query.to : undefined;
      const bounds = await getDateBounds(range, from, to);

      const todayRow = await db.prepare(`SELECT CURRENT_DATE AS d`).get() as { d: string };
      const today = todayRow.d;

      // 1. Orders + Invoices
      const allOrders = await db
        .prepare(
          `SELECT o.id, o.order_number, o.order_type, o.status, o.created_at,
                  COALESCE(u.name, 'Staff') AS waiter_name,
                  COALESCE(inv.subtotal_paisa, 0) AS subtotal_paisa,
                  COALESCE(inv.discount_paisa, 0) AS discount_paisa,
                  COALESCE(inv.tax_paisa, 0) AS tax_paisa,
                  COALESCE(inv.service_charge_paisa, 0) AS service_charge_paisa,
                  COALESCE(inv.grand_total_paisa, 0) AS grand_total_paisa,
                  o.paid_paisa
           FROM orders o
           LEFT JOIN invoices inv ON inv.order_id = o.id
           LEFT JOIN users u ON u.id = o.waiter_id
           WHERE o.branch_id = ? AND o.deleted_at IS NULL`
        )
        .all(branchId) as {
          id: string;
          order_number: string;
          order_type: string;
          status: string;
          created_at: string;
          waiter_name: string;
          subtotal_paisa: number;
          discount_paisa: number;
          tax_paisa: number;
          service_charge_paisa: number;
          grand_total_paisa: number;
          paid_paisa: number;
        }[];

      const ordersInRange = allOrders.filter((o) => {
        const d = normalizeRecordDate(o.created_at, today);
        return d >= bounds.startDate && d <= bounds.endDate;
      });

      const activeOrders = ordersInRange.filter((o) => o.status !== 'VOIDED');
      const voidedOrders = ordersInRange.filter((o) => o.status === 'VOIDED');

      const grossSalesPaisa = activeOrders.reduce((s, o) => s + o.grand_total_paisa, 0);
      const subtotalPaisa = activeOrders.reduce((s, o) => s + o.subtotal_paisa, 0);
      const discountPaisa = activeOrders.reduce((s, o) => s + o.discount_paisa, 0);
      const taxPaisa = activeOrders.reduce((s, o) => s + o.tax_paisa, 0);
      const serviceChargePaisa = activeOrders.reduce((s, o) => s + o.service_charge_paisa, 0);

      // Today's live shift gross (non-voided)
      const todayGrossPaisa = allOrders
        .filter((o) => o.status !== 'VOIDED' && normalizeRecordDate(o.created_at, today) === today)
        .reduce((s, o) => s + o.grand_total_paisa, 0);

      // 2. Payments in range
      const allPayments = await db
        .prepare(
          `SELECT p.amount_paisa, p.method, p.is_refund, p.created_at
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           WHERE o.branch_id = ?`
        )
        .all(branchId) as {
          amount_paisa: number;
          method: string;
          is_refund: number;
          created_at: string;
        }[];

      const paymentsInRange = allPayments.filter((p) => {
        const d = normalizeRecordDate(p.created_at, today);
        return d >= bounds.startDate && d <= bounds.endDate;
      });

      let netCollectedPaisa = 0;
      const methodMap = new Map<string, number>([
        ['CARD', 0],
        ['CASH', 0],
        ['BANK_TRANSFER', 0],
        ['DIGITAL_WALLET', 0],
      ]);

      for (const p of paymentsInRange) {
        const signed = p.is_refund ? -p.amount_paisa : p.amount_paisa;
        netCollectedPaisa += signed;
        methodMap.set(p.method, (methodMap.get(p.method) ?? 0) + signed);
      }

      const methodLabels: Record<string, string> = {
        CARD: 'Debit / Credit Card',
        CASH: 'Cash',
        BANK_TRANSFER: 'Bank Transfer',
        DIGITAL_WALLET: 'JazzCash / Wallet',
      };

      const totalMethodPositive = Array.from(methodMap.values()).reduce(
        (s, v) => s + Math.max(0, v),
        0
      );
      const paymentBreakdown = Array.from(methodMap.entries()).map(([method, paisa]) => {
        const safePaisa = Math.max(0, paisa);
        return {
          method,
          name: methodLabels[method] ?? method,
          valueRs: fromPaisa(safePaisa),
          share: totalMethodPositive > 0 ? Math.round((safePaisa / totalMethodPositive) * 100) : 0,
        };
      });

      // 3. Operating Expenses in range
      const expensesInRange = await db
        .prepare(
          `SELECT id, category, title, amount_paisa, expense_date
           FROM expenses
           WHERE branch_id = ? AND expense_date >= ? AND expense_date <= ?`
        )
        .all(branchId, bounds.startDate, bounds.endDate) as {
          id: string;
          category: string;
          title: string;
          amount_paisa: number;
          expense_date: string;
        }[];

      const expensesTotalPaisa = expensesInRange.reduce((s, e) => s + e.amount_paisa, 0);

      // Estimated Food Cost ~34% of net menu subtotal
      const estimatedCogsPaisa = Math.round(Math.max(0, subtotalPaisa - discountPaisa) * 0.34);
      const grossProfitPaisa = Math.max(0, grossSalesPaisa - estimatedCogsPaisa);
      const netProfitPaisa = grossProfitPaisa - expensesTotalPaisa;

      // 4. Daily Revenue vs Expense chart series (last 7 days up to bounds.endDate)
      const dayBuckets: string[] = [];
      for (let i = 6; i >= 0; i--) {
        const row = await db
          .prepare(`SELECT DATE_SUB(?, INTERVAL ? DAY) AS d`)
          .get(bounds.endDate, i) as { d: string };
        dayBuckets.push(row.d);
      }

      const dailySeries = await Promise.all(dayBuckets.map(async (day) => {
        const dayRev = allOrders
          .filter((o) => o.status !== 'VOIDED' && normalizeRecordDate(o.created_at, today) === day)
          .reduce((s, o) => s + o.grand_total_paisa, 0);
        const dayOrders = allOrders.filter(
          (o) => o.status !== 'VOIDED' && normalizeRecordDate(o.created_at, today) === day
        ).length;
        const dayExpRow = await db
          .prepare(
            `SELECT COALESCE(SUM(amount_paisa), 0) AS total
             FROM expenses WHERE branch_id = ? AND expense_date = ?`
          )
          .get(branchId, day) as { total: number };

        const label = new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', {
          weekday: 'short',
          timeZone: 'UTC',
        });

        return {
          date: day,
          label,
          revenueRs: fromPaisa(dayRev),
          expensesRs: fromPaisa(dayExpRow.total ?? 0),
          orders: dayOrders,
        };
      }));

      // 5. Order Channels
      const channelLabels: Record<string, string> = {
        DINE_IN: 'Dine-In',
        TAKEAWAY: 'Takeaway',
        DELIVERY: 'Delivery',
      };
      const orderChannels = (['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const).map((type) => {
        const subset = activeOrders.filter((o) => o.order_type === type);
        return {
          type: channelLabels[type],
          orders: subset.length,
          revenueRs: fromPaisa(subset.reduce((s, o) => s + o.grand_total_paisa, 0)),
        };
      });

      // 6. Category & Product Velocity from order_items
      const activeOrderIdSet = new Set(activeOrders.map((o) => o.id));
      const itemRows = await db
        .prepare(
          `SELECT oi.id, oi.order_id, oi.product_id, oi.item_name, oi.quantity,
                  oi.unit_price_paisa, COALESCE(c.name, 'Uncategorized') AS category_name
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           LEFT JOIN products p ON p.id = oi.product_id
           LEFT JOIN categories c ON c.id = p.category_id
           WHERE o.branch_id = ? AND o.deleted_at IS NULL AND o.status != 'VOIDED'`
        )
        .all(branchId) as {
          id: string;
          order_id: string;
          product_id: string;
          item_name: string;
          quantity: number;
          unit_price_paisa: number;
          category_name: string;
        }[];

      const modTotals = new Map<string, number>();
      const modRows = await db
        .prepare(`SELECT order_item_id, price_paisa FROM order_item_modifiers`)
        .all() as { order_item_id: string; price_paisa: number }[];
      for (const m of modRows) {
        modTotals.set(m.order_item_id, (modTotals.get(m.order_item_id) ?? 0) + m.price_paisa);
      }

      const categoryAgg = new Map<string, number>();
      const productAgg = new Map<string, { name: string; qty: number; revPaisa: number }>();

      for (const it of itemRows) {
        if (!activeOrderIdSet.has(it.order_id)) continue;
        const linePaisa = (it.unit_price_paisa + (modTotals.get(it.id) ?? 0)) * it.quantity;
        categoryAgg.set(it.category_name, (categoryAgg.get(it.category_name) ?? 0) + linePaisa);

        const prev = productAgg.get(it.product_id) ?? {
          name: it.item_name,
          qty: 0,
          revPaisa: 0,
        };
        prev.qty += it.quantity;
        prev.revPaisa += linePaisa;
        productAgg.set(it.product_id, prev);
      }

      const categoryPerformance = Array.from(categoryAgg.entries())
        .map(([category, paisa]) => ({
          category,
          salesRs: fromPaisa(paisa),
        }))
        .sort((a, b) => b.salesRs - a.salesRs);

      const allCatalogProducts = await db
        .prepare(
          `SELECT id, name FROM products WHERE branch_id = ? AND deleted_at IS NULL`
        )
        .all(branchId) as { id: string; name: string }[];

      for (const cp of allCatalogProducts) {
        if (!productAgg.has(cp.id)) {
          productAgg.set(cp.id, { name: cp.name, qty: 0, revPaisa: 0 });
        }
      }

      const sortedProductsDesc = Array.from(productAgg.values()).sort(
        (a, b) => b.revPaisa - a.revPaisa || b.qty - a.qty
      );
      const topProducts = sortedProductsDesc.slice(0, 5).map((p) => ({
        name: p.name,
        qty: p.qty,
        revenueRs: fromPaisa(p.revPaisa),
      }));
      const leastProducts = [...sortedProductsDesc]
        .reverse()
        .slice(0, 3)
        .map((p) => ({
          name: p.name,
          qty: p.qty,
          revenueRs: fromPaisa(p.revPaisa),
        }));

      // 7. Top Staff Performance
      const staffAgg = new Map<string, { orders: number; salesPaisa: number }>();
      for (const o of activeOrders) {
        const cur = staffAgg.get(o.waiter_name) ?? { orders: 0, salesPaisa: 0 };
        cur.orders += 1;
        cur.salesPaisa += o.grand_total_paisa;
        staffAgg.set(o.waiter_name, cur);
      }
      const topStaff = Array.from(staffAgg.entries())
        .map(([name, st]) => ({
          name,
          ordersCount: st.orders,
          salesRs: fromPaisa(st.salesPaisa),
          avgTicketRs: st.orders > 0 ? fromPaisa(Math.round(st.salesPaisa / st.orders)) : 0,
        }))
        .sort((a, b) => b.salesRs - a.salesRs)
        .slice(0, 5);

      // 8. Low Stock Watchlist & Kitchen Avg Time
      const lowStockRows = await db
        .prepare(
          `SELECT i.id, i.name, i.unit, i.current_stock, i.reorder_level,
                  COALESCE(s.name, 'Unassigned Supplier') AS supplier_name
           FROM ingredients i
           LEFT JOIN suppliers s ON s.id = i.supplier_id
           WHERE i.branch_id = ? AND i.deleted_at IS NULL AND i.current_stock <= i.reorder_level
           ORDER BY (i.current_stock / GREATEST(0.01, i.reorder_level)) ASC`
        )
        .all(branchId) as {
          id: string;
          name: string;
          unit: string;
          current_stock: number;
          reorder_level: number;
          supplier_name: string;
        }[];

      const lowStockAlerts = lowStockRows.map((ing) => ({
        id: ing.id,
        name: ing.name,
        remaining: `${ing.current_stock} ${ing.unit}`,
        reorderAt: `${ing.reorder_level} ${ing.unit}`,
        supplier: ing.supplier_name,
      }));

      const kdsRow = await db
        .prepare(
          `SELECT AVG(kt.elapsed_minutes) AS avg_mins
           FROM kitchen_tickets kt
           JOIN orders o ON o.id = kt.order_id
           WHERE o.branch_id = ? AND o.deleted_at IS NULL`
        )
        .get(branchId) as { avg_mins: number | null };

      res.json({
        bounds,
        kpis: {
          todaySalesRs: fromPaisa(todayGrossPaisa),
          grossSalesRs: fromPaisa(grossSalesPaisa),
          netCollectedRs: fromPaisa(netCollectedPaisa),
          subtotalRs: fromPaisa(subtotalPaisa),
          discountGivenRs: fromPaisa(discountPaisa),
          taxCollectedRs: fromPaisa(taxPaisa),
          serviceChargeRs: fromPaisa(serviceChargePaisa),
          estimatedCogsRs: fromPaisa(estimatedCogsPaisa),
          expensesTotalRs: fromPaisa(expensesTotalPaisa),
          grossProfitRs: fromPaisa(grossProfitPaisa),
          netProfitRs: fromPaisa(netProfitPaisa),
          orderCount: activeOrders.length,
          paidOrderCount: activeOrders.filter((o) => o.status === 'PAID').length,
          voidedOrderCount: voidedOrders.length,
          avgOrderValueRs:
            activeOrders.length > 0
              ? fromPaisa(Math.round(grossSalesPaisa / activeOrders.length))
              : 0,
          avgKitchenPrepMins: Number((kdsRow?.avg_mins ?? 0).toFixed(1)),
        },
        dailySeries,
        paymentBreakdown,
        orderChannels,
        categoryPerformance,
        topProducts,
        leastProducts,
        topStaff,
        lowStockAlerts,
      });
    } catch (error) {
      console.error('Reports summary error:', error);
      res.status(500).json({ error: 'Unable to compile financial analytics.' });
    }
  }
);

// --- Restaurant & Tax Settings ---
financeRouter.get('/settings/restaurant', async (_req, res) => {
  try {
    const db = getMySqlDb();
    const row = await db
      .prepare(
        `SELECT id, name, currency, locale, tax_bps, service_charge_bps, ntn, phone, address
         FROM restaurants WHERE id = 'rest-1'`
      )
      .get() as
      | {
          id: string;
          name: string;
          currency: string;
          locale: string;
          tax_bps: number;
          service_charge_bps: number;
          ntn: string | null;
          phone: string | null;
          address: string | null;
        }
      | undefined;

    res.json({
      id: row?.id ?? 'rest-1',
      name: row?.name ?? 'Ember & Saffron Kitchen',
      currency: row?.currency ?? 'PKR',
      locale: row?.locale ?? 'en-PK',
      taxPercent: Math.round((row?.tax_bps ?? 1600) / 100),
      serviceChargePercent: Math.round((row?.service_charge_bps ?? 500) / 100),
      ntn: row?.ntn ?? '',
      phone: row?.phone ?? '',
      address: row?.address ?? '',
    });
  } catch (error) {
    console.error('Load settings error:', error);
    res.status(500).json({ error: 'Unable to load restaurant settings.' });
  }
});

financeRouter.patch(
  '/settings/restaurant',
  requireRoles('OWNER', 'ADMIN'),
  async (req, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid restaurant settings.',
      });
      return;
    }

    const actor = req.authUser!;
    const { name, taxPercent, serviceChargePercent, ntn, phone, address } = parsed.data;

    try {
      await withMySqlTransaction(async (tx) => {
        await tx.prepare(
          `UPDATE restaurants
           SET name = ?, tax_bps = ?, service_charge_bps = ?, ntn = ?, phone = ?, address = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = 'rest-1'`
        ).run(
          name,
          taxPercent * 100,
          serviceChargePercent * 100,
          ntn || null,
          phone || null,
          address || null
        );
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'UPDATE_RESTAURANT_SETTINGS',
        entityType: 'Restaurant',
        entityId: 'rest-1',
        details: `Updated restaurant settings: "${name}", GST ${taxPercent}%, Service ${serviceChargePercent}%`,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Update settings error:', error);
      res.status(500).json({ error: 'Unable to save restaurant settings.' });
    }
  }
);
