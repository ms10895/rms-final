import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChefHat,
  CreditCard,
  LayoutGrid,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatPKR } from '../../lib/currency';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { SummaryReportData } from '../modules/ReportsView';
import { Button, Card, KpiCard, StatusTag } from '../ui/Primitives';

type DateRangeKey = 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'MONTH' | 'CUSTOM';

const RANGE_OPTIONS: { key: DateRangeKey; label: string }[] = [
  { key: 'TODAY', label: 'Today' },
  { key: 'YESTERDAY', label: 'Yesterday' },
  { key: '7D', label: 'Last 7 Days' },
  { key: '30D', label: 'Last 30 Days' },
  { key: 'MONTH', label: 'This Month' },
  { key: 'CUSTOM', label: 'Custom Range' },
];

const ORANGE_PALETTE = ['#FF6B00', '#FF8C32', '#1C1C1C', '#737373'];

export const OwnerDashboard: React.FC = () => {
  const {
    tables,
    orders,
    kitchenTickets,
    payments,
    apiFetch,
    setActiveRoute,
    pushToast,
  } = useRmsStore();

  const [dateRange, setDateRange] = useState<DateRangeKey>('7D');
  const [customFrom, setCustomFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState<SummaryReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  const loadSummary = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams({ range: dateRange });
        if (dateRange === 'CUSTOM' && customFrom && customTo) {
          qs.set('from', customFrom);
          qs.set('to', customTo);
        }
        const res = await apiFetch(`/api/reports/summary?${qs.toString()}`);
        if (res.status === 403) {
          setForbidden(true);
          setSummary(null);
          return;
        }
        if (!res.ok) {
          throw new Error('Failed to load analytics');
        }
        setForbidden(false);
        setSummary((await res.json()) as SummaryReportData);
      } catch {
        if (!silent) {
          pushToast({
            title: 'Analytics Unavailable',
            description: 'Could not load live revenue metrics from the database.',
            variant: 'error',
          });
        }
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, customFrom, customTo, dateRange, pushToast]
  );

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary, orders.length, payments.length, kitchenTickets.length]);

  const activeTablesCount = tables.filter(
    (t) => t.status === 'OCCUPIED' || t.status === 'BILLING'
  ).length;
  const pendingKdsCount = kitchenTickets.filter(
    (k) => k.status === 'NEW' || k.status === 'ACCEPTED' || k.status === 'PREPARING'
  ).length;

  const activeRangeLabel =
    RANGE_OPTIONS.find((item) => item.key === dateRange)?.label ?? dateRange;

  if (forbidden) {
    return (
      <Card className="p-8 text-center space-y-3">
        <h2 className="text-lg font-bold font-display">Executive Analytics Restricted</h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Owner, Administrator, or Floor Manager permissions are required to view financial analytics.
        </p>
      </Card>
    );
  }

  const kpis = summary?.kpis;
  const dailySeries = summary?.dailySeries ?? [];
  const paymentBreakdown = summary?.paymentBreakdown ?? [];
  const orderChannels = summary?.orderChannels ?? [];
  const categoryPerformance = summary?.categoryPerformance ?? [];
  const topProducts = summary?.topProducts ?? [];
  const leastProducts = summary?.leastProducts ?? [];
  const topStaff = summary?.topStaff ?? [];
  const lowStockAlerts = summary?.lowStockAlerts ?? [];

  const grossMarginPct =
    kpis && kpis.grossSalesRs > 0
      ? Math.round((kpis.grossProfitRs / kpis.grossSalesRs) * 100)
      : 0;
  const netMarginPct =
    kpis && kpis.grossSalesRs > 0
      ? Math.round((kpis.netProfitRs / kpis.grossSalesRs) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Header Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Live MySQL Telemetry ·{' '}
            {summary ? `${summary.bounds.startDate} to ${summary.bounds.endDate}` : 'Syncing...'}
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void loadSummary(false)}
            disabled={loading}
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-200/70 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
            {RANGE_OPTIONS.map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setDateRange(key)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors',
                  dateRange === key
                    ? 'bg-[#FF6B00] text-white'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {dateRange === 'CUSTOM' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-9 px-2.5 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
              />
              <span className="text-xs text-neutral-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-9 px-2.5 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          )}
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <KpiCard
          accent
          title="Today's Sales"
          value={kpis ? formatPKR(kpis.todaySalesRs) : '—'}
          subtitle="Live shift gross"
          icon={<TrendingUp className="w-5 h-5" />}
        />
        <KpiCard
          title={`Revenue (${activeRangeLabel})`}
          value={kpis ? formatPKR(kpis.grossSalesRs) : '—'}
          subtitle={kpis ? `${kpis.orderCount} active/paid orders` : 'Loading...'}
          icon={<Wallet className="w-5 h-5" />}
        />
        <KpiCard
          title={`Gross Profit (${grossMarginPct}%)`}
          value={kpis ? formatPKR(kpis.grossProfitRs) : '—'}
          subtitle={kpis ? `Est. COGS ${formatPKR(kpis.estimatedCogsRs)}` : 'After food cost'}
          icon={<CreditCard className="w-5 h-5" />}
        />
        <KpiCard
          title={`Net Profit (${netMarginPct}%)`}
          value={kpis ? formatPKR(kpis.netProfitRs) : '—'}
          subtitle={kpis ? `Avg order ${formatPKR(kpis.avgOrderValueRs)}` : 'After expenses'}
          icon={<ShoppingBag className="w-5 h-5" />}
        />
        <KpiCard
          title="Live Floor & Kitchen"
          value={`${activeTablesCount}/${tables.length} Tables`}
          subtitle={`${pendingKdsCount} KDS active · ${lowStockAlerts.length} low stock`}
          icon={<LayoutGrid className="w-5 h-5" />}
        />
      </div>

      {/* Revenue vs Expense Chart + Payment Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <Card className="xl:col-span-8 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white">
                Revenue & Expense Performance (PKR)
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                7-day sales revenue against recorded operating expenses
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FF6B00]" />
                Revenue
              </span>
              <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-neutral-400 dark:bg-neutral-600" />
                Expenses
              </span>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailySeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="emberRevenueGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#FF6B00" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#FF6B00" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(115,115,115,0.18)" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: '#737373' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#737373' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  formatter={(value: unknown) => [formatPKR(Number(value)), '']}
                  contentStyle={{
                    backgroundColor: '#111111',
                    borderColor: '#262626',
                    borderRadius: '12px',
                    color: '#FFFFFF',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="revenueRs"
                  name="Revenue"
                  stroke="#FF6B00"
                  strokeWidth={2.5}
                  fill="url(#emberRevenueGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="expensesRs"
                  name="Expenses"
                  stroke="#737373"
                  strokeWidth={1.8}
                  fill="transparent"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Sales by Payment Method & Order Type */}
        <Card className="xl:col-span-4 p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white">
              Payment Methods
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Share of settled collections
            </p>
          </div>

          {paymentBreakdown.length > 0 ? (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentBreakdown}
                    dataKey="valueRs"
                    nameKey="name"
                    innerRadius={48}
                    outerRadius={72}
                    paddingAngle={3}
                  >
                    {paymentBreakdown.map((pm, idx) => (
                      <Cell key={pm.method} fill={ORANGE_PALETTE[idx % ORANGE_PALETTE.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: unknown) => [formatPKR(Number(value)), '']}
                    contentStyle={{
                      backgroundColor: '#111111',
                      borderColor: '#262626',
                      borderRadius: '12px',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-44 flex items-center justify-center text-xs text-neutral-500">
              No settled payments in this date range
            </div>
          )}

          <div className="space-y-2">
            {paymentBreakdown.map((pm, idx) => (
              <div key={pm.method} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: ORANGE_PALETTE[idx % ORANGE_PALETTE.length] }}
                  />
                  {pm.name}
                </span>
                <span className="font-mono-tabular font-semibold text-[#0A0A0A] dark:text-white">
                  {pm.share}% · {formatPKR(pm.valueRs)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              Order Channels
            </p>
            {orderChannels.length > 0 ? (
              orderChannels.map((ot) => (
                <div key={ot.type} className="flex items-center justify-between text-xs">
                  <span>
                    {ot.type} ({ot.orders})
                  </span>
                  <span className="font-mono-tabular font-semibold">
                    {formatPKR(ot.revenueRs)}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-xs text-neutral-500">No channel orders recorded.</p>
            )}
          </div>
        </Card>
      </div>

      {/* Category Performance + Best/Least Selling Products */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white">
              Category Performance
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Live sales contribution by menu category
            </p>
          </div>

          {categoryPerformance.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={categoryPerformance}
                  layout="vertical"
                  margin={{ top: 0, right: 16, left: 20, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(115,115,115,0.15)"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#737373' }}
                    tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="category"
                    width={120}
                    tick={{ fontSize: 11, fill: '#737373' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value: unknown) => [formatPKR(Number(value)), 'Sales']}
                    contentStyle={{
                      backgroundColor: '#111111',
                      borderColor: '#262626',
                      borderRadius: '12px',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="salesRs" fill="#FF6B00" radius={[0, 6, 6, 0]} barSize={20} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-xs text-neutral-500">
              No category sales in selected range
            </div>
          )}
        </Card>

        <Card className="lg:col-span-6 p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white">
              Best-Selling & Slow-Moving Dishes
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Volume & revenue velocity from live order items
            </p>
          </div>

          <div className="space-y-2">
            {topProducts.length > 0 ? (
              topProducts.map((p) => (
                <div
                  key={p.name}
                  className="flex items-center justify-between py-2 border-b border-neutral-100 dark:border-neutral-800/80 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0A0A0A] dark:text-white truncate">
                      {p.name}
                    </p>
                    <p className="text-[11px] text-neutral-500">{p.qty} portions sold</p>
                  </div>
                  <span className="font-mono-tabular font-bold text-[#FF6B00] shrink-0">
                    {formatPKR(p.revenueRs)}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-xs text-neutral-500">No dish sales recorded in this range.</p>
            )}
          </div>

          <div className="pt-2">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 mb-2">
              Least-Selling Items (Watchlist)
            </p>
            {leastProducts.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {leastProducts.map((lp) => (
                  <div
                    key={lp.name}
                    className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] text-xs"
                  >
                    <p className="font-semibold text-[#0A0A0A] dark:text-white truncate">
                      {lp.name}
                    </p>
                    <p className="text-[11px] text-neutral-500 mt-1 font-mono-tabular">
                      {lp.qty} sold · {formatPKR(lp.revenueRs)}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-neutral-500">No slow-moving dish data yet.</p>
            )}
          </div>
        </Card>
      </div>

      {/* Bottom Operational Feeds: Top Staff, Recent Transactions, Low Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-4 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#FF6B00]" />
              <span>Top Staff</span>
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setActiveRoute('employees')}>
              View All
            </Button>
          </div>
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
            {topStaff.length > 0 ? (
              topStaff.map((st) => (
                <div key={st.name} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-[#0A0A0A] dark:text-white">{st.name}</p>
                    <p className="text-[11px] text-neutral-500">
                      {st.ordersCount} orders · Avg {formatPKR(st.avgTicketRs)}
                    </p>
                  </div>
                  <span className="font-mono-tabular font-bold text-[#0A0A0A] dark:text-white">
                    {formatPKR(st.salesRs)}
                  </span>
                </div>
              ))
            ) : (
              <p className="py-4 text-xs text-neutral-500">No staff sales in selected range.</p>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-4 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#FF6B00]" />
              <span>Recent Transactions</span>
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setActiveRoute('pos')}>
              Open POS
            </Button>
          </div>
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
            {payments.slice(0, 4).map((p) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold font-mono-tabular text-[#0A0A0A] dark:text-white">
                    {p.invoiceNumber}
                  </p>
                  <p className="text-[11px] text-neutral-500">
                    {p.tableNumber} · {p.method} · {p.timestamp}
                  </p>
                </div>
                <span
                  className={cn(
                    'font-mono-tabular font-bold',
                    p.isRefund
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  )}
                >
                  {p.isRefund ? `-${formatPKR(p.amountRs)}` : formatPKR(p.amountRs)}
                </span>
              </div>
            ))}
            {payments.length === 0 && (
              <p className="py-4 text-xs text-neutral-500">No settled payments yet.</p>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-4 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold font-display text-[#0A0A0A] dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#FF6B00]" />
              <span>Low Inventory Alerts</span>
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setActiveRoute('inventory')}>
              Restock
            </Button>
          </div>
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
            {lowStockAlerts.length > 0 ? (
              lowStockAlerts.map((item) => (
                <div
                  key={item.id}
                  className="py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0A0A0A] dark:text-white truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-neutral-500 truncate">{item.supplier}</p>
                  </div>
                  <StatusTag tone="amber" label={`${item.remaining} left`} />
                </div>
              ))
            ) : (
              <p className="py-4 text-xs text-neutral-500">
                All stock levels are healthy above reorder thresholds.
              </p>
            )}
          </div>

          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs">
            <span className="text-neutral-500 flex items-center gap-1.5">
              <ChefHat className="w-3.5 h-3.5 text-[#FF6B00]" />
              Kitchen Avg Prep Time
            </span>
            <span className="font-mono-tabular font-bold text-[#0A0A0A] dark:text-white">
              {kpis ? `${kpis.avgKitchenPrepMins} mins` : '—'}
            </span>
          </div>
        </Card>
      </div>
    </div>
  );
};
