import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Utensils,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { getTicketElapsedSeconds } from '../../lib/kitchenTiming';
import { useRmsStore } from '../../store/useRmsStore';
import type { KitchenStation, KitchenTicketStatus } from '../../types/rms';
import { Button, EmptyState, StatusTag, type SemanticTone } from '../ui/Primitives';

const STATIONS: ('ALL' | KitchenStation)[] = [
  'ALL',
  'General',
  'Grill',
  'Fryer',
  'Pizza',
  'Drinks',
  'Desserts',
];

const STATUS_TABS: ('ALL' | KitchenTicketStatus)[] = [
  'ALL',
  'NEW',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'SERVED',
];

const TICKET_STATUS_META: Record<
  KitchenTicketStatus,
  { label: string; tone: SemanticTone }
> = {
  NEW: { label: 'New', tone: 'orange' },
  ACCEPTED: { label: 'Accepted', tone: 'blue' },
  PREPARING: { label: 'Preparing', tone: 'amber' },
  READY: { label: 'Ready', tone: 'emerald' },
  SERVED: { label: 'Served', tone: 'neutral' },
};

export const KitchenDashboard: React.FC = () => {
  const {
    kitchenTickets,
    kitchenSyncedAtMs,
    advanceKitchenTicket,
    toggleKitchenItemReady,
    updateKitchenTicketPriority,
    fetchBootstrap,
  } = useRmsStore();

  const [stationFilter, setStationFilter] = useState<'ALL' | KitchenStation>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | KitchenTicketStatus>('ALL');
  const [fullscreenKds, setFullscreenKds] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    void fetchBootstrap();
    const timer = window.setInterval(() => {
      void fetchBootstrap();
    }, 12000);
    return () => window.clearInterval(timer);
  }, [fetchBootstrap]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleRefreshQueue = async () => {
    setRefreshing(true);
    await fetchBootstrap();
    setRefreshing(false);
  };

  const filteredTickets = useMemo(() => {
    return kitchenTickets.filter((kt) => {
      const stationOk =
        stationFilter === 'ALL' ||
        kt.station === stationFilter ||
        kt.items.some((it) => it.station === stationFilter);
      const statusOk =
        statusFilter === 'ALL' ? kt.status !== 'SERVED' : kt.status === statusFilter;
      return stationOk && statusOk;
    });
  }, [kitchenTickets, stationFilter, statusFilter]);

  const delayedCount = kitchenTickets.filter(
    (kt) =>
      Math.floor(getTicketElapsedSeconds(kt, nowMs, kitchenSyncedAtMs) / 60) >= 18 &&
      kt.status !== 'READY' &&
      kt.status !== 'SERVED'
  ).length;

  const avgPrepMins = useMemo(() => {
    if (kitchenTickets.length === 0) return 0;
    const sum = kitchenTickets.reduce(
      (acc, ticket) =>
        acc + Math.floor(getTicketElapsedSeconds(ticket, nowMs, kitchenSyncedAtMs) / 60),
      0
    );
    return Math.round(sum / kitchenTickets.length);
  }, [kitchenTickets, nowMs, kitchenSyncedAtMs]);

  return (
    <div
      className={cn(
        'space-y-5',
        fullscreenKds &&
          'fixed inset-0 z-50 bg-[#F8F8F8] dark:bg-[#0A0A0A] p-5 lg:p-7 overflow-y-auto'
      )}
    >
      {/* Top KDS Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 flex items-center gap-3">
            <ChefHat className="w-5 h-5 text-[#FF6B00]" />
            <div>
              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                Active Tickets
              </span>
              <span className="text-base font-bold font-mono-tabular text-[#0A0A0A] dark:text-white">
                {kitchenTickets.filter((k) => k.status !== 'SERVED').length}
              </span>
            </div>
          </div>

          <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 flex items-center gap-3">
            <Clock className="w-5 h-5 text-amber-500" />
            <div>
              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                Avg Ticket Time
              </span>
              <span className="text-base font-bold font-mono-tabular text-[#0A0A0A] dark:text-white">
                {avgPrepMins} mins
              </span>
            </div>
          </div>

          {delayedCount > 0 && (
            <StatusTag
              tone="red"
              label={`${delayedCount} Delayed (>18m)`}
              icon={<AlertTriangle className="w-3.5 h-3.5" />}
              className="py-2 px-3 text-xs"
            />
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => void handleRefreshQueue()}
            disabled={refreshing}
          >
            <RefreshCw className={cn('w-4 h-4', refreshing && 'animate-spin')} />
            <span>{refreshing ? 'Syncing...' : 'Sync Queue'}</span>
          </Button>

          <Button
            variant="outline"
            onClick={() => setFullscreenKds((f) => !f)}
          >
            {fullscreenKds ? (
              <>
                <Minimize2 className="w-4 h-4" />
                <span>Exit Fullscreen</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-4 h-4" />
                <span>Fullscreen KDS</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Station & Status Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {STATIONS.map((station) => (
            <button
              key={station}
              onClick={() => setStationFilter(station)}
              className={cn(
                'px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors',
                stationFilter === station
                  ? 'bg-[#0A0A0A] text-white border-[#FF6B00] dark:bg-white dark:text-[#0A0A0A]'
                  : 'bg-white dark:bg-[#111111] border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-[#FF6B00]/50'
              )}
            >
              {station === 'ALL' ? 'All Stations' : station}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-200/70 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          {STATUS_TABS.map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors',
                statusFilter === st
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              {st === 'ALL' ? 'Active Queue' : TICKET_STATUS_META[st].label}
            </button>
          ))}
        </div>
      </div>

      {/* Kitchen Ticket Cards Grid */}
      {filteredTickets.length === 0 ? (
        <EmptyState
          icon={<Utensils className="w-6 h-6" />}
          title="No kitchen tickets in this queue"
          description="Incoming orders from waiters will appear here automatically by station."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setStationFilter('ALL');
                setStatusFilter('ALL');
              }}
            >
              Show Active Queue
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredTickets.map((ticket) => {
            const elapsedMinutes = Math.floor(
              getTicketElapsedSeconds(ticket, nowMs, kitchenSyncedAtMs) / 60
            );
            const isDelayed =
              elapsedMinutes >= 18 &&
              ticket.status !== 'READY' &&
              ticket.status !== 'SERVED';
            const statusMeta = TICKET_STATUS_META[ticket.status];
            const visibleItems =
              stationFilter === 'ALL'
                ? ticket.items
                : ticket.items.filter((i) => i.station === stationFilter);

            return (
              <div
                key={ticket.id}
                className={cn(
                  'rounded-2xl bg-white dark:bg-[#111111] border flex flex-col justify-between overflow-hidden transition-all',
                  isDelayed
                    ? 'border-red-500/70 ring-1 ring-red-500/30'
                    : ticket.status === 'NEW'
                      ? 'border-[#FF6B00] glow-orange-border'
                      : 'border-neutral-200 dark:border-neutral-800'
                )}
              >
                {/* Ticket Header */}
                <div>
                  <div
                    className={cn(
                      'px-5 py-3.5 border-b flex items-center justify-between gap-2',
                      isDelayed
                        ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60'
                        : ticket.status === 'NEW'
                          ? 'bg-ember-gradient text-white border-transparent'
                          : 'bg-[#F8F8F8] dark:bg-[#161616] border-neutral-200 dark:border-neutral-800'
                    )}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-base font-extrabold font-mono-tabular">
                          {ticket.ticketNumber}
                        </span>
                        <span
                          className={cn(
                            'text-xs font-semibold',
                            ticket.status === 'NEW' && !isDelayed
                              ? 'text-white/80'
                              : 'text-neutral-500 dark:text-neutral-400'
                          )}
                        >
                          · {ticket.tableNumber}
                        </span>
                      </div>
                      <p
                        className={cn(
                          'text-[11px] mt-0.5',
                          ticket.status === 'NEW' && !isDelayed
                            ? 'text-white/75'
                            : 'text-neutral-500 dark:text-neutral-400'
                        )}
                      >
                        {ticket.orderNumber} · {ticket.waiterName}
                        {ticket.guestCount ? ` · ${ticket.guestCount} customers` : ''}
                        {ticket.customerName ? ` · ${ticket.customerName}` : ''} · {ticket.createdAt}
                      </p>
                    </div>

                    <div className="flex flex-col items-end gap-1">
                      {isDelayed ? (
                        <StatusTag
                          tone="red"
                          label={`DELAYED ${elapsedMinutes}m`}
                          icon={<AlertTriangle className="w-3 h-3" />}
                        />
                      ) : (
                        <StatusTag tone={statusMeta.tone} label={statusMeta.label} />
                      )}
                      {ticket.priority !== 'NORMAL' && (
                        <span
                          className={cn(
                            'text-[10px] font-bold tracking-wide inline-flex items-center gap-1',
                            ticket.status === 'NEW' && !isDelayed
                              ? 'text-[#FFE2CC]'
                              : 'text-[#FF6B00]'
                          )}
                        >
                          <Flame className="w-3 h-3" />
                          {ticket.priority} PRIORITY
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Ticket Line Items */}
                  <div className="p-4 divide-y divide-neutral-100 dark:divide-neutral-800/80">
                    {visibleItems.map((item) => (
                      <button
                        key={item.id}
                        onClick={() => toggleKitchenItemReady(ticket.id, item.id)}
                        className="w-full py-3 first:pt-0 last:pb-0 text-left flex items-start gap-3 cursor-pointer group"
                      >
                        <div
                          className={cn(
                            'mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors',
                            item.ready
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'border-neutral-300 dark:border-neutral-700 group-hover:border-[#FF6B00]'
                          )}
                        >
                          {item.ready && <Check className="w-3.5 h-3.5" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                'text-sm font-bold',
                                item.ready
                                  ? 'line-through text-neutral-400 dark:text-neutral-500'
                                  : 'text-[#0A0A0A] dark:text-white'
                              )}
                            >
                              {item.quantity}x {item.name}
                            </span>
                            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">
                              {item.station}
                            </span>
                          </div>
                          {item.variantName && (
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                              {item.variantName}
                            </p>
                          )}
                          {item.modifiers.length > 0 && (
                            <p className="text-xs text-[#FF6B00] font-medium mt-0.5">
                              + {item.modifiers.join(', ')}
                            </p>
                          )}
                          {item.notes && (
                            <p className="mt-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs font-medium">
                              Note: {item.notes}
                            </p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Ticket Footer Action Bar */}
                <div className="px-4 py-3 bg-[#F8F8F8] dark:bg-[#161616] border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono-tabular text-neutral-500 dark:text-neutral-400 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {elapsedMinutes}m elapsed
                    </span>
                    {ticket.status !== 'SERVED' && (
                      <button
                        type="button"
                        onClick={() =>
                          void updateKitchenTicketPriority(
                            ticket.id,
                            ticket.priority === 'NORMAL'
                              ? 'HIGH'
                              : ticket.priority === 'HIGH'
                                ? 'RUSH'
                                : 'NORMAL'
                          )
                        }
                        title="Cycle ticket priority"
                        className={cn(
                          'px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer border transition-colors',
                          ticket.priority === 'RUSH'
                            ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
                            : ticket.priority === 'HIGH'
                              ? 'border-[#FF6B00]/40 bg-[#FF6B00]/10 text-[#FF6B00]'
                              : 'border-neutral-300 dark:border-neutral-700 text-neutral-500 hover:border-[#FF6B00]'
                        )}
                      >
                        {ticket.priority}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {ticket.status === 'NEW' && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => advanceKitchenTicket(ticket.id, 'ACCEPTED')}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Accept</span>
                      </Button>
                    )}
                    {ticket.status === 'ACCEPTED' && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => advanceKitchenTicket(ticket.id, 'PREPARING')}
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Start Prep</span>
                      </Button>
                    )}
                    {(ticket.status === 'PREPARING' || ticket.status === 'ACCEPTED') && (
                      <Button
                        size="sm"
                        variant="dark"
                        onClick={() => advanceKitchenTicket(ticket.id, 'READY')}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Mark Ready</span>
                      </Button>
                    )}
                    {ticket.status === 'READY' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => advanceKitchenTicket(ticket.id, 'SERVED')}
                      >
                        <span>Mark Served</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
