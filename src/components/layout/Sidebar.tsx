import React from 'react';
import {
  BarChart3,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  FileText,
  Flame,
  LayoutDashboard,
  LayoutGrid,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  Truck,
  UserCheck,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { canAccessRoute, ROLE_LABELS } from '../../lib/permissions';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { ModuleRoute } from '../../types/rms';

interface NavItem {
  route: ModuleRoute;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const CORE_DASHBOARDS: NavItem[] = [
  { route: 'owner', label: 'Owner Analytics', icon: LayoutDashboard },
  { route: 'floor', label: 'Live Floor', icon: LayoutGrid },
  { route: 'waiter', label: 'Waiter Orders', icon: ClipboardList },
  { route: 'kitchen', label: 'Kitchen Display', icon: ChefHat },
  { route: 'pos', label: 'Cashier POS', icon: CreditCard },
];

const OPERATIONS_ITEMS: NavItem[] = [
  { route: 'menu', label: 'Menu & Catalog', icon: UtensilsCrossed },
  { route: 'inventory', label: 'Inventory & Recipes', icon: Package },
  { route: 'suppliers', label: 'Suppliers & Purchases', icon: Truck },
  { route: 'customers', label: 'Customers', icon: Users },
  { route: 'expenses', label: 'Expenses', icon: Receipt },
  { route: 'reports', label: 'Reports', icon: BarChart3 },
];

const ADMIN_ITEMS: NavItem[] = [
  { route: 'employees', label: 'Employees', icon: UserCheck },
  { route: 'users-roles', label: 'Users & Roles', icon: ShieldCheck },
  { route: 'settings', label: 'Restaurant Settings', icon: Settings },
  { route: 'audit-logs', label: 'Audit Logs', icon: FileText },
];

export const Sidebar: React.FC = () => {
  const {
    sidebarCollapsed,
    toggleSidebar,
    mobileNavOpen,
    setMobileNavOpen,
    activeRoute,
    setActiveRoute,
    activeRole,
    authUser,
  } = useRmsStore();

  const renderSection = (title: string, items: NavItem[]) => {
    const allowed = items.filter((item) => canAccessRoute(activeRole, item.route));
    if (allowed.length === 0) return null;

    return (
      <div className="space-y-1">
        {!sidebarCollapsed && (
          <p className="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-neutral-400 dark:text-neutral-500">
            {title}
          </p>
        )}
        {allowed.map((item) => {
          const Icon = item.icon;
          const isActive = activeRoute === item.route;
          return (
            <button
              key={item.route}
              onClick={() => setActiveRoute(item.route)}
              title={sidebarCollapsed ? item.label : undefined}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer whitespace-nowrap',
                sidebarCollapsed && 'justify-center px-2',
                isActive
                  ? 'bg-orange-action text-white shadow-md shadow-[#FF6B00]/20'
                  : 'text-neutral-600 hover:text-[#0A0A0A] hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-[#1C1C1C]'
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0A0A0A] border-r border-neutral-200 dark:border-neutral-800/90">
      {/* Brand Header */}
      <div
        className={cn(
          'h-16 flex items-center border-b border-neutral-200 dark:border-neutral-800/90 px-4 shrink-0',
          sidebarCollapsed ? 'justify-center' : 'justify-between'
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-ember-gradient flex items-center justify-center text-white shrink-0 shadow-sm">
            <Flame className="w-5 h-5 text-[#FF8C32]" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <span className="block font-display font-bold text-base tracking-tight text-[#0A0A0A] dark:text-white truncate">
                Samz RMS
              </span>
              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                {authUser?.branchName ?? 'Gulberg III Flagship, Lahore'}
              </span>
            </div>
          )}
        </div>

        <button
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:flex w-7 h-7 items-center justify-center rounded-lg text-neutral-500 hover:text-[#0A0A0A] hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-[#1C1C1C] transition-colors cursor-pointer shrink-0"
        >
          {sidebarCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>

        <button
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#1C1C1C] cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {renderSection('Dashboards', CORE_DASHBOARDS)}
        {renderSection('Operations', OPERATIONS_ITEMS)}
        {renderSection('Administration', ADMIN_ITEMS)}
      </nav>

      {/* Bottom Active Role Context */}
      <div className="p-3 border-t border-neutral-200 dark:border-neutral-800/90 shrink-0">
        {sidebarCollapsed ? (
          <div
            title={`Role: ${ROLE_LABELS[activeRole]}`}
            className="w-10 h-10 mx-auto rounded-xl bg-neutral-100 dark:bg-[#1C1C1C] flex items-center justify-center text-xs font-bold text-[#FF6B00]"
          >
            {activeRole.slice(0, 2)}
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#111111] border border-neutral-200/80 dark:border-neutral-800">
            <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              Active Workspace Role
            </p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#0A0A0A] dark:text-white truncate">
                {ROLE_LABELS[activeRole]}
              </span>
              <span className="text-[11px] font-mono-tabular text-[#FF6B00]">
                {authUser && authUser.role !== activeRole ? 'Preview' : 'Verified'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden lg:block shrink-0 transition-[width] duration-200 ease-out h-screen sticky top-0 z-30',
          sidebarCollapsed ? 'w-[76px]' : 'w-[256px]'
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};
