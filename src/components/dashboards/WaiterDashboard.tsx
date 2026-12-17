import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChefHat,
  Clock,
  Minus,
  Plus,
  Receipt,
  Search,
  Send,
  ShoppingBag,
  Trash2,
  User,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { calculateBillBreakdown, formatPKR } from '../../lib/currency';
import { canAssignTableWaiter } from '../../lib/permissions';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { MenuItem, OrderItem, OrderType } from '../../types/rms';
import { Button, Card, EmptyState, ModalDialog, StatusTag } from '../ui/Primitives';

interface DraftCartItem {
  draftId: string;
  menuItemId: string;
  name: string;
  station: MenuItem['station'];
  quantity: number;
  unitPriceRs: number;
  variantId?: string;
  variantName?: string;
  modifiers: { id?: string; name: string; priceRs: number }[];
  notes?: string;
}

export const WaiterDashboard: React.FC = () => {
  const {
    authUser,
    activeRole,
    restaurantConfig,
    tables,
    waiters,
    orders,
    categories,
    menuItems,
    waiterActiveTableId,
    setWaiterActiveTable,
    submitWaiterOrder,
    updateOrderCustomerDetails,
    updateTableStatus,
    openPosForOrder,
    fetchBootstrap,
  } = useRmsStore();

  const canAssignWaiter =
    canAssignTableWaiter(authUser?.role) && canAssignTableWaiter(activeRole);
  const [orderType, setOrderType] = useState<OrderType>('DINE_IN');
  const [guestCount, setGuestCount] = useState(2);
  const [waiterName, setWaiterName] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [savingCustomerInfo, setSavingCustomerInfo] = useState(false);
  const [priority, setPriority] = useState<'NORMAL' | 'HIGH' | 'RUSH'>('NORMAL');
  const [submitting, setSubmitting] = useState(false);
  const [category, setCategory] = useState('All Items');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<DraftCartItem[]>([]);

  // Product configurator modal state
  const [configuringItem, setConfiguringItem] = useState<MenuItem | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [selectedModifierIds, setSelectedModifierIds] = useState<string[]>([]);
  const [itemQuantity, setItemQuantity] = useState(1);
  const [itemNotes, setItemNotes] = useState('');

  const activeTable = tables.find((t) => t.id === waiterActiveTableId) ?? tables[0];
  const existingOrder =
    orderType === 'DINE_IN' && activeTable?.activeOrderId
      ? orders.find((o) => o.id === activeTable.activeOrderId)
      : undefined;

  useEffect(() => {
    void fetchBootstrap();
  }, [fetchBootstrap]);

  useEffect(() => {
    if (!canAssignWaiter) {
      setWaiterName(authUser?.name ?? '');
    }
  }, [canAssignWaiter, authUser]);

  const syncedContextRef = useRef<string>('');
  useEffect(() => {
    const contextKey =
      orderType === 'DINE_IN'
        ? `DINE_IN:${activeTable?.id ?? 'none'}:${activeTable?.assignedWaiter ?? ''}:${existingOrder?.id ?? 'new'}:${existingOrder?.customerName ?? ''}:${existingOrder?.guestCount ?? ''}`
        : `${orderType}:counter`;
    if (syncedContextRef.current === contextKey) return;
    syncedContextRef.current = contextKey;

    if (orderType === 'DINE_IN') {
      if (canAssignWaiter) {
        const assigned = activeTable?.assignedWaiter ?? '';
        setWaiterName(assigned && waiters.includes(assigned) ? assigned : '');
      }
      if (existingOrder) {
        setCustomerName(existingOrder.customerName ?? '');
        setGuestCount(Math.max(1, existingOrder.guestCount || activeTable?.guestCount || 1));
      } else {
        setCustomerName('');
        setGuestCount(
          activeTable && activeTable.guestCount > 0 ? activeTable.guestCount : 2
        );
      }
    } else {
      setGuestCount((g) => Math.max(1, g));
    }
  }, [orderType, activeTable, existingOrder, canAssignWaiter, waiters]);

  const categoryTabs = useMemo(() => {
    const activeNames = categories.filter((c) => c.isActive).map((c) => c.name);
    if (activeNames.length > 0) {
      return ['All Items', ...activeNames];
    }
    const fromDishes = Array.from(new Set(menuItems.map((m) => m.category)));
    return ['All Items', ...fromDishes];
  }, [categories, menuItems]);

  const filteredMenu = useMemo(() => {
    return menuItems.filter((item) => {
      const catOk = category === 'All Items' || item.category === category;
      const q = search.trim().toLowerCase();
      const searchOk =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [menuItems, category, search]);

  const openItemConfigurator = (item: MenuItem) => {
    if (!item.available) return;
    if (!item.variants?.length && !item.modifiers?.length) {
      setCart((prev) => [
        ...prev,
        {
          draftId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          menuItemId: item.id,
          name: item.name,
          station: item.station,
          quantity: 1,
          unitPriceRs: item.priceRs,
          modifiers: [],
        },
      ]);
      return;
    }
    setConfiguringItem(item);
    setSelectedVariantId(item.variants?.[0]?.id ?? '');
    setSelectedModifierIds([]);
    setItemQuantity(1);
    setItemNotes('');
  };

  const confirmAddConfiguredItem = () => {
    if (!configuringItem) return;
    const variant = configuringItem.variants?.find((v) => v.id === selectedVariantId);
    const modifiers = (configuringItem.modifiers ?? []).filter((m) =>
      selectedModifierIds.includes(m.id)
    );
    const unitPriceRs = configuringItem.priceRs + (variant?.priceDeltaRs ?? 0);

    setCart((prev) => [
      ...prev,
      {
        draftId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        menuItemId: configuringItem.id,
        name: configuringItem.name,
        station: configuringItem.station,
        quantity: itemQuantity,
        unitPriceRs,
        variantId: variant?.id,
        variantName: variant?.name,
        modifiers: modifiers.map((m) => ({ id: m.id, name: m.name, priceRs: m.priceRs })),
        notes: itemNotes.trim() || undefined,
      },
    ]);
    setConfiguringItem(null);
  };

  const updateCartQty = (draftId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.draftId === draftId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const taxPct = restaurantConfig.taxPercent;
  const servicePct = orderType === 'DINE_IN' ? restaurantConfig.serviceChargePercent : 0;

  const draftBreakdown = useMemo(
    () => calculateBillBreakdown(cart, 0, taxPct, servicePct),
    [cart, taxPct, servicePct]
  );

  const handleGuestCountInput = (raw: string) => {
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      setGuestCount(1);
      return;
    }
    setGuestCount(Math.min(40, Math.max(1, parsed)));
  };

  const hasUnsavedCustomerChanges =
    Boolean(existingOrder) &&
    (customerName.trim() !== (existingOrder?.customerName ?? '') ||
      guestCount !== (existingOrder?.guestCount ?? 1));

  const handleSaveCustomerInfo = async () => {
    if (!existingOrder || savingCustomerInfo) return;
    setSavingCustomerInfo(true);
    await updateOrderCustomerDetails(existingOrder.id, {
      customerName: customerName.trim(),
      guestCount,
    });
    setSavingCustomerInfo(false);
  };

  const handleSubmitToKitchen = async () => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    const safeGuests = Math.min(40, Math.max(1, Number(guestCount) || 1));
    const ok = await submitWaiterOrder({
      tableId: orderType === 'DINE_IN' ? activeTable?.id : undefined,
      orderType,
      guestCount: safeGuests,
      waiterName: canAssignWaiter && waiterName ? waiterName : undefined,
      customerName: existingOrder ? customerName.trim() : customerName.trim() || undefined,
      priority,
      items: cart.map((c): Omit<OrderItem, 'id' | 'status' | 'ticketNumber'> => ({
        menuItemId: c.menuItemId,
        name: c.name,
        station: c.station,
        quantity: c.quantity,
        unitPriceRs: c.unitPriceRs,
        variantId: c.variantId,
        variantName: c.variantName,
        modifiers: c.modifiers,
        notes: c.notes,
      })),
    });
    setSubmitting(false);
    if (ok) {
      setCart([]);
      setPriority('NORMAL');
      if (orderType !== 'DINE_IN') {
        setCustomerName('');
        setGuestCount(1);
      }
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left/Center: Table Selector & Touchscreen Menu */}
      <div className="xl:col-span-8 space-y-5">
        {/* Order Context Bar */}
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Order Type Switch */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#1C1C1C]">
              {(
                [
                  { id: 'DINE_IN', label: 'Dine-In' },
                  { id: 'TAKEAWAY', label: 'Takeaway' },
                  { id: 'DELIVERY', label: 'Delivery' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setOrderType(t.id)}
                  className={cn(
                    'px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap',
                    orderType === t.id
                      ? 'bg-[#FF6B00] text-white'
                      : 'text-neutral-600 dark:text-neutral-300 hover:text-[#0A0A0A] dark:hover:text-white'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-neutral-400" />
                <span className="text-xs text-neutral-500">Customers:</span>
                <div className="flex items-center gap-1 bg-neutral-100 dark:bg-[#1C1C1C] rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setGuestCount((g) => Math.max(1, g - 1))}
                    className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white dark:hover:bg-[#262626] cursor-pointer"
                    aria-label="Decrease customers"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={guestCount}
                    onChange={(e) => handleGuestCountInput(e.target.value)}
                    aria-label="Number of customers"
                    className="w-10 h-7 text-center text-xs font-mono-tabular font-bold bg-transparent text-[#0A0A0A] dark:text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setGuestCount((g) => Math.min(40, g + 1))}
                    className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white dark:hover:bg-[#262626] cursor-pointer"
                    aria-label="Increase customers"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {canAssignWaiter ? (
                <select
                  value={waiterName}
                  onChange={(e) => setWaiterName(e.target.value)}
                  aria-label="Assigned Waiter"
                  className="h-9 px-3 rounded-xl text-xs font-medium bg-neutral-100 dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white"
                >
                  <option value="">
                    {activeTable?.assignedWaiter
                      ? `Keep: ${activeTable.assignedWaiter}`
                      : 'Unassigned (Keep Table Unassigned)'}
                  </option>
                  {waiters.map((w) => (
                    <option key={w} value={w}>
                      Waiter: {w}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="h-9 px-3 rounded-xl text-xs font-medium bg-neutral-100 dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 inline-flex items-center">
                  {orderType === 'DINE_IN'
                    ? `Table Waiter: ${activeTable?.assignedWaiter ?? 'Unassigned'}`
                    : `Server: ${authUser?.name ?? waiterName}`}
                </span>
              )}
            </div>
          </div>

          {/* Horizontal Table Picker for Dine-In */}
          {orderType === 'DINE_IN' && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {tables.map((tbl) => {
                const selected = tbl.id === activeTable?.id;
                return (
                  <button
                    key={tbl.id}
                    onClick={() => setWaiterActiveTable(tbl.id)}
                    className={cn(
                      'px-3.5 py-2 rounded-xl border text-left shrink-0 transition-all cursor-pointer min-w-[96px]',
                      selected
                        ? 'bg-[#0A0A0A] text-white border-[#FF6B00] dark:bg-white dark:text-[#0A0A0A]'
                        : 'bg-[#F8F8F8] dark:bg-[#1C1C1C] border-neutral-200 dark:border-neutral-800 hover:border-[#FF6B00]/50'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold font-display">{tbl.number}</span>
                      <span
                        className={cn(
                          'text-[10px] font-medium',
                          selected
                            ? 'text-[#FF8C32] dark:text-[#FF6B00]'
                            : 'text-neutral-500 dark:text-neutral-400'
                        )}
                      >
                        {tbl.status === 'AVAILABLE'
                          ? 'Open'
                          : tbl.status === 'PAID'
                            ? 'Paid'
                            : tbl.status.slice(0, 3)}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'block text-[11px] mt-0.5 truncate',
                        selected ? 'text-white/75 dark:text-neutral-600' : 'text-neutral-500'
                      )}
                    >
                      {tbl.capacity} seats
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Search & Categories */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes, karahi, platters, drinks..."
              className="w-full h-11 pl-10 pr-4 rounded-xl text-sm bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {categoryTabs.map((cat) => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={cn(
                  'px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer border',
                  category === cat
                    ? 'bg-[#FF6B00] text-white border-transparent'
                    : 'bg-white dark:bg-[#111111] border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-[#FF6B00]/50'
                )}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid */}
        {filteredMenu.length === 0 ? (
          <EmptyState
            icon={<UtensilsCrossed className="w-6 h-6" />}
            title="No dishes found"
            description="Try a different search keyword or switch back to All Items."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setCategory('All Items');
                  setSearch('');
                }}
              >
                Show All Dishes
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredMenu.map((item) => (
              <button
                key={item.id}
                disabled={!item.available}
                onClick={() => openItemConfigurator(item)}
                className={cn(
                  'group text-left rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 transition-all duration-150 overflow-hidden flex flex-col',
                  item.available
                    ? 'hover:border-[#FF6B00] cursor-pointer'
                    : 'opacity-55 cursor-not-allowed'
                )}
              >
                {item.imageUrl ? (
                  <div className="relative h-36 w-full overflow-hidden bg-neutral-900">
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                    <span className="absolute bottom-2.5 left-3 text-sm font-bold font-mono-tabular text-white">
                      {formatPKR(item.priceRs)}
                    </span>
                    <span className="absolute bottom-2.5 right-3 text-[11px] text-white/85 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {item.prepMinutes}m
                    </span>
                  </div>
                ) : (
                  <div className="h-28 w-full px-4 py-3 bg-ember-gradient flex flex-col justify-between">
                    <div className="flex items-center justify-between text-white/75 text-[11px]">
                      <span>{item.station} Station</span>
                      <span className="flex items-center gap-1 font-mono-tabular">
                        <Clock className="w-3 h-3" />
                        {item.prepMinutes}m
                      </span>
                    </div>
                    <span className="text-base font-bold font-mono-tabular text-[#FF8C32]">
                      {formatPKR(item.priceRs)}
                    </span>
                  </div>
                )}

                <div className="p-4 flex-1 flex flex-col justify-between">
                  <div>
                    <h3 className="text-sm font-bold font-display text-[#0A0A0A] dark:text-white group-hover:text-[#FF6B00] transition-colors">
                      {item.name}
                    </h3>
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2">
                      {item.description}
                    </p>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>
                      {item.category}
                      {item.variants?.length ? ` · ${item.variants.length} sizes` : ''}
                    </span>
                    {item.available ? (
                      <span className="font-semibold text-[#FF6B00] inline-flex items-center gap-1">
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </span>
                    ) : (
                      <span className="font-semibold text-red-500">Out of Stock</span>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right: Order Cart & Existing Kitchen Items */}
      <Card className="xl:col-span-4 p-5 sticky top-22 space-y-4">
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <p className="text-xs font-medium text-[#FF6B00]">
              {orderType === 'DINE_IN' ? `Table ${activeTable?.number ?? '—'}` : orderType}
            </p>
            <h2 className="text-lg font-bold font-display text-[#0A0A0A] dark:text-white">
              {existingOrder ? existingOrder.orderNumber : 'New Order Ticket'}
            </h2>
          </div>
          {existingOrder && (
            <StatusTag tone="orange" label={existingOrder.status} icon={<ChefHat className="w-3.5 h-3.5" />} />
          )}
        </div>

        {/* Customer Details on Order Ticket */}
        <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200/80 dark:border-neutral-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-[#FF6B00]" />
              <span>Customer Details (shown on invoice)</span>
            </span>
            {hasUnsavedCustomerChanges && (
              <button
                type="button"
                disabled={savingCustomerInfo}
                onClick={() => void handleSaveCustomerInfo()}
                className="text-[11px] font-semibold text-[#FF6B00] hover:underline cursor-pointer disabled:opacity-50"
              >
                {savingCustomerInfo ? 'Saving...' : 'Save Details'}
              </button>
            )}
          </div>
          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-8">
              <label className="block text-[10px] font-medium text-neutral-500 dark:text-neutral-400 mb-1">
                Customer Name
              </label>
              <input
                type="text"
                maxLength={120}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Enter customer name..."
                className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
              />
            </div>
            <div className="col-span-4">
              <label className="block text-[10px] font-medium text-neutral-500 dark:text-neutral-400 mb-1">
                Customers
              </label>
              <input
                type="number"
                min={1}
                max={40}
                value={guestCount}
                onChange={(e) => handleGuestCountInput(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg text-xs font-mono-tabular font-bold text-center bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
              />
            </div>
          </div>
        </div>

        {/* Already Submitted Kitchen Items */}
        {existingOrder && existingOrder.items.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              Already Sent to Kitchen ({existingOrder.items.length})
            </p>
            <div className="rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] p-3 space-y-2 max-h-40 overflow-y-auto">
              {existingOrder.items.map((oi) => {
                const modCost = oi.modifiers.reduce((s, m) => s + m.priceRs, 0);
                const lineTotal = (oi.unitPriceRs + modCost) * oi.quantity;
                return (
                  <div key={oi.id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#0A0A0A] dark:text-white">
                        {oi.quantity}x {oi.name}
                      </span>
                      <span className="block text-[11px] text-neutral-500">
                        {oi.ticketNumber} ·{' '}
                        <span
                          className={cn(
                            oi.status === 'READY' || oi.status === 'SERVED'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : undefined
                          )}
                        >
                          {oi.status}
                        </span>
                      </span>
                    </div>
                    <span className="font-mono-tabular font-medium shrink-0">
                      {formatPKR(lineTotal)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* New Items Cart */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#0A0A0A] dark:text-white flex items-center gap-1.5">
              <ShoppingBag className="w-3.5 h-3.5 text-[#FF6B00]" />
              <span>New Items to Dispatch ({cart.length})</span>
            </p>
            {cart.length > 0 && (
              <button
                onClick={() => setCart([])}
                className="text-xs text-red-500 hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <div className="py-8 text-center rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Tap any menu dish to add items to this ticket.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {cart.map((item) => {
                const modCost = item.modifiers.reduce((s, m) => s + m.priceRs, 0);
                const lineTotal = (item.unitPriceRs + modCost) * item.quantity;
                return (
                  <div
                    key={item.draftId}
                    className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200/70 dark:border-neutral-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0A0A0A] dark:text-white truncate">
                          {item.name}
                        </p>
                        {item.variantName && (
                          <p className="text-[11px] text-neutral-500">{item.variantName}</p>
                        )}
                        {item.modifiers.length > 0 && (
                          <p className="text-[11px] text-[#FF6B00]">
                            + {item.modifiers.map((m) => m.name).join(', ')}
                          </p>
                        )}
                        {item.notes && (
                          <p className="text-[11px] italic text-neutral-500 mt-0.5">
                            Note: {item.notes}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={() => updateCartQty(item.draftId, -item.quantity)}
                        className="text-neutral-400 hover:text-red-500 cursor-pointer p-1"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => updateCartQty(item.draftId, -1)}
                          className="w-7 h-7 rounded-lg bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-6 text-center text-xs font-mono-tabular font-bold">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => updateCartQty(item.draftId, 1)}
                          className="w-7 h-7 rounded-lg bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="text-xs font-bold font-mono-tabular text-[#0A0A0A] dark:text-white">
                        {formatPKR(lineTotal)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Totals & Priority */}
        <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5 text-xs">
          {cart.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500 dark:text-neutral-400">Kitchen Priority</span>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#1C1C1C]">
                {(['NORMAL', 'HIGH', 'RUSH'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    className={cn(
                      'px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors',
                      priority === p
                        ? p === 'RUSH'
                          ? 'bg-red-600 text-white'
                          : 'bg-[#FF6B00] text-white'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
                    )}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-between text-neutral-500 dark:text-neutral-400">
            <span>New Items Subtotal</span>
            <span className="font-mono-tabular">{formatPKR(draftBreakdown.subtotalRs)}</span>
          </div>
          <div className="flex justify-between text-neutral-500 dark:text-neutral-400">
            <span>
              GST ({taxPct}%) + Service ({servicePct}%)
            </span>
            <span className="font-mono-tabular">
              {formatPKR(draftBreakdown.taxRs + draftBreakdown.serviceChargeRs)}
            </span>
          </div>
          <div className="flex justify-between text-sm font-extrabold text-[#0A0A0A] dark:text-white pt-1.5">
            <span>Ticket Total</span>
            <span className="font-mono-tabular text-[#FF6B00]">
              {formatPKR(draftBreakdown.grandTotalRs)}
            </span>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            disabled={
              cart.length === 0 ||
              submitting ||
              (orderType === 'DINE_IN' && !activeTable)
            }
            onClick={() => void handleSubmitToKitchen()}
          >
            <Send className="w-4 h-4" />
            <span>
              {submitting
                ? 'Dispatching to Kitchen...'
                : existingOrder
                  ? 'Send New Items to Kitchen'
                  : 'Submit Order to Kitchen'}
            </span>
          </Button>

          {existingOrder && (
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={
                  activeTable.status === 'BILLING' || existingOrder.status === 'BILLING'
                    ? 'secondary'
                    : 'outline'
                }
                size="sm"
                onClick={() => updateTableStatus(activeTable.id, 'BILLING')}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>
                  {activeTable.status === 'BILLING' || existingOrder.status === 'BILLING'
                    ? 'Bill Requested'
                    : 'Request Bill'}
                </span>
              </Button>
              <Button
                variant="dark"
                size="sm"
                onClick={() => openPosForOrder(existingOrder.id)}
              >
                <span>Open in POS</span>
              </Button>
            </div>
          )}
        </div>
      </Card>

      {/* Variant & Modifier Configurator Modal */}
      <ModalDialog
        open={Boolean(configuringItem)}
        onClose={() => setConfiguringItem(null)}
        title={configuringItem?.name ?? ''}
        subtitle={configuringItem?.description}
      >
        {configuringItem && (
          <div className="space-y-5">
            {configuringItem.variants && configuringItem.variants.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                  Select Portion / Variant
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {configuringItem.variants.map((v) => {
                    const active = selectedVariantId === v.id;
                    return (
                      <button
                        key={v.id}
                        onClick={() => setSelectedVariantId(v.id)}
                        className={cn(
                          'p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between',
                          active
                            ? 'border-[#FF6B00] bg-[#FFF0E5]/60 dark:bg-[#FF6B00]/15'
                            : 'border-neutral-200 dark:border-neutral-800'
                        )}
                      >
                        <span className="text-xs font-semibold text-[#0A0A0A] dark:text-white">
                          {v.name}
                        </span>
                        <span className="text-xs font-mono-tabular font-bold text-[#FF6B00]">
                          {formatPKR(configuringItem.priceRs + v.priceDeltaRs)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {configuringItem.modifiers && configuringItem.modifiers.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                  Add-ons & Modifiers
                </p>
                <div className="space-y-2">
                  {configuringItem.modifiers.map((m) => {
                    const checked = selectedModifierIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        onClick={() =>
                          setSelectedModifierIds((prev) =>
                            checked ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                          )
                        }
                        className={cn(
                          'w-full p-3 rounded-xl border text-left flex items-center justify-between cursor-pointer',
                          checked
                            ? 'border-[#FF6B00] bg-[#FFF0E5]/50 dark:bg-[#FF6B00]/10'
                            : 'border-neutral-200 dark:border-neutral-800'
                        )}
                      >
                        <span className="text-xs font-medium text-[#0A0A0A] dark:text-white">
                          {m.name}
                        </span>
                        <span className="text-xs font-mono-tabular text-neutral-500">
                          +{formatPKR(m.priceRs)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Special Kitchen Instructions
              </label>
              <input
                type="text"
                value={itemNotes}
                onChange={(e) => setItemNotes(e.target.value)}
                placeholder="e.g. Less oil, no onions, extra crispy..."
                className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 text-[#0A0A0A] dark:text-white focus:outline-none focus:border-[#FF6B00]"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setItemQuantity((q) => Math.max(1, q - 1))}
                >
                  <Minus className="w-3.5 h-3.5" />
                </Button>
                <span className="w-8 text-center text-sm font-mono-tabular font-bold">
                  {itemQuantity}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setItemQuantity((q) => q + 1)}
                >
                  <Plus className="w-3.5 h-3.5" />
                </Button>
              </div>
              <Button variant="primary" onClick={confirmAddConfiguredItem}>
                Add to Order Ticket
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
};
