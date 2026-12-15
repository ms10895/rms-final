export type ThemeMode = 'light' | 'dark' | 'system';

export type UserRole =
  | 'OWNER'
  | 'ADMIN'
  | 'MANAGER'
  | 'WAITER'
  | 'KITCHEN'
  | 'CASHIER';

export type ModuleRoute =
  | 'owner'
  | 'floor'
  | 'waiter'
  | 'kitchen'
  | 'pos'
  | 'menu'
  | 'inventory'
  | 'suppliers'
  | 'customers'
  | 'employees'
  | 'expenses'
  | 'reports'
  | 'users-roles'
  | 'settings'
  | 'audit-logs';

export type TableStatus =
  | 'AVAILABLE'
  | 'OCCUPIED'
  | 'RESERVED'
  | 'BILLING'
  | 'PAID'
  | 'CLEANING';

export type DiningArea = 'Main Dining' | 'Rooftop Terrace' | 'Private Lounge';

export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

export type KitchenStation =
  | 'General'
  | 'Grill'
  | 'Fryer'
  | 'Pizza'
  | 'Drinks'
  | 'Desserts';

export type KitchenTicketStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED';

export type PaymentMethod =
  | 'CASH'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'DIGITAL_WALLET';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roleName?: string;
  avatarUrl?: string;
  branchId?: string;
  branchName: string;
  permissions?: string[];
}

export interface StaffAccountRecord {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roleName: string;
  branchName: string;
  isActive: boolean;
  passwordSet: boolean;
  createdAt: string;
  employeeId?: string;
  designation: string;
  phone: string;
  shiftLabel: string;
  monthlySalaryRs: number;
}

export interface RoleWithPermissions {
  id: string;
  code: UserRole;
  name: string;
  description: string | null;
  permissions: string[];
}

export interface PermissionItem {
  id: string;
  code: string;
  module: string;
  description: string | null;
}

export interface AuditLogEntry {
  id: string;
  branch_id: string | null;
  actor_id: string | null;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: string | null;
  created_at: string;
}

export interface ProductVariant {
  id: string;
  name: string;
  priceDeltaRs: number;
}

export interface ModifierOption {
  id: string;
  name: string;
  priceRs: number;
}

export interface MenuCategoryRecord {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
}

export interface ModifierGroupRecord {
  id: string;
  name: string;
  maxSelect: number;
  options: ModifierOption[];
}

export interface MenuItem {
  id: string;
  categoryId?: string;
  name: string;
  category: string;
  station: KitchenStation;
  priceRs: number;
  description: string;
  imageUrl?: string;
  available: boolean;
  prepMinutes: number;
  variants?: ProductVariant[];
  modifiers?: ModifierOption[];
  modifierGroupIds?: string[];
}

export interface RestaurantConfig {
  name: string;
  currency: string;
  locale: string;
  taxPercent: number;
  serviceChargePercent: number;
  ntn?: string;
  phone?: string;
  address?: string;
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  station: KitchenStation;
  quantity: number;
  unitPriceRs: number;
  variantId?: string;
  variantName?: string;
  modifiers: { id?: string; name: string; priceRs: number }[];
  notes?: string;
  status: KitchenTicketStatus;
  ticketNumber?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  tableId?: string;
  tableNumber?: string;
  orderType: OrderType;
  guestCount: number;
  waiterName: string;
  customerName?: string;
  customerPhone?: string;
  items: OrderItem[];
  discountPercent: number;
  taxPercent: number;
  serviceChargePercent: number;
  paidAmountRs: number;
  tenderedAmountRs?: number;
  changeAmountRs?: number;
  status: 'OPEN' | 'BILLING' | 'PAID' | 'HELD' | 'VOIDED';
  createdAt: string;
  invoiceNumber?: string;
}

export interface DiningAreaRecord {
  id: string;
  name: string;
  sortOrder: number;
}

export interface ReservationRecord {
  id: string;
  tableId: string;
  tableNumber: string;
  area: string;
  customerId?: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  reservedTime: string;
  status: 'CONFIRMED' | 'SEATED' | 'CANCELLED' | 'NO_SHOW';
  createdAt: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  reservationCount: number;
  orderCount: number;
  createdAt: string;
}

export interface RestaurantTable {
  id: string;
  number: string;
  area: DiningArea;
  areaId?: string;
  capacity: number;
  guestCount: number;
  status: TableStatus;
  assignedWaiter?: string;
  activeOrderId?: string;
  seatedAt?: string;
  reservation?: {
    id?: string;
    guestName: string;
    time: string;
    partySize: number;
    phone: string;
  };
}

export interface KitchenTicket {
  id: string;
  ticketNumber: string;
  orderId: string;
  orderNumber: string;
  tableNumber: string;
  orderType: OrderType;
  waiterName: string;
  customerName?: string;
  guestCount?: number;
  station: KitchenStation;
  status: KitchenTicketStatus;
  priority: 'NORMAL' | 'HIGH' | 'RUSH';
  createdAt: string;
  createdAtMs?: number;
  prepStartedAtMs?: number;
  elapsedMinutes: number;
  items: {
    id: string;
    name: string;
    quantity: number;
    variantName?: string;
    modifiers: string[];
    notes?: string;
    ready: boolean;
    station: KitchenStation;
    prepMinutes?: number;
  }[];
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  timeLabel: string;
  type: 'kitchen' | 'floor' | 'payment' | 'inventory';
  read: boolean;
  targetRoute?: ModuleRoute;
}

export interface PaymentRecord {
  id: string;
  invoiceNumber: string;
  orderNumber: string;
  tableNumber: string;
  amountRs: number;
  method: PaymentMethod;
  reference?: string;
  isRefund?: boolean;
  cashierName: string;
  timestamp: string;
}

export interface CashSessionSummary {
  id?: string;
  sessionId: string;
  cashierName: string;
  openedAt: string;
  openingBalanceRs: number;
  cashReceivedRs: number;
  cashPaidOutRs: number;
  cardSalesRs: number;
  bankTransferRs: number;
  status?: 'OPEN' | 'CLOSED';
}
