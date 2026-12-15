import type { ModuleRoute, UserProfile, UserRole } from '../types/rms';

export const ROLE_LABELS: Record<UserRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Administrator',
  MANAGER: 'Floor Manager',
  WAITER: 'Waiter',
  KITCHEN: 'Kitchen Staff',
  CASHIER: 'Cashier',
};

export const ROLE_DEFAULT_ROUTE: Record<UserRole, ModuleRoute> = {
  OWNER: 'owner',
  ADMIN: 'owner',
  MANAGER: 'floor',
  WAITER: 'waiter',
  KITCHEN: 'kitchen',
  CASHIER: 'pos',
};

export const ROLE_ALLOWED_ROUTES: Record<UserRole, ModuleRoute[]> = {
  OWNER: [
    'owner',
    'floor',
    'waiter',
    'kitchen',
    'pos',
    'menu',
    'inventory',
    'suppliers',
    'customers',
    'employees',
    'expenses',
    'reports',
    'users-roles',
    'settings',
    'audit-logs',
  ],
  ADMIN: [
    'owner',
    'floor',
    'waiter',
    'kitchen',
    'pos',
    'menu',
    'inventory',
    'suppliers',
    'customers',
    'employees',
    'expenses',
    'reports',
    'users-roles',
    'settings',
    'audit-logs',
  ],
  MANAGER: [
    'owner',
    'floor',
    'waiter',
    'kitchen',
    'pos',
    'menu',
    'inventory',
    'suppliers',
    'customers',
    'employees',
    'expenses',
    'reports',
  ],
  WAITER: ['floor', 'waiter', 'customers'],
  KITCHEN: ['kitchen', 'inventory'],
  CASHIER: ['pos', 'floor', 'customers', 'expenses'],
};

export function canAccessRoute(role: UserRole, route: ModuleRoute): boolean {
  return ROLE_ALLOWED_ROUTES[role].includes(route);
}

export function canAssignTableWaiter(role?: UserRole | null): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'MANAGER';
}

export const DEMO_USERS: Record<UserRole, UserProfile> = {
  OWNER: {
    id: 'usr-owner',
    name: 'Ayesha Tariq',
    email: 'ayesha@emberplate.pk',
    role: 'OWNER',
    avatarUrl: '/src/assets/images/avatar_manager_profile_1797142721696.jpg',
    branchName: 'Gulberg III Flagship, Lahore',
  },
  ADMIN: {
    id: 'usr-admin',
    name: 'Hamza Siddiqui',
    email: 'hamza.admin@emberplate.pk',
    role: 'ADMIN',
    branchName: 'Gulberg III Flagship, Lahore',
  },
  MANAGER: {
    id: 'usr-manager',
    name: 'Zainab Malik',
    email: 'zainab@emberplate.pk',
    role: 'MANAGER',
    branchName: 'Gulberg III Flagship, Lahore',
  },
  WAITER: {
    id: 'usr-waiter',
    name: 'Bilal Ahmed',
    email: 'bilal@emberplate.pk',
    role: 'WAITER',
    branchName: 'Gulberg III Flagship, Lahore',
  },
  KITCHEN: {
    id: 'usr-kitchen',
    name: 'Chef Usman Raza',
    email: 'usman.kds@emberplate.pk',
    role: 'KITCHEN',
    branchName: 'Gulberg III Flagship, Lahore',
  },
  CASHIER: {
    id: 'usr-cashier',
    name: 'Sana Farooq',
    email: 'sana.pos@emberplate.pk',
    role: 'CASHIER',
    branchName: 'Gulberg III Flagship, Lahore',
  },
};
