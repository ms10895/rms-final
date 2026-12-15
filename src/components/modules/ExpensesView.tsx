import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  Plus,
  Receipt,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatPKR } from '../../lib/currency';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import { Button, Card, EmptyState, KpiCard, ModalDialog, StatusTag } from '../ui/Primitives';

interface ExpenseEntry {
  id: string;
  category: string;
  title: string;
  amountRs: number;
  expenseDate: string;
  recordedBy: string;
  createdAt: string;
}

interface ExpensesResponse {
  categories: string[];
  totalRs: number;
  categoryTotals: { category: string; totalRs: number }[];
  expenses: ExpenseEntry[];
}

export const ExpensesView: React.FC = () => {
  const { apiFetch, pushToast } = useRmsStore();
  const [data, setData] = useState<ExpensesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [category, setCategory] = useState('Utilities & Gas');
  const [title, setTitle] = useState('');
  const [amountRs, setAmountRs] = useState('');
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  const loadExpenses = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/expenses');
      if (res.ok) {
        const json = (await res.json()) as ExpensesResponse;
        setData(json);
        if (json.categories.length > 0 && !json.categories.includes(category)) {
          setCategory(json.categories[0]);
        }
      }
    } catch {
      pushToast({
        title: 'Load Failed',
        description: 'Unable to fetch operating expenses.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadExpenses();
  }, []);

  const filteredExpenses = useMemo(() => {
    const list = data?.expenses ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((e) => {
      const catOk = categoryFilter === 'ALL' || e.category === categoryFilter;
      const qOk =
        !q ||
        e.title.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.recordedBy.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [data, categoryFilter, search]);

  const filteredTotalRs = useMemo(
    () => filteredExpenses.reduce((s, e) => s + e.amountRs, 0),
    [filteredExpenses]
  );

  const topCategory = useMemo(() => {
    const sorted = [...(data?.categoryTotals ?? [])].sort((a, b) => b.totalRs - a.totalRs);
    return sorted[0];
  }, [data]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(amountRs);
    if (!title.trim() || !numericAmt || numericAmt <= 0 || saving) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category,
          title: title.trim(),
          amountRs: numericAmt,
          expenseDate,
        }),
      });
      const resJson = await res.json();
      if (!res.ok) throw new Error(resJson.error || 'Unable to record expense.');
      pushToast({
        title: 'Expense Recorded',
        description: `${title.trim()} (${formatPKR(numericAmt)}) saved to MySQL.`,
        variant: 'success',
      });
      setModalOpen(false);
      setTitle('');
      setAmountRs('');
      await loadExpenses();
    } catch (error) {
      pushToast({
        title: 'Save Failed',
        description: error instanceof Error ? error.message : 'Unable to save expense.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async (entry: ExpenseEntry) => {
    try {
      const res = await apiFetch(`/api/expenses/${entry.id}`, { method: 'DELETE' });
      const resJson = await res.json();
      if (!res.ok) throw new Error(resJson.error || 'Unable to delete expense.');
      pushToast({
        title: 'Expense Removed',
        description: `Deleted "${entry.title}".`,
        variant: 'info',
      });
      await loadExpenses();
    } catch (error) {
      pushToast({
        title: 'Delete Failed',
        description: error instanceof Error ? error.message : 'Unable to remove expense.',
        variant: 'error',
      });
    }
  };

  const handleExportCsv = () => {
    if (!filteredExpenses.length) return;
    const rows = [
      ['Date', 'Category', 'Description', 'Amount (PKR)', 'Recorded By'],
      ...filteredExpenses.map((e) => [
        e.expenseDate,
        e.category,
        `"${e.title.replace(/"/g, '""')}"`,
        String(e.amountRs),
        `"${e.recordedBy.replace(/"/g, '""')}"`,
      ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `samz-rms-expenses-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard
          accent
          title="Total Recorded Expenses"
          value={formatPKR(data?.totalRs ?? 0)}
          subtitle={`${data?.expenses.length ?? 0} ledger entries`}
          icon={<Wallet className="w-5 h-5" />}
        />
        <KpiCard
          title="Filtered View Total"
          value={formatPKR(filteredTotalRs)}
          subtitle={`${filteredExpenses.length} matching entries`}
          icon={<Receipt className="w-5 h-5" />}
        />
        <KpiCard
          title="Highest Cost Category"
          value={topCategory ? formatPKR(topCategory.totalRs) : formatPKR(0)}
          subtitle={topCategory?.category ?? 'No expenses recorded'}
          icon={<Calendar className="w-5 h-5" />}
        />
      </div>

      {/* Filters & Toolbar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search expense, category, staff..."
              className="w-full h-10 pl-9 pr-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter expense category"
            className="h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
          >
            <option value="ALL">All Categories</option>
            {(data?.categories ?? []).map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={filteredExpenses.length === 0}
            onClick={handleExportCsv}
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </Button>
          <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
            <Plus className="w-4 h-4" />
            <span>Record Expense</span>
          </Button>
        </div>
      </Card>

      {/* Expenses Ledger Table */}
      <Card className="overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Loading MySQL expense ledger...
          </div>
        ) : filteredExpenses.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Receipt className="w-5 h-5" />}
              title="No expenses found"
              description="Record rent, utilities, fuel, or maintenance costs in PKR."
              action={
                <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
                  Record First Expense
                </Button>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500 dark:text-neutral-400">
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Category</th>
                  <th className="py-3 px-4 font-semibold">Description</th>
                  <th className="py-3 px-4 font-semibold">Recorded By</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount</th>
                  <th className="py-3 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {filteredExpenses.map((exp) => (
                  <tr
                    key={exp.id}
                    className="hover:bg-neutral-50 dark:hover:bg-[#161616]/70 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                      {exp.expenseDate}
                    </td>
                    <td className="py-3 px-4">
                      <StatusTag tone="orange" label={exp.category} />
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#0A0A0A] dark:text-white">
                      {exp.title}
                    </td>
                    <td className="py-3 px-4 text-neutral-500">{exp.recordedBy}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-bold text-[#0A0A0A] dark:text-white">
                      {formatPKR(exp.amountRs)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteExpense(exp)}
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer transition-colors"
                        title="Delete expense entry"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Add Expense Modal */}
      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Record Operating Expense"
        subtitle="Persisted directly to the MySQL expenses ledger in PKR"
      >
        <form onSubmit={(e) => void handleAddExpense(e)} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            >
              {(data?.categories ?? ['Utilities & Gas', 'Rent & Facility', 'Kitchen Fuel', 'Packaging & Supplies', 'Maintenance', 'Staff Welfare', 'Marketing', 'Other']).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
              Description / Vendor Note
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. LESCO Electricity Bill or Charcoal Refill"
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Amount (PKR)
              </label>
              <input
                type="number"
                required
                min={1}
                value={amountRs}
                onChange={(e) => setAmountRs(e.target.value)}
                placeholder="15000"
                className="w-full h-10 px-3 rounded-xl font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Expense Date
              </label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Expense'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
