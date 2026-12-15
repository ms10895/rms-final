import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  Printer,
  Receipt,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { formatPKR } from '../../lib/currency';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import { Button, Card, KpiCard, StatusTag } from '../ui/Primitives';

type RangeKey = 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'MONTH' | 'CUSTOM';

export interface SummaryReportData {
  bounds: { startDate: string; endDate: string; label: string };
  kpis: {
    todaySalesRs: number;
    grossSalesRs: number;
    netCollectedRs: number;
    subtotalRs: number;
    discountGivenRs: number;
    taxCollectedRs: number;
    serviceChargeRs: number;
    estimatedCogsRs: number;
    expensesTotalRs: number;
    grossProfitRs: number;
    netProfitRs: number;
    orderCount: number;
    paidOrderCount: number;
    voidedOrderCount: number;
    avgOrderValueRs: number;
    avgKitchenPrepMins: number;
  };
  dailySeries: { date: string; label: string; revenueRs: number; expensesRs: number; orders: number }[];
  paymentBreakdown: { method: string; name: string; valueRs: number; share: number }[];
  orderChannels: { type: string; orders: number; revenueRs: number }[];
  categoryPerformance: { category: string; salesRs: number }[];
  topProducts: { name: string; qty: number; revenueRs: number }[];
  leastProducts: { name: string; qty: number; revenueRs: number }[];
  topStaff: { name: string; ordersCount: number; salesRs: number; avgTicketRs: number }[];
  lowStockAlerts: { id: string; name: string; remaining: string; reorderAt: string; supplier: string }[];
}

export const ReportsView: React.FC = () => {
  const { apiFetch, cashSession, restaurantConfig, pushToast } = useRmsStore();
  const [range, setRange] = useState<RangeKey>('7D');
  const [customFrom, setCustomFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<SummaryReportData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReport = async (selectedRange: RangeKey, from?: string, to?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ range: selectedRange });
      if (selectedRange === 'CUSTOM' && from && to) {
        qs.set('from', from);
        qs.set('to', to);
      }
      const res = await apiFetch(`/api/reports/summary?${qs.toString()}`);
      if (res.ok) {
        setReport((await res.json()) as SummaryReportData);
      }
    } catch {
      pushToast({
        title: 'Report Load Failed',
        description: 'Unable to compile financial summary.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReport(range, customFrom, customTo);
  }, [range, customFrom, customTo]);

  const handleExportCsv = () => {
    if (!report) return;
    const k = report.kpis;
    const lines = [
      ['Samz RMS Financial & Tax Report', report.bounds.label],
      ['Restaurant', `"${restaurantConfig.name}"`, 'NTN', restaurantConfig.ntn ?? ''],
      ['Period Start', report.bounds.startDate, 'Period End', report.bounds.endDate],
      [],
      ['Metric', 'Amount / Value'],
      ['Menu Subtotal (PKR)', String(k.subtotalRs)],
      ['Discounts Granted (PKR)', String(k.discountGivenRs)],
      ['GST Collected (PKR)', String(k.taxCollectedRs)],
      ['Service Charge Collected (PKR)', String(k.serviceChargeRs)],
      ['Gross Sales Total (PKR)', String(k.grossSalesRs)],
      ['Net Cash/Card Collected (PKR)', String(k.netCollectedRs)],
      ['Estimated Food Cost (34%) (PKR)', String(k.estimatedCogsRs)],
      ['Operating Expenses (PKR)', String(k.expensesTotalRs)],
      ['Net Profit (PKR)', String(k.netProfitRs)],
      ['Orders Count', String(k.orderCount)],
      ['Voided Orders', String(k.voidedOrderCount)],
      [],
      ['Payment Method', 'Collected (PKR)', 'Share %'],
      ...report.paymentBreakdown.map((p) => [p.name, String(p.valueRs), `${p.share}%`]),
      [],
      ['Top Dishes', 'Qty Sold', 'Revenue (PKR)'],
      ...report.topProducts.map((tp) => [`"${tp.name}"`, String(tp.qty), String(tp.revenueRs)]),
    ];
    const csv = lines.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `samz-rms-financial-report-${range.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const k = report?.kpis;

  return (
    <div className="space-y-6">
      {/* Filter & Export Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#1C1C1C] overflow-x-auto">
            {(
              [
                ['TODAY', 'Today'],
                ['YESTERDAY', 'Yesterday'],
                ['7D', '7 Days'],
                ['30D', '30 Days'],
                ['MONTH', 'Month'],
                ['CUSTOM', 'Custom'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setRange(key)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap',
                  range === key
                    ? 'bg-[#FF6B00] text-white'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {range === 'CUSTOM' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-9 px-2.5 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
              <span className="text-xs text-neutral-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-9 px-2.5 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            <span>Print Z-Report</span>
          </Button>
          <Button variant="primary" size="sm" disabled={!report} onClick={handleExportCsv}>
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </Button>
        </div>
      </Card>

      {loading || !k ? (
        <Card className="p-8 text-center text-xs text-neutral-500">
          Compiling live financial & GST summary from MySQL...
        </Card>
      ) : (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              accent
              title="Gross Billed Sales"
              value={formatPKR(k.grossSalesRs)}
              subtitle={`${k.orderCount} active/paid orders`}
              icon={<TrendingUp className="w-5 h-5" />}
            />
            <KpiCard
              title="Net Collections"
              value={formatPKR(k.netCollectedRs)}
              subtitle={`${k.paidOrderCount} settled invoices`}
              icon={<Wallet className="w-5 h-5" />}
            />
            <KpiCard
              title="GST & Tax Liability"
              value={formatPKR(k.taxCollectedRs)}
              subtitle={`Service charges ${formatPKR(k.serviceChargeRs)}`}
              icon={<Receipt className="w-5 h-5" />}
            />
            <KpiCard
              title="Net Profit (After Expenses)"
              value={formatPKR(k.netProfitRs)}
              subtitle={`Expenses ${formatPKR(k.expensesTotalRs)}`}
              icon={<BarChart3 className="w-5 h-5" />}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Profit & Loss Statement */}
            <Card className="lg:col-span-6 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold font-display flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-[#FF6B00]" />
                    <span>Profit & Loss Statement (P&L)</span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {report.bounds.startDate} to {report.bounds.endDate}
                  </p>
                </div>
                <StatusTag tone="orange" label={report.bounds.label} />
              </div>

              <div className="space-y-2.5 text-xs pt-2">
                <div className="flex justify-between py-2 border-b border-neutral-100 dark:border-neutral-800">
                  <span className="text-neutral-600 dark:text-neutral-300">Gross Menu Subtotal</span>
                  <span className="font-mono-tabular font-semibold">{formatPKR(k.subtotalRs)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 text-amber-600 dark:text-amber-400">
                  <span>Authorized Discounts Granted</span>
                  <span className="font-mono-tabular">-{formatPKR(k.discountGivenRs)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-neutral-100 dark:border-neutral-800">
                  <span className="text-neutral-600 dark:text-neutral-300">
                    GST Collected ({restaurantConfig.taxPercent}%)
                  </span>
                  <span className="font-mono-tabular font-semibold">{formatPKR(k.taxCollectedRs)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-neutral-100 dark:border-neutral-800">
                  <span className="text-neutral-600 dark:text-neutral-300">
                    Service Charge ({restaurantConfig.serviceChargePercent}%)
                  </span>
                  <span className="font-mono-tabular font-semibold">
                    {formatPKR(k.serviceChargeRs)}
                  </span>
                </div>
                <div className="flex justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 text-red-500">
                  <span>Estimated Food Cost (COGS ~34%)</span>
                  <span className="font-mono-tabular">-{formatPKR(k.estimatedCogsRs)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 text-red-500">
                  <span>Operating Expenses Ledger</span>
                  <span className="font-mono-tabular">-{formatPKR(k.expensesTotalRs)}</span>
                </div>
                <div className="flex justify-between pt-2 text-sm font-extrabold">
                  <span>Net Operating Profit</span>
                  <span
                    className={cn(
                      'font-mono-tabular',
                      k.netProfitRs >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                    )}
                  >
                    {formatPKR(k.netProfitRs)}
                  </span>
                </div>
              </div>
            </Card>

            {/* Collections & Shift Z-Report */}
            <Card className="lg:col-span-6 p-6 space-y-5">
              <div>
                <h3 className="text-base font-bold font-display">
                  Tax, Tender Breakdown & Active Z-Report
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  NTN: {restaurantConfig.ntn || 'Not configured'} · {k.voidedOrderCount} voided bills
                </p>
              </div>

              <div className="space-y-2 text-xs">
                <p className="font-semibold text-neutral-500 dark:text-neutral-400">
                  Collections by Payment Method
                </p>
                {report.paymentBreakdown.map((pm) => (
                  <div
                    key={pm.method}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]"
                  >
                    <span className="font-medium">{pm.name}</span>
                    <span className="font-mono-tabular font-bold">
                      {pm.share}% · {formatPKR(pm.valueRs)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                <p className="font-semibold text-neutral-500 dark:text-neutral-400">
                  Current Cash Register Z-Report
                </p>
                {cashSession ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                      <span className="text-neutral-500">Session</span>
                      <p className="font-mono-tabular font-bold mt-0.5">{cashSession.sessionId}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15">
                      <span className="text-[#C84E00] dark:text-[#FF8C32]">Expected Drawer Cash</span>
                      <p className="font-mono-tabular font-bold text-[#FF6B00] mt-0.5">
                        {formatPKR(
                          cashSession.openingBalanceRs +
                            cashSession.cashReceivedRs -
                            cashSession.cashPaidOutRs
                        )}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-neutral-500">No open shift drawer right now.</p>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};
