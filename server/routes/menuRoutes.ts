import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { z } from 'zod';
import { getMySqlDb, withMySqlTransaction } from '../../db/mysql/client.ts';
import { recordAuditLog, requireAuth, requireRoles } from '../auth.ts';

export const menuRouter = Router();

const fromPaisa = (paisa: number) => Math.round(paisa / 100);
const toPaisa = (rs: number) => Math.round(rs * 100);

const STATIONS = ['General', 'Grill', 'Fryer', 'Pizza', 'Drinks', 'Desserts'] as const;

const categoryCreateSchema = z.object({
  name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(60),
  sortOrder: z.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
});

const categoryUpdateSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
});

const variantInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, 'Variant name is required').max(60),
  priceDeltaRs: z.number().int().min(-50000).max(500000),
});

const productCreateSchema = z.object({
  name: z.string().trim().min(2, 'Dish name must be at least 2 characters').max(100),
  categoryId: z.string().trim().min(1, 'Category is required'),
  station: z.enum(STATIONS),
  priceRs: z.number().min(0, 'Price cannot be negative').max(500000),
  prepMinutes: z.number().int().min(1).max(180),
  description: z.string().trim().max(400).optional(),
  imageUrl: z.string().trim().max(400).nullable().optional(),
  available: z.boolean().optional(),
  variants: z.array(variantInputSchema).max(12).optional(),
  modifierGroupIds: z.array(z.string()).max(12).optional(),
});

const productUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  categoryId: z.string().trim().min(1).optional(),
  station: z.enum(STATIONS).optional(),
  priceRs: z.number().min(0).max(500000).optional(),
  prepMinutes: z.number().int().min(1).max(180).optional(),
  description: z.string().trim().max(400).optional(),
  imageUrl: z.string().trim().max(400).nullable().optional(),
  available: z.boolean().optional(),
  variants: z.array(variantInputSchema).max(12).optional(),
  modifierGroupIds: z.array(z.string()).max(12).optional(),
});

const modifierGroupCreateSchema = z.object({
  name: z.string().trim().min(2, 'Modifier group name is required').max(60),
  maxSelect: z.number().int().min(1).max(20),
  options: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Option name is required').max(60),
        priceRs: z.number().min(0).max(100000),
      })
    )
    .min(1, 'Add at least one option')
    .max(20),
});

export async function loadMenuCatalog(branchId = 'br-gulberg') {
  const db = getMySqlDb();

  const categoryRows = await db
    .prepare(
      `SELECT c.id, c.name, c.sort_order, c.is_active,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS product_count
       FROM categories c
       WHERE c.branch_id = ? AND c.deleted_at IS NULL
       ORDER BY c.sort_order, c.name`
    )
    .all(branchId) as {
      id: string;
      name: string;
      sort_order: number;
      is_active: number;
      product_count: number;
    }[];

  const productRows = await db
    .prepare(
      `SELECT p.id, p.category_id, p.name, c.name AS category, p.station, p.price_paisa,
              p.description, p.image_url, p.is_available, p.prep_minutes
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.branch_id = ? AND p.deleted_at IS NULL AND c.deleted_at IS NULL
       ORDER BY c.sort_order, p.name`
    )
    .all(branchId) as {
      id: string;
      category_id: string;
      name: string;
      category: string;
      station: string;
      price_paisa: number;
      description: string;
      image_url: string | null;
      is_available: number;
      prep_minutes: number;
    }[];

  const variantRows = await db
    .prepare(
      `SELECT id, product_id, name, price_delta_paisa
       FROM product_variants
       ORDER BY sort_order, id`
    )
    .all() as {
      id: string;
      product_id: string;
      name: string;
      price_delta_paisa: number;
    }[];

  const modifierRows = await db
    .prepare(`SELECT id, name, max_select FROM modifiers WHERE branch_id = ? ORDER BY name`)
    .all(branchId) as { id: string; name: string; max_select: number }[];

  const modifierOptionRows = await db
    .prepare(`SELECT id, modifier_id, name, price_paisa FROM modifier_options ORDER BY id`)
    .all() as { id: string; modifier_id: string; name: string; price_paisa: number }[];

  const productModifierRows = await db
    .prepare(`SELECT product_id, modifier_id FROM product_modifiers`)
    .all() as { product_id: string; modifier_id: string }[];

  const modifierGroups = modifierRows.map((g) => ({
    id: g.id,
    name: g.name,
    maxSelect: g.max_select,
    options: modifierOptionRows
      .filter((o) => o.modifier_id === g.id)
      .map((o) => ({
        id: o.id,
        name: o.name,
        priceRs: fromPaisa(o.price_paisa),
      })),
  }));

  const categories = categoryRows.map((c) => ({
    id: c.id,
    name: c.name,
    sortOrder: c.sort_order,
    isActive: Boolean(c.is_active),
    productCount: Number(c.product_count ?? 0),
  }));

  const products = productRows.map((p) => {
    const variants = variantRows
      .filter((v) => v.product_id === p.id)
      .map((v) => ({
        id: v.id,
        name: v.name,
        priceDeltaRs: fromPaisa(v.price_delta_paisa),
      }));

    const linkedGroupIds = productModifierRows
      .filter((pm) => pm.product_id === p.id)
      .map((pm) => pm.modifier_id);

    const modifiers = modifierGroups
      .filter((g) => linkedGroupIds.includes(g.id))
      .flatMap((g) =>
        g.options.map((opt) => ({
          id: opt.id,
          name: opt.name,
          priceRs: opt.priceRs,
        }))
      );

    return {
      id: p.id,
      categoryId: p.category_id,
      name: p.name,
      category: p.category,
      station: p.station,
      priceRs: fromPaisa(p.price_paisa),
      description: p.description,
      imageUrl: p.image_url ?? undefined,
      available: Boolean(p.is_available),
      prepMinutes: p.prep_minutes,
      variants: variants.length > 0 ? variants : undefined,
      modifiers: modifiers.length > 0 ? modifiers : undefined,
      modifierGroupIds: linkedGroupIds,
    };
  });

  return { categories, products, modifierGroups };
}

menuRouter.use(requireAuth);

menuRouter.get('/', async (req, res) => {
  try {
    const catalog = await loadMenuCatalog(req.authUser?.branchId ?? 'br-gulberg');
    res.json(catalog);
  } catch (error) {
    console.error('Load menu catalog error:', error);
    res.status(500).json({ error: 'Unable to load menu catalog.' });
  }
});

menuRouter.post('/categories', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = categoryCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid category data.' });
    return;
  }

  const actor = req.authUser!;
  const db = getMySqlDb();
  const { name, sortOrder, isActive } = parsed.data;

  const duplicate = await db
    .prepare(
      `SELECT id FROM categories WHERE branch_id = ? AND lower(name) = ? AND deleted_at IS NULL`
    )
    .get(actor.branchId, name.toLowerCase()) as { id: string } | undefined;
  if (duplicate) {
    res.status(409).json({ error: 'A category with that name already exists.' });
    return;
  }

  const maxOrder = await db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories WHERE branch_id = ?`)
    .get(actor.branchId) as { m: number };

  const id = `cat-${crypto.randomUUID().slice(0, 8)}`;
  try {
    await db.prepare(
      `INSERT INTO categories (id, branch_id, name, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, actor.branchId, name, sortOrder ?? Number(maxOrder?.m ?? 0) + 1, isActive === false ? 0 : 1);

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_CATEGORY',
      entityType: 'Category',
      entityId: id,
      details: `Created menu category "${name}"`,
    });

    res.status(201).json({ id });
  } catch (error) {
    console.error('Create category error:', error);
    res.status(500).json({ error: 'Unable to create menu category.' });
  }
});

menuRouter.patch('/categories/:id', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = categoryUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid category update.' });
    return;
  }

  const actor = req.authUser!;
  const db = getMySqlDb();
  const existing = await db
    .prepare(`SELECT id, name, sort_order, is_active FROM categories WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
    .get(req.params.id, actor.branchId) as
    | { id: string; name: string; sort_order: number; is_active: number }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }

  const data = parsed.data;
  if (data.name) {
    const dup = await db
      .prepare(
        `SELECT id FROM categories WHERE branch_id = ? AND lower(name) = ? AND id != ? AND deleted_at IS NULL`
      )
      .get(actor.branchId, data.name.toLowerCase(), existing.id) as { id: string } | undefined;
    if (dup) {
      res.status(409).json({ error: 'Another category already uses that name.' });
      return;
    }
  }

  await db.prepare(
    `UPDATE categories SET name = ?, sort_order = ?, is_active = ? WHERE id = ?`
  ).run(
    data.name ?? existing.name,
    data.sortOrder ?? existing.sort_order,
    data.isActive === undefined ? existing.is_active : data.isActive ? 1 : 0,
    existing.id
  );

  await recordAuditLog({
    branchId: actor.branchId,
    actorId: actor.id,
    actorName: actor.name,
    action: 'UPDATE_CATEGORY',
    entityType: 'Category',
    entityId: existing.id,
    details: `Updated category "${data.name ?? existing.name}"`,
  });

  res.json({ ok: true });
});

menuRouter.delete('/categories/:id', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const actor = req.authUser!;
  const db = getMySqlDb();
  const existing = await db
    .prepare(`SELECT id, name FROM categories WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
    .get(req.params.id, actor.branchId) as { id: string; name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }

  const activeProducts = await db
    .prepare(`SELECT COUNT(*) AS c FROM products WHERE category_id = ? AND deleted_at IS NULL`)
    .get(existing.id) as { c: number };

  if (Number(activeProducts?.c ?? 0) > 0) {
    res.status(409).json({
      error: 'Move or delete all dishes in this category before deleting it.',
    });
    return;
  }

  await db.prepare(`UPDATE categories SET deleted_at = CURRENT_TIMESTAMP(3), is_active = 0 WHERE id = ?`).run(
    existing.id
  );

  await recordAuditLog({
    branchId: actor.branchId,
    actorId: actor.id,
    actorName: actor.name,
    action: 'DELETE_CATEGORY',
    entityType: 'Category',
    entityId: existing.id,
    details: `Archived category "${existing.name}"`,
  });

  res.json({ ok: true });
});

menuRouter.post('/products', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = productCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid dish payload.' });
    return;
  }

  const actor = req.authUser!;
  const data = parsed.data;
  const db = getMySqlDb();

  const categoryExists = await db
    .prepare(`SELECT id FROM categories WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
    .get(data.categoryId, actor.branchId) as { id: string } | undefined;
  if (!categoryExists) {
    res.status(400).json({ error: 'Selected category does not exist.' });
    return;
  }

  const productId = `menu-${crypto.randomUUID().slice(0, 8)}`;

  try {
    await withMySqlTransaction(async (tx) => {
      await tx.prepare(
        `INSERT INTO products (id, branch_id, category_id, name, description, station, price_paisa, prep_minutes, image_url, is_available)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        productId,
        actor.branchId,
        data.categoryId,
        data.name,
        data.description ?? '',
        data.station,
        toPaisa(data.priceRs),
        data.prepMinutes,
        data.imageUrl || null,
        data.available === false ? 0 : 1
      );

      if (data.variants && data.variants.length > 0) {
        const insertVar = tx.prepare(
          `INSERT INTO product_variants (id, product_id, name, price_delta_paisa, sort_order)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const [idx, v] of data.variants.entries()) {
          await insertVar.run(
            `var-${crypto.randomUUID().slice(0, 8)}`,
            productId,
            v.name,
            toPaisa(v.priceDeltaRs),
            idx + 1
          );
        }
      }

      if (data.modifierGroupIds && data.modifierGroupIds.length > 0) {
        const insertMod = tx.prepare(
          `INSERT IGNORE INTO product_modifiers (product_id, modifier_id)
           SELECT ?, id FROM modifiers WHERE id = ? AND branch_id = ?`
        );
        for (const modId of data.modifierGroupIds) {
          await insertMod.run(productId, modId, actor.branchId);
        }
      }
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_PRODUCT',
      entityType: 'Product',
      entityId: productId,
      details: `Added dish "${data.name}" at Rs. ${Math.round(data.priceRs)} (${data.station})`,
    });

    res.status(201).json({ id: productId });
  } catch (error) {
    console.error('Create product error:', error);
    res.status(500).json({ error: 'Unable to create menu item.' });
  }
});

menuRouter.patch('/products/:id', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = productUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid dish update.' });
    return;
  }

  const actor = req.authUser!;
  const db = getMySqlDb();
  const existing = await db
    .prepare(
      `SELECT id, category_id, name, description, station, price_paisa, prep_minutes, image_url, is_available
       FROM products
       WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`
    )
    .get(req.params.id, actor.branchId) as
    | {
        id: string;
        category_id: string;
        name: string;
        description: string;
        station: string;
        price_paisa: number;
        prep_minutes: number;
        image_url: string | null;
        is_available: number;
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Menu item not found.' });
    return;
  }

  const data = parsed.data;
  if (data.categoryId) {
    const cat = await db
      .prepare(`SELECT id FROM categories WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
      .get(data.categoryId, actor.branchId) as { id: string } | undefined;
    if (!cat) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
  }

  try {
    await withMySqlTransaction(async (tx) => {
      await tx.prepare(
        `UPDATE products
         SET category_id = ?, name = ?, description = ?, station = ?, price_paisa = ?,
             prep_minutes = ?, image_url = ?, is_available = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`
      ).run(
        data.categoryId ?? existing.category_id,
        data.name ?? existing.name,
        data.description ?? existing.description,
        data.station ?? existing.station,
        data.priceRs !== undefined ? toPaisa(data.priceRs) : existing.price_paisa,
        data.prepMinutes ?? existing.prep_minutes,
        data.imageUrl !== undefined ? data.imageUrl || null : existing.image_url,
        data.available === undefined ? existing.is_available : data.available ? 1 : 0,
        existing.id
      );

      if (data.variants !== undefined) {
        await tx.prepare(`DELETE FROM product_variants WHERE product_id = ?`).run(existing.id);
        const insertVar = tx.prepare(
          `INSERT INTO product_variants (id, product_id, name, price_delta_paisa, sort_order)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const [idx, v] of data.variants.entries()) {
          await insertVar.run(
            v.id && v.id.trim() ? v.id : `var-${crypto.randomUUID().slice(0, 8)}`,
            existing.id,
            v.name,
            toPaisa(v.priceDeltaRs),
            idx + 1
          );
        }
      }

      if (data.modifierGroupIds !== undefined) {
        await tx.prepare(`DELETE FROM product_modifiers WHERE product_id = ?`).run(existing.id);
        const insertMod = tx.prepare(
          `INSERT IGNORE INTO product_modifiers (product_id, modifier_id)
           SELECT ?, id FROM modifiers WHERE id = ? AND branch_id = ?`
        );
        for (const modId of data.modifierGroupIds) {
          await insertMod.run(existing.id, modId, actor.branchId);
        }
      }
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_PRODUCT',
      entityType: 'Product',
      entityId: existing.id,
      details: `Updated dish "${data.name ?? existing.name}"${data.available !== undefined ? ` (available=${data.available})` : ''}`,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Update product error:', error);
    res.status(500).json({ error: 'Unable to update menu item.' });
  }
});

menuRouter.delete('/products/:id', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const actor = req.authUser!;
  const db = getMySqlDb();
  const existing = await db
    .prepare(`SELECT id, name FROM products WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
    .get(req.params.id, actor.branchId) as { id: string; name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Menu item not found.' });
    return;
  }

  await db.prepare(`UPDATE products SET deleted_at = CURRENT_TIMESTAMP(3), is_available = 0 WHERE id = ?`).run(
    existing.id
  );

  await recordAuditLog({
    branchId: actor.branchId,
    actorId: actor.id,
    actorName: actor.name,
    action: 'DELETE_PRODUCT',
    entityType: 'Product',
    entityId: existing.id,
    details: `Removed dish "${existing.name}" from active catalog`,
  });

  res.json({ ok: true });
});

menuRouter.post('/modifiers', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const parsed = modifierGroupCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid modifier group.' });
    return;
  }

  const actor = req.authUser!;
  const { name, maxSelect, options } = parsed.data;
  const groupId = `mod-${crypto.randomUUID().slice(0, 8)}`;

  try {
    await withMySqlTransaction(async (tx) => {
      await tx.prepare(`INSERT INTO modifiers (id, branch_id, name, max_select) VALUES (?, ?, ?, ?)`).run(
        groupId,
        actor.branchId,
        name,
        maxSelect
      );

      const insertOpt = tx.prepare(
        `INSERT INTO modifier_options (id, modifier_id, name, price_paisa) VALUES (?, ?, ?, ?)`
      );
      for (const opt of options) {
        await insertOpt.run(`mo-${crypto.randomUUID().slice(0, 8)}`, groupId, opt.name, toPaisa(opt.priceRs));
      }
    });

    await recordAuditLog({
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_MODIFIER_GROUP',
      entityType: 'ModifierGroup',
      entityId: groupId,
      details: `Created modifier group "${name}" with ${options.length} options`,
    });

    res.status(201).json({ id: groupId });
  } catch (error) {
    console.error('Create modifier group error:', error);
    res.status(500).json({ error: 'Unable to create modifier group.' });
  }
});

menuRouter.delete('/modifiers/:id', requireRoles('OWNER', 'ADMIN', 'MANAGER'), async (req, res) => {
  const actor = req.authUser!;
  const db = getMySqlDb();
  const existing = await db
    .prepare(`SELECT id, name FROM modifiers WHERE id = ? AND branch_id = ?`)
    .get(req.params.id, actor.branchId) as { id: string; name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Modifier group not found.' });
    return;
  }

  await db.prepare(`DELETE FROM modifiers WHERE id = ?`).run(existing.id);

  await recordAuditLog({
    branchId: actor.branchId,
    actorId: actor.id,
    actorName: actor.name,
    action: 'DELETE_MODIFIER_GROUP',
    entityType: 'ModifierGroup',
    entityId: existing.id,
    details: `Deleted modifier group "${existing.name}"`,
  });

  res.json({ ok: true });
});

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function hasValidImageMagicBytes(buf: Buffer, ext: string): boolean {
  if (buf.length < 12) return false;
  if (ext === 'jpg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === 'webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (ext === 'gif') {
    const hdr = buf.subarray(0, 4).toString('ascii');
    return hdr === 'GIF8';
  }
  return false;
}

menuRouter.post(
  '/upload-image',
  requireRoles('OWNER', 'ADMIN', 'MANAGER'),
  express.raw({ type: Object.keys(ALLOWED_IMAGE_MIMES), limit: '5mb' }),
  async (req, res) => {
    const contentType = String(req.headers['content-type'] ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const ext = ALLOWED_IMAGE_MIMES[contentType];
    if (!ext) {
      res.status(400).json({ error: 'Unsupported image format. Please upload JPG, PNG, WebP, or GIF.' });
      return;
    }

    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Empty image payload.' });
      return;
    }

    if (!hasValidImageMagicBytes(buf, ext)) {
      res.status(400).json({ error: 'Uploaded file does not match a valid image file.' });
      return;
    }

    try {
      const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads', 'dishes');
      fs.mkdirSync(uploadsDir, { recursive: true });
      const filename = `dish-${crypto.randomUUID()}.${ext}`;
      const targetPath = path.join(uploadsDir, filename);
      fs.writeFileSync(targetPath, buf);

      const publicUrl = `/uploads/dishes/${filename}`;
      const actor = req.authUser!;
      await recordAuditLog({
        branchId: actor.branchId,
        actorId: actor.id,
        actorName: actor.name,
        action: 'UPLOAD_DISH_IMAGE',
        entityType: 'Product',
        entityId: filename,
        details: `Uploaded dish image ${publicUrl} (${Math.round(buf.length / 1024)} KB)`,
      });

      res.status(201).json({ url: publicUrl });
    } catch (error) {
      console.error('Upload dish image error:', error);
      res.status(500).json({ error: 'Unable to save uploaded image.' });
    }
  }
);

