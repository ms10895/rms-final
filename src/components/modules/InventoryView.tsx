import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ChefHat,
  History,
  Layers,
  Package,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { formatPKR } from '../../lib/currency';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import { Button, Card, EmptyState, KpiCard, ModalDialog, StatusTag } from '../ui/Primitives';

interface SupplierRef {
  id: string;
  name: string;
}

interface IngredientItem {
  id: string;
  name: string;
  unit: string;
  supplierId: string | null;
  supplierName: string;
  currentStock: number;
  reorderLevel: number;
  unitCostRs: number;
  stockValueRs: number;
  isLowStock: boolean;
  updatedAt: string;
}

interface RecipeIngredientLine {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantity: number;
  lineCostRs: number;
}

interface DishRecipe {
  productId: string;
  productName: string;
  categoryName: string;
  station: string;
  menuPriceRs: number;
  recipeId: string | null;
  notes: string;
  estimatedCostRs: number;
  foodCostPercent: number;
  items: RecipeIngredientLine[];
}

interface StockMovement {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  movementType: 'PURCHASE_RECEIPT' | 'RECIPE_DEDUCTION' | 'ADJUSTMENT' | 'WASTAGE';
  quantityDelta: number;
  referenceType: string;
  referenceId: string;
  performedBy: string;
  createdAt: string;
}

interface InventorySnapshot {
  units: string[];
  suppliers: SupplierRef[];
  ingredients: IngredientItem[];
  recipes: DishRecipe[];
  movements: StockMovement[];
}

type InventoryTab = 'ledger' | 'alerts' | 'recipes' | 'movements';

export const InventoryView: React.FC = () => {
  const { apiFetch, pushToast, activeRole, setActiveRoute } = useRmsStore();
  const [snapshot, setSnapshot] = useState<InventorySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<InventoryTab>('ledger');
  const [search, setSearch] = useState('');

  // Ingredient Add / Edit Modal
  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [editingIng, setEditingIng] = useState<IngredientItem | null>(null);
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState('kg');
  const [ingSupplierId, setIngSupplierId] = useState('');
  const [ingCurrentStock, setIngCurrentStock] = useState('0');
  const [ingReorderLevel, setIngReorderLevel] = useState('5');
  const [ingUnitCost, setIngUnitCost] = useState('500');
  const [savingIng, setSavingIng] = useState(false);

  // Stock Adjustment / Wastage Modal
  const [adjustTarget, setAdjustTarget] = useState<IngredientItem | null>(null);
  const [adjustType, setAdjustType] = useState<'ADJUSTMENT' | 'WASTAGE'>('ADJUSTMENT');
  const [adjustDirection, setAdjustDirection] = useState<'ADD' | 'SUB'>('ADD');
  const [adjustQty, setAdjustQty] = useState('1');
  const [adjustNote, setAdjustNote] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

  // BOM Recipe Editor State
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [recipeNotes, setRecipeNotes] = useState('');
  const [recipeDraftLines, setRecipeDraftLines] = useState<
    { ingredientId: string; quantity: string }[]
  >([]);
  const [savingRecipe, setSavingRecipe] = useState(false);

  const canManagePurchasing =
    activeRole === 'OWNER' || activeRole === 'ADMIN' || activeRole === 'MANAGER';

  const loadInventory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/inventory');
      if (!res.ok) throw new Error('Unable to load inventory');
      const data = (await res.json()) as InventorySnapshot;
      setSnapshot(data);
      if (data.recipes.length > 0) {
        setSelectedProductId((prev) => prev || data.recipes[0].productId);
      }
    } catch {
      pushToast({
        title: 'Inventory Load Failed',
        description: 'Could not read the stock ledger from MySQL.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, pushToast]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const activeRecipe = useMemo(
    () => snapshot?.recipes.find((r) => r.productId === selectedProductId) ?? null,
    [snapshot, selectedProductId]
  );

  useEffect(() => {
    if (!activeRecipe) return;
    setRecipeNotes(activeRecipe.notes || '');
    setRecipeDraftLines(
      activeRecipe.items.map((it) => ({
        ingredientId: it.ingredientId,
        quantity: String(it.quantity),
      }))
    );
  }, [activeRecipe]);

  const filteredIngredients = useMemo(() => {
    const list = snapshot?.ingredients ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((ing) => {
      if (tab === 'alerts' && !ing.isLowStock) return false;
      if (!q) return true;
      return (
        ing.name.toLowerCase().includes(q) ||
        ing.supplierName.toLowerCase().includes(q) ||
        ing.unit.toLowerCase().includes(q)
      );
    });
  }, [snapshot, search, tab]);

  const stats = useMemo(() => {
    const ings = snapshot?.ingredients ?? [];
    const totalValuationRs = ings.reduce((s, i) => s + i.stockValueRs, 0);
    const lowStockCount = ings.filter((i) => i.isLowStock).length;
    const activeRecipesCount = (snapshot?.recipes ?? []).filter((r) => r.items.length > 0).length;
    const movementsCount = (snapshot?.movements ?? []).length;
    return { totalValuationRs, lowStockCount, activeRecipesCount, movementsCount };
  }, [snapshot]);

  const openCreateIngredient = () => {
    setEditingIng(null);
    setIngName('');
    setIngUnit(snapshot?.units[0] ?? 'kg');
    setIngSupplierId(snapshot?.suppliers[0]?.id ?? '');
    setIngCurrentStock('0');
    setIngReorderLevel('5');
    setIngUnitCost('500');
    setIngModalOpen(true);
  };

  const openEditIngredient = (ing: IngredientItem) => {
    setEditingIng(ing);
    setIngName(ing.name);
    setIngUnit(ing.unit);
    setIngSupplierId(ing.supplierId ?? '');
    setIngCurrentStock(String(ing.currentStock));
    setIngReorderLevel(String(ing.reorderLevel));
    setIngUnitCost(String(ing.unitCostRs));
    setIngModalOpen(true);
  };

  const handleSaveIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingName.trim() || savingIng) return;
    setSavingIng(true);
    try {
      const payload = {
        name: ingName.trim(),
        unit: ingUnit,
        supplierId: ingSupplierId || null,
        currentStock: Number(ingCurrentStock) || 0,
        reorderLevel: Number(ingReorderLevel) || 0,
        unitCostRs: Number(ingUnitCost) || 0,
      };
      const res = editingIng
        ? await apiFetch(`/api/inventory/ingredients/${editingIng.id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await apiFetch('/api/inventory/ingredients', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save ingredient');
      setSnapshot(json.snapshot);
      setIngModalOpen(false);
      pushToast({
        title: editingIng ? 'Ingredient Updated' : 'Ingredient Added',
        description: `${ingName.trim()} saved to local inventory.`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Save Failed',
        description: err instanceof Error ? err.message : 'Unable to save ingredient.',
        variant: 'error',
      });
    } finally {
      setSavingIng(false);
    }
  };

  const handleDeleteIngredient = async (ing: IngredientItem) => {
    try {
      const res = await apiFetch(`/api/inventory/ingredients/${ing.id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to delete ingredient');
      setSnapshot(json.snapshot);
      pushToast({
        title: 'Ingredient Archived',
        description: `${ing.name} removed from active stock ledger.`,
        variant: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Delete Failed',
        description: err instanceof Error ? err.message : 'Unable to delete ingredient.',
        variant: 'error',
      });
    }
  };

  const openAdjustModal = (ing: IngredientItem, defaultType: 'ADJUSTMENT' | 'WASTAGE') => {
    setAdjustTarget(ing);
    setAdjustType(defaultType);
    setAdjustDirection(defaultType === 'WASTAGE' ? 'SUB' : 'ADD');
    setAdjustQty('1');
    setAdjustNote('');
  };

  const handleConfirmAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || savingAdj) return;
    const rawQty = Number(adjustQty);
    if (!rawQty || rawQty <= 0) return;

    const delta =
      adjustType === 'WASTAGE' || adjustDirection === 'SUB' ? -Math.abs(rawQty) : Math.abs(rawQty);

    setSavingAdj(true);
    try {
      const res = await apiFetch(`/api/inventory/ingredients/${adjustTarget.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          movementType: adjustType,
          quantityDelta: delta,
          note: adjustNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Adjustment failed');
      setSnapshot(json.snapshot);
      setAdjustTarget(null);
      pushToast({
        title: adjustType === 'WASTAGE' ? 'Wastage Logged' : 'Stock Adjusted',
        description: `${adjustTarget.name} (${delta > 0 ? '+' : ''}${delta} ${adjustTarget.unit})`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Stock Update Failed',
        description: err instanceof Error ? err.message : 'Unable to update stock.',
        variant: 'error',
      });
    } finally {
      setSavingAdj(false);
    }
  };

  const handleSaveRecipe = async () => {
    if (!activeRecipe || savingRecipe) return;
    const validItems = recipeDraftLines
      .map((l) => ({
        ingredientId: l.ingredientId,
        quantity: Number(l.quantity),
      }))
      .filter((l) => l.ingredientId && l.quantity > 0);

    setSavingRecipe(true);
    try {
      const res = await apiFetch(`/api/inventory/recipes/${activeRecipe.productId}`, {
        method: 'PUT',
        body: JSON.stringify({
          notes: recipeNotes.trim(),
          items: validItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to save recipe');
      setSnapshot(json.snapshot);
      pushToast({
        title: 'Recipe BOM Saved',
        description: `${activeRecipe.productName} auto-deducts ${validItems.length} ingredient(s) per order.`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Recipe Save Failed',
        description: err instanceof Error ? err.message : 'Unable to save recipe.',
        variant: 'error',
      });
    } finally {
      setSavingRecipe(false);
    }
  };

  const draftEstimatedCostRs = useMemo(() => {
    const ings = snapshot?.ingredients ?? [];
    return recipeDraftLines.reduce((sum, line) => {
      const ing = ings.find((i) => i.id === line.ingredientId);
      const qty = Number(line.quantity) || 0;
      if (!ing || qty <= 0) return sum;
      return sum + Math.round(qty * ing.unitCostRs);
    }, 0);
  }, [recipeDraftLines, snapshot]);

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          accent
          title="Stock Valuation"
          value={formatPKR(stats.totalValuationRs)}
          subtitle={`${snapshot?.ingredients.length ?? 0} tracked raw ingredients`}
          icon={<Package className="w-5 h-5" />}
        />
        <KpiCard
          title="Low Stock Alerts"
          value={String(stats.lowStockCount)}
          subtitle="At or below reorder threshold"
          delta={stats.lowStockCount > 0 ? 'Reorder due' : 'Healthy'}
          deltaPositive={stats.lowStockCount === 0}
          icon={<AlertTriangle className="w-5 h-5" />}
        />
        <KpiCard
          title="Configured BOM Recipes"
          value={`${stats.activeRecipesCount}/${snapshot?.recipes.length ?? 0}`}
          subtitle="Auto-deducted on kitchen tickets"
          icon={<ChefHat className="w-5 h-5" />}
        />
        <KpiCard
          title="Recent Ledger Entries"
          value={String(stats.movementsCount)}
          subtitle="Receipts, deductions & wastage"
          icon={<History className="w-5 h-5" />}
        />
      </div>

      {/* Sub-tab & Action Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#1C1C1C]">
          {(
            [
              ['ledger', 'Stock Ledger'],
              ['alerts', `Low Stock (${stats.lowStockCount})`],
              ['recipes', 'Dish Recipes (BOM)'],
              ['movements', 'Movement Audit'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap',
                tab === key
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(tab === 'ledger' || tab === 'alerts') && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ingredient or vendor..."
                className="h-9 pl-8 pr-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 w-56"
              />
            </div>
          )}

          {canManagePurchasing && (
            <Button variant="outline" size="sm" onClick={() => setActiveRoute('suppliers')}>
              <Layers className="w-4 h-4" />
              <span>Create Purchase Order</span>
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={openCreateIngredient}>
            <Plus className="w-4 h-4" />
            <span>Add Ingredient</span>
          </Button>
        </div>
      </Card>

      {loading && !snapshot ? (
        <Card className="p-8 text-center text-xs text-neutral-500">
          Loading MySQL stock ledger & BOM recipes...
        </Card>
      ) : null}

      {/* Stock Ledger & Low Stock Views */}
      {(tab === 'ledger' || tab === 'alerts') && snapshot && (
        <Card className="overflow-hidden">
          {filteredIngredients.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Package className="w-6 h-6" />}
                title={tab === 'alerts' ? 'No Low Stock Alerts' : 'No Ingredients Found'}
                description={
                  tab === 'alerts'
                    ? 'Every raw ingredient is stocked above its reorder threshold.'
                    : 'Add raw ingredients or clear your search filter.'
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F8F8] dark:bg-[#1C1C1C] text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Ingredient</th>
                    <th className="py-3 px-4 font-semibold">Preferred Vendor</th>
                    <th className="py-3 px-4 font-semibold">On Hand</th>
                    <th className="py-3 px-4 font-semibold">Reorder Level</th>
                    <th className="py-3 px-4 font-semibold">Unit Cost</th>
                    <th className="py-3 px-4 font-semibold">Stock Value</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                  {filteredIngredients.map((ing) => (
                    <tr
                      key={ing.id}
                      className="hover:bg-neutral-50/80 dark:hover:bg-[#1C1C1C]/50 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#0A0A0A] dark:text-white">
                            {ing.name}
                          </span>
                          {ing.isLowStock && <StatusTag tone="amber" label="Low Stock" />}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-neutral-600 dark:text-neutral-300">
                        {ing.supplierName}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular font-bold">
                        <span className={ing.isLowStock ? 'text-amber-600 dark:text-amber-400' : ''}>
                          {ing.currentStock} {ing.unit}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-neutral-500">
                        {ing.reorderLevel} {ing.unit}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular">
                        {formatPKR(ing.unitCostRs)}/{ing.unit}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular font-semibold">
                        {formatPKR(ing.stockValueRs)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openAdjustModal(ing, 'ADJUSTMENT')}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>Adjust</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openAdjustModal(ing, 'WASTAGE')}
                          >
                            <span>Wastage</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditIngredient(ing)}
                          >
                            Edit
                          </Button>
                          {canManagePurchasing && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleDeleteIngredient(ing)}
                              aria-label={`Archive ${ing.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-red-500" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Dish Recipes (BOM) Editor */}
      {tab === 'recipes' && snapshot && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5 p-4 space-y-2 max-h-[620px] overflow-y-auto">
            <p className="text-xs font-semibold text-neutral-500 px-2 pb-1">
              Menu Dishes ({snapshot.recipes.length})
            </p>
            {snapshot.recipes.map((rec) => {
              const active = rec.productId === selectedProductId;
              return (
                <button
                  key={rec.productId}
                  onClick={() => setSelectedProductId(rec.productId)}
                  className={cn(
                    'w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-3',
                    active
                      ? 'bg-[#FFF0E5] border-[#FF6B00]/40 dark:bg-[#FF6B00]/15 dark:border-[#FF6B00]/40'
                      : 'bg-[#F8F8F8] dark:bg-[#1C1C1C] border-transparent hover:border-neutral-300 dark:hover:border-neutral-700'
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0A0A0A] dark:text-white truncate">
                      {rec.productName}
                    </p>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      {rec.categoryName} · {formatPKR(rec.menuPriceRs)}
                    </p>
                  </div>
                  <StatusTag
                    tone={rec.items.length > 0 ? 'emerald' : 'neutral'}
                    label={rec.items.length > 0 ? `${rec.items.length} items` : 'No BOM'}
                  />
                </button>
              );
            })}
          </Card>

          <Card className="lg:col-span-7 p-6 space-y-5">
            {activeRecipe ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-neutral-200 dark:border-neutral-800">
                  <div>
                    <h3 className="text-lg font-bold font-display">{activeRecipe.productName}</h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Menu Price: <span className="font-mono-tabular font-semibold">{formatPKR(activeRecipe.menuPriceRs)}</span> · Est. Recipe Cost:{' '}
                      <span className="font-mono-tabular font-semibold text-[#FF6B00]">
                        {formatPKR(draftEstimatedCostRs)}
                      </span>{' '}
                      ({activeRecipe.menuPriceRs > 0 ? Math.round((draftEstimatedCostRs / activeRecipe.menuPriceRs) * 100) : 0}% food cost)
                    </p>
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    disabled={savingRecipe}
                    onClick={() => void handleSaveRecipe()}
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingRecipe ? 'Saving...' : 'Save Dish Recipe'}</span>
                  </Button>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    Prep & Portion Yield Notes
                  </label>
                  <input
                    type="text"
                    value={recipeNotes}
                    onChange={(e) => setRecipeNotes(e.target.value)}
                    placeholder="e.g., 1 portion weight, garnish specs..."
                    className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                      Bill of Materials (Deducted per 1 portion sold)
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setRecipeDraftLines((prev) => [
                          ...prev,
                          {
                            ingredientId: snapshot.ingredients[0]?.id ?? '',
                            quantity: '0.1',
                          },
                        ])
                      }
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Ingredient</span>
                    </Button>
                  </div>

                  {recipeDraftLines.length === 0 ? (
                    <div className="p-6 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] text-center text-xs text-neutral-500">
                      No BOM ingredients configured for this dish yet. Click "Add Ingredient" to enable automatic kitchen deduction.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {recipeDraftLines.map((line, idx) => {
                        const ingObj = snapshot.ingredients.find((i) => i.id === line.ingredientId);
                        return (
                          <div
                            key={idx}
                            className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C]"
                          >
                            <div className="col-span-6">
                              <select
                                value={line.ingredientId}
                                onChange={(e) =>
                                  setRecipeDraftLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, ingredientId: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full h-9 px-2.5 rounded-lg text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
                              >
                                {snapshot.ingredients.map((ing) => (
                                  <option key={ing.id} value={ing.id}>
                                    {ing.name} ({ing.unit})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="col-span-4 flex items-center gap-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0.001"
                                value={line.quantity}
                                onChange={(e) =>
                                  setRecipeDraftLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, quantity: e.target.value } : row
                                    )
                                  )
                                }
                                className="w-full h-9 px-2.5 rounded-lg text-xs font-mono-tabular bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
                              />
                              <span className="text-[11px] text-neutral-500 shrink-0">
                                {ingObj?.unit ?? ''}
                              </span>
                            </div>
                            <div className="col-span-2 flex justify-end">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setRecipeDraftLines((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5 text-red-500" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <p className="text-xs text-neutral-500">Select a dish on the left to edit its recipe.</p>
            )}
          </Card>
        </div>
      )}

      {/* Stock Movement Audit View */}
      {tab === 'movements' && snapshot && (
        <Card className="overflow-hidden">
          {snapshot.movements.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<History className="w-6 h-6" />}
                title="No Stock Movements Yet"
                description="Receiving purchase orders, placing kitchen orders with BOM recipes, or manual adjustments will log here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F8F8] dark:bg-[#1C1C1C] text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Timestamp</th>
                    <th className="py-3 px-4 font-semibold">Ingredient</th>
                    <th className="py-3 px-4 font-semibold">Movement Type</th>
                    <th className="py-3 px-4 font-semibold">Qty Change</th>
                    <th className="py-3 px-4 font-semibold">Reference / Note</th>
                    <th className="py-3 px-4 font-semibold">Staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                  {snapshot.movements.map((m) => {
                    const isPositive = m.quantityDelta >= 0;
                    const tone =
                      m.movementType === 'PURCHASE_RECEIPT'
                        ? 'emerald'
                        : m.movementType === 'WASTAGE'
                          ? 'red'
                          : m.movementType === 'RECIPE_DEDUCTION'
                            ? 'orange'
                            : 'blue';
                    return (
                      <tr key={m.id}>
                        <td className="py-3 px-4 font-mono-tabular text-neutral-500">
                          {m.createdAt}
                        </td>
                        <td className="py-3 px-4 font-semibold">{m.ingredientName}</td>
                        <td className="py-3 px-4">
                          <StatusTag tone={tone} label={m.movementType.replace('_', ' ')} />
                        </td>
                        <td className="py-3 px-4 font-mono-tabular font-bold">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1',
                              isPositive
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            )}
                          >
                            {isPositive ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            {isPositive ? '+' : ''}
                            {m.quantityDelta} {m.unit}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-neutral-600 dark:text-neutral-300">
                          {m.referenceId || m.referenceType || '—'}
                        </td>
                        <td className="py-3 px-4 text-neutral-500">{m.performedBy}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Add / Edit Ingredient Modal */}
      <ModalDialog
        open={ingModalOpen}
        onClose={() => setIngModalOpen(false)}
        title={editingIng ? `Edit ${editingIng.name}` : 'Add Raw Ingredient'}
        subtitle="Track unit cost in PKR, reorder alerts, and preferred vendor"
      >
        <form onSubmit={(e) => void handleSaveIngredient(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Ingredient Name</label>
            <input
              type="text"
              required
              value={ingName}
              onChange={(e) => setIngName(e.target.value)}
              placeholder="e.g., Fresh Coriander & Mint Bundle"
              className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Unit of Measure</label>
              <select
                value={ingUnit}
                onChange={(e) => setIngUnit(e.target.value)}
                className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              >
                {(snapshot?.units ?? ['kg', 'g', 'L', 'ml', 'pcs']).map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Preferred Vendor</label>
              <select
                value={ingSupplierId}
                onChange={(e) => setIngSupplierId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              >
                <option value="">Unassigned</option>
                {(snapshot?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {!editingIng && (
              <div>
                <label className="block text-xs font-semibold mb-1.5">Opening Stock</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={ingCurrentStock}
                  onChange={(e) => setIngCurrentStock(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl text-xs font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1.5">Reorder Threshold</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={ingReorderLevel}
                onChange={(e) => setIngReorderLevel(e.target.value)}
                className="w-full h-10 px-3 rounded-xl text-xs font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div className={editingIng ? 'col-span-2' : ''}>
              <label className="block text-xs font-semibold mb-1.5">Unit Cost (PKR)</label>
              <input
                type="number"
                min="0"
                required
                value={ingUnitCost}
                onChange={(e) => setIngUnitCost(e.target.value)}
                className="w-full h-10 px-3 rounded-xl text-xs font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIngModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingIng}>
              {savingIng ? 'Saving...' : editingIng ? 'Save Changes' : 'Create Ingredient'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Stock Adjustment / Wastage Modal */}
      <ModalDialog
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? `${adjustTarget.name} — Stock Adjustment` : 'Stock Adjustment'}
        subtitle={
          adjustTarget
            ? `Current on hand: ${adjustTarget.currentStock} ${adjustTarget.unit}`
            : undefined
        }
      >
        {adjustTarget && (
          <form onSubmit={(e) => void handleConfirmAdjustment(e)} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustType('ADJUSTMENT')}
                className={cn(
                  'py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer',
                  adjustType === 'ADJUSTMENT'
                    ? 'bg-[#FFF0E5] text-[#FF6B00] border-[#FF6B00]/40 dark:bg-[#FF6B00]/15'
                    : 'bg-[#F8F8F8] dark:bg-[#1C1C1C] border-transparent text-neutral-500'
                )}
              >
                Count Adjustment
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdjustType('WASTAGE');
                  setAdjustDirection('SUB');
                }}
                className={cn(
                  'py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer',
                  adjustType === 'WASTAGE'
                    ? 'bg-red-50 text-red-600 border-red-300 dark:bg-red-500/15 dark:text-red-400'
                    : 'bg-[#F8F8F8] dark:bg-[#1C1C1C] border-transparent text-neutral-500'
                )}
              >
                Spoilage / Wastage
              </button>
            </div>

            {adjustType === 'ADJUSTMENT' && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustDirection('ADD')}
                  className={cn(
                    'py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer',
                    adjustDirection === 'ADD'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-400'
                      : 'bg-[#F8F8F8] dark:bg-[#1C1C1C] border-transparent text-neutral-500'
                  )}
                >
                  + Add Stock
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustDirection('SUB')}
                  className={cn(
                    'py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer',
                    adjustDirection === 'SUB'
                      ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'bg-[#F8F8F8] dark:bg-[#1C1C1C] border-transparent text-neutral-500'
                  )}
                >
                  - Deduct Stock
                </button>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Quantity ({adjustTarget.unit})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={adjustQty}
                onChange={(e) => setAdjustQty(e.target.value)}
                className="w-full h-10 px-3 rounded-xl text-xs font-mono-tabular bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Reason / Audit Note</label>
              <input
                type="text"
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder={
                  adjustType === 'WASTAGE'
                    ? 'e.g., Freezer thaw spoilage or prep burn'
                    : 'e.g., Closing physical cycle count'
                }
                className="w-full h-10 px-3 rounded-xl text-xs bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAdjustTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={adjustType === 'WASTAGE' ? 'danger' : 'primary'}
                disabled={savingAdj}
              >
                {savingAdj ? 'Recording...' : 'Confirm Stock Entry'}
              </Button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
};
