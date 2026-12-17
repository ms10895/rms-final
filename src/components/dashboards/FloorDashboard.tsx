import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  BellRing,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  GitMerge,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Timer,
  UserCheck,
  Users,
  Utensils,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { calculateBillBreakdown, formatPKR } from '../../lib/currency';
import { computeTableKitchenTiming } from '../../lib/kitchenTiming';
import { canAssignTableWaiter } from '../../lib/permissions';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { DiningArea, RestaurantTable, TableStatus } from '../../types/rms';
import { Button, Card, EmptyState, ModalDialog, StatusTag, type SemanticTone } from '../ui/Primitives';

const STATUS_META: Record<
  TableStatus,
  { label: string; tone: SemanticTone; cardRing: string }
> = {
  AVAILABLE: {
    label: 'Available',
    tone: 'emerald',
    cardRing: 'hover:border-emerald-500/50',
  },
  OCCUPIED: {
    label: 'Occupied',
    tone: 'orange',
    cardRing: 'border-[#FF6B00]/40 hover:border-[#FF6B00]',
  },
  RESERVED: {
    label: 'Reserved',
    tone: 'blue',
    cardRing: 'hover:border-sky-500/50',
  },
  BILLING: {
    label: 'Billing',
    tone: 'amber',
    cardRing: 'border-amber-500/50 hover:border-amber-500',
  },
  PAID: {
    label: 'Paid',
    tone: 'emerald',
    cardRing: 'border-emerald-500/40 hover:border-emerald-500',
  },
  CLEANING: {
    label: 'Cleaning',
    tone: 'neutral',
    cardRing: 'hover:border-neutral-400',
  },
};

export const FloorDashboard: React.FC = () => {
  const {
    authUser,
    activeRole,
    restaurantConfig,
    tables,
    diningAreas,
    waiters,
    orders,
    menuItems,
    kitchenTickets,
    kitchenSyncedAtMs,
    selectedTableId,
    selectTable,
    updateTableStatus,
    assignTableWaiter,
    transferTable,
    mergeTables,
    createReservation,
    updateReservationStatus,
    openWaiterForTable,
    openPosForOrder,
    apiFetch,
    fetchBootstrap,
    pushToast,
  } = useRmsStore();

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    void fetchBootstrap();
    const timer = window.setInterval(() => {
      void fetchBootstrap();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [fetchBootstrap]);

  const [areaFilter, setAreaFilter] = useState<'ALL' | DiningArea>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TableStatus>('ALL');
  const [fullscreenFloor, setFullscreenFloor] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [fsInspectorOpen, setFsInspectorOpen] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [tvSlideIndex, setTvSlideIndex] = useState(0);
  const [tvDirection, setTvDirection] = useState<1 | -1>(1);
  const [tvPaused, setTvPaused] = useState(false);
  const [tvProgress, setTvProgress] = useState(0);
  const [alertIndex, setAlertIndex] = useState(0);
  const tvElapsedRef = useRef(0);

  // Reservation modal state
  const [resModalOpen, setResModalOpen] = useState(false);
  const [resTableId, setResTableId] = useState('');
  const [resGuestName, setResGuestName] = useState('');
  const [resGuestPhone, setResGuestPhone] = useState('+92 300 ');
  const [resPartySize, setResPartySize] = useState(4);
  const [resTime, setResTime] = useState('8:30 PM');
  const [resBusy, setResBusy] = useState(false);

  // Add Table modal state
  const [addTableOpen, setAddTableOpen] = useState(false);
  const [newTableNumber, setNewTableNumber] = useState('');
  const [newTableAreaId, setNewTableAreaId] = useState('');
  const [newTableAreaName, setNewTableAreaName] = useState('Main Dining');
  const [newTableCapacity, setNewTableCapacity] = useState(4);
  const [addingTable, setAddingTable] = useState(false);

  useEffect(() => {
    if (!fullscreenFloor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !fsInspectorOpen &&
        !transferModalOpen &&
        !mergeModalOpen &&
        !resModalOpen &&
        !addTableOpen
      ) {
        setFullscreenFloor(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    fullscreenFloor,
    fsInspectorOpen,
    transferModalOpen,
    mergeModalOpen,
    resModalOpen,
    addTableOpen,
  ]);

  const handleRefreshFloor = async () => {
    setRefreshing(true);
    await fetchBootstrap();
    setRefreshing(false);
  };

  const canAddTable =
    canAssignTableWaiter(authUser?.role) && canAssignTableWaiter(activeRole);
  const canAssignWaiter =
    canAssignTableWaiter(authUser?.role) && canAssignTableWaiter(activeRole);

  const filteredTables = useMemo(() => {
    return tables.filter((t) => {
      const areaOk = areaFilter === 'ALL' || t.area === areaFilter;
      const statusOk = statusFilter === 'ALL' || t.status === statusFilter;
      return areaOk && statusOk;
    });
  }, [tables, areaFilter, statusFilter]);

  const counts = useMemo(() => {
    return {
      total: tables.length,
      available: tables.filter((t) => t.status === 'AVAILABLE').length,
      occupied: tables.filter((t) => t.status === 'OCCUPIED').length,
      billing: tables.filter((t) => t.status === 'BILLING').length,
      paid: tables.filter((t) => t.status === 'PAID').length,
      reserved: tables.filter((t) => t.status === 'RESERVED').length,
      cleaning: tables.filter((t) => t.status === 'CLEANING').length,
    };
  }, [tables]);

  const selectedTable: RestaurantTable | undefined =
    tables.find((t) => t.id === selectedTableId) ?? tables[0];

  const findTableOrder = (table: RestaurantTable | undefined) => {
    if (!table) return undefined;
    if (table.activeOrderId) {
      const byId = orders.find((o) => o.id === table.activeOrderId);
      if (byId) return byId;
    }
    return orders.find(
      (o) => o.tableId === table.id && (o.status === 'OPEN' || o.status === 'BILLING')
    );
  };

  const selectedOrder = findTableOrder(selectedTable);

  const selectedKitchenTiming = useMemo(() => {
    if (!selectedTable) return null;
    return computeTableKitchenTiming(
      selectedTable,
      selectedOrder,
      kitchenTickets,
      menuItems,
      nowMs,
      kitchenSyncedAtMs
    );
  }, [selectedTable, selectedOrder, kitchenTickets, menuItems, nowMs, kitchenSyncedAtMs]);

  const selectedBill = selectedOrder
    ? calculateBillBreakdown(
        selectedOrder.items,
        selectedOrder.discountPercent,
        selectedOrder.taxPercent,
        selectedOrder.serviceChargePercent
      )
    : null;

  const availableTargets = tables.filter(
    (t) => t.status === 'AVAILABLE' && t.id !== selectedTable?.id
  );

  const mergeTargets = tables.filter(
    (t) =>
      t.id !== selectedTable?.id &&
      (t.status === 'AVAILABLE' || t.status === 'OCCUPIED')
  );

  const openReservationModal = () => {
    const defaultTbl =
      selectedTable?.status === 'AVAILABLE'
        ? selectedTable.id
        : availableTargets[0]?.id ?? tables[0]?.id ?? '';
    setResTableId(defaultTbl);
    setResGuestName('');
    setResGuestPhone('+92 300 ');
    setResPartySize(4);
    setResTime('8:30 PM');
    setResModalOpen(true);
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resTableId || !resGuestName.trim() || !resGuestPhone.trim()) return;
    setResBusy(true);
    const ok = await createReservation({
      tableId: resTableId,
      guestName: resGuestName.trim(),
      guestPhone: resGuestPhone.trim(),
      partySize: resPartySize,
      reservedTime: resTime.trim(),
    });
    setResBusy(false);
    if (ok) setResModalOpen(false);
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedAreaId = newTableAreaId || diningAreas[0]?.id || '';
    if (!newTableNumber.trim() || (!resolvedAreaId && !newTableAreaName.trim())) return;
    setAddingTable(true);
    try {
      const res = await apiFetch('/api/floor/tables', {
        method: 'POST',
        body: JSON.stringify({
          tableNumber: newTableNumber.trim().toUpperCase(),
          diningAreaId: resolvedAreaId || undefined,
          diningAreaName: resolvedAreaId ? undefined : newTableAreaName.trim() || 'Main Dining',
          capacity: newTableCapacity,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add table');
      pushToast({
        title: 'Table Added',
        description: `Table ${newTableNumber.trim().toUpperCase()} added to floor plan.`,
        variant: 'success',
      });
      setAddTableOpen(false);
      setNewTableNumber('');
      await fetchBootstrap();
    } catch (error) {
      pushToast({
        title: 'Add Table Failed',
        description: error instanceof Error ? error.message : 'Unable to add table.',
        variant: 'error',
      });
    } finally {
      setAddingTable(false);
    }
  };

  const delayedKitchenCount = useMemo(() => {
    return tables.filter((table) => {
      const order = findTableOrder(table);
      const timing = computeTableKitchenTiming(
        table,
        order,
        kitchenTickets,
        menuItems,
        nowMs,
        kitchenSyncedAtMs
      );
      return timing?.state === 'DELAYED';
    }).length;
  }, [tables, orders, kitchenTickets, menuItems, nowMs, kitchenSyncedAtMs]);

  const liveClockLabel = useMemo(() => {
    return new Date(nowMs).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  }, [nowMs]);

  const TV_SLIDE_DURATION_MS = 9000;

  const tvSlides = useMemo(() => {
    const areaOrder = diningAreas.map((a) => a.name);
    const extraAreas = Array.from(new Set(tables.map((t) => t.area))).filter(
      (a) => !areaOrder.includes(a)
    );
    const allAreaNames = [...areaOrder, ...extraAreas];
    const result: { id: string; areaName: string; title: string; tables: RestaurantTable[] }[] =
      [];
    const PAGE_SIZE = 8;

    for (const areaName of allAreaNames) {
      const areaTables = tables.filter((t) => t.area === areaName);
      if (areaTables.length === 0) continue;
      const totalChunks = Math.ceil(areaTables.length / PAGE_SIZE);
      for (let i = 0; i < totalChunks; i++) {
        const slice = areaTables.slice(i * PAGE_SIZE, (i + 1) * PAGE_SIZE);
        result.push({
          id: `${areaName}-${i}`,
          areaName,
          title: totalChunks > 1 ? `${areaName} (${i + 1}/${totalChunks})` : areaName,
          tables: slice,
        });
      }
    }
    return result;
  }, [diningAreas, tables]);

  const safeSlideIndex = tvSlides.length > 0 ? tvSlideIndex % tvSlides.length : 0;
  const currentTvSlide = tvSlides[safeSlideIndex];

  const tvEffectivePaused =
    tvPaused ||
    fsInspectorOpen ||
    transferModalOpen ||
    mergeModalOpen ||
    resModalOpen ||
    addTableOpen;

  useEffect(() => {
    if (!fullscreenFloor || tvEffectivePaused || tvSlides.length <= 1) return;
    const TICK_MS = 100;
    const id = window.setInterval(() => {
      tvElapsedRef.current += TICK_MS;
      if (tvElapsedRef.current >= TV_SLIDE_DURATION_MS) {
        tvElapsedRef.current = 0;
        setTvProgress(0);
        setTvDirection(1);
        setTvSlideIndex((prev) => (prev + 1) % tvSlides.length);
      } else {
        setTvProgress(tvElapsedRef.current / TV_SLIDE_DURATION_MS);
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [fullscreenFloor, tvEffectivePaused, tvSlides.length]);

  const goToTvSlide = (nextIdx: number, dir: 1 | -1 = 1) => {
    if (tvSlides.length === 0) return;
    const wrapped = (nextIdx + tvSlides.length) % tvSlides.length;
    tvElapsedRef.current = 0;
    setTvProgress(0);
    setTvDirection(dir);
    setTvSlideIndex(wrapped);
  };

  const occupancyPct = useMemo(() => {
    if (tables.length === 0) return 0;
    const activeCount = tables.filter(
      (t) => t.status === 'OCCUPIED' || t.status === 'BILLING'
    ).length;
    return Math.round((activeCount / tables.length) * 100);
  }, [tables]);

  const liveAlerts = useMemo(() => {
    const items: {
      id: string;
      tableId: string;
      tone: 'emerald' | 'amber' | 'red';
      tag: string;
      text: string;
    }[] = [];

    for (const table of tables) {
      const order = findTableOrder(table);
      const timing = computeTableKitchenTiming(
        table,
        order,
        kitchenTickets,
        menuItems,
        nowMs,
        kitchenSyncedAtMs
      );
      const bill = order
        ? calculateBillBreakdown(
            order.items,
            order.discountPercent,
            order.taxPercent,
            order.serviceChargePercent
          )
        : null;

      if (timing?.state === 'READY' || (timing && timing.readyTicketCount > 0)) {
        const readyTicket = timing.ticketTimings.find((tt) => tt.state === 'READY')?.ticket;
        items.push({
          id: `ready-${table.id}`,
          tableId: table.id,
          tone: 'emerald',
          tag: 'READY PICKUP',
          text: `${readyTicket ? `${readyTicket.ticketNumber} Ready` : 'Kitchen Ready'} · ${table.number}${table.assignedWaiter ? ` (${table.assignedWaiter})` : ''}`,
        });
      }

      if (table.status === 'BILLING') {
        items.push({
          id: `billing-${table.id}`,
          tableId: table.id,
          tone: 'amber',
          tag: 'BILL REQUESTED',
          text: `Bill Requested · ${table.number}${bill ? ` (${formatPKR(bill.grandTotalRs)})` : ''}${table.assignedWaiter ? ` · ${table.assignedWaiter}` : ''}`,
        });
      }

      if (timing?.state === 'DELAYED' || timing?.hasDelayedTicket) {
        items.push({
          id: `delay-${table.id}`,
          tableId: table.id,
          tone: 'red',
          tag: 'OVERDUE PREP',
          text: `Kitchen Overdue · ${table.number} (${timing.label})${table.assignedWaiter ? ` · ${table.assignedWaiter}` : ''}`,
        });
      }
    }

    return items;
  }, [tables, orders, kitchenTickets, menuItems, nowMs, kitchenSyncedAtMs]);

  useEffect(() => {
    if (!fullscreenFloor || liveAlerts.length <= 1) return;
    const id = window.setInterval(() => {
      setAlertIndex((prev) => (prev + 1) % liveAlerts.length);
    }, 4500);
    return () => window.clearInterval(id);
  }, [fullscreenFloor, liveAlerts.length]);

  const activeAlert =
    liveAlerts.length > 0 ? liveAlerts[alertIndex % liveAlerts.length] : undefined;

  const enterFullscreenFloor = () => {
    tvElapsedRef.current = 0;
    setTvProgress(0);
    setTvSlideIndex(0);
    setTvPaused(false);
    setFullscreenFloor(true);
  };

  return (
    <div
      className={cn(
        fullscreenFloor
          ? 'fixed inset-0 z-50 h-screen w-screen overflow-hidden flex flex-col bg-[#F8F8F8] dark:bg-[#0A0A0A] text-[#0A0A0A] dark:text-white'
          : 'space-y-6'
      )}
    >
      {fullscreenFloor ? (
        <>
          {/* Fullscreen TV Header */}
          <div className="shrink-0 px-6 py-3.5 bg-white/95 dark:bg-[#0E0E0E]/95 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-ember-gradient flex items-center justify-center text-white shadow-sm shrink-0">
                <Monitor className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-lg font-extrabold font-display tracking-tight truncate">
                    {restaurantConfig.name} · Live Floor Screen
                  </h1>
                  <StatusTag tone="emerald" label="LIVE" />
                  {delayedKitchenCount > 0 && (
                    <StatusTag
                      tone="red"
                      label={`${delayedKitchenCount} Overdue`}
                      icon={<Timer className="w-3 h-3" />}
                    />
                  )}
                </div>

                {/* Current Area Slide Indicator + Interactive Dots */}
                <div className="flex items-center gap-3 mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  <span className="font-semibold text-[#0A0A0A] dark:text-white">
                    {currentTvSlide ? currentTvSlide.title : 'All Dining Areas'}
                  </span>
                  {tvSlides.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        Slide {safeSlideIndex + 1} of {tvSlides.length}
                      </span>
                    </>
                  )}
                  {tvSlides.length > 1 && (
                    <div className="flex items-center gap-1.5 ml-1">
                      <button
                        type="button"
                        onClick={() => goToTvSlide(safeSlideIndex - 1, -1)}
                        aria-label="Previous area slide"
                        className="p-1 rounded-md hover:bg-neutral-100 dark:hover:bg-[#1C1C1C] text-neutral-500 hover:text-[#0A0A0A] dark:hover:text-white cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      {tvSlides.map((slide, idx) => {
                        const isActive = idx === safeSlideIndex;
                        return (
                          <button
                            key={slide.id}
                            type="button"
                            onClick={() =>
                              goToTvSlide(idx, idx >= safeSlideIndex ? 1 : -1)
                            }
                            aria-label={`Jump to ${slide.title}`}
                            title={slide.title}
                            className={cn(
                              'h-2 rounded-full transition-all duration-200 cursor-pointer',
                              isActive
                                ? 'w-6 bg-[#FF6B00]'
                                : 'w-2 bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-500'
                            )}
                          />
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => goToTvSlide(safeSlideIndex + 1, 1)}
                        aria-label="Next area slide"
                        className="p-1 rounded-md hover:bg-neutral-100 dark:hover:bg-[#1C1C1C] text-neutral-500 hover:text-[#0A0A0A] dark:hover:text-white cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <div className="px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-[#151515] border border-neutral-200 dark:border-neutral-800 text-xs font-semibold font-mono-tabular">
                {occupancyPct}% Occupied
              </div>

              {tvSlides.length > 1 && (
                <Button
                  variant={tvEffectivePaused ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => setTvPaused((p) => !p)}
                  className="h-9 px-3.5"
                >
                  {tvEffectivePaused ? (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>{fsInspectorOpen ? 'Paused (Inspecting)' : 'Resume'}</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </>
                  )}
                </Button>
              )}

              <div className="px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-[#151515] border border-neutral-200 dark:border-neutral-800 flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#FF6B00]" />
                <span className="text-sm font-bold font-mono-tabular">{liveClockLabel}</span>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleRefreshFloor()}
                disabled={refreshing}
                className="h-9"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')} />
                <span>{refreshing ? 'Syncing...' : 'Sync'}</span>
              </Button>

              <Button
                variant="dark"
                size="sm"
                onClick={() => {
                  setFsInspectorOpen(false);
                  setFullscreenFloor(false);
                }}
                className="h-9"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Exit Fullscreen</span>
              </Button>
            </div>
          </div>

          {/* Slide Countdown Progress Bar */}
          <div className="shrink-0 h-1 w-full bg-neutral-200 dark:bg-neutral-900 overflow-hidden">
            <div
              className={cn(
                'h-full origin-left transition-transform duration-100 ease-linear',
                tvEffectivePaused ? 'bg-amber-500/80' : 'bg-[#FF6B00]'
              )}
              style={{
                transform: `scaleX(${tvSlides.length <= 1 ? 1 : Math.max(0.02, tvProgress)})`,
              }}
            />
          </div>

          {/* Fit-to-Screen Carousel Viewport */}
          <div className="flex-1 min-h-0 p-3.5 lg:p-5 overflow-y-auto relative flex flex-col">
            {!currentTvSlide || tvSlides.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState
                  icon={<Utensils className="w-6 h-6" />}
                  title="No tables configured"
                  description="Exit fullscreen to add dining areas and tables."
                />
              </div>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={currentTvSlide.id}
                  initial={{ opacity: 0, x: tvDirection * 48 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: tvDirection * -48 }}
                  transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                  className={cn(
                    'flex-1 min-h-fit grid gap-3 lg:gap-4',
                    currentTvSlide.tables.length <= 2
                      ? 'grid-cols-1 sm:grid-cols-2 grid-rows-1'
                      : currentTvSlide.tables.length <= 4
                        ? 'grid-cols-2 lg:grid-cols-4 grid-rows-1'
                        : currentTvSlide.tables.length <= 6
                          ? 'grid-cols-2 lg:grid-cols-3 grid-rows-2'
                          : 'grid-cols-2 lg:grid-cols-4 grid-rows-2'
                  )}
                >
                  {currentTvSlide.tables.map((table) => {
                    const order = findTableOrder(table);
                    const bill = order
                      ? calculateBillBreakdown(
                          order.items,
                          order.discountPercent,
                          order.taxPercent,
                          order.serviceChargePercent
                        )
                      : null;
                    const kitchenTiming = computeTableKitchenTiming(
                      table,
                      order,
                      kitchenTickets,
                      menuItems,
                      nowMs,
                      kitchenSyncedAtMs
                    );
                    const meta = STATUS_META[table.status];
                    const isReady =
                      (table.status === 'OCCUPIED' || table.status === 'BILLING') &&
                      kitchenTiming?.state === 'READY';
                    const isDelayed =
                      (table.status === 'OCCUPIED' || table.status === 'BILLING') &&
                      (kitchenTiming?.state === 'DELAYED' || kitchenTiming?.hasDelayedTicket);
                    const isBilling = table.status === 'BILLING';

                    let kitchenFillRatio = 0;
                    if (
                      kitchenTiming?.state === 'DELAYED' ||
                      kitchenTiming?.state === 'READY' ||
                      kitchenTiming?.state === 'SERVED'
                    ) {
                      kitchenFillRatio = 1;
                    } else if (kitchenTiming?.state === 'COOKING') {
                      const totalSec = Math.max(60, (kitchenTiming.targetPrepMinutes ?? 12) * 60);
                      const remSec = Math.max(0, kitchenTiming.remainingSec ?? 0);
                      kitchenFillRatio = Math.max(0.08, Math.min(1, (totalSec - remSec) / totalSec));
                    } else if (kitchenTiming?.state === 'QUEUED') {
                      kitchenFillRatio = 0.14;
                    }

                    return (
                      <button
                        key={table.id}
                        type="button"
                        onClick={() => {
                          selectTable(table.id);
                          setFsInspectorOpen(true);
                        }}
                        className={cn(
                          'h-full w-full min-h-[170px] text-left p-4 xl:p-5 rounded-2xl border transition-all duration-200 cursor-pointer flex flex-col justify-between gap-2',
                          isDelayed
                            ? 'bg-red-50/75 dark:bg-red-950/25 border-red-500/75 shadow-[0_0_24px_-8px_rgba(239,68,68,0.45)]'
                            : isReady
                              ? 'bg-emerald-50/75 dark:bg-emerald-950/25 border-emerald-500/75 shadow-[0_0_26px_-8px_rgba(16,185,129,0.45)]'
                              : isBilling
                                ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-500/75 shadow-[0_0_24px_-8px_rgba(245,158,11,0.38)]'
                                : table.status === 'OCCUPIED'
                                  ? 'bg-white dark:bg-[#121212] border-[#FF6B00]/55 hover:border-[#FF6B00]'
                                  : table.status === 'RESERVED'
                                    ? 'bg-sky-50/50 dark:bg-sky-950/15 border-sky-500/45'
                                    : 'bg-white dark:bg-[#111111] border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                        )}
                      >
                        {/* Card Top: Table Number + Status Badge */}
                        <div className="flex items-start justify-between gap-2 shrink-0">
                          <div className="min-w-0">
                            <h3 className="text-2xl xl:text-3xl font-extrabold font-display tracking-tight leading-none">
                              {table.number}
                            </h3>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                              {table.area} · {table.capacity} Seats
                            </p>
                          </div>

                          <StatusTag
                            tone={isDelayed ? 'red' : isReady ? 'emerald' : meta.tone}
                            label={
                              isDelayed
                                ? 'Overdue'
                                : isReady
                                  ? 'Ready'
                                  : meta.label
                            }
                            className="text-xs font-bold px-2.5 py-0.5"
                          />
                        </div>

                        {/* Card Center: Guests, Waiter, Bill / Reservation */}
                        <div className="my-auto py-1 space-y-1">
                          {table.status === 'RESERVED' && table.reservation ? (
                            <div className="space-y-0.5">
                              <p className="text-base xl:text-lg font-bold truncate">
                                {table.reservation.guestName}
                              </p>
                              <p className="text-xs xl:text-sm text-neutral-500 dark:text-neutral-400">
                                {table.reservation.time} · Party of {table.reservation.partySize}
                              </p>
                            </div>
                          ) : table.status === 'OCCUPIED' || table.status === 'BILLING' ? (
                            <div className="space-y-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-base xl:text-xl font-bold font-mono-tabular">
                                  {table.guestCount}/{table.capacity} Guests
                                </span>
                                {bill && (
                                  <span className="text-base xl:text-lg font-extrabold font-mono-tabular text-[#FF6B00]">
                                    {formatPKR(bill.grandTotalRs)}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center justify-between text-xs xl:text-sm text-neutral-600 dark:text-neutral-300">
                                <span className="truncate">
                                  Waiter:{' '}
                                  <strong className="font-semibold">
                                    {table.assignedWaiter ?? 'Unassigned'}
                                  </strong>
                                </span>
                                {table.seatedAt && (
                                  <span className="text-xs font-mono-tabular text-neutral-500 dark:text-neutral-400 shrink-0 ml-2">
                                    {table.seatedAt}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <p className="text-base xl:text-lg font-semibold text-neutral-700 dark:text-neutral-200">
                                {table.status === 'AVAILABLE'
                                  ? 'Ready to seat'
                                  : table.status === 'PAID'
                                    ? 'Paid · Clearing'
                                    : table.seatedAt ?? 'Clearing table'}
                              </p>
                              {table.assignedWaiter && (
                                <p className="text-xs xl:text-sm text-neutral-500 dark:text-neutral-400 truncate">
                                  Waiter: {table.assignedWaiter}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Card Footer: Visual Kitchen Countdown Progress Bar or Status Strip */}
                        <div className="pt-1 shrink-0">
                          {kitchenTiming &&
                          (table.status === 'OCCUPIED' ||
                            table.status === 'BILLING' ||
                            Boolean(order)) ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                                <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                                  <Timer className="w-3.5 h-3.5 text-[#FF6B00]" />
                                  <span>Kitchen Prep</span>
                                </span>
                                <span
                                  className={cn(
                                    'font-mono-tabular font-bold truncate',
                                    isDelayed
                                      ? 'text-red-600 dark:text-red-400'
                                      : isReady
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : kitchenTiming.state === 'COOKING'
                                          ? 'text-[#FF6B00]'
                                          : kitchenTiming.state === 'QUEUED'
                                            ? 'text-sky-600 dark:text-sky-400'
                                            : 'text-neutral-500 dark:text-neutral-400'
                                  )}
                                >
                                  {kitchenTiming.label}
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                <div
                                  className={cn(
                                    'h-full rounded-full origin-left transition-transform duration-300',
                                    isDelayed
                                      ? 'bg-red-500'
                                      : isReady
                                        ? 'bg-emerald-500'
                                        : kitchenTiming.state === 'COOKING'
                                          ? 'bg-[#FF6B00]'
                                          : kitchenTiming.state === 'QUEUED'
                                            ? 'bg-sky-500'
                                            : 'bg-neutral-400'
                                  )}
                                  style={{ transform: `scaleX(${kitchenFillRatio})` }}
                                />
                              </div>
                            </div>
                          ) : isBilling ? (
                            <div className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-bold text-center">
                              Bill Requested · Cashier POS
                            </div>
                          ) : table.status === 'OCCUPIED' ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-xs font-semibold">
                                <span className="inline-flex items-center gap-1.5 text-neutral-500 dark:text-neutral-400">
                                  <Timer className="w-3.5 h-3.5" />
                                  <span>Kitchen Prep</span>
                                </span>
                                <span className="font-mono-tabular text-neutral-500 dark:text-neutral-400">
                                  Awaiting KOT
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-neutral-200 dark:bg-neutral-800" />
                            </div>
                          ) : (
                            <div className="h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800/70" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </motion.div>
              </AnimatePresence>
            )}
          </div>

          {/* Slim Live Alert Ticker Footer Bar */}
          <div className="shrink-0 px-6 py-2.5 bg-white/95 dark:bg-[#0E0E0E]/95 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FF6B00] text-white text-xs font-bold whitespace-nowrap shrink-0">
                <BellRing className="w-3.5 h-3.5" />
                <span>LIVE ALERTS</span>
              </span>

              {activeAlert ? (
                <button
                  type="button"
                  onClick={() => {
                    selectTable(activeAlert.tableId);
                    setFsInspectorOpen(true);
                  }}
                  className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-80 cursor-pointer"
                >
                  <StatusTag
                    tone={activeAlert.tone}
                    label={activeAlert.tag}
                    className="text-[11px] font-bold"
                  />
                  <span className="text-sm font-semibold truncate">{activeAlert.text}</span>
                </button>
              ) : (
                <span className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-300 truncate">
                  All kitchens running on schedule · {counts.available} available tables ready to seat ·{' '}
                  {counts.occupied} active dining tables
                </span>
              )}
            </div>

            {liveAlerts.length > 1 && (
              <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 shrink-0 font-mono-tabular">
                <span>
                  Alert {(alertIndex % liveAlerts.length) + 1}/{liveAlerts.length}
                </span>
                <button
                  type="button"
                  onClick={() => setAlertIndex((prev) => (prev + 1) % liveAlerts.length)}
                  className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 hover:border-[#FF6B00] cursor-pointer"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* Top Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'All Tables', value: counts.total, filter: 'ALL' as const },
              { label: 'Available', value: counts.available, filter: 'AVAILABLE' as const },
              { label: 'Occupied', value: counts.occupied, filter: 'OCCUPIED' as const },
              { label: 'Billing', value: counts.billing, filter: 'BILLING' as const },
              { label: 'Paid', value: counts.paid, filter: 'PAID' as const },
              { label: 'Reserved', value: counts.reserved, filter: 'RESERVED' as const },
              { label: 'Cleaning', value: counts.cleaning, filter: 'CLEANING' as const },
            ].map((stat) => {
              const active = statusFilter === stat.filter;
              return (
                <button
                  key={stat.label}
                  onClick={() => setStatusFilter(stat.filter)}
                  className={cn(
                    'text-left p-4 rounded-2xl border transition-all duration-150 cursor-pointer',
                    active
                      ? 'bg-ember-gradient text-white border-transparent glow-orange-border'
                      : 'bg-white dark:bg-[#111111] border-neutral-200 dark:border-neutral-800 hover:border-[#FF6B00]/40'
                  )}
                >
                  <span
                    className={cn(
                      'block text-xs font-medium',
                      active ? 'text-white/80' : 'text-neutral-500 dark:text-neutral-400'
                    )}
                  >
                    {stat.label}
                  </span>
                  <span className="mt-1 block text-2xl font-bold font-display tabular-nums">
                    {stat.value}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Area Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-neutral-200/60 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
              {(['ALL', ...diningAreas.map((a) => a.name)] as const).map(
                (area) => (
                  <button
                    key={area}
                    onClick={() => setAreaFilter(area as 'ALL' | DiningArea)}
                    className={cn(
                      'px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer',
                      areaFilter === area
                        ? 'bg-white dark:bg-[#1C1C1C] text-[#FF6B00] shadow-xs'
                        : 'text-neutral-600 hover:text-[#0A0A0A] dark:text-neutral-400 dark:hover:text-white'
                    )}
                  >
                    {area === 'ALL' ? 'All Dining Areas' : area}
                  </button>
                )
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" onClick={openReservationModal} className="whitespace-nowrap">
                <CalendarPlus className="w-4 h-4" />
                <span>Book Table</span>
              </Button>
              {canAddTable && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setNewTableAreaId(diningAreas[0]?.id ?? '');
                    setNewTableAreaName('Main Dining');
                    setNewTableNumber('');
                    setNewTableCapacity(4);
                    setAddTableOpen(true);
                  }}
                  className="whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Table</span>
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleRefreshFloor()}
                disabled={refreshing}
                className="whitespace-nowrap"
              >
                <RefreshCw className={cn('w-4 h-4', refreshing && 'animate-spin')} />
                <span>{refreshing ? 'Syncing...' : 'Sync Floor'}</span>
              </Button>
              <Button
                variant="dark"
                size="sm"
                onClick={enterFullscreenFloor}
                className="whitespace-nowrap"
              >
                <Maximize2 className="w-4 h-4" />
                <span>Fullscreen Screen</span>
              </Button>
            </div>
          </div>

          {/* Main Split: Visual Table Floor + Selected Table Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Floor Grid */}
            <div className="xl:col-span-8">
              {filteredTables.length === 0 ? (
                <EmptyState
                  icon={<Utensils className="w-6 h-6" />}
                  title="No matching tables"
                  description="Adjust your dining area or table status filter to view tables."
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        setAreaFilter('ALL');
                        setStatusFilter('ALL');
                      }}
                    >
                      Reset Filters
                    </Button>
                  }
                />
              ) : (
                <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
                  {filteredTables.map((table) => {
                    const order = findTableOrder(table);
                    const bill = order
                      ? calculateBillBreakdown(
                          order.items,
                          order.discountPercent,
                          order.taxPercent,
                          order.serviceChargePercent
                        )
                      : null;
                    const kitchenTiming = computeTableKitchenTiming(
                      table,
                      order,
                      kitchenTickets,
                      menuItems,
                      nowMs,
                      kitchenSyncedAtMs
                    );
                    const meta = STATUS_META[table.status];
                    const isSelected = selectedTable?.id === table.id;

                    return (
                      <button
                        key={table.id}
                        onClick={() => selectTable(table.id)}
                        className={cn(
                          'text-left p-5 rounded-2xl bg-white dark:bg-[#111111] border transition-all duration-150 cursor-pointer flex flex-col justify-between min-h-[176px]',
                          meta.cardRing,
                          isSelected
                            ? 'ring-2 ring-[#FF6B00] border-[#FF6B00]'
                            : 'border-neutral-200 dark:border-neutral-800'
                        )}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="text-xl font-extrabold font-display text-[#0A0A0A] dark:text-white tracking-tight">
                                {table.number}
                              </h3>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                                {table.area} · {table.capacity} Seats
                              </p>
                            </div>
                            <StatusTag tone={meta.tone} label={meta.label} />
                          </div>

                          {table.status === 'RESERVED' && table.reservation && (
                            <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 text-xs space-y-1">
                              <p className="font-semibold text-[#0A0A0A] dark:text-white truncate">
                                {table.reservation.guestName}
                              </p>
                              <p className="text-neutral-500 dark:text-neutral-400">
                                {table.reservation.time} · Party of {table.reservation.partySize}
                              </p>
                            </div>
                          )}

                          {(table.status === 'OCCUPIED' ||
                            table.status === 'BILLING' ||
                            Boolean(table.assignedWaiter)) && (
                            <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 space-y-1.5 text-xs">
                              {(table.status === 'OCCUPIED' || table.status === 'BILLING') && (
                                <div className="flex items-center justify-between">
                                  <span className="text-neutral-500 dark:text-neutral-400">Guests</span>
                                  <span className="font-mono-tabular font-semibold text-[#0A0A0A] dark:text-white">
                                    {table.guestCount} / {table.capacity}
                                  </span>
                                </div>
                              )}
                              <div className="flex items-center justify-between">
                                <span className="text-neutral-500 dark:text-neutral-400">Waiter</span>
                                <span className="font-medium text-[#0A0A0A] dark:text-white truncate max-w-[120px]">
                                  {table.assignedWaiter ?? 'Unassigned'}
                                </span>
                              </div>
                              {(table.status === 'OCCUPIED' || table.status === 'BILLING') &&
                                kitchenTiming && (
                                  <div className="flex items-center justify-between gap-2 pt-0.5">
                                    <span className="inline-flex items-center gap-1 text-neutral-500 dark:text-neutral-400">
                                      <Timer className="w-3 h-3" />
                                      <span>Kitchen</span>
                                    </span>
                                    <span
                                      className={cn(
                                        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono-tabular text-[11px] font-semibold',
                                        kitchenTiming.state === 'DELAYED'
                                          ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                          : kitchenTiming.state === 'READY'
                                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                            : kitchenTiming.state === 'COOKING'
                                              ? 'bg-[#FF6B00]/15 text-[#FF6B00]'
                                              : kitchenTiming.state === 'QUEUED'
                                                ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'
                                      )}
                                    >
                                      {kitchenTiming.label}
                                    </span>
                                  </div>
                                )}
                            </div>
                          )}
                        </div>

                        <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2">
                          {bill ? (
                            <span className="text-sm font-bold font-mono-tabular text-[#FF6B00]">
                              {formatPKR(bill.grandTotalRs)}
                            </span>
                          ) : (
                            <span className="text-xs text-neutral-400 dark:text-neutral-500">
                              {table.status === 'AVAILABLE' ? 'Ready to seat' : table.seatedAt ?? 'Standby'}
                            </span>
                          )}

                          {table.seatedAt && (table.status === 'OCCUPIED' || table.status === 'BILLING') && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-neutral-500 dark:text-neutral-400">
                              <Clock className="w-3 h-3" />
                              {table.seatedAt}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Detail Panel (Workstation view) */}
            <Card className="xl:col-span-4 p-6 sticky top-22">
          {selectedTable ? (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#FF6B00]">Selected Table</p>
                  <h2 className="text-2xl font-extrabold font-display text-[#0A0A0A] dark:text-white mt-0.5">
                    {selectedTable.number}
                  </h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    {selectedTable.area} · Capacity {selectedTable.capacity} guests
                  </p>
                </div>
                <StatusTag
                  tone={STATUS_META[selectedTable.status].tone}
                  label={STATUS_META[selectedTable.status].label}
                />
              </div>

              {/* Table Status Control */}
              <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2">
                <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#FF6B00]" />
                  <span>Table Status</span>
                </label>
                <select
                  value={selectedTable.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value as TableStatus;
                    if (nextStatus === 'AVAILABLE') {
                      updateTableStatus(selectedTable.id, 'AVAILABLE', undefined, 0);
                    } else if (nextStatus === 'OCCUPIED') {
                      updateTableStatus(
                        selectedTable.id,
                        'OCCUPIED',
                        canAssignWaiter ? (selectedTable.assignedWaiter ?? waiters[0]) : undefined,
                        selectedTable.guestCount > 0 ? selectedTable.guestCount : 2
                      );
                    } else {
                      updateTableStatus(selectedTable.id, nextStatus);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
                >
                  {(Object.keys(STATUS_META) as TableStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Waiter Assignment */}
              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2">
                <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-[#FF6B00]" />
                  <span>Assigned Waiter</span>
                </label>
                {canAssignWaiter ? (
                  <>
                    <select
                      value={selectedTable.assignedWaiter ?? ''}
                      onChange={(e) => assignTableWaiter(selectedTable.id, e.target.value)}
                      className="w-full h-10 px-3 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
                    >
                      <option value="">Unassigned</option>
                      {waiters.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                    {waiters.length === 0 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        No active Waiter or Floor Manager accounts available. Add staff in Users &amp; Roles.
                      </p>
                    )}
                  </>
                ) : (
                  <div className="w-full min-h-10 px-3 py-2 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                    <span className="font-medium text-[#0A0A0A] dark:text-white truncate">
                      {selectedTable.assignedWaiter ?? 'Unassigned'}
                    </span>
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">
                      Owner / Admin / Floor Manager only
                    </span>
                  </div>
                )}
              </div>

              {/* Reservation Info */}
              {selectedTable.status === 'RESERVED' && selectedTable.reservation && (
                <div className="p-4 rounded-xl bg-sky-50/70 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/20 space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-sky-800 dark:text-sky-300">
                    <CalendarClock className="w-4 h-4" />
                    <span>Reservation Details</span>
                  </div>
                  <div>
                    <p className="text-[#0A0A0A] dark:text-white font-semibold">
                      {selectedTable.reservation.guestName}
                    </p>
                    <p className="text-neutral-600 dark:text-neutral-300 mt-0.5">
                      {selectedTable.reservation.time} · {selectedTable.reservation.partySize} Guests ·{' '}
                      {selectedTable.reservation.phone}
                    </p>
                  </div>
                  {selectedTable.reservation.id && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          void updateReservationStatus(selectedTable.reservation!.id!, 'SEATED')
                        }
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Seat Party</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void updateReservationStatus(selectedTable.reservation!.id!, 'CANCELLED')
                        }
                      >
                        <XCircle className="w-3.5 h-3.5 text-red-500" />
                        <span>Cancel</span>
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Active Order Details */}
              {selectedOrder && selectedBill ? (
                <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">Active Order</p>
                      <p className="text-sm font-bold font-mono-tabular text-[#0A0A0A] dark:text-white">
                        {selectedOrder.orderNumber}
                      </p>
                    </div>
                    <span className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" />
                      {selectedOrder.guestCount} guests
                    </span>
                  </div>

                  {selectedKitchenTiming && (
                    <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1A1A1A] border border-neutral-200/80 dark:border-neutral-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0A0A0A] dark:text-white">
                          <ChefHat className="w-3.5 h-3.5 text-[#FF6B00]" />
                          <span>Kitchen Remaining Time</span>
                        </span>
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded-md font-mono-tabular text-xs font-bold',
                            selectedKitchenTiming.state === 'DELAYED'
                              ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                              : selectedKitchenTiming.state === 'READY'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : selectedKitchenTiming.state === 'COOKING'
                                  ? 'bg-[#FF6B00]/15 text-[#FF6B00]'
                                  : selectedKitchenTiming.state === 'QUEUED'
                                    ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                                    : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                          )}
                        >
                          {selectedKitchenTiming.label}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {selectedKitchenTiming.ticketTimings.map((tt) => (
                          <div
                            key={tt.ticket.id}
                            className="flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-400"
                          >
                            <span className="truncate">
                              {tt.ticket.ticketNumber} · {tt.ticket.station} ({tt.ticket.status})
                            </span>
                            <span
                              className={cn(
                                'font-mono-tabular font-semibold shrink-0 ml-2',
                                tt.state === 'DELAYED'
                                  ? 'text-red-500'
                                  : tt.state === 'READY'
                                    ? 'text-emerald-500'
                                    : tt.state === 'COOKING'
                                      ? 'text-[#FF6B00]'
                                      : tt.state === 'QUEUED'
                                        ? 'text-sky-600 dark:text-sky-400'
                                        : 'text-neutral-400'
                              )}
                            >
                              {tt.countdownLabel}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 max-h-56 overflow-y-auto pr-1">
                    {selectedOrder.items.map((item) => (
                      <div key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0A0A0A] dark:text-white truncate">
                            {item.quantity}x {item.name}
                          </p>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                            {item.station} · {item.status}
                          </p>
                        </div>
                        <span className="text-xs font-mono-tabular font-semibold text-[#0A0A0A] dark:text-white shrink-0">
                          {formatPKR(item.unitPriceRs * item.quantity)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
                    <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      Estimated Total (incl. Tax & Svc)
                    </span>
                    <span className="text-lg font-extrabold font-mono-tabular text-[#FF6B00]">
                      {formatPKR(selectedBill.grandTotalRs)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="py-6 text-center border-t border-neutral-100 dark:border-neutral-800">
                  <ChefHat className="w-6 h-6 mx-auto text-neutral-400 mb-2" />
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    No active order on {selectedTable.number}.
                  </p>
                </div>
              )}

              {/* Primary Table Actions */}
              <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="primary"
                    onClick={() => openWaiterForTable(selectedTable.id)}
                  >
                    <Plus className="w-4 h-4" />
                    <span>{selectedOrder ? 'Add Items' : 'Take Order'}</span>
                  </Button>

                  {selectedOrder ? (
                    <Button
                      variant="dark"
                      onClick={() => openPosForOrder(selectedOrder.id)}
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>View Bill</span>
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() => {
                        if (selectedTable.status === 'AVAILABLE') {
                          updateTableStatus(
                            selectedTable.id,
                            'OCCUPIED',
                            canAssignWaiter ? (selectedTable.assignedWaiter ?? waiters[0]) : undefined,
                            selectedTable.capacity
                          );
                        } else {
                          updateTableStatus(selectedTable.id, 'AVAILABLE', undefined, 0);
                        }
                      }}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {selectedTable.status === 'AVAILABLE' ? 'Open Table' : 'Mark Available'}
                      </span>
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!selectedOrder}
                    onClick={() => setTransferModalOpen(true)}
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Transfer</span>
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={mergeTargets.length === 0}
                    onClick={() => setMergeModalOpen(true)}
                  >
                    <GitMerge className="w-3.5 h-3.5" />
                    <span>Merge</span>
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      updateTableStatus(
                        selectedTable.id,
                        selectedTable.status === 'CLEANING' ? 'AVAILABLE' : 'CLEANING'
                      )
                    }
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {selectedTable.status === 'CLEANING' ? 'Ready' : 'Clean'}
                    </span>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<Utensils className="w-6 h-6" />}
              title="No tables configured"
              description="Add a dining table using the Add Table button to begin seating guests."
            />
          )}
              </Card>
          </div>
        </>
      )}

      {/* Fullscreen Mode Table Inspector Modal */}
      <ModalDialog
        open={fullscreenFloor && fsInspectorOpen && Boolean(selectedTable)}
        onClose={() => setFsInspectorOpen(false)}
        title={selectedTable ? `Table ${selectedTable.number} · Controls` : 'Table Controls'}
        subtitle={
          selectedTable
            ? `${selectedTable.area} · Capacity ${selectedTable.capacity} guests`
            : undefined
        }
        maxWidth="max-w-xl"
      >
        {selectedTable && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-neutral-500">Current Status</span>
              <StatusTag
                tone={STATUS_META[selectedTable.status].tone}
                label={STATUS_META[selectedTable.status].label}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Table Status
                </label>
                <select
                  value={selectedTable.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value as TableStatus;
                    if (nextStatus === 'AVAILABLE') {
                      updateTableStatus(selectedTable.id, 'AVAILABLE', undefined, 0);
                    } else if (nextStatus === 'OCCUPIED') {
                      updateTableStatus(
                        selectedTable.id,
                        'OCCUPIED',
                        canAssignWaiter ? (selectedTable.assignedWaiter ?? waiters[0]) : undefined,
                        selectedTable.guestCount > 0 ? selectedTable.guestCount : 2
                      );
                    } else {
                      updateTableStatus(selectedTable.id, nextStatus);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white"
                >
                  {(Object.keys(STATUS_META) as TableStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                  Assigned Waiter
                </label>
                {canAssignWaiter ? (
                  <select
                    value={selectedTable.assignedWaiter ?? ''}
                    onChange={(e) => assignTableWaiter(selectedTable.id, e.target.value)}
                    className="w-full h-10 px-3 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white"
                  >
                    <option value="">Unassigned</option>
                    {waiters.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="h-10 px-3 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                    <span className="truncate">{selectedTable.assignedWaiter ?? 'Unassigned'}</span>
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">
                      Owner / Admin / Floor Manager only
                    </span>
                  </div>
                )}
              </div>
            </div>

            {selectedOrder && selectedBill ? (
              <div className="p-3.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    {selectedOrder.orderNumber} · {selectedOrder.guestCount} guests
                    {selectedOrder.customerName ? ` (${selectedOrder.customerName})` : ''}
                  </span>
                  <span className="font-mono-tabular text-[#FF6B00] font-bold">
                    {formatPKR(selectedBill.grandTotalRs)}
                  </span>
                </div>
                {selectedKitchenTiming && (
                  <div className="flex items-center justify-between">
                    <span className="text-neutral-500">Kitchen Prep</span>
                    <span className="font-mono-tabular font-bold text-[#FF6B00]">
                      {selectedKitchenTiming.label}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              selectedKitchenTiming && (
                <div className="p-3.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs">
                  <span className="text-neutral-500 font-semibold">Kitchen Prep</span>
                  <span className="font-mono-tabular font-bold text-[#FF6B00]">
                    {selectedKitchenTiming.label}
                  </span>
                </div>
              )
            )}

            <div className="grid grid-cols-2 gap-2 pt-2">
              <Button
                variant="primary"
                onClick={() => {
                  setFsInspectorOpen(false);
                  setFullscreenFloor(false);
                  openWaiterForTable(selectedTable.id);
                }}
              >
                <Plus className="w-4 h-4" />
                <span>{selectedOrder ? 'Add Items' : 'Take Order'}</span>
              </Button>
              {selectedOrder ? (
                <Button
                  variant="dark"
                  onClick={() => {
                    setFsInspectorOpen(false);
                    setFullscreenFloor(false);
                    openPosForOrder(selectedOrder.id);
                  }}
                >
                  <CreditCard className="w-4 h-4" />
                  <span>View Bill</span>
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => {
                    if (selectedTable.status === 'AVAILABLE') {
                      updateTableStatus(
                        selectedTable.id,
                        'OCCUPIED',
                        canAssignWaiter ? (selectedTable.assignedWaiter ?? waiters[0]) : undefined,
                        selectedTable.capacity
                      );
                    } else {
                      updateTableStatus(selectedTable.id, 'AVAILABLE', undefined, 0);
                    }
                  }}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {selectedTable.status === 'AVAILABLE' ? 'Open Table' : 'Mark Available'}
                  </span>
                </Button>
              )}
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Transfer Table Modal */}
      <ModalDialog
        open={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        title={`Transfer ${selectedTable?.number ?? ''}`}
        subtitle="Move active order and guests to an available table"
      >
        {availableTargets.length === 0 ? (
          <p className="text-sm text-neutral-500">
            No available tables right now to transfer to.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {availableTargets.map((target) => (
              <button
                key={target.id}
                onClick={() => {
                  if (selectedTable) {
                    transferTable(selectedTable.id, target.id);
                    setTransferModalOpen(false);
                  }
                }}
                className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#FF6B00] text-left transition-colors cursor-pointer"
              >
                <p className="text-sm font-bold text-[#0A0A0A] dark:text-white">
                  {target.number}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {target.area} · {target.capacity} seats
                </p>
              </button>
            ))}
          </div>
        )}
      </ModalDialog>

      {/* Merge Tables Modal */}
      <ModalDialog
        open={mergeModalOpen}
        onClose={() => setMergeModalOpen(false)}
        title={`Merge Table into ${selectedTable?.number ?? ''}`}
        subtitle="Combine seating or consolidate another table's active order onto this table"
      >
        <div className="grid grid-cols-2 gap-2.5">
          {mergeTargets.map((target) => (
            <button
              key={target.id}
              onClick={() => {
                if (selectedTable) {
                  void mergeTables(selectedTable.id, target.id);
                  setMergeModalOpen(false);
                }
              }}
              className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#FF6B00] text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-[#0A0A0A] dark:text-white">
                  {target.number}
                </p>
                <StatusTag tone={STATUS_META[target.status].tone} label={target.status} />
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                {target.area} · {target.capacity} seats
              </p>
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* Book Reservation Modal */}
      <ModalDialog
        open={resModalOpen}
        onClose={() => setResModalOpen(false)}
        title="Book Table Reservation"
        subtitle="Creates a guest profile and locks the selected table as Reserved"
      >
        <form onSubmit={handleCreateReservation} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Select Table</label>
            <select
              value={resTableId}
              onChange={(e) => setResTableId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            >
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.number} — {t.area} ({t.capacity} seats · {t.status})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Guest Name</label>
              <input
                required
                value={resGuestName}
                onChange={(e) => setResGuestName(e.target.value)}
                placeholder="Hamid Raza"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Phone</label>
              <input
                required
                value={resGuestPhone}
                onChange={(e) => setResGuestPhone(e.target.value)}
                placeholder="+92 300 1234567"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Party Size</label>
              <input
                type="number"
                min={1}
                max={30}
                value={resPartySize}
                onChange={(e) => setResPartySize(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Reservation Time</label>
              <input
                required
                value={resTime}
                onChange={(e) => setResTime(e.target.value)}
                placeholder="9:00 PM"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setResModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={resBusy}>
              {resBusy ? 'Booking...' : 'Confirm Reservation'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Add Table Modal */}
      <ModalDialog
        open={addTableOpen}
        onClose={() => setAddTableOpen(false)}
        title="Add Floor Table"
        subtitle="Add a new dine-in table to a dining area"
      >
        <form onSubmit={handleCreateTable} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Table Number</label>
              <input
                required
                value={newTableNumber}
                onChange={(e) => setNewTableNumber(e.target.value)}
                placeholder="T-14"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Seating Capacity</label>
              <input
                type="number"
                min={1}
                max={40}
                value={newTableCapacity}
                onChange={(e) => setNewTableCapacity(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Dining Area</label>
            {diningAreas.length > 0 ? (
              <select
                value={newTableAreaId || diningAreas[0]?.id || ''}
                onChange={(e) => setNewTableAreaId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              >
                {diningAreas.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                required
                value={newTableAreaName}
                onChange={(e) => setNewTableAreaName(e.target.value)}
                placeholder="Main Dining"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddTableOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={addingTable}>
              {addingTable ? 'Creating...' : 'Create Table'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
