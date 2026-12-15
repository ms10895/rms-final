import React, { useEffect, useState } from 'react';
import { CheckCircle2, Database, RotateCcw, Save, Settings } from 'lucide-react';
import { useRmsStore } from '../../store/useRmsStore';
import { Button, Card, StatusTag } from '../ui/Primitives';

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
            <Button
              variant="outline"
              disabled={seeding}
              onClick={() => void handleSeed(true)}
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset & Re-Seed Demo Data</span>
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
};
