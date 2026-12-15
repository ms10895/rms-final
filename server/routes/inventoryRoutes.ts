import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import { recordAuditLog, requireAuth, requireRoles } from '../auth.ts';

export const inventoryRouter = Router();

const toPaisa = (rs: number) => Math.round(rs * 100);
const fromPaisa = (paisa: number) => Math.round(paisa / 100);
const roundQty = (n: number) => Math.round(n * 1000) / 1000;

const UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'pack', 'bottle'] as const;

const createIngredientSchema = z.object({
  name: z.string().trim().min(2, 'Ingredient name is required').max(100),
  unit: z.enum(UNITS),
  supplierId: z.string().trim().nullable().optional(),
  currentStock: z.number().min(0).max(1_000_000),
  reorderLevel: z.number().min(0).max(1_000_000),
  unitCostRs: z.number().min(0).max(10_000_000),
});

const updateIngredientSchema = z.object({
  name: z.string().trim().min(2, 'Ingredient name is required').max(100),
  unit: z.enum(UNITS),
  supplierId: z.string().trim().nullable().optional(),
  reorderLevel: z.number().min(0).max(1_000_000),
  unitCostRs: z.number().min(0).max(10_000_000),
});

const adjustStockSchema = z.object({
  movementType: z.enum(['ADJUSTMENT', 'WASTAGE']),
  quantityDelta: z.number().refine((v) => v !== 0 && Number.isFinite(v), 'Quantity change cannot be zero'),
  note: z.string().trim().max(120).optional(),
});

const upsertRecipeSchema = z.object({
  notes: z.string().trim().max(240).optional(),
  items: z.array(
    z.object({
      ingredientId: z.string().trim().min(1),
      quantity: z.number().positive('Quantity per serving must be greater than zero').max(10_000),
    })
  ),
});

const supplierSchema = z.object({
  name: z.string().trim().min(2, 'Vendor name is required').max(100),
  contactName: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(100).optional(),
  address: z.string().trim().max(200).optional(),
});

const createPoSchema = z.object({
  supplierId: z.string().trim().min(1, 'Supplier is required'),
  status: z.enum(['DRAFT', 'ORDERED']).default('ORDERED'),
  items: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1),
        quantity: z.number().positive('Quantity must be greater than zero').max(100_000),
        unitCostRs: z.number().min(0).max(10_000_000),
      })
    )
    .min(1, 'Add at least one ingredient line item'),
});

/**
 * Automatically deducts BOM ingredient quantities from branch stock inside an active MySQL transaction
 * whenever a kitchen order is submitted. Clamps remaining stock at 0 so service is never blocked.
 */
export async function deductRecipeStockForOrder(
  tx: ReturnType<typeof getMySqlDb>,
  branchId: string,
  orderNumber: string,
  items: { productId: string; quantity: number }[],
  performedById: string | null
) {
  const selectRecipeItems = tx.prepare(
    `SELECT ri.ingredient_id, ri.quantity
     FROM recipes r
     JOIN recipe_items ri ON ri.recipe_id = r.id
     JOIN ingredients i ON i.id = ri.ingredient_id
     WHERE r.product_id = ? AND i.branch_id = ? AND i.deleted_at IS NULL`
  );
  const selectStock = tx.prepare(`SELECT current_stock FROM ingredients WHERE id = ?`);
  const updateStock = tx.prepare(
    `UPDATE ingredients SET current_stock = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
  );
  const insertMovement = tx.prepare(
    `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity_delta, reference_type, reference_id, performed_by_id)
     VALUES (?, ?, 'RECIPE_DEDUCTION', ?, 'ORDER', ?, ?)`
  );

  // Aggregate total deduction per ingredient across all lines in this order batch
  const totalsByIngredient = new Map<string, number>();
  for (const line of items) {
    const bomRows = await selectRecipeItems.all(line.productId, branchId) as {
      ingredient_id: string;
      quantity: number;
    }[];
    for (const bom of bomRows) {
      const deduct = roundQty(bom.quantity * line.quantity);
      if (deduct <= 0) continue;
      totalsByIngredient.set(
        bom.ingredient_id,
        roundQty((totalsByIngredient.get(bom.ingredient_id) ?? 0) + deduct)
      );
    }
  }

  for (const [ingredientId, deductQty] of totalsByIngredient.entries()) {
    const ing = await selectStock.get(ingredientId) as { current_stock: number } | undefined;
    if (!ing) continue;
    const nextStock = Math.max(0, roundQty(ing.current_stock - deductQty));
    await updateStock.run(nextStock, ingredientId);
    await insertMovement.run(
      `sm-${crypto.randomUUID().slice(0, 8)}`,
      ingredientId,
      -deductQty,
      orderNumber,
      performedById
    );
  }
}

export async function loadInventorySnapshot(branchId = 'br-gulberg') {
  const db = getMySqlDb();

  const supplierRows = await db
    .prepare(
      `SELECT s.id, s.name, s.contact_name, s.phone, s.email, s.address, s.created_at,
              (SELECT COUNT(*) FROM ingredients i WHERE i.supplier_id = s.id AND i.deleted_at IS NULL) AS ingredients_count
       FROM suppliers s
       WHERE s.branch_id = ? AND s.deleted_at IS NULL
       ORDER BY s.name ASC`
    )
    .all(branchId) as {
      id: string;
      name: string;
      contact_name: string | null;
      phone: string | null;
      email: string | null;
      address: string | null;
      created_at: string;
      ingredients_count: number;
    }[];

  const ingredientRows = await db
    .prepare(
      `SELECT i.id, i.name, i.unit, i.supplier_id, COALESCE(s.name, 'Unassigned') AS supplier_name,
              i.current_stock, i.reorder_level, i.unit_cost_paisa, i.updated_at
       FROM ingredients i
       LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.deleted_at IS NULL
       WHERE i.branch_id = ? AND i.deleted_at IS NULL
       ORDER BY (i.current_stock <= i.reorder_level) DESC, i.name ASC`
    )
    .all(branchId) as {
      id: string;
      name: string;
      unit: string;
      supplier_id: string | null;
      supplier_name: string;
      current_stock: number;
      reorder_level: number;
      unit_cost_paisa: number;
      updated_at: string;
    }[];

  const productRows = await db
    .prepare(
      `SELECT p.id, p.name, p.price_paisa, p.station, COALESCE(c.name, 'Menu') AS category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.branch_id = ? AND p.deleted_at IS NULL
       ORDER BY c.sort_order ASC, p.name ASC`
    )
    .all(branchId) as {
      id: string;
      name: string;
      price_paisa: number;
      station: string;
      category_name: string;
    }[];

  const recipeRows = await db
    .prepare(
      `SELECT r.id, r.product_id, r.notes, r.updated_at
       FROM recipes r
       JOIN products p ON p.id = r.product_id
       WHERE p.branch_id = ? AND p.deleted_at IS NULL`
    )
    .all(branchId) as {
      id: string;
      product_id: string;
      notes: string | null;
      updated_at: string;
    }[];

  const recipeItemRows = await db
    .prepare(
      `SELECT ri.id, ri.recipe_id, ri.ingredient_id, ri.quantity,
              i.name AS ingredient_name, i.unit, i.unit_cost_paisa
       FROM recipe_items ri
       JOIN ingredients i ON i.id = ri.ingredient_id
       WHERE i.branch_id = ? AND i.deleted_at IS NULL
       ORDER BY i.name ASC`
    )
    .all(branchId) as {
      id: string;
      recipe_id: string;
      ingredient_id: string;
      quantity: number;
      ingredient_name: string;
      unit: string;
      unit_cost_paisa: number;
    }[];

  const itemsByRecipe = new Map<string, typeof recipeItemRows>();
  for (const item of recipeItemRows) {
    const arr = itemsByRecipe.get(item.recipe_id) ?? [];
    arr.push(item);
    itemsByRecipe.set(item.recipe_id, arr);
  }

  const recipeByProduct = new Map<string, (typeof recipeRows)[number]>();
  for (const r of recipeRows) {
    recipeByProduct.set(r.product_id, r);
  }

  const recipes = productRows.map((p) => {
    const rec = recipeByProduct.get(p.id);
    const items = rec ? (itemsByRecipe.get(rec.id) ?? []) : [];
    const estimatedCostPaisa = items.reduce(
      (sum, it) => sum + Math.round(it.quantity * it.unit_cost_paisa),
      0
    );
    return {
      productId: p.id,
      productName: p.name,
      categoryName: p.category_name,
      station: p.station,
      menuPriceRs: fromPaisa(p.price_paisa),
      recipeId: rec?.id ?? null,
      notes: rec?.notes ?? '',
      estimatedCostRs: fromPaisa(estimatedCostPaisa),
      foodCostPercent:
        p.price_paisa > 0 ? Math.round((estimatedCostPaisa / p.price_paisa) * 100) : 0,
      items: items.map((it) => ({
        id: it.id,
        ingredientId: it.ingredient_id,
        ingredientName: it.ingredient_name,
        unit: it.unit,
        quantity: roundQty(it.quantity),
        lineCostRs: fromPaisa(Math.round(it.quantity * it.unit_cost_paisa)),
      })),
    };
  });

  const movementRows = await db
    .prepare(
      `SELECT sm.id, sm.ingredient_id, i.name AS ingredient_name, i.unit,
              sm.movement_type, sm.quantity_delta, sm.reference_type, sm.reference_id,
              COALESCE(u.name, 'System') AS performed_by, sm.created_at
       FROM stock_movements sm
       JOIN ingredients i ON i.id = sm.ingredient_id
       LEFT JOIN users u ON u.id = sm.performed_by_id
       WHERE i.branch_id = ?
       ORDER BY sm.created_at DESC, sm.id DESC
       LIMIT 60`
    )
    .all(branchId) as {
      id: string;
      ingredient_id: string;
      ingredient_name: string;
      unit: string;
      movement_type: 'PURCHASE_RECEIPT' | 'RECIPE_DEDUCTION' | 'ADJUSTMENT' | 'WASTAGE';
      quantity_delta: number;
      reference_type: string | null;
      reference_id: string | null;
      performed_by: string;
      created_at: string;
    }[];

  return {
    units: UNITS,
    suppliers: supplierRows.map((s) => ({
      id: s.id,
      name: s.name,
      contactName: s.contact_name ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      address: s.address ?? '',
      ingredientsCount: s.ingredients_count,
    })),
    ingredients: ingredientRows.map((ing) => ({
      id: ing.id,
      name: ing.name,
      unit: ing.unit,
      supplierId: ing.supplier_id,
      supplierName: ing.supplier_name,
      currentStock: roundQty(ing.current_stock),
      reorderLevel: roundQty(ing.reorder_level),
      unitCostRs: fromPaisa(ing.unit_cost_paisa),
      stockValueRs: fromPaisa(Math.round(ing.current_stock * ing.unit_cost_paisa)),
      isLowStock: ing.current_stock <= ing.reorder_level,
      updatedAt: ing.updated_at,
    })),
    recipes,
    movements: movementRows.map((m) => ({
      id: m.id,
      ingredientId: m.ingredient_id,
      ingredientName: m.ingredient_name,
      unit: m.unit,
      movementType: m.movement_type,
      quantityDelta: roundQty(m.quantity_delta),
      referenceType: m.reference_type ?? '',
      referenceId: m.reference_id ?? '',
      performedBy: m.performed_by,
      createdAt: m.created_at,
    })),
  };
}

export async function loadSuppliersAndPurchaseOrders(branchId = 'br-gulberg') {
  const db = getMySqlDb();
  const inv = await loadInventorySnapshot(branchId);

  const poRows = await db
    .prepare(
      `SELECT po.id, po.po_number, po.supplier_id, s.name AS supplier_name,
              po.status, po.total_paisa, po.received_at, po.created_at
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       WHERE po.branch_id = ?
       ORDER BY po.created_at DESC, po.id DESC`
    )
    .all(branchId) as {
      id: string;
      po_number: string;
      supplier_id: string;
      supplier_name: string;
      status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
      total_paisa: number;
      received_at: string | null;
      created_at: string;
    }[];

  const poItemRows = await db
    .prepare(
      `SELECT pi.id, pi.purchase_order_id, pi.ingredient_id, i.name AS ingredient_name,
              i.unit, pi.quantity, pi.unit_cost_paisa
       FROM purchase_items pi
       JOIN purchase_orders po ON po.id = pi.purchase_order_id
       JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE po.branch_id = ?`
    )
    .all(branchId) as {
      id: string;
      purchase_order_id: string;
      ingredient_id: string;
      ingredient_name: string;
      unit: string;
      quantity: number;
      unit_cost_paisa: number;
    }[];

  const itemsByPo = new Map<string, typeof poItemRows>();
  for (const row of poItemRows) {
    const list = itemsByPo.get(row.purchase_order_id) ?? [];
    list.push(row);
    itemsByPo.set(row.purchase_order_id, list);
  }

  return {
    suppliers: inv.suppliers,
    ingredients: inv.ingredients,
    purchaseOrders: poRows.map((po) => ({
      id: po.id,
      poNumber: po.po_number,
      supplierId: po.supplier_id,
      supplierName: po.supplier_name,
      status: po.status,
      totalRs: fromPaisa(po.total_paisa),
      receivedAt: po.received_at,
      createdAt: po.created_at,
      items: (itemsByPo.get(po.id) ?? []).map((it) => ({
        id: it.id,
        ingredientId: it.ingredient_id,
        ingredientName: it.ingredient_name,
        unit: it.unit,
        quantity: roundQty(it.quantity),
        unitCostRs: fromPaisa(it.unit_cost_paisa),
        lineTotalRs: fromPaisa(Math.round(it.quantity * it.unit_cost_paisa)),
      })),
    })),
  };
}

inventoryRouter.use(requireAuth);

// --- Inventory & Recipes ---
inventoryRouter.get(
  '/inventory',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    try {
      res.json(await loadInventorySnapshot(req.authUser?.branchId ?? 'br-gulberg'));
    } catch (error) {
      console.error('Inventory load error:', error);
      res.status(500).json({ error: 'Unable to load inventory and recipe catalog.' });
    }
  }
);

inventoryRouter.post(
  '/inventory/ingredients',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    const parsed = createIngredientSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ingredient details.' });
      return;
    }

    const actor = req.authUser!;
    const { name, unit, supplierId, currentStock, reorderLevel, unitCostRs } = parsed.data;
    const id = `ing-${crypto.randomUUID().slice(0, 8)}`;

    try {
      await withMySqlTransaction(async (tx) => {
        if (supplierId) {
          const sup = await tx
            .prepare(`SELECT id FROM suppliers WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
            .get(supplierId, actor.branchId);
          if (!sup) {
            throw new Error('SUPPLIER_NOT_FOUND');
          }
        }

        await tx.prepare(
          `INSERT INTO ingredients (id, branch_id, supplier_id, name, unit, current_stock, reorder_level, unit_cost_paisa)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          actor.branchId,
          supplierId || null,
          name,
          unit,
          roundQty(currentStock),
          roundQty(reorderLevel),
          toPaisa(unitCostRs)
        );

        if (currentStock > 0) {
          await tx.prepare(
            `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity_delta, reference_type, reference_id, performed_by_id)
             VALUES (?, ?, 'ADJUSTMENT', ?, 'MANUAL', 'Opening Stock', ?)`
          ).run(`sm-${crypto.randomUUID().slice(0, 8)}`, id, roundQty(currentStock), actor.id);
        }
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'CREATE_INGREDIENT',
        entityType: 'Ingredient',
        entityId: id,
        details: `Added ingredient "${name}" (${roundQty(currentStock)} ${unit}, reorder at ${roundQty(reorderLevel)} ${unit})`,
      });

      res.status(201).json({ id, snapshot: await loadInventorySnapshot(actor.branchId) });
    } catch (error) {
      if (error instanceof Error && error.message === 'SUPPLIER_NOT_FOUND') {
        res.status(404).json({ error: 'Selected supplier was not found.' });
        return;
      }
      console.error('Create ingredient error:', error);
      res.status(500).json({ error: 'Unable to create ingredient.' });
    }
  }
);

inventoryRouter.patch(
  '/inventory/ingredients/:id',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    const parsed = updateIngredientSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ingredient details.' });
      return;
    }

    const actor = req.authUser!;
    const db = getMySqlDb();
    const existing = await db
      .prepare(`SELECT id FROM ingredients WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
      .get(req.params.id, actor.branchId) as { id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    const { name, unit, supplierId, reorderLevel, unitCostRs } = parsed.data;
    if (supplierId) {
      const sup = await db
        .prepare(`SELECT id FROM suppliers WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
        .get(supplierId, actor.branchId);
      if (!sup) {
        res.status(404).json({ error: 'Selected supplier was not found.' });
        return;
      }
    }

    await db.prepare(
      `UPDATE ingredients
       SET name = ?, unit = ?, supplier_id = ?, reorder_level = ?, unit_cost_paisa = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = ?`
    ).run(name, unit, supplierId || null, roundQty(reorderLevel), toPaisa(unitCostRs), existing.id);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_INGREDIENT',
      entityType: 'Ingredient',
      entityId: existing.id,
      details: `Updated ingredient "${name}" (reorder ${roundQty(reorderLevel)} ${unit}, Rs. ${Math.round(unitCostRs)}/${unit})`,
    });

    res.json({ snapshot: await loadInventorySnapshot(actor.branchId) });
  }
);

inventoryRouter.post(
  '/inventory/ingredients/:id/adjust',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    const parsed = adjustStockSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stock adjustment.' });
      return;
    }

    const actor = req.authUser!;
    const { movementType, quantityDelta, note } = parsed.data;
    const normalizedDelta =
      movementType === 'WASTAGE' ? -Math.abs(roundQty(quantityDelta)) : roundQty(quantityDelta);

    try {
      const result = await withMySqlTransaction(async (tx) => {
        const ing = await tx
          .prepare(
            `SELECT id, name, unit, current_stock
             FROM ingredients
             WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
          )
          .get(req.params.id, actor.branchId) as
          | { id: string; name: string; unit: string; current_stock: number }
          | undefined;

        if (!ing) {
          throw new Error('INGREDIENT_NOT_FOUND');
        }

        const nextStock = roundQty(ing.current_stock + normalizedDelta);
        if (nextStock < 0) {
          throw new Error(`INSUFFICIENT_STOCK:${ing.current_stock} ${ing.unit}`);
        }

        await tx.prepare(
          `UPDATE ingredients SET current_stock = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
        ).run(nextStock, ing.id);

        await tx.prepare(
          `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity_delta, reference_type, reference_id, performed_by_id)
           VALUES (?, ?, ?, ?, 'MANUAL', ?, ?)`
        ).run(
          `sm-${crypto.randomUUID().slice(0, 8)}`,
          ing.id,
          movementType,
          normalizedDelta,
          note || (movementType === 'WASTAGE' ? 'Kitchen Wastage' : 'Manual Count Adjustment'),
          actor.id
        );

        return { id: ing.id, name: ing.name, unit: ing.unit, nextStock };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: movementType === 'WASTAGE' ? 'LOG_STOCK_WASTAGE' : 'ADJUST_STOCK',
        entityType: 'Ingredient',
        entityId: result.id,
        details: `${result.name}: ${normalizedDelta > 0 ? '+' : ''}${normalizedDelta} ${result.unit} -> ${result.nextStock} ${result.unit}${note ? ` (${note})` : ''}`,
      });

      res.json({ snapshot: await loadInventorySnapshot(actor.branchId) });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'INGREDIENT_NOT_FOUND') {
          res.status(404).json({ error: 'Ingredient not found.' });
          return;
        }
        if (error.message.startsWith('INSUFFICIENT_STOCK:')) {
          const avail = error.message.slice('INSUFFICIENT_STOCK:'.length);
          res.status(400).json({ error: `Cannot deduct below zero (only ${avail} available).` });
          return;
        }
      }
      console.error('Adjust stock error:', error);
      res.status(500).json({ error: 'Unable to record stock adjustment.' });
    }
  }
);

inventoryRouter.delete(
  '/inventory/ingredients/:id',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const actor = req.authUser!;
    const db = getMySqlDb();

    const existing = await db
      .prepare(`SELECT id, name FROM ingredients WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
      .get(req.params.id, actor.branchId) as { id: string; name: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    await withMySqlTransaction(async (tx) => {
      await tx.prepare(`DELETE FROM recipe_items WHERE ingredient_id = ?`).run(existing.id);
      await tx.prepare(`UPDATE ingredients SET deleted_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(existing.id);
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'DELETE_INGREDIENT',
      entityType: 'Ingredient',
      entityId: existing.id,
      details: `Removed ingredient "${existing.name}"`,
    });

    res.json({ snapshot: await loadInventorySnapshot(actor.branchId) });
  }
);

inventoryRouter.put(
  '/inventory/recipes/:productId',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    const parsed = upsertRecipeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recipe items.' });
      return;
    }

    const actor = req.authUser!;
    const productId = req.params.productId;
    const { notes, items } = parsed.data;

    try {
      const productName = await withMySqlTransaction(async (tx) => {
        const prod = await tx
          .prepare(`SELECT id, name FROM products WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
          .get(productId, actor.branchId) as { id: string; name: string } | undefined;
        if (!prod) {
          throw new Error('PRODUCT_NOT_FOUND');
        }

        const deduped = new Map<string, number>();
        for (const item of items) {
          const ing = await tx
            .prepare(`SELECT id FROM ingredients WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
            .get(item.ingredientId, actor.branchId);
          if (!ing) {
            throw new Error('INGREDIENT_NOT_FOUND');
          }
          deduped.set(
            item.ingredientId,
            roundQty((deduped.get(item.ingredientId) ?? 0) + item.quantity)
          );
        }

        const existingRec = await tx
          .prepare(`SELECT id FROM recipes WHERE product_id = ?`)
          .get(productId) as { id: string } | undefined;

        const recipeId = existingRec?.id ?? `rec-${crypto.randomUUID().slice(0, 8)}`;
        if (existingRec) {
          await tx.prepare(
            `UPDATE recipes SET notes = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`
          ).run(notes || null, recipeId);
          await tx.prepare(`DELETE FROM recipe_items WHERE recipe_id = ?`).run(recipeId);
        } else {
          await tx.prepare(`INSERT INTO recipes (id, product_id, notes) VALUES (?, ?, ?)`).run(
            recipeId,
            productId,
            notes || null
          );
        }

        const insertRI = tx.prepare(
          `INSERT INTO recipe_items (id, recipe_id, ingredient_id, quantity) VALUES (?, ?, ?, ?)`
        );
        for (const [ingredientId, quantity] of deduped.entries()) {
          await insertRI.run(`ri-${crypto.randomUUID().slice(0, 8)}`, recipeId, ingredientId, quantity);
        }

        return prod.name;
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'UPDATE_DISH_RECIPE',
        entityType: 'Recipe',
        entityId: productId,
        details: `Updated BOM recipe for "${productName}" (${items.length} ingredient lines)`,
      });

      res.json({ snapshot: await loadInventorySnapshot(actor.branchId) });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'PRODUCT_NOT_FOUND') {
          res.status(404).json({ error: 'Dish not found.' });
          return;
        }
        if (error.message === 'INGREDIENT_NOT_FOUND') {
          res.status(404).json({ error: 'One or more recipe ingredients were not found.' });
          return;
        }
      }
      console.error('Update recipe error:', error);
      res.status(500).json({ error: 'Unable to save dish recipe.' });
    }
  }
);

// --- Suppliers & Purchase Orders ---
inventoryRouter.get(
  '/suppliers',
  requireRoles('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN'),
  async (req, res) => {
    try {
      res.json(await loadSuppliersAndPurchaseOrders(req.authUser?.branchId ?? 'br-gulberg'));
    } catch (error) {
      console.error('Load suppliers error:', error);
      res.status(500).json({ error: 'Unable to load suppliers and purchase orders.' });
    }
  }
);

inventoryRouter.post(
  '/suppliers',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const parsed = supplierSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid supplier details.' });
      return;
    }

    const actor = req.authUser!;
    const { name, contactName, phone, email, address } = parsed.data;
    const id = `sup-${crypto.randomUUID().slice(0, 8)}`;

    const db = getMySqlDb();
    await db.prepare(
      `INSERT INTO suppliers (id, branch_id, name, contact_name, phone, email, address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, actor.branchId, name, contactName || null, phone || null, email || null, address || null);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_SUPPLIER',
      entityType: 'Supplier',
      entityId: id,
      details: `Added vendor "${name}"`,
    });

    res.status(201).json({ id, data: await loadSuppliersAndPurchaseOrders(actor.branchId) });
  }
);

inventoryRouter.patch(
  '/suppliers/:id',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const parsed = supplierSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid supplier details.' });
      return;
    }

    const actor = req.authUser!;
    const db = getMySqlDb();
    const existing = await db
      .prepare(`SELECT id FROM suppliers WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
      .get(req.params.id, actor.branchId) as { id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }

    const { name, contactName, phone, email, address } = parsed.data;
    await db.prepare(
      `UPDATE suppliers
       SET name = ?, contact_name = ?, phone = ?, email = ?, address = ?
       WHERE id = ?`
    ).run(name, contactName || null, phone || null, email || null, address || null, existing.id);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_SUPPLIER',
      entityType: 'Supplier',
      entityId: existing.id,
      details: `Updated vendor "${name}"`,
    });

    res.json({ data: await loadSuppliersAndPurchaseOrders(actor.branchId) });
  }
);

inventoryRouter.delete(
  '/suppliers/:id',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const actor = req.authUser!;
    const db = getMySqlDb();
    const existing = await db
      .prepare(`SELECT id, name FROM suppliers WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
      .get(req.params.id, actor.branchId) as { id: string; name: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }

    await withMySqlTransaction(async (tx) => {
      await tx.prepare(`UPDATE ingredients SET supplier_id = NULL WHERE supplier_id = ?`).run(existing.id);
      await tx.prepare(`UPDATE suppliers SET deleted_at = CURRENT_TIMESTAMP(3) WHERE id = ?`).run(existing.id);
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'DELETE_SUPPLIER',
      entityType: 'Supplier',
      entityId: existing.id,
      details: `Archived vendor "${existing.name}"`,
    });

    res.json({ data: await loadSuppliersAndPurchaseOrders(actor.branchId) });
  }
);

inventoryRouter.post(
  '/purchase-orders',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const parsed = createPoSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid purchase order.' });
      return;
    }

    const actor = req.authUser!;
    const { supplierId, status, items } = parsed.data;

    try {
      const created = await withMySqlTransaction(async (tx) => {
        const supplier = await tx
          .prepare(`SELECT id, name FROM suppliers WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
          .get(supplierId, actor.branchId) as { id: string; name: string } | undefined;
        if (!supplier) {
          throw new Error('SUPPLIER_NOT_FOUND');
        }

        let totalPaisa = 0;
        const resolvedLines: { ingredientId: string; quantity: number; unitCostPaisa: number }[] = [];
        for (const item of items) {
          const ing = await tx
            .prepare(`SELECT id FROM ingredients WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
            .get(item.ingredientId, actor.branchId);
          if (!ing) {
            throw new Error('INGREDIENT_NOT_FOUND');
          }
          const qty = roundQty(item.quantity);
          const costPaisa = toPaisa(item.unitCostRs);
          totalPaisa += Math.round(qty * costPaisa);
          resolvedLines.push({ ingredientId: item.ingredientId, quantity: qty, unitCostPaisa: costPaisa });
        }

        const year = new Date().getFullYear();
        const prefix = `PO-${year}-`;
        const allCodes = await tx.prepare(`SELECT po_number FROM purchase_orders`).all() as { po_number: string }[];
        let maxNum = 100;
        for (const row of allCodes) {
          if (row.po_number.startsWith(prefix)) {
            const num = Number.parseInt(row.po_number.slice(prefix.length), 10);
            if (Number.isFinite(num) && num > maxNum) maxNum = num;
          }
        }
        const poNumber = `${prefix}${maxNum + 1}`;
        const poId = `po-${crypto.randomUUID().slice(0, 8)}`;

        await tx.prepare(
          `INSERT INTO purchase_orders (id, branch_id, supplier_id, po_number, status, total_paisa)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(poId, actor.branchId, supplier.id, poNumber, status, totalPaisa);

        const insertLine = tx.prepare(
          `INSERT INTO purchase_items (id, purchase_order_id, ingredient_id, quantity, unit_cost_paisa)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const line of resolvedLines) {
          await insertLine.run(
            `pi-${crypto.randomUUID().slice(0, 8)}`,
            poId,
            line.ingredientId,
            line.quantity,
            line.unitCostPaisa
          );
        }

        return { poId, poNumber, supplierName: supplier.name, totalPaisa };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'CREATE_PURCHASE_ORDER',
        entityType: 'PurchaseOrder',
        entityId: created.poId,
        details: `Created ${created.poNumber} for ${created.supplierName} (Rs. ${fromPaisa(created.totalPaisa)})`,
      });

      res.status(201).json({
        id: created.poId,
        poNumber: created.poNumber,
        data: await loadSuppliersAndPurchaseOrders(actor.branchId),
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'SUPPLIER_NOT_FOUND') {
          res.status(404).json({ error: 'Supplier not found.' });
          return;
        }
        if (error.message === 'INGREDIENT_NOT_FOUND') {
          res.status(404).json({ error: 'One or more ingredients were not found.' });
          return;
        }
      }
      console.error('Create PO error:', error);
      res.status(500).json({ error: 'Unable to create purchase order.' });
    }
  }
);

inventoryRouter.patch(
  '/purchase-orders/:id/receive',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const actor = req.authUser!;

    try {
      const received = await withMySqlTransaction(async (tx) => {
        const po = await tx
          .prepare(
            `SELECT id, po_number, status, total_paisa
             FROM purchase_orders
             WHERE id = ? AND branch_id = ?`
          )
          .get(req.params.id, actor.branchId) as
          | { id: string; po_number: string; status: string; total_paisa: number }
          | undefined;

        if (!po) {
          throw new Error('PO_NOT_FOUND');
        }
        if (po.status === 'RECEIVED') {
          throw new Error('PO_ALREADY_RECEIVED');
        }
        if (po.status === 'CANCELLED') {
          throw new Error('PO_CANCELLED');
        }

        const lines = await tx
          .prepare(
            `SELECT pi.ingredient_id, pi.quantity, pi.unit_cost_paisa, i.current_stock
             FROM purchase_items pi
             JOIN ingredients i ON i.id = pi.ingredient_id
             WHERE pi.purchase_order_id = ?`
          )
          .all(po.id) as {
            ingredient_id: string;
            quantity: number;
            unit_cost_paisa: number;
            current_stock: number;
          }[];

        const updateIng = tx.prepare(
          `UPDATE ingredients
           SET current_stock = ?, unit_cost_paisa = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        );
        const insertMove = tx.prepare(
          `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity_delta, reference_type, reference_id, performed_by_id)
           VALUES (?, ?, 'PURCHASE_RECEIPT', ?, 'PURCHASE_ORDER', ?, ?)`
        );

        for (const line of lines) {
          const nextStock = roundQty(line.current_stock + line.quantity);
          await updateIng.run(nextStock, line.unit_cost_paisa, line.ingredient_id);
          await insertMove.run(
            `sm-${crypto.randomUUID().slice(0, 8)}`,
            line.ingredient_id,
            roundQty(line.quantity),
            po.po_number,
            actor.id
          );
        }

        await tx.prepare(
          `UPDATE purchase_orders
           SET status = 'RECEIVED', received_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`
        ).run(po.id);

        return { poId: po.id, poNumber: po.po_number, linesCount: lines.length };
      });

      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'RECEIVE_PURCHASE_ORDER',
        entityType: 'PurchaseOrder',
        entityId: received.poId,
        details: `Received ${received.poNumber} into stock (${received.linesCount} ingredient lines)`,
      });

      res.json({ data: await loadSuppliersAndPurchaseOrders(actor.branchId) });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'PO_NOT_FOUND') {
          res.status(404).json({ error: 'Purchase order not found.' });
          return;
        }
        if (error.message === 'PO_ALREADY_RECEIVED') {
          res.status(409).json({ error: 'This purchase order has already been received into stock.' });
          return;
        }
        if (error.message === 'PO_CANCELLED') {
          res.status(409).json({ error: 'Cancelled purchase orders cannot be received.' });
          return;
        }
      }
      console.error('Receive PO error:', error);
      res.status(500).json({ error: 'Unable to receive purchase order.' });
    }
  }
);

inventoryRouter.patch(
  '/purchase-orders/:id/cancel',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  async (req, res) => {
    const actor = req.authUser!;
    const db = getMySqlDb();

    const po = await db
      .prepare(`SELECT id, po_number, status FROM purchase_orders WHERE id = ? AND branch_id = ?`)
      .get(req.params.id, actor.branchId) as
      | { id: string; po_number: string; status: string }
      | undefined;

    if (!po) {
      res.status(404).json({ error: 'Purchase order not found.' });
      return;
    }
    if (po.status === 'RECEIVED') {
      res.status(409).json({ error: 'Received purchase orders cannot be cancelled.' });
      return;
    }

    await db.prepare(`UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = ?`).run(po.id);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CANCEL_PURCHASE_ORDER',
      entityType: 'PurchaseOrder',
      entityId: po.id,
      details: `Cancelled ${po.po_number}`,
    });

    res.json({ data: await loadSuppliersAndPurchaseOrders(actor.branchId) });
  }
);
