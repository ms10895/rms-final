import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Clock,
  Edit3,
  FolderPlus,
  Layers,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { formatPKR } from '../../lib/currency';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type {
  KitchenStation,
  MenuCategoryRecord,
  MenuItem,
  ModifierGroupRecord,
} from '../../types/rms';
import { Button, Card, EmptyState, ModalDialog, StatusTag } from '../ui/Primitives';

const STATIONS: KitchenStation[] = ['General', 'Grill', 'Fryer', 'Pizza', 'Drinks', 'Desserts'];

const productFormSchema = z.object({
  name: z.string().trim().min(2, 'Dish name must be at least 2 characters').max(100),
  categoryId: z.string().min(1, 'Select a category'),
  station: z.enum(['General', 'Grill', 'Fryer', 'Pizza', 'Drinks', 'Desserts']),
  priceRs: z.number().min(0, 'Price cannot be negative').max(500000),
  prepMinutes: z.number().int().min(1, 'Min 1 minute').max(180),
  description: z.string().trim().max(400),
  imageUrl: z.string().trim().max(400),
  available: z.boolean(),
});

type ProductFormValues = z.infer<typeof productFormSchema>;

const categoryFormSchema = z.object({
  name: z.string().trim().min(2, 'Category name is required').max(60),
  sortOrder: z.number().int().min(0).max(999),
});

type CategoryFormValues = z.infer<typeof categoryFormSchema>;

interface VariantDraft {
  id?: string;
  name: string;
  priceDeltaRs: number;
}

interface ModifierOptionDraft {
  name: string;
  priceRs: number;
}

export const MenuManagementView: React.FC = () => {
  const { authUser, apiFetch, fetchBootstrap, pushToast } = useRmsStore();
  const [tab, setTab] = useState<'dishes' | 'categories' | 'modifiers'>('dishes');
  const [categories, setCategories] = useState<MenuCategoryRecord[]>([]);
  const [products, setProducts] = useState<MenuItem[]>([]);
  const [modifierGroups, setModifierGroups] = useState<ModifierGroupRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [filterStation, setFilterStation] = useState('ALL');

  // Dish modal state
  const [dishModalOpen, setDishModalOpen] = useState(false);
  const [editingDish, setEditingDish] = useState<MenuItem | null>(null);
  const [variantDrafts, setVariantDrafts] = useState<VariantDraft[]>([]);
  const [selectedModifierGroups, setSelectedModifierGroups] = useState<string[]>([]);
  const [savingDish, setSavingDish] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const imageFileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Category modal state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<MenuCategoryRecord | null>(null);
  const [savingCategory, setSavingCategory] = useState(false);

  // Modifier group modal state
  const [modModalOpen, setModModalOpen] = useState(false);
  const [modName, setModName] = useState('');
  const [modMaxSelect, setModMaxSelect] = useState(3);
  const [modOptions, setModOptions] = useState<ModifierOptionDraft[]>([
    { name: '', priceRs: 0 },
  ]);
  const [savingMod, setSavingMod] = useState(false);

  const canEdit =
    authUser?.role === 'OWNER' || authUser?.role === 'ADMIN' || authUser?.role === 'MANAGER';

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/menu');
      if (!res.ok) throw new Error('Unable to load menu catalog');
      const data = (await res.json()) as {
        categories: MenuCategoryRecord[];
        products: MenuItem[];
        modifierGroups: ModifierGroupRecord[];
      };
      setCategories(data.categories);
      setProducts(data.products);
      setModifierGroups(data.modifierGroups);
    } catch (error) {
      pushToast({
        title: 'Menu Load Failed',
        description: error instanceof Error ? error.message : 'Unable to fetch catalog.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, pushToast]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const dishForm = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      name: '',
      categoryId: '',
      station: 'General',
      priceRs: 0,
      prepMinutes: 12,
      description: '',
      imageUrl: '',
      available: true,
    },
  });

  const watchedImageUrl = dishForm.watch('imageUrl');

  const handleDishImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type.toLowerCase())) {
      pushToast({
        title: 'Unsupported File Type',
        description: 'Please select a JPG, PNG, WebP, or GIF image.',
        variant: 'error',
      });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      pushToast({
        title: 'Image Too Large',
        description: 'Please choose an image smaller than 5 MB.',
        variant: 'error',
      });
      return;
    }

    setUploadingImage(true);
    try {
      const res = await apiFetch('/api/menu/upload-image', {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to upload image.');
      }
      dishForm.setValue('imageUrl', data.url, { shouldDirty: true, shouldValidate: true });
      pushToast({
        title: 'Image Uploaded',
        description: `${file.name} uploaded and attached to this dish.`,
        variant: 'success',
      });
    } catch (error) {
      pushToast({
        title: 'Upload Failed',
        description: error instanceof Error ? error.message : 'Unable to upload image.',
        variant: 'error',
      });
    } finally {
      setUploadingImage(false);
    }
  };

  const catForm = useForm<CategoryFormValues>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: { name: '', sortOrder: 1 },
  });

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const catOk = filterCategory === 'ALL' || p.categoryId === filterCategory;
      const stationOk = filterStation === 'ALL' || p.station === filterStation;
      const searchOk =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q);
      return catOk && stationOk && searchOk;
    });
  }, [products, search, filterCategory, filterStation]);

  const openCreateDish = () => {
    setEditingDish(null);
    dishForm.reset({
      name: '',
      categoryId: categories[0]?.id ?? '',
      station: 'General',
      priceRs: 1200,
      prepMinutes: 15,
      description: '',
      imageUrl: '',
      available: true,
    });
    setVariantDrafts([]);
    setSelectedModifierGroups([]);
    setDishModalOpen(true);
  };

  const openEditDish = (item: MenuItem) => {
    setEditingDish(item);
    dishForm.reset({
      name: item.name,
      categoryId: item.categoryId ?? categories[0]?.id ?? '',
      station: item.station,
      priceRs: item.priceRs,
      prepMinutes: item.prepMinutes,
      description: item.description,
      imageUrl: item.imageUrl ?? '',
      available: item.available,
    });
    setVariantDrafts(
      (item.variants ?? []).map((v) => ({
        id: v.id,
        name: v.name,
        priceDeltaRs: v.priceDeltaRs,
      }))
    );
    setSelectedModifierGroups(item.modifierGroupIds ?? []);
    setDishModalOpen(true);
  };

  const submitDish = async (values: ProductFormValues) => {
    setSavingDish(true);
    try {
      const cleanVariants = variantDrafts
        .filter((v) => v.name.trim().length > 0)
        .map((v) => ({
          id: v.id,
          name: v.name.trim(),
          priceDeltaRs: Number.isFinite(v.priceDeltaRs) ? Math.round(v.priceDeltaRs) : 0,
        }));

      const payload = {
        ...values,
        imageUrl: values.imageUrl.trim() || null,
        variants: cleanVariants,
        modifierGroupIds: selectedModifierGroups,
      };

      const res = await apiFetch(
        editingDish ? `/api/menu/products/${editingDish.id}` : '/api/menu/products',
        {
          method: editingDish ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save dish');

      pushToast({
        title: editingDish ? 'Dish Updated' : 'Dish Added',
        description: `${values.name} saved to the menu catalog.`,
        variant: 'success',
      });
      setDishModalOpen(false);
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Save Failed',
        description: error instanceof Error ? error.message : 'Unable to save dish.',
        variant: 'error',
      });
    } finally {
      setSavingDish(false);
    }
  };

  const toggleDishAvailability = async (item: MenuItem) => {
    try {
      const res = await apiFetch(`/api/menu/products/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ available: !item.available }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Unable to update availability');
      }
      pushToast({
        title: item.available ? 'Marked Unavailable (86’d)' : 'Marked Available',
        description: `${item.name} updated for Waiter & POS terminals.`,
        variant: 'info',
      });
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Update Failed',
        description: error instanceof Error ? error.message : 'Unable to update dish.',
        variant: 'error',
      });
    }
  };

  const deleteDish = async (item: MenuItem) => {
    try {
      const res = await apiFetch(`/api/menu/products/${item.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to delete dish');
      pushToast({
        title: 'Dish Removed',
        description: `${item.name} archived from active menu.`,
        variant: 'info',
      });
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Delete Failed',
        description: error instanceof Error ? error.message : 'Unable to remove dish.',
        variant: 'error',
      });
    }
  };

  const openCreateCategory = () => {
    setEditingCategory(null);
    catForm.reset({ name: '', sortOrder: categories.length + 1 });
    setCatModalOpen(true);
  };

  const openEditCategory = (cat: MenuCategoryRecord) => {
    setEditingCategory(cat);
    catForm.reset({ name: cat.name, sortOrder: cat.sortOrder });
    setCatModalOpen(true);
  };

  const submitCategory = async (values: CategoryFormValues) => {
    setSavingCategory(true);
    try {
      const res = await apiFetch(
        editingCategory ? `/api/menu/categories/${editingCategory.id}` : '/api/menu/categories',
        {
          method: editingCategory ? 'PATCH' : 'POST',
          body: JSON.stringify(values),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save category');
      pushToast({
        title: editingCategory ? 'Category Updated' : 'Category Created',
        description: `${values.name} saved.`,
        variant: 'success',
      });
      setCatModalOpen(false);
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Category Error',
        description: error instanceof Error ? error.message : 'Unable to save category.',
        variant: 'error',
      });
    } finally {
      setSavingCategory(false);
    }
  };

  const toggleCategoryActive = async (cat: MenuCategoryRecord) => {
    try {
      const res = await apiFetch(`/api/menu/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !cat.isActive }),
      });
      if (!res.ok) throw new Error('Unable to update category');
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Category Error',
        description: error instanceof Error ? error.message : 'Unable to update category.',
        variant: 'error',
      });
    }
  };

  const deleteCategory = async (cat: MenuCategoryRecord) => {
    try {
      const res = await apiFetch(`/api/menu/categories/${cat.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to delete category');
      pushToast({
        title: 'Category Removed',
        description: `${cat.name} archived.`,
        variant: 'info',
      });
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Cannot Delete Category',
        description: error instanceof Error ? error.message : 'Category still contains dishes.',
        variant: 'error',
      });
    }
  };

  const submitModifierGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOptions = modOptions
      .filter((o) => o.name.trim().length > 0)
      .map((o) => ({ name: o.name.trim(), priceRs: Math.max(0, Math.round(o.priceRs || 0)) }));

    if (modName.trim().length < 2 || cleanOptions.length === 0) {
      pushToast({
        title: 'Incomplete Modifier Group',
        description: 'Enter a group name and at least one add-on option.',
        variant: 'error',
      });
      return;
    }

    setSavingMod(true);
    try {
      const res = await apiFetch('/api/menu/modifiers', {
        method: 'POST',
        body: JSON.stringify({
          name: modName.trim(),
          maxSelect: Math.max(1, Math.round(modMaxSelect)),
          options: cleanOptions,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save modifier group');
      pushToast({
        title: 'Modifier Group Created',
        description: `${modName.trim()} (${cleanOptions.length} options) saved.`,
        variant: 'success',
      });
      setModModalOpen(false);
      setModName('');
      setModMaxSelect(3);
      setModOptions([{ name: '', priceRs: 0 }]);
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Save Failed',
        description: error instanceof Error ? error.message : 'Unable to create modifier group.',
        variant: 'error',
      });
    } finally {
      setSavingMod(false);
    }
  };

  const deleteModifierGroup = async (group: ModifierGroupRecord) => {
    try {
      const res = await apiFetch(`/api/menu/modifiers/${group.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Unable to delete modifier group');
      pushToast({
        title: 'Modifier Group Deleted',
        description: `${group.name} removed.`,
        variant: 'info',
      });
      await Promise.all([loadCatalog(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Delete Failed',
        description: error instanceof Error ? error.message : 'Unable to remove modifier group.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <Card className="p-6 bg-ember-gradient text-white border-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#FF8C32] font-semibold">
            <UtensilsCrossed className="w-4 h-4" />
            <span>Menu Catalog, Variants & Kitchen Routing</span>
          </div>
          <h2 className="text-xl font-bold font-display">Menu & Catalog Management</h2>
          <p className="text-xs text-white/75 max-w-2xl">
            Manage dishes in PKR (stored as exact integer paisa), configure portion variants,
            assign kitchen display stations, and control instant availability across Waiter & POS.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button variant="dark" onClick={openCreateCategory} className="whitespace-nowrap">
              <FolderPlus className="w-4 h-4" />
              <span>New Category</span>
            </Button>
            <Button variant="primary" onClick={openCreateDish} className="whitespace-nowrap">
              <Plus className="w-4 h-4" />
              <span>Add Dish</span>
            </Button>
          </div>
        )}
      </Card>

      {/* Tabs + Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 w-fit overflow-x-auto">
          {[
            { id: 'dishes', label: `Dishes & Pricing (${products.length})` },
            { id: 'categories', label: `Categories (${categories.length})` },
            { id: 'modifiers', label: `Modifier Groups (${modifierGroups.length})` },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as typeof tab)}
              className={cn(
                'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                tab === item.id
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'dishes' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search dishes..."
                className="w-full h-9 pl-9 pr-3 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
              />
            </div>

            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              aria-label="Filter by category"
              className="h-9 px-3 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
            >
              <option value="ALL">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={filterStation}
              onChange={(e) => setFilterStation(e.target.value)}
              aria-label="Filter by station"
              className="h-9 px-3 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
            >
              <option value="ALL">All Stations</option>
              {STATIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* TAB 1: DISHES & PRICING */}
      {tab === 'dishes' && (
        <Card className="overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-neutral-500">
              Loading menu catalog...
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon={<UtensilsCrossed className="w-6 h-6" />}
                title="No dishes match these filters"
                description="Clear the search filter or add a new dish to your restaurant menu."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                    <th className="py-3 px-4 font-semibold">Dish</th>
                    <th className="py-3 px-4 font-semibold">Category</th>
                    <th className="py-3 px-4 font-semibold">KDS Station</th>
                    <th className="py-3 px-4 font-semibold">Variants & Add-ons</th>
                    <th className="py-3 px-4 font-semibold text-right">Base Price</th>
                    <th className="py-3 px-4 font-semibold">Availability</th>
                    {canEdit && <th className="py-3 px-4 font-semibold text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                  {filteredProducts.map((item) => (
                    <tr
                      key={item.id}
                      className={cn(
                        'hover:bg-neutral-50/70 dark:hover:bg-[#161616] transition-colors',
                        !item.available && 'opacity-70'
                      )}
                    >
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="flex items-center gap-3">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-xl object-cover shrink-0 border border-neutral-200 dark:border-neutral-800"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15 text-[#FF6B00] flex items-center justify-center shrink-0">
                              <UtensilsCrossed className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-bold text-[#0A0A0A] dark:text-white truncate">
                              {item.name}
                            </p>
                            <p className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5">
                              <Clock className="w-3 h-3" />
                              <span>{item.prepMinutes} min prep</span>
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                        {item.category}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <StatusTag tone="neutral" label={item.station} />
                      </td>
                      <td className="py-3.5 px-4 text-neutral-500 whitespace-nowrap">
                        <span>{item.variants?.length ?? 0} sizes</span>
                        <span> · </span>
                        <span>{item.modifiers?.length ?? 0} add-ons</span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-[#FF6B00] whitespace-nowrap">
                        {formatPKR(item.priceRs)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {canEdit ? (
                          <button
                            onClick={() => void toggleDishAvailability(item)}
                            className="cursor-pointer"
                            title="Toggle dish availability"
                          >
                            <StatusTag
                              tone={item.available ? 'emerald' : 'red'}
                              label={item.available ? 'In Stock' : "86'd / Out"}
                            />
                          </button>
                        ) : (
                          <StatusTag
                            tone={item.available ? 'emerald' : 'red'}
                            label={item.available ? 'In Stock' : "86'd / Out"}
                          />
                        )}
                      </td>
                      {canEdit && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEditDish(item)}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void deleteDish(item)}
                              aria-label={`Delete ${item.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-red-500" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 2: CATEGORIES */}
      {tab === 'categories' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                  <th className="py-3 px-4 font-semibold">Order</th>
                  <th className="py-3 px-4 font-semibold">Category Name</th>
                  <th className="py-3 px-4 font-semibold">Dishes</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  {canEdit && <th className="py-3 px-4 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-neutral-50/70 dark:hover:bg-[#161616]">
                    <td className="py-3.5 px-4 font-mono-tabular text-neutral-500">
                      #{cat.sortOrder}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-[#0A0A0A] dark:text-white flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-[#FF6B00]" />
                      <span>{cat.name}</span>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-neutral-600 dark:text-neutral-300">
                      {cat.productCount}
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        disabled={!canEdit}
                        onClick={() => void toggleCategoryActive(cat)}
                        className={canEdit ? 'cursor-pointer' : 'cursor-default'}
                      >
                        <StatusTag
                          tone={cat.isActive ? 'emerald' : 'neutral'}
                          label={cat.isActive ? 'Active' : 'Hidden'}
                        />
                      </button>
                    </td>
                    {canEdit && (
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditCategory(cat)}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Rename</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void deleteCategory(cat)}
                            aria-label={`Delete ${cat.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-500" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* TAB 3: MODIFIER GROUPS */}
      {tab === 'modifiers' && (
        <div className="space-y-4">
          {canEdit && (
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setModModalOpen(true)}>
                <Plus className="w-4 h-4" />
                <span>Create Modifier Group</span>
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {modifierGroups.map((group) => (
              <Card key={group.id} className="p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold font-display flex items-center gap-1.5">
                        <SlidersHorizontal className="w-4 h-4 text-[#FF6B00]" />
                        <span>{group.name}</span>
                      </h3>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Max select: {group.maxSelect} options
                      </p>
                    </div>
                    {canEdit && (
                      <button
                        onClick={() => void deleteModifierGroup(group)}
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                        aria-label={`Delete ${group.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {group.options.map((opt) => (
                      <div
                        key={opt.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-neutral-700 dark:text-neutral-200">{opt.name}</span>
                        <span className="font-mono-tabular font-semibold text-[#FF6B00]">
                          +{formatPKR(opt.priceRs)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT DISH */}
      <ModalDialog
        open={dishModalOpen}
        onClose={() => setDishModalOpen(false)}
        title={editingDish ? `Edit ${editingDish.name}` : 'Add New Menu Dish'}
        subtitle="Prices are stored in exact integer paisa (PKR) and synced across Waiter, KDS, and POS."
      >
        <form onSubmit={dishForm.handleSubmit(submitDish)} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Dish Name</label>
              <input
                {...dishForm.register('name')}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                placeholder="e.g. Lahori Chargha Platter"
              />
              {dishForm.formState.errors.name && (
                <p className="text-[11px] text-red-500 mt-1">
                  {dishForm.formState.errors.name.message}
                </p>
              )}
            </div>

            <div>
              <label className="block font-semibold mb-1">Category</label>
              <select
                {...dishForm.register('categoryId')}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1">KDS Station</label>
              <select
                {...dishForm.register('station')}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              >
                {STATIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1">Base Price (PKR)</label>
              <input
                type="number"
                {...dishForm.register('priceRs', { valueAsNumber: true })}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">Prep Time (minutes)</label>
              <input
                type="number"
                {...dishForm.register('prepMinutes', { valueAsNumber: true })}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Description</label>
              <textarea
                rows={2}
                {...dishForm.register('description')}
                className="w-full p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                placeholder="Short culinary description for waiters and guests..."
              />
            </div>

            <div className="sm:col-span-2 space-y-2">
              <div className="flex items-center justify-between">
                <label className="block font-semibold">Dish Image (Upload or URL)</label>
                {watchedImageUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      dishForm.setValue('imageUrl', '', { shouldDirty: true, shouldValidate: true })
                    }
                    className="text-[11px] font-medium text-neutral-500 hover:text-red-500 cursor-pointer"
                  >
                    Clear Image
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                {watchedImageUrl?.trim() ? (
                  <img
                    src={watchedImageUrl.trim()}
                    alt="Dish preview"
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-xl object-cover shrink-0 border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-[#1C1C1C]"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15 text-[#FF6B00] flex items-center justify-center shrink-0">
                    <UtensilsCrossed className="w-5 h-5" />
                  </div>
                )}

                <div className="flex-1 flex flex-col sm:flex-row gap-2">
                  <input
                    {...dishForm.register('imageUrl')}
                    className="flex-1 h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                    placeholder="/src/assets/images/... or paste image URL"
                  />
                  <input
                    ref={imageFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(e) => void handleDishImageUpload(e)}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={uploadingImage}
                    onClick={() => imageFileInputRef.current?.click()}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingImage ? 'Uploading...' : 'Upload from System'}</span>
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-neutral-500">
                Choose a JPG, PNG, or WebP photo from your device (up to 5 MB) or paste an image path/URL.
              </p>
            </div>
          </div>

          {/* Portion Variants */}
          <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center justify-between">
              <span className="font-semibold flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#FF6B00]" />
                <span>Portion Variants ({variantDrafts.length})</span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setVariantDrafts((prev) => [...prev, { name: '', priceDeltaRs: 0 }])
                }
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Size</span>
              </Button>
            </div>
            {variantDrafts.map((v, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  value={v.name}
                  onChange={(e) =>
                    setVariantDrafts((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                    )
                  }
                  placeholder="e.g. Full Kg"
                  className="col-span-6 h-9 px-2.5 rounded-lg bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                />
                <input
                  type="number"
                  value={v.priceDeltaRs}
                  onChange={(e) =>
                    setVariantDrafts((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, priceDeltaRs: Number(e.target.value) } : row
                      )
                    )
                  }
                  placeholder="+/- Rs"
                  className="col-span-4 h-9 px-2.5 rounded-lg bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={() =>
                    setVariantDrafts((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="col-span-2 h-9 flex items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          {/* Modifier Groups */}
          {modifierGroups.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <p className="font-semibold">Attach Modifier Groups</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {modifierGroups.map((g) => {
                  const checked = selectedModifierGroups.includes(g.id);
                  return (
                    <label
                      key={g.id}
                      className={cn(
                        'p-2.5 rounded-xl border flex items-center gap-2 cursor-pointer',
                        checked
                          ? 'border-[#FF6B00] bg-[#FFF0E5]/50 dark:bg-[#FF6B00]/10'
                          : 'border-neutral-200 dark:border-neutral-800'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedModifierGroups((prev) =>
                            checked ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                          )
                        }
                        className="accent-[#FF6B00]"
                      />
                      <span className="truncate font-medium">{g.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              {...dishForm.register('available')}
              className="accent-[#FF6B00]"
            />
            <span className="font-semibold">Available for immediate ordering</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDishModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingDish}>
              {savingDish ? 'Saving...' : editingDish ? 'Save Changes' : 'Create Dish'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* MODAL: ADD / EDIT CATEGORY */}
      <ModalDialog
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={editingCategory ? 'Update Menu Category' : 'Create Menu Category'}
      >
        <form onSubmit={catForm.handleSubmit(submitCategory)} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Category Name</label>
            <input
              {...catForm.register('name')}
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              placeholder="e.g. Tandoor & Kebabs"
            />
            {catForm.formState.errors.name && (
              <p className="text-[11px] text-red-500 mt-1">
                {catForm.formState.errors.name.message}
              </p>
            )}
          </div>
          <div>
            <label className="block font-semibold mb-1">Sort Order</label>
            <input
              type="number"
              {...catForm.register('sortOrder', { valueAsNumber: true })}
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCatModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingCategory}>
              {savingCategory ? 'Saving...' : 'Save Category'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* MODAL: CREATE MODIFIER GROUP */}
      <ModalDialog
        open={modModalOpen}
        onClose={() => setModModalOpen(false)}
        title="Create Add-on Modifier Group"
      >
        <form onSubmit={submitModifierGroup} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Group Name</label>
              <input
                value={modName}
                onChange={(e) => setModName(e.target.value)}
                placeholder="e.g. Beverage Upgrades"
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Max Select</label>
              <input
                type="number"
                min={1}
                max={20}
                value={modMaxSelect}
                onChange={(e) => setModMaxSelect(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Add-on Options</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setModOptions((prev) => [...prev, { name: '', priceRs: 0 }])}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Option</span>
              </Button>
            </div>
            {modOptions.map((opt, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  value={opt.name}
                  onChange={(e) =>
                    setModOptions((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                    )
                  }
                  placeholder="Option name (e.g. Extra Cheese)"
                  className="col-span-7 h-9 px-2.5 rounded-lg bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                />
                <input
                  type="number"
                  min={0}
                  value={opt.priceRs}
                  onChange={(e) =>
                    setModOptions((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, priceRs: Number(e.target.value) } : row
                      )
                    )
                  }
                  placeholder="Rs."
                  className="col-span-3 h-9 px-2.5 rounded-lg bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={() =>
                    setModOptions((prev) =>
                      prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev
                    )
                  }
                  className="col-span-2 h-9 flex items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setModModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingMod}>
              {savingMod ? 'Saving...' : 'Create Group'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
