import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardList,
  Mail,
  MapPin,
  PackageCheck,
  Phone,
  Plus,
  Trash2,
  Truck,
  XCircle,
} from 'lucide-react';
import { formatPKR } from '../../lib/currency';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import { Button, Card, EmptyState, KpiCard, ModalDialog, StatusTag } from '../ui/Primitives';

interface SupplierRecord {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  ingredientsCount: number;
}

interface IngredientOption {
  id: string;
  name: string;
  unit: string;
  supplierId: string | null;
  unitCostRs: number;
  currentStock: number;
  reorderLevel: number;
}

interface PurchaseOrderLine {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantity: number;
  unitCostRs: number;
  lineTotalRs: number;
}

interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  totalRs: number;
  receivedAt: string | null;
  createdAt: string;
  items: PurchaseOrderLine[];
}

interface SuppliersPayload {
  suppliers: SupplierRecord[];
  ingredients: IngredientOption[];
  purchaseOrders: PurchaseOrderRecord[];
}

type SuppliersTab = 'orders' | 'vendors';

export const SuppliersView: React.FC = () => {
  const { apiFetch, pushToast } = useRmsStore();
  const [data, setData] = useState<SuppliersPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SuppliersTab>('orders');
  const [poStatusFilter, setPoStatusFilter] = useState<string>('ALL');

  // Supplier Modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [editingSup, setEditingSup] = useState<SupplierRecord | null>(null);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [savingSup, setSavingSup] = useState(false);

  // Create Purchase Order Modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poStatus, setPoStatus] = useState<'ORDERED' | 'DRAFT'>('ORDERED');
  const [poLines, setPoLines] = useState<{ ingredientId: string; quantity: string; unitCostRs: string }[]>([]);
  const [savingPo, setSavingPo] = useState(false);
  const [busyPoId, setBusyPoId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/suppliers');
      if (!res.ok) throw new Error('Unable to load purchasing data');
      setData((await res.json()) as SuppliersPayload);
    } catch {
      pushToast({
        title: 'Load Failed',
        description: 'Could not load suppliers & purchase orders.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, pushToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredPos = useMemo(() => {
    const list = data?.purchaseOrders ?? [];
    if (poStatusFilter === 'ALL') return list;
    return list.filter((po) => po.status === poStatusFilter);
  }, [data, poStatusFilter]);

  const stats = useMemo(() => {
    const pos = data?.purchaseOrders ?? [];
    const openPos = pos.filter((p) => p.status === 'ORDERED' || p.status === 'DRAFT');
    const receivedPos = pos.filter((p) => p.status === 'RECEIVED');
    return {
      vendorCount: data?.suppliers.length ?? 0,
      openCount: openPos.length,
      pendingValueRs: openPos.reduce((s, p) => s + p.totalRs, 0),
      receivedValueRs: receivedPos.reduce((s, p) => s + p.totalRs, 0),
    };
  }, [data]);

  const openCreateSupplier = () => {
    setEditingSup(null);
    setSupName('');
    setSupContact('');
    setSupPhone('');
    setSupEmail('');
    setSupAddress('');
    setSupModalOpen(true);
  };

  const openEditSupplier = (s: SupplierRecord) => {
    setEditingSup(s);
    setSupName(s.name);
    setSupContact(s.contactName);
    setSupPhone(s.phone);
    setSupEmail(s.email);
    setSupAddress(s.address);
    setSupModalOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim() || savingSup) return;
    setSavingSup(true);
    try {
      const payload = {
        name: supName.trim(),
        contactName: supContact.trim(),
        phone: supPhone.trim(),
        email: supEmail.trim(),
        address: supAddress.trim(),
      };
      const res = editingSup
        ? await apiFetch(`/api/suppliers/${editingSup.id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await apiFetch('/api/suppliers', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save supplier');
      setData(json.data);
      setSupModalOpen(false);
      pushToast({
        title: editingSup ? 'Vendor Updated' : 'Vendor Added',
        description: `${supName.trim()} saved to directory.`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Save Failed',
        description: err instanceof Error ? err.message : 'Unable to save vendor.',
        variant: 'error',
      });
    } finally {
      setSavingSup(false);
    }
  };

  const handleDeleteSupplier = async (s: SupplierRecord) => {
    try {
      const res = await apiFetch(`/api/suppliers/${s.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to archive supplier');
      setData(json.data);
      pushToast({
        title: 'Vendor Archived',
        description: `${s.name} removed from active directory.`,
        variant: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Archive Failed',
        description: err instanceof Error ? err.message : 'Unable to archive vendor.',
        variant: 'error',
      });
    }
  };

  const openCreatePoModal = () => {
    const firstSup = data?.suppliers[0]?.id ?? '';
    const firstIng = data?.ingredients[0];
    setPoSupplierId(firstSup);
    setPoStatus('ORDERED');
    setPoLines(
      firstIng
        ? [{ ingredientId: firstIng.id, quantity: '10', unitCostRs: String(firstIng.unitCostRs) }]
        : []
    );
    setPoModalOpen(true);
  };

  const draftPoTotalRs = useMemo(() => {
    return poLines.reduce((sum, l) => {
      const qty = Number(l.quantity) || 0;
      const cost = Number(l.unitCostRs) || 0;
      return sum + Math.round(qty * cost);
    }, 0);
  }, [poLines]);

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupplierId || poLines.length === 0 || savingPo) return;
    const validItems = poLines
      .map((l) => ({
        ingredientId: l.ingredientId,
        quantity: Number(l.quantity),
        unitCostRs: Number(l.unitCostRs) || 0,
      }))
      .filter((l) => l.ingredientId && l.quantity > 0);
    if (validItems.length === 0) return;

    setSavingPo(true);
    try {
      const res = await apiFetch('/api/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: poSupplierId,
          status: poStatus,
          items: validItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create purchase order');
      setData(json.data);
      setPoModalOpen(false);
      pushToast({
        title: 'Purchase Order Created',
        description: `${json.poNumber} saved (${formatPKR(draftPoTotalRs)}).`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'PO Failed',
        description: err instanceof Error ? err.message : 'Unable to create PO.',
        variant: 'error',
      });
    } finally {
      setSavingPo(false);
    }
  };

  const handleReceivePo = async (po: PurchaseOrderRecord) => {
    setBusyPoId(po.id);
    try {
      const res = await apiFetch(`/api/purchase-orders/${po.id}/receive`, {
        method: 'PATCH',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to receive PO');
      setData(json.data);
      pushToast({
        title: 'Goods Received into Stock',
        description: `${po.poNumber} quantities added to local inventory.`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Receive Failed',
        description: err instanceof Error ? err.message : 'Unable to receive PO.',
        variant: 'error',
      });
    } finally {
      setBusyPoId(null);
    }
  };

  const handleCancelPo = async (po: PurchaseOrderRecord) => {
    setBusyPoId(po.id);
    try {
      const res = await apiFetch(`/api/purchase-orders/${po.id}/cancel`, {
        method: 'PATCH',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to cancel PO');
      setData(json.data);
      pushToast({
        title: 'Purchase Order Cancelled',
        description: `${po.poNumber} marked as cancelled.`,
        variant: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Cancel Failed',
        description: err instanceof Error ? err.message : 'Unable to cancel PO.',
        variant: 'error',
      });
    } finally {
      setBusyPoId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          accent
          title="Active Suppliers"
          value={String(stats.vendorCount)}
          subtitle="Verified Lahore & regional vendors"
          icon={<Truck className="w-5 h-5" />}
        />
        <KpiCard
          title="Open Purchase Orders"
          value={String(stats.openCount)}
          subtitle="Awaiting delivery & receiving"
          icon={<ClipboardList className="w-5 h-5" />}
        />
        <KpiCard
          title="Pending Intake Value"
          value={formatPKR(stats.pendingValueRs)}
          subtitle="In-transit vendor payables"
          icon={<Building2 className="w-5 h-5" />}
        />
        <KpiCard
          title="Received Stock Spend"
          value={formatPKR(stats.receivedValueRs)}
          subtitle="Logged into stock movements"
          icon={<PackageCheck className="w-5 h-5" />}
        />
      </div>

      {/* Filter & Actions */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#1C1C1C]">
            <button
              onClick={() => setTab('orders')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors',
                tab === 'orders'
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              Purchase Orders ({data?.purchaseOrders.length ?? 0})
            </button>
            <button
              onClick={() => setTab('vendors')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors',
                tab === 'vendors'
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              Vendors Directory ({data?.suppliers.length ?? 0})
            </button>
          </div>

          {tab === 'orders' && (
            <select
              value={poStatusFilter}
              onChange={(e) => setPoStatusFilter(e.target.value)}
              className="h-9 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            >
              <option value="ALL">All Statuses</option>
              <option value="ORDERED">Ordered</option>
              <option value="DRAFT">Draft</option>
              <option value="RECEIVED">Received</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={openCreateSupplier}>
            <Plus className="w-4 h-4" />
            <span>Add Vendor</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!data || data.suppliers.length === 0 || data.ingredients.length === 0}
            onClick={openCreatePoModal}
          >
            <Plus className="w-4 h-4" />
            <span>New Purchase Order</span>
          </Button>
        </div>
      </Card>

      {loading && !data ? (
        <Card className="p-8 text-center text-xs text-neutral-500">
          Loading suppliers & purchase orders...
        </Card>
      ) : null}

      {/* Purchase Orders Tab */}
      {tab === 'orders' && data && (
        <div className="space-y-4">
          {filteredPos.length === 0 ? (
            <Card className="p-6">
              <EmptyState
                icon={<ClipboardList className="w-6 h-6" />}
                title="No Purchase Orders Found"
                description="Create a purchase order to replenish low-stock ingredients from your vendors."
              />
            </Card>
          ) : (
            filteredPos.map((po) => {
              const statusTone =
                po.status === 'RECEIVED'
                  ? 'emerald'
                  : po.status === 'ORDERED'
                    ? 'orange'
                    : po.status === 'CANCELLED'
                      ? 'red'
                      : 'neutral';
              const isPending = po.status === 'ORDERED' || po.status === 'DRAFT';

              return (
                <Card key={po.id} className="p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-base font-bold font-mono-tabular">
                          {po.poNumber}
                        </span>
                        <StatusTag tone={statusTone} label={po.status} />
                      </div>
                      <p className="text-xs text-neutral-500 mt-1">
                        Vendor: <span className="font-semibold text-[#0A0A0A] dark:text-white">{po.supplierName}</span> · Created {po.createdAt}
                        {po.receivedAt ? ` · Received ${po.receivedAt}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-extrabold font-mono-tabular text-[#FF6B00] mr-2">
                        {formatPKR(po.totalRs)}
                      </span>
                      {isPending && (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={busyPoId === po.id}
                            onClick={() => void handleReceivePo(po)}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Receive into Stock</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyPoId === po.id}
                            onClick={() => void handleCancelPo(po)}
                          >
                            <XCircle className="w-4 h-4 text-red-500" />
                            <span>Cancel</span>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800/80">
                    {po.items.map((line) => (
                      <div
                        key={line.id}
                        className="p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{line.ingredientName}</p>
                          <p className="text-[11px] text-neutral-500 font-mono-tabular">
                            {line.quantity} {line.unit} × {formatPKR(line.unitCostRs)}
                          </p>
                        </div>
                        <span className="font-mono-tabular font-bold shrink-0">
                          {formatPKR(line.lineTotalRs)}
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* Vendors Directory Tab */}
      {tab === 'vendors' && data && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.suppliers.map((s) => (
            <Card key={s.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold font-display">{s.name}</h3>
                    {s.contactName && (
                      <p className="text-xs text-neutral-500">Contact: {s.contactName}</p>
                    )}
                  </div>
                  <StatusTag tone="orange" label={`${s.ingredientsCount} items`} />
                </div>

                <div className="space-y-1.5 text-xs text-neutral-600 dark:text-neutral-300 pt-1">
                  {s.phone && (
                    <p className="flex items-center gap-2 font-mono-tabular">
                      <Phone className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" />
                      <span>{s.phone}</span>
                    </p>
                  )}
                  {s.email && (
                    <p className="flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" />
                      <span className="truncate">{s.email}</span>
                    </p>
                  )}
                  {s.address && (
                    <p className="flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" />
                      <span>{s.address}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800/80">
                <Button variant="outline" size="sm" onClick={() => openEditSupplier(s)}>
                  Edit Vendor
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleDeleteSupplier(s)}
                  aria-label={`Archive ${s.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5 text-red-500" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Add / Edit Vendor Modal */}
      <ModalDialog
        open={supModalOpen}
        onClose={() => setSupModalOpen(false)}
        title={editingSup ? `Edit ${editingSup.name}` : 'Add Supplier / Vendor'}
        subtitle="Manage vendor contacts for automated purchase orders"
      >
        <form onSubmit={(e) => void handleSaveSupplier(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Vendor Business Name</label>
            <input
              type="text"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="e.g., Lahore Fresh Farms"
              className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Contact Person</label>
              <input
                type="text"
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
                className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Phone</label>
              <input
                type="text"
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                placeholder="+92 300 ..."
                className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Email</label>
            <input
              type="email"
              value={supEmail}
              onChange={(e) => setSupEmail(e.target.value)}
              className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Address</label>
            <input
              type="text"
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setSupModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingSup}>
              {savingSup ? 'Saving...' : editingSup ? 'Save Vendor' : 'Create Vendor'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Create Purchase Order Modal */}
      <ModalDialog
        open={poModalOpen}
        onClose={() => setPoModalOpen(false)}
        title="New Purchase Order"
        subtitle="Select supplier and raw ingredients to order"
        maxWidth="max-w-2xl"
      >
        {data && (
          <form onSubmit={(e) => void handleCreatePo(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Supplier</label>
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                >
                  {data.suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Initial Status</label>
                <select
                  value={poStatus}
                  onChange={(e) => setPoStatus(e.target.value as 'ORDERED' | 'DRAFT')}
                  className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                >
                  <option value="ORDERED">Send Order (ORDERED)</option>
                  <option value="DRAFT">Save Draft (DRAFT)</option>
                </select>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">Line Items</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const ing = data.ingredients[0];
                    if (!ing) return;
                    setPoLines((prev) => [
                      ...prev,
                      { ingredientId: ing.id, quantity: '5', unitCostRs: String(ing.unitCostRs) },
                    ]);
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Item</span>
                </Button>
              </div>

              {poLines.map((line, idx) => {
                const ing = data.ingredients.find((i) => i.id === line.ingredientId);
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]"
                  >
                    <div className="col-span-5">
                      <select
                        value={line.ingredientId}
                        onChange={(e) => {
                          const chosen = data.ingredients.find((i) => i.id === e.target.value);
                          setPoLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    ingredientId: e.target.value,
                                    unitCostRs: chosen ? String(chosen.unitCostRs) : row.unitCostRs,
                                  }
                                : row
                            )
                          );
                        }}
                        className="w-full h-9 px-2.5 rounded-lg text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
                      >
                        {data.ingredients.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} ({item.unit})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-3 flex items-center gap-1">
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={line.quantity}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quantity: e.target.value } : row
                            )
                          )
                        }
                        className="w-full h-9 px-2 rounded-lg text-xs font-mono-tabular bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
                      />
                      <span className="text-[11px] text-neutral-500">{ing?.unit ?? ''}</span>
                    </div>
                    <div className="col-span-3">
                      <input
                        type="number"
                        min="0"
                        value={line.unitCostRs}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unitCostRs: e.target.value } : row
                            )
                          )
                        }
                        placeholder="Rs."
                        className="w-full h-9 px-2 rounded-lg text-xs font-mono-tabular bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
                      />
                    </div>
                    <div className="col-span-1 flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={poLines.length <= 1}
                        onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-red-500" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-neutral-200 dark:border-neutral-800">
              <span className="text-xs text-neutral-500">
                Estimated PO Total:{' '}
                <strong className="text-sm font-mono-tabular text-[#FF6B00]">
                  {formatPKR(draftPoTotalRs)}
                </strong>
              </span>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setPoModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={savingPo}>
                  {savingPo ? 'Saving...' : 'Create Purchase Order'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
};
