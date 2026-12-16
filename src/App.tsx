import React, { useEffect } from 'react';
import { Flame } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { LoginScreen } from './components/auth/LoginScreen';
import { CashierDashboard } from './components/dashboards/CashierDashboard';
import { FloorDashboard } from './components/dashboards/FloorDashboard';
import { KitchenDashboard } from './components/dashboards/KitchenDashboard';
import { OwnerDashboard } from './components/dashboards/OwnerDashboard';
import { WaiterDashboard } from './components/dashboards/WaiterDashboard';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { AuditLogsView } from './components/modules/AuditLogsView';
import { CustomersView } from './components/modules/CustomersView';
import { ExpensesView } from './components/modules/ExpensesView';
import { InventoryView } from './components/modules/InventoryView';
import { MenuManagementView } from './components/modules/MenuManagementView';
import { ReportsView } from './components/modules/ReportsView';
import { RestaurantSettingsView } from './components/modules/RestaurantSettingsView';
import { SuppliersView } from './components/modules/SuppliersView';
import { UsersRolesView } from './components/modules/UsersRolesView';
import { SharedModuleView } from './components/SharedModuleView';
import { ToastContainer } from './components/ui/Primitives';
import { canAccessRoute } from './lib/permissions';
import { cn } from './lib/utils';
import { useRmsStore } from './store/useRmsStore';
import type { ModuleRoute } from './types/rms';

const QUICK_DASHBOARD_TABS: { route: ModuleRoute; label: string }[] = [
  { route: 'owner', label: 'Owner Analytics' },
  { route: 'floor', label: 'Live Floor' },
  { route: 'waiter', label: 'Waiter Orders' },
  { route: 'kitchen', label: 'Kitchen Display' },
  { route: 'pos', label: 'Cashier POS' },
];

export default function App() {
  const {
    theme,
    activeRoute,
    activeRole,
    setActiveRoute,
    authReady,
    authUser,
    authToken,
    checkAuthStatus,
    fetchBootstrap,
  } = useRmsStore();

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (!authUser || !authToken) return;

    const controller = new AbortController();
    let reconnectTimer: number | null = null;
    let debounceTimer: number | null = null;

    const scheduleSync = () => {
      if (debounceTimer !== null) return;
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void fetchBootstrap();
      }, 120);
    };

    const connectStream = async () => {
      while (!controller.signal.aborted) {
        try {
          const res = await fetch('/api/events', {
            headers: { Authorization: `Bearer ${authToken}` },
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            throw new Error(`SSE status ${res.status}`);
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let currentEvent = 'message';

          while (!controller.signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              if (line === '') {
                currentEvent = 'message';
              } else if (line.startsWith('event:')) {
                currentEvent = line.slice(6).trim();
              } else if (line.startsWith('data:') && currentEvent === 'rms_update') {
                scheduleSync();
              }
            }
          }
        } catch {
          if (controller.signal.aborted) break;
        }

        if (!controller.signal.aborted) {
          await new Promise<void>((resolve) => {
            reconnectTimer = window.setTimeout(() => {
              reconnectTimer = null;
              resolve();
            }, 2500);
          });
        }
      }
    };

    void connectStream();

    const timer = window.setInterval(() => {
      void fetchBootstrap();
    }, 30000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    };
  }, [authUser, authToken, fetchBootstrap]);

  // Sync light / dark / system theme onto document.documentElement
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark = theme === 'dark' || (theme === 'system' && media.matches);
      root.classList.toggle('dark', isDark);
    };

    applyTheme();
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [theme]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F8F8] dark:bg-[#0A0A0A] text-[#0A0A0A] dark:text-white">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-ember-gradient flex items-center justify-center shadow-lg">
            <Flame className="w-6 h-6 text-[#FF8C32]" />
          </div>
          <p className="text-xs font-medium text-neutral-500">
            Checking Samz RMS security gateway...
          </p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <>
        <LoginScreen />
        <ToastContainer />
      </>
    );
  }

  const allowedQuickTabs = QUICK_DASHBOARD_TABS.filter((tab) =>
    canAccessRoute(activeRole, tab.route)
  );

  const renderActiveView = () => {
    switch (activeRoute) {
      case 'owner':
        return <OwnerDashboard />;
      case 'floor':
        return <FloorDashboard />;
      case 'waiter':
        return <WaiterDashboard />;
      case 'kitchen':
        return <KitchenDashboard />;
      case 'pos':
        return <CashierDashboard />;
      case 'menu':
        return <MenuManagementView />;
      case 'inventory':
        return <InventoryView />;
      case 'suppliers':
        return <SuppliersView />;
      case 'customers':
        return <CustomersView />;
      case 'expenses':
        return <ExpensesView />;
      case 'reports':
        return <ReportsView />;
      case 'settings':
        return <RestaurantSettingsView />;
      case 'users-roles':
        return <UsersRolesView initialTab="accounts" />;
      case 'employees':
        return <UsersRolesView initialTab="roster" />;
      case 'audit-logs':
        return <AuditLogsView />;
      default:
        return <SharedModuleView route={activeRoute} />;
    }
  };

  return (
    <div className="min-h-screen flex bg-[#F8F8F8] dark:bg-[#0A0A0A] text-[#0A0A0A] dark:text-white transition-colors duration-150">
      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0">
        <Header />

        {/* Mobile/Tablet Quick Switcher across permitted Dashboards */}
        {allowedQuickTabs.length > 1 && (
          <div className="no-print lg:hidden px-4 py-2.5 bg-white dark:bg-[#0A0A0A] border-b border-neutral-200 dark:border-neutral-800 overflow-x-auto flex items-center gap-1.5">
            {allowedQuickTabs.map((tab) => (
              <button
                key={tab.route}
                onClick={() => setActiveRoute(tab.route)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors',
                  activeRoute === tab.route
                    ? 'bg-[#FF6B00] text-white'
                    : 'bg-neutral-100 dark:bg-[#111111] text-neutral-600 dark:text-neutral-300'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeRoute}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              {renderActiveView()}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <ToastContainer />
    </div>
  );
}
