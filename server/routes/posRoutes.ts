import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import {
  getEnvAdminPasscode,
  recordAuditLog,
  requireAuth,
  requireRoles,
  verifyPassword,
  verifyTimingSafeText,
} from '../auth.ts';
import { broadcastBranchEvent } from '../realtime.ts';
import { recalculateOrderInvoice } from './ordersRoutes.ts';

export const posRouter = Router();

const PAYMENT_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'DIGITAL_WALLET'] as const;

const discountSchema = z.object({
  discountPercent: z.number().int().min(0).max(50),
});

const paymentSchema = z.object({
  splits: z
    .array(
      z.object({
        method: z.enum(PAYMENT_METHODS),
        amountRs: z
          .number()
          .positive('Payment amount must be greater than zero')
          .max(50_000_000, 'Payment amount exceeds allowed limit'),
        reference: z.string().trim().max(100).optional(),
      })
    )
    .min(1, 'At least one payment tender is required'),
});

const voidRefundSchema = z.object({
  reason: z.string().trim().min(4, 'Enter a void/refund reason (min 4 characters)').max(200),
  refundMethod: z.enum(PAYMENT_METHODS).default('CASH'),
  managerEmail: z.string().trim().email().optional(),
  managerPassword: z.string().min(1).max(128).optional(),
});

const openCashSessionSchema = z.object({
  openingBalanceRs: z.number().min(0).max(10_000_000),
});

const cashPaidOutSchema = z.object({
  amountRs: z.number().positive('Amount must be positive').max(1_000_000),
  reason: z.string().trim().min(3, 'Enter a petty cash / payout reason').max(160),
});

const closeCashSessionSchema = z.object({
  actualClosingRs: z.number().min(0).max(50_000_000),
});

const toPaisa = (rupees: number) => Math.round(rupees * 100);
const fromPaisa = (paisa: number) => Math.round(paisa / 100);

function formatDisplayTime(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) {
    return value;
  }
  const parsedMs = Date.parse(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(parsedMs)) return value;
  return new Date(parsedMs).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Karachi',
  });
}

export async function loadPosSnapshot(branchId = 'br-gulberg') {
  const db = getMySqlDb();

  const paymentRows = await db
    .prepare(
      `SELECT p.id, inv.invoice_number, o.order_number,
              COALESCE(
                rt.table_number,
                CASE o.order_type WHEN 'TAKEAWAY' THEN 'Takeaway' WHEN 'DELIVERY' THEN 'Delivery' ELSE 'Counter' END
              ) AS table_number,
              p.amount_paisa, p.method, p.reference, p.is_refund, u.name AS cashier_name, p.created_at
       FROM payments p
       JOIN invoices inv ON inv.id = p.invoice_id
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN restaurant_tables rt ON rt.id = o.table_id
       JOIN users u ON u.id = p.cashier_id
       WHERE o.branch_id = ?
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 60`
    )
    .all(branchId) as {
      id: string;
      invoice_number: string;
      order_number: string;
      table_number: string;
      amount_paisa: number;
      method: string;
      reference: string | null;
      is_refund: number;
      cashier_name: string;
      created_at: string;
    }[];

  const payments = paymentRows.map((p) => ({
    id: p.id,
    invoiceNumber: p.invoice_number,
    orderNumber: p.order_number,
    tableNumber: p.table_number,
    amountRs: fromPaisa(p.amount_paisa),
    method: p.method,
    reference: p.reference ?? undefined,
    isRefund: Boolean(p.is_refund),
    cashierName: p.cashier_name,
    timestamp: formatDisplayTime(p.created_at),
  }));

  const cashRow = await db
    .prepare(
      `SELECT cs.id, cs.session_code, u.name AS cashier_name, cs.opened_at,
              cs.opening_balance_paisa, cs.cash_received_paisa,
              cs.cash_paid_out_paisa, cs.card_sales_paisa, cs.bank_transfer_paisa, cs.status
       FROM cash_sessions cs
       JOIN users u ON u.id = cs.cashier_id
       WHERE cs.branch_id = ? AND cs.status = 'OPEN'
       ORDER BY cs.opened_at DESC
       LIMIT 1`
    )
    .get(branchId) as
    | {
        id: string;
        session_code: string;
        cashier_name: string;
        opened_at: string;
        opening_balance_paisa: number;
        cash_received_paisa: number;
        cash_paid_out_paisa: number;
        card_sales_paisa: number;
        bank_transfer_paisa: number;
        status: string;
      }
    | undefined;

  const cashSession = cashRow
    ? {
        id: cashRow.id,
        sessionId: cashRow.session_code,
        cashierName: cashRow.cashier_name,
        openedAt: formatDisplayTime(cashRow.opened_at),
        openingBalanceRs: fromPaisa(cashRow.opening_balance_paisa),
        cashReceivedRs: fromPaisa(cashRow.cash_received_paisa),
        cashPaidOutRs: fromPaisa(cashRow.cash_paid_out_paisa),
        cardSalesRs: fromPaisa(cashRow.card_sales_paisa),
        bankTransferRs: fromPaisa(cashRow.bank_transfer_paisa),
        status: cashRow.status as 'OPEN' | 'CLOSED',
      }
    : null;

  return { payments, cashSession };
}

posRouter.use(requireAuth);

posRouter.get('/pos', async (req, res) => {
  try {
    res.json(await loadPosSnapshot(req.authUser?.branchId ?? 'br-gulberg'));
  } catch (error) {
    console.error('Load POS error:', error);
    res.status(500).json({ error: 'Unable to load POS session data.' });
  }
});

posRouter.patch(
  '/pos/orders/:id/discount',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const parsed = discountSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Discount must be between 0% and 50%.',
      });
      return;
    }

    const actor = req.authUser!;
    const discountPct = parsed.data.discountPercent;

    try {
      const info = await withMySqlTransaction(async (tx) => {
        const order = await tx
          .prepare(
            `SELECT id, order_number, status, table_id, paid_paisa
             FROM orders
             WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | {
              id: string;
              order_number: string;
              status: string;
              table_id: string | null;
              paid_paisa: number;
            }
          | undefined;

        if (!order) throw new Error('NOT_FOUND');
        if (order.status === 'PAID' || order.status === 'VOIDED') {
          throw new Error('LOCKED_STATUS');
        }

        await tx.prepare(
          `UPDATE orders SET discount_bps = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
        ).run(discountPct * 100, order.id);

        await recalculateOrderInvoice(tx, order.id);

        const inv = await tx
          .prepare(`SELECT grand_total_paisa FROM invoices WHERE order_id = ?`)
          .get(order.id) as { grand_total_paisa: number } | undefined;

        if (inv && order.paid_paisa > 0 && order.paid_paisa + 50 >= inv.grand_total_paisa) {
          await tx.prepare(
            `UPDATE orders SET status = 'PAID', updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
          ).run(order.id);
          if (order.table_id) {
            await tx.prepare(
              `UPDATE restaurant_tables
               SET status = 'PAID', guest_count = 0, active_order_id = NULL, seated_at = 'Paid just now', updated_at = CURRENT_TIMESTAMP(3)
               WHERE id = ? AND active_order_id = ?`
            ).run(order.table_id, order.id);
          }
        }

        return order;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'APPLY_ORDER_DISCOUNT',
        entityType: 'Order',
        entityId: info.id,
        details: `Applied ${discountPct}% discount on ${info.order_number}`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.json({ ok: true, discountPercent: discountPct });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (error instanceof Error && error.message === 'LOCKED_STATUS') {
        res.status(409).json({ error: 'Cannot modify discount on a settled or voided bill.' });
        return;
      }
      console.error('Apply discount error:', error);
      res.status(500).json({ error: 'Unable to apply discount.' });
    }
  }
);

posRouter.patch(
  '/pos/orders/:id/hold',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const actor = req.authUser!;

    try {
      const info = await withMySqlTransaction(async (tx) => {
        const order = await tx
          .prepare(
            `SELECT id, order_number, status
             FROM orders WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | { id: string; order_number: string; status: string }
          | undefined;

        if (!order) throw new Error('NOT_FOUND');
        if (order.status === 'PAID' || order.status === 'VOIDED') {
          throw new Error('LOCKED_STATUS');
        }

        const nextStatus = order.status === 'HELD' ? 'BILLING' : 'HELD';
        await tx.prepare(`UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(
          nextStatus,
          order.id
        );

        return { id: order.id, orderNumber: order.order_number, nextStatus };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: info.nextStatus === 'HELD' ? 'HOLD_ORDER_BILL' : 'RESUME_ORDER_BILL',
        entityType: 'Order',
        entityId: info.id,
        details: `${info.orderNumber} moved to ${info.nextStatus}`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.json({ ok: true, status: info.nextStatus });
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (error instanceof Error && error.message === 'LOCKED_STATUS') {
        res.status(409).json({ error: 'Settled or voided orders cannot be placed on hold.' });
        return;
      }
      console.error('Hold order error:', error);
      res.status(500).json({ error: 'Unable to update bill hold status.' });
    }
  }
);

posRouter.post(
  '/pos/orders/:id/payments',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const parsed = paymentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid payment breakdown.',
      });
      return;
    }

    const actor = req.authUser!;
    const { splits } = parsed.data;

    try {
      const summary = await withMySqlTransaction(async (tx) => {
        const order = await tx
          .prepare(
            `SELECT id, order_number, table_id, status, paid_paisa, tendered_paisa, change_paisa
             FROM orders WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | {
              id: string;
              order_number: string;
              table_id: string | null;
              status: string;
              paid_paisa: number;
              tendered_paisa: number;
              change_paisa: number;
            }
          | undefined;

        if (!order) throw new Error('ORDER_NOT_FOUND');
        if (order.status === 'VOIDED') throw new Error('ORDER_VOIDED');
        if (order.status === 'PAID') throw new Error('ORDER_ALREADY_PAID');
        if (order.status === 'HELD') throw new Error('ORDER_HELD');

        await recalculateOrderInvoice(tx, order.id);
        const invoice = await tx
          .prepare(`SELECT id, invoice_number, grand_total_paisa FROM invoices WHERE order_id = ?`)
          .get(order.id) as
          | { id: string; invoice_number: string; grand_total_paisa: number }
          | undefined;

        if (!invoice) throw new Error('INVOICE_MISSING');

        const remainingPaisa = Math.max(0, invoice.grand_total_paisa - order.paid_paisa);
        if (remainingPaisa <= 50) throw new Error('ORDER_ALREADY_PAID');

        const requestedSplits = splits.map((sp) => ({
          method: sp.method,
          amountPaisa: toPaisa(sp.amountRs),
          reference: sp.reference || null,
        }));
        const totalRequestedPaisa = requestedSplits.reduce((s, sp) => s + sp.amountPaisa, 0);

        if (totalRequestedPaisa <= 0) throw new Error('ZERO_PAYMENT');

        const changePaisa = Math.max(0, totalRequestedPaisa - remainingPaisa);
        const orderedSplits = [
          ...requestedSplits.filter((sp) => sp.method !== 'CASH'),
          ...requestedSplits.filter((sp) => sp.method === 'CASH'),
        ];

        const openCash = await tx
          .prepare(
            `SELECT id FROM cash_sessions WHERE branch_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1`
          )
          .get(actor.branchId) as { id: string } | undefined;

        const insertPayment = tx.prepare(
          `INSERT INTO payments (id, order_id, invoice_id, cash_session_id, cashier_id, amount_paisa, method, reference, is_refund)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
        );

        let leftToApply = remainingPaisa;
        let cashAdded = 0;
        let cardAdded = 0;
        let bankAdded = 0;
        let appliedTotal = 0;

        for (const sp of orderedSplits) {
          if (leftToApply <= 0) break;
          const appliedPaisa = Math.min(sp.amountPaisa, leftToApply);
          if (appliedPaisa <= 0) continue;

          await insertPayment.run(
            `pay-${crypto.randomUUID().slice(0, 8)}`,
            order.id,
            invoice.id,
            openCash?.id ?? null,
            actor.id,
            appliedPaisa,
            sp.method,
            sp.reference
          );

          appliedTotal += appliedPaisa;
          leftToApply -= appliedPaisa;

          if (sp.method === 'CASH') cashAdded += appliedPaisa;
          else if (sp.method === 'CARD') cardAdded += appliedPaisa;
          else bankAdded += appliedPaisa;
        }

        if (openCash) {
          await tx.prepare(
            `UPDATE cash_sessions
             SET cash_received_paisa = cash_received_paisa + ?,
                 card_sales_paisa = card_sales_paisa + ?,
                 bank_transfer_paisa = bank_transfer_paisa + ?
             WHERE id = ?`
          ).run(cashAdded, cardAdded, bankAdded, openCash.id);
        }

        const newPaidPaisa = order.paid_paisa + appliedTotal;
        const baseTenderedPaisa = order.tendered_paisa > 0 ? order.tendered_paisa : order.paid_paisa;
        const newTenderedPaisa = baseTenderedPaisa + totalRequestedPaisa;
        const newChangePaisa = (order.change_paisa || 0) + changePaisa;
        const fullyPaid = newPaidPaisa + 50 >= invoice.grand_total_paisa;
        const nextStatus = fullyPaid ? 'PAID' : 'BILLING';

        await tx.prepare(
          `UPDATE orders
           SET paid_paisa = ?, tendered_paisa = ?, change_paisa = ?, status = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(newPaidPaisa, newTenderedPaisa, newChangePaisa, nextStatus, order.id);

        if (order.table_id) {
          if (fullyPaid) {
            await tx.prepare(
              `UPDATE restaurant_tables
               SET status = 'PAID', guest_count = 0, active_order_id = NULL, seated_at = 'Paid just now', updated_at = CURRENT_TIMESTAMP(3)
               WHERE id = ? AND active_order_id = ?`
            ).run(order.table_id, order.id);
          } else {
            await tx.prepare(
              `UPDATE restaurant_tables
               SET status = 'BILLING', updated_at = CURRENT_TIMESTAMP(3)
               WHERE id = ? AND active_order_id = ?`
            ).run(order.table_id, order.id);
          }
        }

        return {
          orderId: order.id,
          orderNumber: order.order_number,
          invoiceNumber: invoice.invoice_number,
          appliedRs: fromPaisa(appliedTotal),
          tenderedRs: fromPaisa(totalRequestedPaisa),
          changeRs: fromPaisa(changePaisa),
          totalTenderedRs: fromPaisa(newTenderedPaisa),
          totalChangeRs: fromPaisa(newChangePaisa),
          fullyPaid,
          status: nextStatus,
        };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: summary.fullyPaid ? 'SETTLE_ORDER_PAYMENT' : 'RECORD_PARTIAL_PAYMENT',
        entityType: 'Order',
        entityId: summary.orderId,
        details:
          summary.changeRs > 0
            ? `${summary.orderNumber} (${summary.invoiceNumber}) tendered Rs. ${summary.tenderedRs}, applied Rs. ${summary.appliedRs}, change Rs. ${summary.changeRs} (${summary.status})`
            : `${summary.orderNumber} (${summary.invoiceNumber}) recorded Rs. ${summary.appliedRs} (${summary.status})`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.status(201).json(summary);
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'ORDER_NOT_FOUND') {
          res.status(404).json({ error: 'Order not found.' });
          return;
        }
        if (error.message === 'ORDER_VOIDED') {
          res.status(409).json({ error: 'Voided orders cannot accept payments.' });
          return;
        }
        if (error.message === 'ORDER_ALREADY_PAID') {
          res.status(409).json({ error: 'Order balance is already settled.' });
          return;
        }
        if (error.message === 'ORDER_HELD') {
          res.status(409).json({ error: 'Resume this held bill before recording payment.' });
          return;
        }
        if (error.message === 'ZERO_PAYMENT') {
          res.status(400).json({ error: 'Payment amount must be greater than zero.' });
          return;
        }
      }
      console.error('POS payment error:', error);
      res.status(500).json({ error: 'Unable to record payment.' });
    }
  }
);

posRouter.post(
  '/pos/orders/:id/void-or-refund',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const parsed = voidRefundSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid void/refund request.',
      });
      return;
    }

    const actor = req.authUser!;
    const { reason, refundMethod, managerEmail, managerPassword } = parsed.data;
    const db = getMySqlDb();

    let authorizerName = actor.name;
    const isManagerialRole =
      actor.role === 'OWNER' || actor.role === 'ADMIN' || actor.role === 'MANAGER';

    if (!isManagerialRole) {
      if (!managerEmail || !managerPassword) {
        res.status(403).json({
          error: 'Manager, Admin, or Owner authorization credentials are required to void or refund.',
        });
        return;
      }

      const mgr = await db
        .prepare(
          `SELECT u.id, u.name, u.password_hash, u.is_active, u.deleted_at, r.code AS role
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE lower(u.email) = ? AND u.branch_id = ?`
        )
        .get(managerEmail.toLowerCase(), actor.branchId) as
        | {
            id: string;
            name: string;
            password_hash: string;
            is_active: number;
            deleted_at: string | null;
            role: string;
          }
        | undefined;

      if (
        !mgr ||
        mgr.deleted_at ||
        !mgr.is_active ||
        (mgr.role !== 'OWNER' && mgr.role !== 'ADMIN' && mgr.role !== 'MANAGER')
      ) {
        res.status(403).json({ error: 'Authorizing account is not an active Manager/Admin/Owner.' });
        return;
      }

      const envPasscode = getEnvAdminPasscode();
      const isAdminOrOwner = mgr.role === 'OWNER' || mgr.role === 'ADMIN';
      const envOk =
        envPasscode !== null && isAdminOrOwner && verifyTimingSafeText(managerPassword, envPasscode);
      const pwOk = verifyPassword(managerPassword, mgr.password_hash);
      if (!envOk && !pwOk) {
        res.status(401).json({ error: 'Invalid manager authorization password.' });
        return;
      }
      authorizerName = `${mgr.name} (${mgr.role})`;
    }

    try {
      const summary = await withMySqlTransaction(async (tx) => {
        const order = await tx
          .prepare(
            `SELECT id, order_number, table_id, status, paid_paisa
             FROM orders WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | {
              id: string;
              order_number: string;
              table_id: string | null;
              status: string;
              paid_paisa: number;
            }
          | undefined;

        if (!order) throw new Error('ORDER_NOT_FOUND');
        if (order.status === 'VOIDED') throw new Error('ALREADY_VOIDED');

        const invoice = await tx
          .prepare(`SELECT id FROM invoices WHERE order_id = ?`)
          .get(order.id) as { id: string } | undefined;

        let refundedPaisa = 0;
        if (order.paid_paisa > 0 && invoice) {
          refundedPaisa = order.paid_paisa;
          const openCash = await tx
            .prepare(
              `SELECT id FROM cash_sessions WHERE branch_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1`
            )
            .get(actor.branchId) as { id: string } | undefined;

          await tx.prepare(
            `INSERT INTO payments (id, order_id, invoice_id, cash_session_id, cashier_id, amount_paisa, method, reference, is_refund)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
          ).run(
            `pay-${crypto.randomUUID().slice(0, 8)}`,
            order.id,
            invoice.id,
            openCash?.id ?? null,
            actor.id,
            refundedPaisa,
            refundMethod,
            `Refund: ${reason}`
          );

          if (openCash && refundMethod === 'CASH') {
            await tx.prepare(
              `UPDATE cash_sessions
               SET cash_paid_out_paisa = cash_paid_out_paisa + ?
               WHERE id = ?`
            ).run(refundedPaisa, openCash.id);
          }
        }

        await tx.prepare(
          `UPDATE orders SET status = 'VOIDED', paid_paisa = 0, tendered_paisa = 0, change_paisa = 0, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
        ).run(order.id);

        if (order.table_id) {
          await tx.prepare(
            `UPDATE restaurant_tables
             SET status = 'AVAILABLE', guest_count = 0, active_order_id = NULL, seated_at = NULL, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ? AND active_order_id = ?`
          ).run(order.table_id, order.id);
        }

        return {
          orderId: order.id,
          orderNumber: order.order_number,
          refundedRs: fromPaisa(refundedPaisa),
        };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: summary.refundedRs > 0 ? 'REFUND_AND_VOID_ORDER' : 'VOID_ORDER',
        entityType: 'Order',
        entityId: summary.orderId,
        details: `Voided ${summary.orderNumber}${summary.refundedRs > 0 ? ` (Refunded Rs. ${summary.refundedRs})` : ''} · Reason: ${reason} · Auth: ${authorizerName}`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.json({ ok: true, ...summary });
    } catch (error) {
      if (error instanceof Error && error.message === 'ORDER_NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (error instanceof Error && error.message === 'ALREADY_VOIDED') {
        res.status(409).json({ error: 'Order has already been voided.' });
        return;
      }
      console.error('Void/refund error:', error);
      res.status(500).json({ error: 'Unable to process void or refund.' });
    }
  }
);

posRouter.post(
  '/pos/cash-session/open',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const parsed = openCashSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid opening float amount.' });
      return;
    }

    const actor = req.authUser!;
    const openingPaisa = toPaisa(parsed.data.openingBalanceRs);

    try {
      const session = await withMySqlTransaction(async (tx) => {
        const existingOpen = await tx
          .prepare(`SELECT id FROM cash_sessions WHERE branch_id = ? AND status = 'OPEN' LIMIT 1`)
          .get(actor.branchId) as { id: string } | undefined;

        if (existingOpen) throw new Error('SESSION_ALREADY_OPEN');

        const d = new Date();
        const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        const suffix = crypto.randomUUID().slice(0, 4).toUpperCase();
        const sessionCode = `CSH-${ymd}-${suffix}`;
        const id = `csh-${crypto.randomUUID().slice(0, 8)}`;

        await tx.prepare(
          `INSERT INTO cash_sessions (id, branch_id, cashier_id, session_code, opening_balance_paisa, status)
           VALUES (?, ?, ?, ?, ?, 'OPEN')`
        ).run(id, actor.branchId, actor.id, sessionCode, openingPaisa);

        return { id, sessionCode };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'OPEN_CASH_SESSION',
        entityType: 'CashSession',
        entityId: session.id,
        details: `Opened shift drawer ${session.sessionCode} with float Rs. ${parsed.data.openingBalanceRs}`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.status(201).json(session);
    } catch (error) {
      if (error instanceof Error && error.message === 'SESSION_ALREADY_OPEN') {
        res.status(409).json({ error: 'A shift cash drawer is already open.' });
        return;
      }
      console.error('Open cash session error:', error);
      res.status(500).json({ error: 'Unable to open shift cash drawer.' });
    }
  }
);

posRouter.post(
  '/pos/cash-session/paid-out',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const parsed = cashPaidOutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid cash paid-out details.',
      });
      return;
    }

    const actor = req.authUser!;
    const payoutPaisa = toPaisa(parsed.data.amountRs);

    try {
      const session = await withMySqlTransaction(async (tx) => {
        const open = await tx
          .prepare(
            `SELECT id, session_code FROM cash_sessions WHERE branch_id = ? AND status = 'OPEN' LIMIT 1`
          )
          .get(actor.branchId) as { id: string; session_code: string } | undefined;

        if (!open) throw new Error('NO_OPEN_SESSION');

        await tx.prepare(
          `UPDATE cash_sessions
           SET cash_paid_out_paisa = cash_paid_out_paisa + ?
           WHERE id = ?`
        ).run(payoutPaisa, open.id);

        return open;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'CASH_DRAWER_PAID_OUT',
        entityType: 'CashSession',
        entityId: session.id,
        details: `${session.session_code}: Cash paid out Rs. ${parsed.data.amountRs} (${parsed.data.reason})`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'NO_OPEN_SESSION') {
        res.status(409).json({ error: 'No open cash drawer session found.' });
        return;
      }
      console.error('Cash paid out error:', error);
      res.status(500).json({ error: 'Unable to record cash payout.' });
    }
  }
);

posRouter.post(
  '/pos/cash-session/close',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'),
  async (req, res) => {
    const parsed = closeCashSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter actual counted closing cash.' });
      return;
    }

    const actor = req.authUser!;
    const actualPaisa = toPaisa(parsed.data.actualClosingRs);

    try {
      const summary = await withMySqlTransaction(async (tx) => {
        const open = await tx
          .prepare(
            `SELECT id, session_code, opening_balance_paisa, cash_received_paisa, cash_paid_out_paisa
             FROM cash_sessions WHERE branch_id = ? AND status = 'OPEN' LIMIT 1`
          )
          .get(actor.branchId) as
          | {
              id: string;
              session_code: string;
              opening_balance_paisa: number;
              cash_received_paisa: number;
              cash_paid_out_paisa: number;
            }
          | undefined;

        if (!open) throw new Error('NO_OPEN_SESSION');

        const expectedPaisa =
          open.opening_balance_paisa + open.cash_received_paisa - open.cash_paid_out_paisa;
        const variancePaisa = actualPaisa - expectedPaisa;

        await tx.prepare(
          `UPDATE cash_sessions
           SET actual_closing_paisa = ?, status = 'CLOSED', closed_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(actualPaisa, open.id);

        return {
          id: open.id,
          sessionCode: open.session_code,
          expectedRs: fromPaisa(expectedPaisa),
          actualRs: fromPaisa(actualPaisa),
          varianceRs: fromPaisa(variancePaisa),
        };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'CLOSE_CASH_SESSION',
        entityType: 'CashSession',
        entityId: summary.id,
        details: `Closed ${summary.sessionCode}: Expected Rs. ${summary.expectedRs}, Counted Rs. ${summary.actualRs} (Variance Rs. ${summary.varianceRs})`,
      });

      broadcastBranchEvent(actor.branchId, 'pos');
      res.json(summary);
    } catch (error) {
      if (error instanceof Error && error.message === 'NO_OPEN_SESSION') {
        res.status(409).json({ error: 'No open shift cash drawer to close.' });
        return;
      }
      console.error('Close cash session error:', error);
      res.status(500).json({ error: 'Unable to close shift cash drawer.' });
    }
  }
);
