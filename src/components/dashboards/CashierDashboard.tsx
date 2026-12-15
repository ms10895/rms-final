import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CreditCard,
  FileDown,
  Landmark,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
  Unlock,
  Wallet,
} from 'lucide-react';
import { calculateBillBreakdown, formatPKR } from '../../lib/currency';
import { generateInvoicePdf, type InvoicePdfFormat } from '../../lib/invoicePdf';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { PaymentMethod } from '../../types/rms';
import { Button, Card, EmptyState, ModalDialog, StatusTag } from '../ui/Primitives';

const PAYMENT_METHODS: {
  id: PaymentMethod;
  label: string;
  icon: React.ReactNode;
}[] = [
  { id: 'CASH', label: 'Cash', icon: <Banknote className="w-4 h-4" /> },
  { id: 'CARD', label: 'Debit / Credit Card', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'BANK_TRANSFER', label: 'Bank Transfer', icon: <Landmark className="w-4 h-4" /> },
  { id: 'DIGITAL_WALLET', label: 'JazzCash / Easypaisa', icon: <Smartphone className="w-4 h-4" /> },
];

export const CashierDashboard: React.FC = () => {
  const {
    authUser,
    restaurantConfig,
    orders,
    payments,
    cashSession,
    posActiveOrderId,
    setPosActiveOrder,
    applyOrderDiscount,
    holdOrResumeOrder,
    recordPosPayment,
    voidOrRefundOrder,
    openCashSession,
    recordCashPaidOut,
    closeCashSession,
    fetchBootstrap,
    pushToast,
  } = useRmsStore();

  useEffect(() => {
    void fetchBootstrap();
  }, [fetchBootstrap]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'HELD' | 'PAID' | 'VOIDED'>('ACTIVE');
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('CASH');
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>('');
  const [paymentRef, setPaymentRef] = useState('');
  const [splitLines, setSplitLines] = useState<
    { id: string; method: PaymentMethod; amountRs: number; reference?: string }[]
  >([]);
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [drawerModalOpen, setDrawerModalOpen] = useState(false);
  const [voidModalOpen, setVoidModalOpen] = useState(false);

  // Void / Refund state
  const [voidReason, setVoidReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('CASH');
  const [managerEmail, setManagerEmail] = useState('');
  const [managerPassword, setManagerPassword] = useState('');
  const [submittingVoid, setSubmittingVoid] = useState(false);

  // Cash Drawer state
  const [openingFloatInput, setOpeningFloatInput] = useState('25000');
  const [paidOutAmountInput, setPaidOutAmountInput] = useState('');
  const [paidOutReason, setPaidOutReason] = useState('');
  const [actualClosingCash, setActualClosingCash] = useState('');
  const [drawerBusy, setDrawerBusy] = useState(false);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = orders.filter((o) => {
      const statusOk =
        statusFilter === 'ACTIVE'
          ? o.status === 'OPEN' || o.status === 'BILLING'
          : o.status === statusFilter;
      const searchOk =
        !q ||
        o.orderNumber.toLowerCase().includes(q) ||
        (o.tableNumber ?? '').toLowerCase().includes(q) ||
        (o.invoiceNumber ?? '').toLowerCase().includes(q);
      return statusOk && searchOk;
    });
    if (statusFilter === 'ACTIVE') {
      return [...list].sort((a, b) => {
        if (a.status === b.status) return 0;
        return a.status === 'BILLING' ? -1 : 1;
      });
    }
    return list;
  }, [orders, statusFilter, search]);

  const activeOrder =
    orders.find((o) => o.id === posActiveOrderId) ?? filteredOrders[0] ?? orders[0];

  const breakdown = useMemo(() => {
    if (!activeOrder) return null;
    return calculateBillBreakdown(
      activeOrder.items,
      activeOrder.discountPercent,
      activeOrder.taxPercent,
      activeOrder.serviceChargePercent
    );
  }, [activeOrder]);

  const remainingBalanceRs = breakdown
    ? Math.max(0, breakdown.grandTotalRs - (activeOrder?.paidAmountRs ?? 0))
    : 0;

  const activeOrderPayments = useMemo(() => {
    if (!activeOrder) return [];
    return payments.filter(
      (p) =>
        (activeOrder.invoiceNumber && p.invoiceNumber === activeOrder.invoiceNumber) ||
        p.orderNumber === activeOrder.orderNumber
    );
  }, [payments, activeOrder]);

  const handleDownloadInvoicePdf = (format: InvoicePdfFormat = 'a4') => {
    if (!activeOrder || !breakdown) return;
    try {
      const { filename } = generateInvoicePdf({
        restaurantConfig,
        order: activeOrder,
        breakdown,
        orderPayments: activeOrderPayments,
        format,
      });
      pushToast({
        title: format === 'thermal' ? '80mm Receipt PDF Downloaded' : 'Invoice PDF Downloaded',
        description: `Saved ${filename}`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'PDF Generation Failed',
        description: (err as Error).message || 'Could not generate invoice PDF.',
        variant: 'error',
      });
    }
  };

  const splitSumRs = splitLines.reduce((acc, s) => acc + s.amountRs, 0);
  const effectivePayAmount =
    splitLines.length > 0
      ? splitSumRs
      : Number(paymentAmountInput || remainingBalanceRs);

  const previewChangeRs =
    remainingBalanceRs > 0 && effectivePayAmount > remainingBalanceRs
      ? Math.round(effectivePayAmount - remainingBalanceRs)
      : 0;

  const orderTenderedRs = activeOrder
    ? Math.max(activeOrder.paidAmountRs, activeOrder.tenderedAmountRs ?? activeOrder.paidAmountRs)
    : 0;
  const orderChangeRs = activeOrder
    ? activeOrder.changeAmountRs ??
      (breakdown ? Math.max(0, orderTenderedRs - breakdown.grandTotalRs) : 0)
    : 0;

  const handleAddSplitLine = () => {
    const amt = Math.round(Number(paymentAmountInput));
    if (!amt || amt <= 0) return;
    setSplitLines((prev) => [
      ...prev,
      {
        id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        method: selectedMethod,
        amountRs: amt,
        reference: paymentRef.trim() || undefined,
      },
    ]);
    setPaymentAmountInput('');
    setPaymentRef('');
  };

  const handleCompletePayment = async () => {
    if (!activeOrder || remainingBalanceRs <= 0 || submittingPayment) return;
    const enteredAmount = Math.round(Number(paymentAmountInput) || remainingBalanceRs);
    const splitsToSubmit =
      splitLines.length > 0
        ? splitLines.map((s) => ({
            method: s.method,
            amountRs: s.amountRs,
            reference: s.reference,
          }))
        : [
            {
              method: selectedMethod,
              amountRs: enteredAmount,
              reference: paymentRef.trim() || undefined,
            },
          ];

    setSubmittingPayment(true);
    const ok = await recordPosPayment({
      orderId: activeOrder.id,
      splits: splitsToSubmit,
    });
    setSubmittingPayment(false);
    if (ok) {
      setSplitLines([]);
      setPaymentAmountInput('');
      setPaymentRef('');
    }
  };

  const isManagerialRole =
    authUser?.role === 'OWNER' || authUser?.role === 'ADMIN' || authUser?.role === 'MANAGER';

  const handleConfirmVoidOrRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || voidReason.trim().length < 4 || submittingVoid) return;
    setSubmittingVoid(true);
    const ok = await voidOrRefundOrder({
      orderId: activeOrder.id,
      reason: voidReason.trim(),
      refundMethod,
      managerEmail: isManagerialRole ? undefined : managerEmail.trim(),
      managerPassword: isManagerialRole ? undefined : managerPassword,
    });
    setSubmittingVoid(false);
    if (ok) {
      setVoidModalOpen(false);
      setVoidReason('');
      setManagerPassword('');
    }
  };

  const expectedCashRs = cashSession
    ? cashSession.openingBalanceRs + cashSession.cashReceivedRs - cashSession.cashPaidOutRs
    : 0;
  const countedCashNumeric =
    actualClosingCash.trim() === '' ? expectedCashRs : Number(actualClosingCash) || 0;
  const cashDifferenceRs = countedCashNumeric - expectedCashRs;

  const handleOpenDrawerModal = () => {
    if (cashSession) {
      setActualClosingCash(String(expectedCashRs));
    }
    setDrawerModalOpen(true);
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (drawerBusy) return;
    setDrawerBusy(true);
    await openCashSession(Math.max(0, Number(openingFloatInput) || 0));
    setDrawerBusy(false);
  };

  const handleCashPaidOut = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(paidOutAmountInput);
    if (!amt || amt <= 0 || paidOutReason.trim().length < 3 || drawerBusy) return;
    setDrawerBusy(true);
    const ok = await recordCashPaidOut({ amountRs: amt, reason: paidOutReason.trim() });
    setDrawerBusy(false);
    if (ok) {
      setPaidOutAmountInput('');
      setPaidOutReason('');
    }
  };

  const handleCloseShift = async () => {
    if (!cashSession || drawerBusy) return;
    setDrawerBusy(true);
    const ok = await closeCashSession(Math.max(0, countedCashNumeric));
    setDrawerBusy(false);
    if (ok) {
      setDrawerModalOpen(false);
    }
  };

  const isOrderLocked = activeOrder?.status === 'PAID' || activeOrder?.status === 'VOIDED';

  return (
    <div className="space-y-6">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-200/70 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          {(['ACTIVE', 'HELD', 'PAID', 'VOIDED'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={cn(
                'px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap',
                statusFilter === tab
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              {tab === 'ACTIVE'
                ? 'Open & Billing'
                : tab === 'HELD'
                  ? 'Held Bills'
                  : tab === 'PAID'
                    ? 'Settled'
                    : 'Voided'}
            </button>
          ))}
        </div>

        <Button variant="outline" onClick={handleOpenDrawerModal}>
          <Wallet className="w-4 h-4 text-[#FF6B00]" />
          <span>
            {cashSession
              ? `Shift Cash Drawer · Expected ${formatPKR(expectedCashRs)}`
              : 'Shift Closed · Open Cash Drawer'}
          </span>
        </Button>
      </div>

      {/* Main Split: Orders Queue (4 cols) + Billing Terminal (8 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Orders Queue */}
        <Card className="xl:col-span-4 p-4 space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search table, ORD-#, INV-#..."
              className="w-full h-10 pl-9 pr-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
            />
          </div>

          <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
            {filteredOrders.length === 0 ? (
              <EmptyState
                icon={<Receipt className="w-5 h-5" />}
                title="No matching bills"
                description="No orders match this status or search filter."
              />
            ) : (
              filteredOrders.map((ord) => {
                const bill = calculateBillBreakdown(
                  ord.items,
                  ord.discountPercent,
                  ord.taxPercent,
                  ord.serviceChargePercent
                );
                const bal = Math.max(0, bill.grandTotalRs - ord.paidAmountRs);
                const selected = activeOrder?.id === ord.id;
                return (
                  <button
                    key={ord.id}
                    onClick={() => {
                      setPosActiveOrder(ord.id);
                      setSplitLines([]);
                      setPaymentAmountInput('');
                    }}
                    className={cn(
                      'w-full p-4 rounded-xl border text-left transition-all cursor-pointer',
                      selected
                        ? 'border-[#FF6B00] bg-[#FFF0E5]/50 dark:bg-[#FF6B00]/10'
                        : 'border-neutral-200 dark:border-neutral-800 hover:border-[#FF6B00]/40 bg-[#F8F8F8]/60 dark:bg-[#161616]'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold font-display text-[#0A0A0A] dark:text-white">
                        {ord.tableNumber ?? ord.orderType} · {ord.orderNumber}
                      </span>
                      <StatusTag
                        tone={
                          ord.status === 'PAID'
                            ? 'emerald'
                            : ord.status === 'VOIDED'
                              ? 'red'
                              : ord.status === 'BILLING'
                                ? 'amber'
                                : ord.status === 'HELD'
                                  ? 'neutral'
                                  : 'orange'
                        }
                        label={ord.status}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="truncate pr-2">
                        {ord.invoiceNumber}
                        {ord.customerName ? ` · ${ord.customerName}` : ''} · {ord.guestCount} cust.
                      </span>
                      <span className="font-mono-tabular font-bold text-[#0A0A0A] dark:text-white shrink-0">
                        {ord.status === 'VOIDED'
                          ? 'Voided'
                          : bal > 0
                            ? `Due ${formatPKR(bal)}`
                            : `Paid ${formatPKR(bill.grandTotalRs)}`}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>

        {/* Right Billing & Payment Terminal */}
        {activeOrder && breakdown ? (
          <div className="xl:col-span-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Invoice Breakdown */}
            <Card className="lg:col-span-7 p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-neutral-200 dark:border-neutral-800">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-mono-tabular text-[#FF6B00]">
                      {activeOrder.invoiceNumber}
                    </p>
                    <StatusTag
                      tone={
                        activeOrder.status === 'PAID'
                          ? 'emerald'
                          : activeOrder.status === 'VOIDED'
                            ? 'red'
                            : activeOrder.status === 'BILLING'
                              ? 'amber'
                              : activeOrder.status === 'HELD'
                                ? 'neutral'
                                : 'orange'
                      }
                      label={activeOrder.status}
                    />
                  </div>
                  <h2 className="text-xl font-extrabold font-display text-[#0A0A0A] dark:text-white mt-0.5">
                    {activeOrder.tableNumber ?? activeOrder.orderType} — {activeOrder.orderNumber}
                  </h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Waiter: {activeOrder.waiterName}
                    {activeOrder.customerName ? ` · Customer: ${activeOrder.customerName}` : ''} ·{' '}
                    {activeOrder.guestCount} {activeOrder.guestCount === 1 ? 'customer' : 'customers'} ·{' '}
                    {activeOrder.createdAt}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {!isOrderLocked && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void holdOrResumeOrder(activeOrder.id)}
                    >
                      {activeOrder.status === 'HELD' ? (
                        <>
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>Hold Bill</span>
                        </>
                      )}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setReceiptModalOpen(true)}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Invoice</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleDownloadInvoicePdf('a4')}
                    title="Download A4 Invoice PDF"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </Button>
                </div>
              </div>

              {/* Line Items Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                      <th className="py-2 pr-3">Item</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 pl-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80 text-xs">
                    {activeOrder.items.map((item) => {
                      const modSum = item.modifiers.reduce((s, m) => s + m.priceRs, 0);
                      const total = (item.unitPriceRs + modSum) * item.quantity;
                      return (
                        <tr key={item.id}>
                          <td className="py-2.5 pr-3">
                            <span className="font-semibold text-[#0A0A0A] dark:text-white">
                              {item.name}
                            </span>
                            {item.variantName && (
                              <span className="block text-[11px] text-neutral-500">
                                {item.variantName}
                              </span>
                            )}
                            {item.modifiers.length > 0 && (
                              <span className="block text-[11px] text-[#FF6B00]">
                                + {item.modifiers.map((m) => m.name).join(', ')}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular">
                            {item.quantity}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono-tabular font-semibold text-[#0A0A0A] dark:text-white">
                            {formatPKR(total)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Discount Selector */}
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                  Authorized Discount
                </span>
                <div className="flex items-center gap-1.5">
                  {[0, 5, 10, 15].map((pct) => (
                    <button
                      key={pct}
                      disabled={isOrderLocked}
                      onClick={() => void applyOrderDiscount(activeOrder.id, pct)}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-xs font-mono-tabular font-semibold border transition-colors',
                        isOrderLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                        activeOrder.discountPercent === pct
                          ? 'bg-[#FF6B00] text-white border-transparent'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300'
                      )}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Financial Summary */}
              <div className="p-4 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] space-y-2 text-xs">
                <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Subtotal</span>
                  <span className="font-mono-tabular">{formatPKR(breakdown.subtotalRs)}</span>
                </div>
                {breakdown.discountRs > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>Discount ({activeOrder.discountPercent}%)</span>
                    <span className="font-mono-tabular">-{formatPKR(breakdown.discountRs)}</span>
                  </div>
                )}
                <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>GST ({activeOrder.taxPercent}%)</span>
                  <span className="font-mono-tabular">{formatPKR(breakdown.taxRs)}</span>
                </div>
                <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Service Charge ({activeOrder.serviceChargePercent}%)</span>
                  <span className="font-mono-tabular">
                    {formatPKR(breakdown.serviceChargeRs)}
                  </span>
                </div>
                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-700 flex justify-between text-sm font-bold text-[#0A0A0A] dark:text-white">
                  <span>Grand Total</span>
                  <span className="font-mono-tabular">{formatPKR(breakdown.grandTotalRs)}</span>
                </div>
                {activeOrder.paidAmountRs > 0 && (
                  <>
                    {orderChangeRs > 0 ? (
                      <>
                        <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                          <span>Amount Tendered</span>
                          <span className="font-mono-tabular">
                            {formatPKR(orderTenderedRs)}
                          </span>
                        </div>
                        <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                          <span>Remaining / Change Returned</span>
                          <span className="font-mono-tabular">
                            {formatPKR(orderChangeRs)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                        <span>Paid So Far</span>
                        <span className="font-mono-tabular">
                          -{formatPKR(activeOrder.paidAmountRs)}
                        </span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex justify-between text-base font-extrabold text-[#FF6B00] pt-1">
                  <span>Balance Due</span>
                  <span className="font-mono-tabular">
                    {activeOrder.status === 'VOIDED' ? formatPKR(0) : formatPKR(remainingBalanceRs)}
                  </span>
                </div>
              </div>
            </Card>

            {/* Payment Processing Panel */}
            <Card className="lg:col-span-5 p-6 space-y-5">
              <div>
                <h3 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white">
                  Settle Payment
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Supports full, partial, and multi-method split payments
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map((pm) => {
                  const active = selectedMethod === pm.id;
                  return (
                    <button
                      key={pm.id}
                      onClick={() => setSelectedMethod(pm.id)}
                      className={cn(
                        'p-3 rounded-xl border text-left flex items-center gap-2 text-xs font-semibold cursor-pointer transition-colors',
                        active
                          ? 'border-[#FF6B00] bg-[#FFF0E5]/60 dark:bg-[#FF6B00]/15 text-[#FF6B00]'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                      )}
                    >
                      {pm.icon}
                      <span className="truncate">{pm.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Amount (PKR)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={0}
                      disabled={isOrderLocked || remainingBalanceRs <= 0}
                      value={paymentAmountInput}
                      onChange={(e) => setPaymentAmountInput(e.target.value)}
                      placeholder={String(remainingBalanceRs)}
                      className="flex-1 h-10 px-3 rounded-xl text-sm font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
                    />
                    <Button
                      variant="outline"
                      size="md"
                      disabled={isOrderLocked || remainingBalanceRs <= 0}
                      onClick={handleAddSplitLine}
                    >
                      <Plus className="w-4 h-4" />
                      <span>Split</span>
                    </Button>
                  </div>
                </div>

                {selectedMethod !== 'CASH' && (
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                      Transaction / Auth Reference
                    </label>
                    <input
                      type="text"
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="e.g. VISA-4419 or IBFT Ref"
                      className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
                    />
                  </div>
                )}
              </div>

              {/* Split Payment Lines */}
              {splitLines.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                    Split Tender Breakdown
                  </p>
                  {splitLines.map((sp) => (
                    <div
                      key={sp.id}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] text-xs"
                    >
                      <span>{sp.method}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular font-bold">
                          {formatPKR(sp.amountRs)}
                        </span>
                        <button
                          onClick={() =>
                            setSplitLines((prev) => prev.filter((x) => x.id !== sp.id))
                          }
                          className="text-neutral-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {previewChangeRs > 0 && !isOrderLocked && activeOrder.status !== 'HELD' && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1 text-xs">
                  <div className="flex justify-between text-neutral-600 dark:text-neutral-300">
                    <span>Amount Given</span>
                    <span className="font-mono-tabular font-semibold">
                      {formatPKR(effectivePayAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-300 font-bold text-sm">
                    <span>Remaining / Change to Return</span>
                    <span className="font-mono-tabular">{formatPKR(previewChangeRs)}</span>
                  </div>
                </div>
              )}

              <div className="space-y-2.5 pt-2">
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={
                    submittingPayment ||
                    isOrderLocked ||
                    activeOrder.status === 'HELD' ||
                    remainingBalanceRs <= 0 ||
                    effectivePayAmount <= 0
                  }
                  onClick={() => void handleCompletePayment()}
                >
                  <span>
                    {submittingPayment
                      ? 'Processing Payment...'
                      : activeOrder.status === 'VOIDED'
                        ? 'Order Voided'
                        : activeOrder.status === 'HELD'
                          ? 'Resume Bill to Pay'
                          : remainingBalanceRs <= 0
                            ? 'Order Settled'
                            : `Complete Payment · ${formatPKR(effectivePayAmount)}`}
                  </span>
                </Button>

                {activeOrder.status !== 'VOIDED' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                    onClick={() => setVoidModalOpen(true)}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>
                      {activeOrder.paidAmountRs > 0
                        ? 'Void & Refund (Manager Auth)'
                        : 'Void Order (Manager Auth)'}
                    </span>
                  </Button>
                )}
              </div>

              {/* Recent Payments Mini Ledger */}
              <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                  Recent Shift Transactions
                </p>
                {payments.length === 0 ? (
                  <p className="text-xs text-neutral-400 py-2">No transactions recorded yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {payments.slice(0, 6).map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between text-xs py-1 gap-2"
                      >
                        <span className="text-neutral-600 dark:text-neutral-300 truncate">
                          {p.tableNumber} · {p.method}
                          {p.isRefund ? ' (Refund)' : ''}
                        </span>
                        <span
                          className={cn(
                            'font-mono-tabular font-semibold shrink-0',
                            p.isRefund
                              ? 'text-red-500'
                              : 'text-[#0A0A0A] dark:text-white'
                          )}
                        >
                          {p.isRefund ? `-${formatPKR(p.amountRs)}` : formatPKR(p.amountRs)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>
        ) : null}
      </div>

      {/* Thermal & A4 Receipt Preview Modal */}
      <ModalDialog
        open={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        title="Invoice & Thermal Receipt Preview"
        subtitle="Formatted for 80mm thermal printer or A4 PDF export"
      >
        {activeOrder && breakdown && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl bg-white text-[#0A0A0A] border border-neutral-200 font-mono-tabular text-xs space-y-3">
              <div className="text-center border-b border-dashed border-neutral-300 pb-3">
                <p className="text-sm font-bold">{restaurantConfig.name}</p>
                {restaurantConfig.address && <p>{restaurantConfig.address}</p>}
                <p>
                  {restaurantConfig.phone ?? ''}
                  {restaurantConfig.ntn ? ` · ${restaurantConfig.ntn}` : ''}
                </p>
              </div>
              <div className="flex justify-between">
                <span>Inv: {activeOrder.invoiceNumber}</span>
                <span>Table: {activeOrder.tableNumber ?? activeOrder.orderType}</span>
              </div>
              <div className="flex justify-between gap-2 text-[11px] text-neutral-600">
                <span>Customer: {activeOrder.customerName || 'Walk-in Guest'}</span>
                <span>Customers: {activeOrder.guestCount}</span>
              </div>
              <div className="border-y border-dashed border-neutral-300 py-2 space-y-1.5">
                {activeOrder.items.map((it) => {
                  const modSum = it.modifiers.reduce((s, m) => s + m.priceRs, 0);
                  const lineTotal = (it.unitPriceRs + modSum) * it.quantity;
                  return (
                    <div key={it.id} className="space-y-0.5">
                      <div className="flex justify-between">
                        <span>
                          {it.quantity}x {it.name}
                          {it.variantName ? ` (${it.variantName})` : ''}
                        </span>
                        <span>{formatPKR(lineTotal)}</span>
                      </div>
                      {it.modifiers.length > 0 && (
                        <p className="text-[10px] text-neutral-500 pl-3">
                          + {it.modifiers.map((m) => m.name).join(', ')}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatPKR(breakdown.subtotalRs)}</span>
                </div>
                {breakdown.discountRs > 0 && (
                  <div className="flex justify-between">
                    <span>Discount ({activeOrder.discountPercent}%)</span>
                    <span>-{formatPKR(breakdown.discountRs)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>GST ({activeOrder.taxPercent}%)</span>
                  <span>{formatPKR(breakdown.taxRs)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Service ({activeOrder.serviceChargePercent}%)</span>
                  <span>{formatPKR(breakdown.serviceChargeRs)}</span>
                </div>
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-neutral-300">
                  <span>GRAND TOTAL</span>
                  <span>{formatPKR(breakdown.grandTotalRs)}</span>
                </div>
                {activeOrder.paidAmountRs > 0 && (
                  <>
                    {orderChangeRs > 0 ? (
                      <>
                        <div className="flex justify-between pt-1">
                          <span>Amount Tendered</span>
                          <span>{formatPKR(orderTenderedRs)}</span>
                        </div>
                        <div className="flex justify-between font-bold text-emerald-700">
                          <span>Remaining / Change</span>
                          <span>{formatPKR(orderChangeRs)}</span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between pt-1">
                        <span>Paid</span>
                        <span>{formatPKR(activeOrder.paidAmountRs)}</span>
                      </div>
                    )}
                    {remainingBalanceRs > 0 && (
                      <div className="flex justify-between text-red-600 font-semibold">
                        <span>Balance Due</span>
                        <span>{formatPKR(remainingBalanceRs)}</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="outline" onClick={() => setReceiptModalOpen(false)}>
                Close
              </Button>
              <Button
                variant="outline"
                onClick={() => handleDownloadInvoicePdf('thermal')}
              >
                <FileDown className="w-4 h-4" />
                <span>80mm PDF</span>
              </Button>
              <Button
                variant="primary"
                onClick={() => handleDownloadInvoicePdf('a4')}
              >
                <FileDown className="w-4 h-4" />
                <span>Download A4 PDF</span>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  window.print();
                }}
              >
                <Printer className="w-4 h-4" />
                <span>Print</span>
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Cash Drawer Shift Closing / Opening Modal */}
      <ModalDialog
        open={drawerModalOpen}
        onClose={() => setDrawerModalOpen(false)}
        title="Cashier Shift Cash Management"
        subtitle={
          cashSession
            ? `${cashSession.sessionId} · Opened ${cashSession.openedAt} by ${cashSession.cashierName}`
            : 'No open cash drawer session on this shift'
        }
      >
        {cashSession ? (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-neutral-500">Opening Float</span>
                <p className="text-base font-bold font-mono-tabular mt-1">
                  {formatPKR(cashSession.openingBalanceRs)}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-neutral-500">Cash Received</span>
                <p className="text-base font-bold font-mono-tabular text-emerald-600 mt-1">
                  +{formatPKR(cashSession.cashReceivedRs)}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-neutral-500">Cash Paid Out</span>
                <p className="text-base font-bold font-mono-tabular text-red-500 mt-1">
                  -{formatPKR(cashSession.cashPaidOutRs)}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15">
                <span className="text-[#C84E00] dark:text-[#FF8C32]">Expected Cash</span>
                <p className="text-base font-bold font-mono-tabular text-[#FF6B00] mt-1">
                  {formatPKR(expectedCashRs)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500">Card Sales</span>
                <p className="text-sm font-bold font-mono-tabular mt-0.5">
                  {formatPKR(cashSession.cardSalesRs)}
                </p>
              </div>
              <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500">Bank / Wallet</span>
                <p className="text-sm font-bold font-mono-tabular mt-0.5">
                  {formatPKR(cashSession.bankTransferRs)}
                </p>
              </div>
            </div>

            {/* Record Cash Paid Out */}
            <form
              onSubmit={(e) => void handleCashPaidOut(e)}
              className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2.5"
            >
              <p className="font-semibold text-[#0A0A0A] dark:text-white">
                Record Petty Cash / Drawer Payout
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min={1}
                  value={paidOutAmountInput}
                  onChange={(e) => setPaidOutAmountInput(e.target.value)}
                  placeholder="Amount (PKR)"
                  className="h-9 px-3 rounded-lg bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
                />
                <input
                  type="text"
                  value={paidOutReason}
                  onChange={(e) => setPaidOutReason(e.target.value)}
                  placeholder="Reason (e.g. Ice / Courier)"
                  className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={
                    drawerBusy ||
                    !(Number(paidOutAmountInput) > 0) ||
                    paidOutReason.trim().length < 3
                  }
                >
                  Record Payout
                </Button>
              </div>
            </form>

            {/* Close Shift Reconciliation */}
            <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <label className="font-semibold text-neutral-600 dark:text-neutral-300">
                Actual Counted Closing Cash (PKR)
              </label>
              <input
                type="number"
                min={0}
                value={actualClosingCash}
                onChange={(e) => setActualClosingCash(e.target.value)}
                className="w-full h-10 px-3 rounded-xl font-mono-tabular text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
              <div className="flex items-center justify-between pt-1">
                <p className="font-mono-tabular">
                  Variance:{' '}
                  <span
                    className={
                      cashDifferenceRs === 0
                        ? 'text-emerald-600 font-bold'
                        : 'text-[#FF6B00] font-bold'
                    }
                  >
                    {formatPKR(cashDifferenceRs)}
                  </span>
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={drawerBusy}
                  onClick={() => void handleCloseShift()}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{drawerBusy ? 'Closing...' : 'Close Shift Drawer'}</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleOpenShift(e)} className="space-y-4 text-xs">
            <p className="text-neutral-500 dark:text-neutral-400">
              Count the starting cash float in the register drawer to start a new POS shift.
            </p>
            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                Opening Float Balance (PKR)
              </label>
              <input
                type="number"
                min={0}
                required
                value={openingFloatInput}
                onChange={(e) => setOpeningFloatInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl font-mono-tabular text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={() => setDrawerModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" disabled={drawerBusy}>
                <Unlock className="w-3.5 h-3.5" />
                <span>{drawerBusy ? 'Opening...' : 'Open Shift Drawer'}</span>
              </Button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Void / Refund Authorization Modal */}
      <ModalDialog
        open={voidModalOpen}
        onClose={() => setVoidModalOpen(false)}
        title="Manager Void / Refund Authorization"
        subtitle={
          isManagerialRole
            ? 'Server-enforced and audit-logged under your managerial role'
            : 'Requires an active Manager, Admin, or Owner password to authorize'
        }
      >
        <form onSubmit={(e) => void handleConfirmVoidOrRefund(e)} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
              Void / Refund Reason
            </label>
            <input
              type="text"
              required
              minLength={4}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. Guest cancelled dish / billing error..."
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          {activeOrder && activeOrder.paidAmountRs > 0 && (
            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Refund Method ({formatPKR(activeOrder.paidAmountRs)} paid)
              </label>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isManagerialRole && (
            <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-2.5">
              <p className="font-semibold text-amber-800 dark:text-amber-300">
                Managerial Override Credentials
              </p>
              <input
                type="email"
                required
                value={managerEmail}
                onChange={(e) => setManagerEmail(e.target.value)}
                placeholder="Manager / Owner email (e.g. zainab@emberplate.pk)"
                className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
              />
              <input
                type="password"
                required
                value={managerPassword}
                onChange={(e) => setManagerPassword(e.target.value)}
                placeholder="Manager / Owner password"
                className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setVoidModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={submittingVoid || voidReason.trim().length < 4}
            >
              {submittingVoid ? 'Authorizing...' : 'Confirm Void / Refund'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
