import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, RefreshCw, Search } from 'lucide-react';
import { useRmsStore } from '../../store/useRmsStore';
import type { AuditLogEntry } from '../../types/rms';
import { Button, Card, StatusTag } from '../ui/Primitives';

export const AuditLogsView: React.FC = () => {
  const { apiFetch, pushToast } = useRmsStore();
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/audit-logs');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Unable to load audit logs');
      }
      const data = (await res.json()) as { logs: AuditLogEntry[] };
      setLogs(data.logs);
    } catch (error) {
      pushToast({
        title: 'Audit Load Error',
        description: error instanceof Error ? error.message : 'Unable to fetch audit trail.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, pushToast]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.actor_name.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.entity_type.toLowerCase().includes(q) ||
        (l.details ?? '').toLowerCase().includes(q)
    );
  }, [logs, search]);

  const getTone = (action: string): 'emerald' | 'orange' | 'red' | 'neutral' => {
    if (action.includes('LOGIN') || action.includes('CLAIM') || action.includes('CREATE')) {
      return 'emerald';
    }
    if (action.includes('RESET') || action.includes('UPDATE')) return 'orange';
    if (action.includes('LOGOUT') || action.includes('DEACTIVATE')) return 'red';
    return 'neutral';
  };

  return (
    <div className="space-y-6">
      <Card className="p-6 bg-ember-gradient text-white border-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#FF8C32] font-semibold">
            <FileText className="w-4 h-4" />
            <span>Immutable Security & Transaction Ledger</span>
          </div>
          <h2 className="text-xl font-bold font-display">Security & Audit Logs</h2>
          <p className="text-xs text-white/75 max-w-2xl">
            Every authentication event, role reassignment, account provisioning, and database
            action is recorded server-side in MySQL.
          </p>
        </div>
        <Button
          variant="dark"
          onClick={() => void loadLogs()}
          className="whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Refresh Logs</span>
        </Button>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by actor, action, details..."
            className="w-full h-9 pl-9 pr-3 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
          />
        </div>
        <span className="text-xs text-neutral-500 font-mono-tabular whitespace-nowrap">
          Showing {filtered.length} entries
        </span>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                <th className="py-3 px-4 font-semibold">Timestamp (UTC)</th>
                <th className="py-3 px-4 font-semibold">Actor</th>
                <th className="py-3 px-4 font-semibold">Action</th>
                <th className="py-3 px-4 font-semibold">Entity</th>
                <th className="py-3 px-4 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-neutral-500">
                    Loading audit logs...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-neutral-500">
                    No matching audit records.
                  </td>
                </tr>
              ) : (
                filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-neutral-50/70 dark:hover:bg-[#161616]">
                    <td className="py-3 px-4 font-mono-tabular text-neutral-500 whitespace-nowrap">
                      {log.created_at}
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#0A0A0A] dark:text-white whitespace-nowrap">
                      {log.actor_name}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusTag tone={getTone(log.action)} label={log.action} />
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-neutral-500 whitespace-nowrap">
                      {log.entity_type} · {log.entity_id}
                    </td>
                    <td className="py-3 px-4 text-neutral-600 dark:text-neutral-300">
                      {log.details ?? '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
