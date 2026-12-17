import { create } from 'zustand';
import { canAccessRoute, canAssignTableWaiter, ROLE_DEFAULT_ROUTE } from '../lib/permissions';
import type {
  CashSessionSummary,
  DiningAreaRecord,
  KitchenTicket,
  KitchenTicketStatus,
  MenuCategoryRecord,
  MenuItem,
  ModuleRoute,
  NotificationItem,
  Order,
  OrderItem,
  OrderType,
  PaymentMethod,
  PaymentRecord,
  ReservationRecord,
  RestaurantConfig,
  RestaurantTable,
  TableStatus,
  ThemeMode,
  UserProfile,
  UserRole,
} from '../types/rms';

const THEME_STORAGE_KEY = 'emberplate-rms-theme';

function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'system') {
    return stored;
  }
  return 'dark';
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'error' | 'info';
}

interface RmsState {
  // UI & Shell state
  theme: ThemeMode;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  activeRoute: ModuleRoute;
  activeRole: UserRole;
  globalSearch: string;
  toasts: ToastMessage[];

  // Domain State
  restaurantConfig: RestaurantConfig;
  tables: RestaurantTable[];
  diningAreas: DiningAreaRecord[];
  waiters: string[];
  reservations: ReservationRecord[];
  orders: Order[];
  categories: MenuCategoryRecord[];
  menuItems: MenuItem[];
  kitchenTickets: KitchenTicket[];
  kitchenSyncedAtMs: number;
  payments: PaymentRecord[];
  cashSession: CashSessionSummary | null;
  notifications: NotificationItem[];
  selectedTableId: string | null;
  waiterActiveTableId: string;
  posActiveOrderId: string;

  // Auth & Session State (token stored strictly in memory)
  authToken: string | null;
  authUser: UserProfile | null;
  authReady: boolean;
  authBusy: boolean;
  needsFirstRunSetup: boolean;
  hasEnvPasscode: boolean;

  // Actions
  setTheme: (mode: ThemeMode) => void;
  toggleSidebar: () => void;
  setMobileNavOpen: (open: boolean) => void;
  setActiveRoute: (route: ModuleRoute) => void;
  setActiveRole: (role: UserRole) => void;
  setGlobalSearch: (query: string) => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  dbLoaded: boolean;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  checkAuthStatus: () => Promise<void>;
  claimFirstAdmin: (payload: { name: string; email: string; password: string }) => Promise<void>;
  login: (payload: { email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  fetchBootstrap: () => Promise<void>;

  // Floor actions persisted by the MySQL-backed API.
  selectTable: (tableId: string | null) => void;
  updateTableStatus: (tableId: string, status: TableStatus, waiterName?: string, guestCount?: number) => void;
  assignTableWaiter: (tableId: string, waiterName: string) => void;
  transferTable: (fromTableId: string, toTableId: string) => void;
  mergeTables: (primaryTableId: string, secondaryTableId: string) => Promise<void>;
  createReservation: (payload: {
    tableId: string;
    guestName: string;
    guestPhone: string;
    partySize: number;
    reservedTime: string;
    notes?: string;
  }) => Promise<boolean>;
  updateReservationStatus: (
    reservationId: string,
    status: 'SEATED' | 'CANCELLED' | 'NO_SHOW'
  ) => Promise<void>;
  openWaiterForTable: (tableId: string) => void;
  openPosForOrder: (orderId: string) => void;

  // Waiter order actions persisted by the MySQL-backed API.
  setWaiterActiveTable: (tableId: string) => void;
  submitWaiterOrder: (payload: {
    tableId?: string;
    orderType: OrderType;
    guestCount: number;
    waiterName?: string;
    customerName?: string;
    priority?: 'NORMAL' | 'HIGH' | 'RUSH';
    items: Omit<OrderItem, 'id' | 'status' | 'ticketNumber'>[];
  }) => Promise<boolean>;
  updateOrderCustomerDetails: (
    orderId: string,
    payload: { customerName?: string; guestCount: number }
  ) => Promise<boolean>;

  // Kitchen display actions persisted by the MySQL-backed API.
  advanceKitchenTicket: (ticketId: string, nextStatus: KitchenTicketStatus) => Promise<void>;
  toggleKitchenItemReady: (ticketId: string, itemId: string) => Promise<void>;
  updateKitchenTicketPriority: (
    ticketId: string,
    priority: 'NORMAL' | 'HIGH' | 'RUSH'
  ) => Promise<void>;

  // Cashier POS actions persisted by the MySQL-backed API.
  setPosActiveOrder: (orderId: string) => void;
  applyOrderDiscount: (orderId: string, discountPercent: number) => Promise<void>;
  holdOrResumeOrder: (orderId: string) => Promise<void>;
  recordPosPayment: (payload: {
    orderId: string;
    splits: { method: PaymentMethod; amountRs: number; reference?: string }[];
  }) => Promise<boolean>;
  voidOrRefundOrder: (payload: {
    orderId: string;
    reason: string;
    refundMethod: PaymentMethod;
    managerEmail?: string;
    managerPassword?: string;
  }) => Promise<boolean>;
  openCashSession: (openingBalanceRs: number) => Promise<boolean>;
  recordCashPaidOut: (payload: { amountRs: number; reason: string }) => Promise<boolean>;
  closeCashSession: (actualClosingRs: number) => Promise<boolean>;
}

export const useRmsStore = create<RmsState>((set, get) => ({
  theme: getStoredTheme(),
  sidebarCollapsed: false,
  mobileNavOpen: false,
  activeRoute: 'owner',
  activeRole: 'OWNER',
  globalSearch: '',
  toasts: [],

  restaurantConfig: {
    name: 'Samz RMS',
    currency: 'PKR',
    locale: 'en-PK',
    taxPercent: 16,
    serviceChargePercent: 5,
  },
  tables: [],
  diningAreas: [],
  waiters: [],
  reservations: [],
  orders: [],
  categories: [],
  menuItems: [],
  kitchenTickets: [],
  kitchenSyncedAtMs: Date.now(),
  payments: [],
  cashSession: null,
  notifications: [],
  selectedTableId: null,
  waiterActiveTableId: '',
  posActiveOrderId: '',
  dbLoaded: false,

  authToken: null,
  authUser: null,
  authReady: false,
  authBusy: false,
  needsFirstRunSetup: false,
  hasEnvPasscode: false,

  setTheme: (mode) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
    set({ theme: mode });
  },

  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),

  setActiveRoute: (route) => {
    const role = get().activeRole;
    if (!canAccessRoute(role, route)) {
      get().pushToast({
        title: 'Access Restricted',
        description: `Your role (${role}) does not have permission for ${route}.`,
        variant: 'error',
      });
      return;
    }
    set({ activeRoute: route, mobileNavOpen: false });
  },

  setActiveRole: (role) => {
    const authUser = get().authUser;
    if (authUser && authUser.role !== 'OWNER' && authUser.role !== 'ADMIN') {
      get().pushToast({
        title: 'Role Switch Locked',
        description: 'Only Owner or Administrator accounts can preview other role workspaces.',
        variant: 'error',
      });
      return;
    }
    const defaultRoute = ROLE_DEFAULT_ROUTE[role];
    set({ activeRole: role, activeRoute: defaultRoute, mobileNavOpen: false });
    get().pushToast({
      title: `Workspace Preview: ${role}`,
      description: `Navigated to default ${role.toLowerCase()} dashboard.`,
      variant: 'info',
    });
  },

  setGlobalSearch: (query) => set({ globalSearch: query }),

  pushToast: (toast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3800);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  markNotificationRead: (id) =>
    set((s) => ({
      notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    })),

  markAllNotificationsRead: () =>
    set((s) => ({
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),

  apiFetch: async (input, init = {}) => {
    const token = get().authToken;
    const headers = new Headers(init.headers);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(input, { ...init, headers });
    if (res.status === 401 && get().authToken) {
      set({
        authToken: null,
        authUser: null,
        dbLoaded: false,
      });
      void get().checkAuthStatus();
    }
    return res;
  },

  checkAuthStatus: async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = (await res.json()) as {
          needsFirstRunSetup: boolean;
          hasEnvPasscode: boolean;
        };
        set({
          needsFirstRunSetup: Boolean(data.needsFirstRunSetup),
          hasEnvPasscode: Boolean(data.hasEnvPasscode),
          authReady: true,
        });
        return;
      }
    } catch {
      // Ignore network errors while server boots
    }
    set({ authReady: true });
  },

  claimFirstAdmin: async ({ name, email, password }) => {
    set({ authBusy: true });
    try {
      const res = await fetch('/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initialize owner credentials.');
      }

      const user = data.user as UserProfile;
      const defaultRoute = ROLE_DEFAULT_ROUTE[user.role];
      set({
        authToken: data.token as string,
        authUser: user,
        activeRole: user.role,
        activeRoute: defaultRoute,
        needsFirstRunSetup: false,
        authReady: true,
      });
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Owner Account Initialized',
        description: `Welcome, ${user.name}. Your Samz RMS workspace is ready.`,
        variant: 'success',
      });
    } finally {
      set({ authBusy: false });
    }
  },

  login: async ({ email, password }) => {
    set({ authBusy: true });
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Invalid email or password.');
      }

      const user = data.user as UserProfile;
      const defaultRoute = ROLE_DEFAULT_ROUTE[user.role];
      set({
        authToken: data.token as string,
        authUser: user,
        activeRole: user.role,
        activeRoute: defaultRoute,
        authReady: true,
      });
      await get().fetchBootstrap();
      get().pushToast({
        title: `Signed in as ${user.name}`,
        description: `${user.roleName ?? user.role} workspace loaded.`,
        variant: 'success',
      });
    } finally {
      set({ authBusy: false });
    }
  },

  logout: async () => {
    const token = get().authToken;
    try {
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // Clear local session regardless of network outcome
    }
    set({
      authToken: null,
      authUser: null,
      dbLoaded: false,
      activeRole: 'OWNER',
      activeRoute: 'owner',
    });
    await get().checkAuthStatus();
    get().pushToast({
      title: 'Signed Out',
      description: 'Your session token has been revoked.',
      variant: 'info',
    });
  },

  fetchBootstrap: async () => {
    if (!get().authToken) return;
    try {
      const res = await get().apiFetch('/api/bootstrap');
      if (!res.ok) return;
      const data = await res.json();
      set((s) => {
        const nextTables: RestaurantTable[] = Array.isArray(data.tables)
          ? data.tables
          : s.tables;
        const nextOrders: Order[] = Array.isArray(data.orders) ? data.orders : s.orders;
        const nextTickets: KitchenTicket[] = Array.isArray(data.kitchenTickets)
          ? data.kitchenTickets
          : s.kitchenTickets;
        const nextReservations: ReservationRecord[] = Array.isArray(data.reservations)
          ? data.reservations
          : s.reservations;
        const lowStockList: { id: string; name: string; remaining: string; reorderAt: string }[] =
          Array.isArray(data.lowStockItems) ? data.lowStockItems : [];

        const prevReadMap = new Map(s.notifications.map((n) => [n.id, n.read]));
        const liveNotifs: NotificationItem[] = [];

        for (const kt of nextTickets) {
          if (kt.status === 'READY') {
            const id = `notif-ready-${kt.id}`;
            liveNotifs.push({
              id,
              title: `${kt.ticketNumber} Ready for Pickup`,
              description: `${kt.tableNumber} (${kt.station}) · ${kt.items.length} item line(s) plated by kitchen.`,
              timeLabel: `${kt.elapsedMinutes}m`,
              type: 'kitchen',
              read: prevReadMap.get(id) ?? false,
              targetRoute: 'kitchen',
            });
          } else if (kt.priority === 'RUSH' && kt.status !== 'SERVED') {
            const id = `notif-rush-${kt.id}`;
            liveNotifs.push({
              id,
              title: `${kt.ticketNumber} Rush Order (${kt.tableNumber})`,
              description: `${kt.station} ticket marked RUSH · Waiter ${kt.waiterName}.`,
              timeLabel: `${kt.elapsedMinutes}m`,
              type: 'kitchen',
              read: prevReadMap.get(id) ?? false,
              targetRoute: 'kitchen',
            });
          }
        }

        for (const tbl of nextTables) {
          if (tbl.status === 'BILLING') {
            const id = `notif-bill-${tbl.id}`;
            liveNotifs.push({
              id,
              title: `Bill Request at ${tbl.number}`,
              description: `${tbl.area} · ${tbl.guestCount} guests waiting for settlement.`,
              timeLabel: tbl.seatedAt ?? 'Active',
              type: 'payment',
              read: prevReadMap.get(id) ?? false,
              targetRoute: 'pos',
            });
          }
        }

        for (const resv of nextReservations.filter((r) => r.status === 'CONFIRMED').slice(0, 3)) {
          const id = `notif-res-${resv.id}`;
          liveNotifs.push({
            id,
            title: `Reservation: ${resv.guestName}`,
            description: `${resv.tableNumber} (${resv.partySize} guests) scheduled at ${resv.reservedTime}.`,
            timeLabel: resv.reservedTime,
            type: 'floor',
            read: prevReadMap.get(id) ?? false,
            targetRoute: 'floor',
          });
        }

        for (const ing of lowStockList.slice(0, 4)) {
          const id = `notif-stock-${ing.id}`;
          liveNotifs.push({
            id,
            title: `Low Stock: ${ing.name}`,
            description: `Remaining ${ing.remaining} (reorder threshold ${ing.reorderAt}).`,
            timeLabel: 'Alert',
            type: 'inventory',
            read: prevReadMap.get(id) ?? false,
            targetRoute: 'inventory',
          });
        }

        return {
          restaurantConfig: data.restaurantConfig ?? s.restaurantConfig,
          tables: nextTables,
          diningAreas: Array.isArray(data.diningAreas) ? data.diningAreas : s.diningAreas,
          waiters: Array.isArray(data.waiters) ? data.waiters : s.waiters,
          reservations: nextReservations,
          categories: Array.isArray(data.categories) ? data.categories : s.categories,
          menuItems: Array.isArray(data.menuItems) ? data.menuItems : s.menuItems,
          orders: nextOrders,
          kitchenTickets: nextTickets,
          kitchenSyncedAtMs: Date.now(),
          payments: Array.isArray(data.payments) ? data.payments : s.payments,
          cashSession:
            data.cashSession !== undefined ? data.cashSession : s.cashSession,
          notifications: liveNotifs,
          selectedTableId:
            s.selectedTableId && nextTables.some((t: RestaurantTable) => t.id === s.selectedTableId)
              ? s.selectedTableId
              : (nextTables[0]?.id ?? null),
          waiterActiveTableId: nextTables.some((t: RestaurantTable) => t.id === s.waiterActiveTableId)
            ? s.waiterActiveTableId
            : (nextTables[0]?.id ?? ''),
          posActiveOrderId: nextOrders.some((o: Order) => o.id === s.posActiveOrderId)
            ? s.posActiveOrderId
            : (nextOrders[0]?.id ?? ''),
          dbLoaded: true,
        };
      });
    } catch {
      // Retain default state if server API is unavailable
    }
  },

  selectTable: (tableId) => set({ selectedTableId: tableId }),

  updateTableStatus: (tableId, status, waiterName, guestCount) => {
    const state = get();
    const canAssign =
      canAssignTableWaiter(state.authUser?.role) && canAssignTableWaiter(state.activeRole);
    const effectiveWaiterName = canAssign ? waiterName : undefined;
    const targetTable = state.tables.find((t) => t.id === tableId);

    set((s) => ({
      tables: s.tables.map((t) =>
        t.id === tableId
          ? {
              ...t,
              status,
              assignedWaiter:
                effectiveWaiterName !== undefined
                  ? effectiveWaiterName || undefined
                  : status === 'AVAILABLE' || status === 'CLEANING'
                    ? undefined
                    : t.assignedWaiter,
              guestCount:
                status === 'AVAILABLE' || status === 'CLEANING' || status === 'PAID'
                  ? 0
                  : guestCount !== undefined
                    ? guestCount
                    : t.guestCount || 2,
              seatedAt:
                status === 'AVAILABLE'
                  ? undefined
                  : status === 'OCCUPIED' && !t.seatedAt
                    ? 'Just now'
                    : status === 'PAID' && !t.seatedAt
                      ? 'Paid just now'
                      : t.seatedAt,
              activeOrderId:
                status === 'AVAILABLE' || status === 'CLEANING' || status === 'PAID'
                  ? undefined
                  : t.activeOrderId,
            }
          : t
      ),
      orders:
        status === 'BILLING'
          ? s.orders.map((o) =>
              (o.id === targetTable?.activeOrderId || o.tableId === tableId) &&
              o.status === 'OPEN'
                ? { ...o, status: 'BILLING' }
                : o
            )
          : s.orders,
      notifications:
        status === 'BILLING'
          ? [
              {
                id: `notif-${Date.now()}`,
                title: `Bill Requested · ${targetTable?.number ?? 'Table'}`,
                description: 'Order marked as BILLING on Cashier POS.',
                timeLabel: 'Just now',
                type: 'payment',
                read: false,
                targetRoute: 'pos',
              },
              ...s.notifications,
            ]
          : s.notifications,
    }));

    void get()
      .apiFetch(`/api/floor/tables/${tableId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          ...(effectiveWaiterName !== undefined ? { assignedWaiter: effectiveWaiterName } : {}),
          guestCount,
        }),
      })
      .then(async (res) => {
        if (res.ok) {
          void get().fetchBootstrap();
        } else {
          const err = await res.json().catch(() => ({}));
          void get().fetchBootstrap();
          get().pushToast({
            title: 'Update Failed',
            description: (err as { error?: string }).error || 'Unable to update table.',
            variant: 'error',
          });
        }
      });

    get().pushToast({
      title: status === 'BILLING' ? 'Bill Requested' : 'Table Status Updated',
      description:
        status === 'BILLING'
          ? `${targetTable?.number ?? 'Table'} marked as billing on Cashier POS.`
          : `Table marked as ${status.toLowerCase()}.`,
      variant: 'success',
    });
  },

  assignTableWaiter: (tableId, waiterName) => {
    const state = get();
    if (!canAssignTableWaiter(state.authUser?.role) || !canAssignTableWaiter(state.activeRole)) {
      get().pushToast({
        title: 'Permission Restricted',
        description: 'Only Floor Manager, Administrator, or Owner can assign a waiter to a table.',
        variant: 'error',
      });
      return;
    }

    const normalizedWaiter = waiterName.trim();
    set((s) => ({
      tables: s.tables.map((t) =>
        t.id === tableId ? { ...t, assignedWaiter: normalizedWaiter || undefined } : t
      ),
    }));

    void get()
      .apiFetch(`/api/floor/tables/${tableId}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedWaiter: normalizedWaiter || null }),
      })
      .then(async (res) => {
        if (res.ok) {
          void get().fetchBootstrap();
          get().pushToast({
            title: normalizedWaiter ? 'Waiter Assigned' : 'Waiter Unassigned',
            description: normalizedWaiter
              ? `${normalizedWaiter} assigned to table.`
              : 'Waiter removed from table.',
            variant: 'success',
          });
        } else {
          const err = await res.json().catch(() => ({}));
          void get().fetchBootstrap();
          get().pushToast({
            title: 'Assignment Rejected',
            description: (err as { error?: string }).error || 'Unable to assign waiter.',
            variant: 'error',
          });
        }
      })
      .catch(() => {
        void get().fetchBootstrap();
        get().pushToast({
          title: 'Assignment Failed',
          description: 'Unable to reach server to update waiter assignment.',
          variant: 'error',
        });
      });
  },

  transferTable: (fromTableId, toTableId) => {
    const state = get();
    const source = state.tables.find((t) => t.id === fromTableId);
    const target = state.tables.find((t) => t.id === toTableId);
    if (!source || !target || target.status !== 'AVAILABLE') {
      get().pushToast({
        title: 'Transfer Unavailable',
        description: 'Target table must be Available.',
        variant: 'error',
      });
      return;
    }

    set((s) => ({
      tables: s.tables.map((t) => {
        if (t.id === fromTableId) {
          return {
            ...t,
            status: 'CLEANING',
            guestCount: 0,
            assignedWaiter: undefined,
            activeOrderId: undefined,
            seatedAt: 'Transferred',
          };
        }
        if (t.id === toTableId) {
          return {
            ...t,
            status: source.status,
            guestCount: source.guestCount,
            assignedWaiter: source.assignedWaiter,
            activeOrderId: source.activeOrderId,
            seatedAt: source.seatedAt,
          };
        }
        return t;
      }),
      orders: s.orders.map((o) =>
        o.id === source.activeOrderId
          ? { ...o, tableId: target.id, tableNumber: target.number }
          : o
      ),
      kitchenTickets: s.kitchenTickets.map((kt) =>
        kt.orderId === source.activeOrderId ? { ...kt, tableNumber: target.number } : kt
      ),
      selectedTableId: target.id,
    }));

    void get()
      .apiFetch(`/api/floor/tables/${fromTableId}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ targetTableId: toTableId }),
      })
      .then((res) => {
        if (res.ok) void get().fetchBootstrap();
      });

    get().pushToast({
      title: 'Table Transferred',
      description: `Moved order from ${source.number} to ${target.number}.`,
      variant: 'success',
    });
  },

  mergeTables: async (primaryTableId, secondaryTableId) => {
    try {
      const res = await get().apiFetch('/api/floor/tables/merge', {
        method: 'POST',
        body: JSON.stringify({ primaryTableId, secondaryTableId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to merge tables');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Tables Merged',
        description: 'Guest count and active items consolidated onto primary table.',
        variant: 'success',
      });
    } catch (error) {
      get().pushToast({
        title: 'Merge Failed',
        description: error instanceof Error ? error.message : 'Unable to merge tables.',
        variant: 'error',
      });
    }
  },

  createReservation: async (payload) => {
    try {
      const res = await get().apiFetch('/api/floor/reservations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to save reservation');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Reservation Confirmed',
        description: `${payload.guestName} (${payload.partySize} guests at ${payload.reservedTime}) booked.`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Reservation Error',
        description: error instanceof Error ? error.message : 'Unable to create reservation.',
        variant: 'error',
      });
      return false;
    }
  },

  updateReservationStatus: async (reservationId, status) => {
    try {
      const res = await get().apiFetch(`/api/floor/reservations/${reservationId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to update reservation');
      await get().fetchBootstrap();
      get().pushToast({
        title: `Reservation ${status === 'SEATED' ? 'Seated' : status === 'CANCELLED' ? 'Cancelled' : 'Updated'}`,
        description: 'Table availability updated in the database.',
        variant: 'success',
      });
    } catch (error) {
      get().pushToast({
        title: 'Update Failed',
        description: error instanceof Error ? error.message : 'Unable to update reservation.',
        variant: 'error',
      });
    }
  },

  openWaiterForTable: (tableId) => {
    set({ waiterActiveTableId: tableId, activeRoute: 'waiter' });
  },

  openPosForOrder: (orderId) => {
    set({ posActiveOrderId: orderId, activeRoute: 'pos' });
  },

  setWaiterActiveTable: (tableId) => set({ waiterActiveTableId: tableId }),

  submitWaiterOrder: async ({
    tableId,
    orderType,
    guestCount,
    waiterName,
    customerName,
    priority = 'NORMAL',
    items,
  }) => {
    if (items.length === 0) return false;

    try {
      const res = await get().apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          tableId,
          orderType,
          guestCount,
          waiterName,
          customerName,
          priority,
          items: items.map((it) => ({
            menuItemId: it.menuItemId,
            quantity: it.quantity,
            variantId: it.variantId,
            variantName: it.variantName,
            modifiers: it.modifiers.map((m) => ({ id: m.id, name: m.name })),
            notes: it.notes,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to submit order to kitchen.');
      }

      if (orderType === 'DINE_IN' && tableId) {
        const canAssign =
          canAssignTableWaiter(get().authUser?.role) && canAssignTableWaiter(get().activeRole);
        set((s) => ({
          tables: s.tables.map((t) =>
            t.id === tableId
              ? {
                  ...t,
                  status: t.status === 'BILLING' ? 'BILLING' : 'OCCUPIED',
                  guestCount,
                  activeOrderId: (data.orderId as string | undefined) ?? t.activeOrderId,
                  assignedWaiter:
                    canAssign && waiterName ? waiterName : t.assignedWaiter,
                  seatedAt:
                    t.status === 'OCCUPIED' || t.status === 'BILLING'
                      ? (t.seatedAt ?? 'Just now')
                      : 'Just now',
                }
              : t
          ),
        }));
      }

      await get().fetchBootstrap();

      set((s) => ({
        notifications: [
          {
            id: `notif-${Date.now()}`,
            title: `New Ticket ${data.ticketNumber} Sent`,
            description: `${data.tableLabel} (${data.lineCount} item line${data.lineCount > 1 ? 's' : ''}) submitted by ${data.waiterName}.`,
            timeLabel: 'Just now',
            type: 'kitchen',
            read: false,
            targetRoute: 'kitchen',
          },
          ...s.notifications,
        ],
      }));

      get().pushToast({
        title: data.appended ? `Added to ${data.orderNumber}` : `Created ${data.orderNumber}`,
        description: `Dispatched ${data.ticketNumber} to Kitchen Display.`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Order Submission Failed',
        description: error instanceof Error ? error.message : 'Unable to send order to kitchen.',
        variant: 'error',
      });
      return false;
    }
  },

  updateOrderCustomerDetails: async (orderId, { customerName, guestCount }) => {
    const cleanName = customerName?.trim() || undefined;
    set((s) => ({
      orders: s.orders.map((o) =>
        o.id === orderId ? { ...o, customerName: cleanName, guestCount } : o
      ),
      tables: s.tables.map((t) =>
        t.activeOrderId === orderId ? { ...t, guestCount } : t
      ),
    }));

    try {
      const res = await get().apiFetch(`/api/orders/${orderId}/customer-details`, {
        method: 'PATCH',
        body: JSON.stringify({ customerName: cleanName ?? '', guestCount }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to update customer details.');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Customer Details Saved',
        description: `${cleanName ? `${cleanName} · ` : ''}${guestCount} customer${guestCount === 1 ? '' : 's'} updated on ticket & invoice.`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Update Failed',
        description: error instanceof Error ? error.message : 'Unable to save customer details.',
        variant: 'error',
      });
      return false;
    }
  },

  advanceKitchenTicket: async (ticketId, nextStatus) => {
    const ticket = get().kitchenTickets.find((kt) => kt.id === ticketId);
    if (!ticket) return;

    set((s) => ({
      kitchenTickets: s.kitchenTickets.map((kt) =>
        kt.id === ticketId
          ? {
              ...kt,
              status: nextStatus,
              prepStartedAtMs:
                nextStatus === 'PREPARING'
                  ? (kt.prepStartedAtMs ?? Date.now())
                  : kt.prepStartedAtMs,
              elapsedMinutes:
                nextStatus === 'PREPARING' && !kt.prepStartedAtMs ? 0 : kt.elapsedMinutes,
              items:
                nextStatus === 'READY' || nextStatus === 'SERVED'
                  ? kt.items.map((it) => ({ ...it, ready: true }))
                  : kt.items,
            }
          : kt
      ),
      orders: s.orders.map((o) =>
        o.id === ticket.orderId
          ? {
              ...o,
              items: o.items.map((oi) =>
                oi.ticketNumber === ticket.ticketNumber ? { ...oi, status: nextStatus } : oi
              ),
            }
          : o
      ),
    }));

    try {
      const res = await get().apiFetch(`/api/kitchen/tickets/${ticketId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to update kitchen ticket.');

      await get().fetchBootstrap();

      if (nextStatus === 'READY') {
        set((s) => ({
          notifications: [
            {
              id: `notif-${Date.now()}`,
              title: `${ticket.ticketNumber} Ready for Pickup`,
              description: `${ticket.tableNumber} order ready for ${ticket.waiterName}.`,
              timeLabel: 'Just now',
              type: 'kitchen',
              read: false,
              targetRoute: 'waiter',
            },
            ...s.notifications,
          ],
        }));
      }

      get().pushToast({
        title: `${ticket.ticketNumber} → ${nextStatus}`,
        description: `Order for ${ticket.tableNumber} saved.`,
        variant: 'success',
      });
    } catch (error) {
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Kitchen Update Failed',
        description: error instanceof Error ? error.message : 'Unable to update ticket.',
        variant: 'error',
      });
    }
  },

  toggleKitchenItemReady: async (ticketId, itemId) => {
    set((s) => ({
      kitchenTickets: s.kitchenTickets.map((kt) => {
        if (kt.id !== ticketId) return kt;
        const updatedItems = kt.items.map((it) =>
          it.id === itemId ? { ...it, ready: !it.ready } : it
        );
        const allReady = updatedItems.every((it) => it.ready);
        const nextStatus = allReady
          ? 'READY'
          : kt.status === 'NEW' || kt.status === 'ACCEPTED' || kt.status === 'READY'
            ? 'PREPARING'
            : kt.status;
        return {
          ...kt,
          items: updatedItems,
          status: nextStatus,
          prepStartedAtMs:
            nextStatus === 'PREPARING'
              ? (kt.prepStartedAtMs ?? Date.now())
              : kt.prepStartedAtMs,
          elapsedMinutes:
            nextStatus === 'PREPARING' && !kt.prepStartedAtMs ? 0 : kt.elapsedMinutes,
        };
      }),
    }));

    try {
      const res = await get().apiFetch(`/api/kitchen/tickets/${ticketId}/items/${itemId}/toggle`, {
        method: 'PATCH',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to toggle item state.');
      await get().fetchBootstrap();
    } catch (error) {
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Item Update Failed',
        description: error instanceof Error ? error.message : 'Unable to update kitchen item.',
        variant: 'error',
      });
    }
  },

  updateKitchenTicketPriority: async (ticketId, priority) => {
    set((s) => ({
      kitchenTickets: s.kitchenTickets.map((kt) =>
        kt.id === ticketId ? { ...kt, priority } : kt
      ),
    }));

    try {
      const res = await get().apiFetch(`/api/kitchen/tickets/${ticketId}/priority`, {
        method: 'PATCH',
        body: JSON.stringify({ priority }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to update ticket priority.');
      await get().fetchBootstrap();
      get().pushToast({
        title: `Priority Updated`,
        description: `Ticket set to ${priority}.`,
        variant: 'info',
      });
    } catch (error) {
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Priority Update Failed',
        description: error instanceof Error ? error.message : 'Unable to update priority.',
        variant: 'error',
      });
    }
  },

  setPosActiveOrder: (orderId) => set({ posActiveOrderId: orderId }),

  applyOrderDiscount: async (orderId, discountPercent) => {
    set((s) => ({
      orders: s.orders.map((o) => (o.id === orderId ? { ...o, discountPercent } : o)),
    }));
    try {
      const res = await get().apiFetch(`/api/pos/orders/${orderId}/discount`, {
        method: 'PATCH',
        body: JSON.stringify({ discountPercent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to apply discount.');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Discount Applied',
        description: `${discountPercent}% discount saved to invoice.`,
        variant: 'info',
      });
    } catch (error) {
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Discount Failed',
        description: error instanceof Error ? error.message : 'Unable to apply discount.',
        variant: 'error',
      });
    }
  },

  holdOrResumeOrder: async (orderId) => {
    try {
      const res = await get().apiFetch(`/api/pos/orders/${orderId}/hold`, {
        method: 'PATCH',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to update bill hold state.');
      await get().fetchBootstrap();
      get().pushToast({
        title: data.status === 'HELD' ? 'Bill Placed on Hold' : 'Bill Resumed',
        description: `Order status updated to ${String(data.status).toLowerCase()}.`,
        variant: 'info',
      });
    } catch (error) {
      get().pushToast({
        title: 'Hold Toggle Failed',
        description: error instanceof Error ? error.message : 'Unable to update bill status.',
        variant: 'error',
      });
    }
  },

  recordPosPayment: async ({ orderId, splits }) => {
    try {
      const res = await get().apiFetch(`/api/pos/orders/${orderId}/payments`, {
        method: 'POST',
        body: JSON.stringify({ splits }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to record payment.');
      await get().fetchBootstrap();
      const changeSuffix =
        typeof data.changeRs === 'number' && data.changeRs > 0
          ? ` · Remaining / Change returned: Rs. ${data.changeRs.toLocaleString('en-PK')}`
          : '';
      get().pushToast({
        title: data.fullyPaid ? 'Payment Settled' : 'Partial Payment Recorded',
        description: `${data.orderNumber} updated (${data.fullyPaid ? 'Table marked Paid' : 'Balance remains'})${changeSuffix}.`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Payment Failed',
        description: error instanceof Error ? error.message : 'Unable to record payment.',
        variant: 'error',
      });
      return false;
    }
  },

  voidOrRefundOrder: async ({
    orderId,
    reason,
    refundMethod,
    managerEmail,
    managerPassword,
  }) => {
    try {
      const res = await get().apiFetch(`/api/pos/orders/${orderId}/void-or-refund`, {
        method: 'POST',
        body: JSON.stringify({
          reason,
          refundMethod,
          managerEmail: managerEmail || undefined,
          managerPassword: managerPassword || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to void or refund order.');
      await get().fetchBootstrap();
      get().pushToast({
        title: data.refundedRs > 0 ? 'Refund & Void Completed' : 'Order Voided',
        description: `${data.orderNumber} voided${data.refundedRs > 0 ? ` (Rs. ${data.refundedRs} refunded)` : ''}.`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Void / Refund Failed',
        description: error instanceof Error ? error.message : 'Authorization failed.',
        variant: 'error',
      });
      return false;
    }
  },

  openCashSession: async (openingBalanceRs) => {
    try {
      const res = await get().apiFetch('/api/pos/cash-session/open', {
        method: 'POST',
        body: JSON.stringify({ openingBalanceRs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to open shift cash drawer.');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Shift Drawer Opened',
        description: `Session ${data.sessionCode} started.`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Drawer Open Failed',
        description: error instanceof Error ? error.message : 'Unable to open drawer.',
        variant: 'error',
      });
      return false;
    }
  },

  recordCashPaidOut: async ({ amountRs, reason }) => {
    try {
      const res = await get().apiFetch('/api/pos/cash-session/paid-out', {
        method: 'POST',
        body: JSON.stringify({ amountRs, reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to record cash payout.');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Cash Paid Out Recorded',
        description: `Drawer updated and logged to audit trail.`,
        variant: 'info',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Paid Out Failed',
        description: error instanceof Error ? error.message : 'Unable to record payout.',
        variant: 'error',
      });
      return false;
    }
  },

  closeCashSession: async (actualClosingRs) => {
    try {
      const res = await get().apiFetch('/api/pos/cash-session/close', {
        method: 'POST',
        body: JSON.stringify({ actualClosingRs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to close cash drawer.');
      await get().fetchBootstrap();
      get().pushToast({
        title: 'Shift Cash Drawer Closed',
        description: `${data.sessionCode} closed (Variance Rs. ${data.varianceRs}).`,
        variant: 'success',
      });
      return true;
    } catch (error) {
      get().pushToast({
        title: 'Shift Close Failed',
        description: error instanceof Error ? error.message : 'Unable to close drawer.',
        variant: 'error',
      });
      return false;
    }
  },
}));
