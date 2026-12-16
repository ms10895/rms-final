import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  RotateCcw,
  Save,
  Settings,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useRmsStore } from '../../store/useRmsStore';
import { Button, Card, ModalDialog, StatusTag } from '../ui/Primitives';

interface DbStatus {
  databaseName: string;
  seeded: boolean;
  restaurants: number;
  tables: number;
  products: number;
  orders: number;
  kitchenTickets: number;
  payments: number;
  ingredients: number;
  users: number;
}

export const RestaurantSettingsView: React.FC = () => {
  const { authUser, restaurantConfig, apiFetch, fetchBootstrap, pushToast } = useRmsStore();

  const [name, setName] = useState(restaurantConfig.name);
  const [taxPercent, setTaxPercent] = useState(restaurantConfig.taxPercent);
  const [serviceChargePercent, setServiceChargePercent] = useState(
    restaurantConfig.serviceChargePercent
  );
  const [ntn, setNtn] = useState(restaurantConfig.ntn ?? '');
  const [phone, setPhone] = useState(restaurantConfig.phone ?? '');
  const [address, setAddress] = useState(restaurantConfig.address ?? '');
  const [saving, setSaving] = useState(false);

  const [seeding, setSeeding] = useState(false);
  const [dbStatus, setDbStatus] = useState<DbStatus | null>(null);

  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resettingSystem, setResettingSystem] = useState(false);

  const isOwner = authUser?.role === 'OWNER';
  const canEditSettings = authUser?.role === 'OWNER' || authUser?.role === 'ADMIN';

  const loadSettingsAndDb = async () => {
    try {
      const [setRes, dbRes] = await Promise.all([
        apiFetch('/api/settings/restaurant'),
        canEditSettings ? apiFetch('/api/db/status') : Promise.resolve(null),
      ]);
      if (setRes.ok) {
        const s = await setRes.json();
        setName(s.name ?? '');
        setTaxPercent(Number(s.taxPercent ?? 16));
        setServiceChargePercent(Number(s.serviceChargePercent ?? 5));
        setNtn(s.ntn ?? '');
        setPhone(s.phone ?? '');
        setAddress(s.address ?? '');
      }
      if (dbRes && dbRes.ok) {
        setDbStatus((await dbRes.json()) as DbStatus);
      }
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    void loadSettingsAndDb();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings || saving) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/settings/restaurant', {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          taxPercent: Math.round(Number(taxPercent)),
          serviceChargePercent: Math.round(Number(serviceChargePercent)),
          ntn: ntn.trim(),
          phone: phone.trim(),
          address: address.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to save settings.');
      await fetchBootstrap();
      pushToast({
        title: 'Restaurant Settings Saved',
        description: 'New GST and service rates will apply to new orders and invoices.',
        variant: 'success',
      });
    } catch (error) {
      pushToast({
        title: 'Update Failed',
        description: error instanceof Error ? error.message : 'Unable to save settings.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSeed = async (reset = false) => {
    setSeeding(true);
    try {
      const res = await apiFetch('/api/db/seed', {
        method: 'POST',
        body: JSON.stringify({ reset }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to seed the database');
      setDbStatus(data.status);
      await fetchBootstrap();
      pushToast({
        title: reset ? 'MySQL Database Reset & Seeded' : 'MySQL Database Verified',
        description: `MySQL records ready: ${data.status.tables} tables, ${data.status.products} dishes, ${data.status.orders} orders.`,
        variant: 'success',
      });
    } catch (error) {
      pushToast({
        title: 'Database Action Failed',
        description: error instanceof Error ? error.message : 'Unable to reach local server.',
        variant: 'error',
      });
    } finally {
      setSeeding(false);
    }
  };

  const handleSystemReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || resettingSystem) return;
    setResettingSystem(true);
    try {
      const res = await apiFetch('/api/db/system-reset', {
        method: 'POST',
        body: JSON.stringify({
          password: resetPassword,
          confirmText: resetConfirmText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'System reset failed.');
      }
      setDbStatus(data.status);
      setResetModalOpen(false);
      setResetConfirmText('');
      setResetPassword('');
      await fetchBootstrap();
      pushToast({
        title: 'System Reset Complete',
        description:
          'All restaurant, staff, menu, floor, order, inventory, and financial data was removed. Owner credentials preserved.',
        variant: 'success',
      });
    } catch (error) {
      pushToast({
        title: 'Reset Failed',
        description: error instanceof Error ? error.message : 'Unable to reset system data.',
        variant: 'error',
      });
    } finally {
      setResettingSystem(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Editable Restaurant Profile & Tax Configuration */}
      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold font-display flex items-center gap-2">
              <Settings className="w-5 h-5 text-[#FF6B00]" />
              <span>Restaurant Profile, GST & Service Charge</span>
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Printed on thermal receipts and applied automatically to new orders in PKR (en-PK).
            </p>
          </div>
          <StatusTag tone="orange" label="PKR · en-PK" />
        </div>

        <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Restaurant Brand Name
              </label>
              <input
                type="text"
                required
                disabled={!canEditSettings}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                NTN / Tax Registration ID
              </label>
              <input
                type="text"
                disabled={!canEditSettings}
                value={ntn}
                onChange={(e) => setNtn(e.target.value)}
                placeholder="NTN-4829103-7"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                disabled={!canEditSettings}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Branch Address
              </label>
              <input
                type="text"
                disabled={!canEditSettings}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                GST / Sales Tax (%)
              </label>
              <input
                type="number"
                min={0}
                max={35}
                required
                disabled={!canEditSettings}
                value={taxPercent}
                onChange={(e) => setTaxPercent(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                Dine-In Service Charge (%)
              </label>
              <input
                type="number"
                min={0}
                max={25}
                required
                disabled={!canEditSettings}
                value={serviceChargePercent}
                onChange={(e) => setServiceChargePercent(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>

          {canEditSettings && (
            <div className="flex justify-end pt-2">
              <Button type="submit" variant="primary" disabled={saving}>
                <Save className="w-4 h-4" />
                <span>{saving ? 'Saving...' : 'Save Restaurant Settings'}</span>
              </Button>
            </div>
          )}
        </form>
      </Card>

      {/* MySQL database status and seed controls */}
      {canEditSettings && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold font-display flex items-center gap-2">
                <Database className="w-4 h-4 text-[#FF6B00]" />
                <span>MySQL Database & Seed Data</span>
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Connected database:{' '}
                <span className="font-mono-tabular">{dbStatus?.databaseName ?? 'emberplate'}</span>{' '}
                via the Express API.
              </p>
            </div>
            {dbStatus?.seeded ? (
              <StatusTag
                tone="emerald"
                label="MySQL Active"
                icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              />
            ) : (
              <StatusTag tone="amber" label="Checking Database" />
            )}
          </div>

          {dbStatus && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-[11px] text-neutral-500">Tables</span>
                <p className="text-lg font-bold font-mono-tabular">{dbStatus.tables}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-[11px] text-neutral-500">Products</span>
                <p className="text-lg font-bold font-mono-tabular">{dbStatus.products}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-[11px] text-neutral-500">Orders</span>
                <p className="text-lg font-bold font-mono-tabular">{dbStatus.orders}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]">
                <span className="text-[11px] text-neutral-500">Users</span>
                <p className="text-lg font-bold font-mono-tabular">{dbStatus.users}</p>
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              disabled={seeding}
              onClick={() => void handleSeed(false)}
            >
              <Database className="w-4 h-4" />
              <span>{seeding ? 'Working...' : 'Verify / Seed MySQL DB'}</span>
            </Button>
            {isOwner && (
              <Button
                variant="outline"
                disabled={seeding}
                onClick={() => void handleSeed(true)}
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset & Re-Seed Demo Data</span>
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* Owner-only complete system reset */}
      {isOwner && (
        <Card className="p-6 space-y-4 border-rose-500/30 bg-rose-500/[0.03] dark:bg-rose-500/[0.04]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold font-display flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <ShieldAlert className="w-4 h-4" />
                <span>System Reset — Wipe All Data (Owner Only)</span>
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 max-w-2xl">
                Permanently deletes all tables, dining areas, menu items, categories, orders,
                kitchen tickets, invoices, payments, cash sessions, customers, suppliers,
                inventory, expenses, audit logs, and non-owner staff accounts. Only Owner
                credentials and login access are preserved.
              </p>
            </div>
            <StatusTag tone="red" label="Owner Only" />
          </div>

          <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span>This action is irreversible and requires your Owner password to confirm.</span>
            </p>
            <Button
              variant="danger"
              onClick={() => {
                setResetConfirmText('');
                setResetPassword('');
                setResetModalOpen(true);
              }}
            >
              <Trash2 className="w-4 h-4" />
              <span>Reset All System Data</span>
            </Button>
          </div>
        </Card>
      )}

      <ModalDialog
        open={resetModalOpen}
        onClose={() => {
          if (!resettingSystem) setResetModalOpen(false);
        }}
        title="Confirm Full System Reset"
        subtitle="All operational records and non-owner staff accounts will be permanently wiped."
      >
        <form onSubmit={(e) => void handleSystemReset(e)} className="space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-300 space-y-1">
            <p className="font-semibold">What will be deleted:</p>
            <p>
              Orders, KOTs, invoices, payments, cash sessions, floor tables, dining areas,
              reservations, menu dishes, categories, modifiers, inventory, suppliers, expenses,
              customers, audit logs, and all non-owner staff accounts.
            </p>
            <p className="font-semibold pt-1">What stays intact:</p>
            <p>Owner credentials ({authUser?.email}) and your active Owner session.</p>
          </div>

          <div>
            <label className="block font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Type <span className="font-mono-tabular text-rose-500">RESET</span> to confirm
            </label>
            <input
              type="text"
              required
              autoComplete="off"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="RESET"
              className="w-full h-10 px-3 rounded-xl font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div>
            <label className="block font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Owner Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              placeholder="Enter your Owner password"
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={resettingSystem}
              onClick={() => setResetModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={
                resettingSystem ||
                resetConfirmText.trim().toUpperCase() !== 'RESET' ||
                resetPassword.length === 0
              }
            >
              <Trash2 className="w-4 h-4" />
              <span>{resettingSystem ? 'Resetting System...' : 'Wipe Data & Keep Owner'}</span>
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
