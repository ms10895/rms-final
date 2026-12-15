import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { checkMySqlConnection, getMySqlDb } from './db/mysql/client.ts';
import { getDatabaseStatus, seedDatabase } from './db/seed.ts';
import { recordAuditLog, requireAuth, requireRoles } from './server/auth.ts';
import { authRouter } from './server/routes/authRoutes.ts';
import { financeRouter } from './server/routes/financeRoutes.ts';
import { loadFloorSnapshot, floorRouter } from './server/routes/floorRoutes.ts';
import { inventoryRouter } from './server/routes/inventoryRoutes.ts';
import { loadMenuCatalog, menuRouter } from './server/routes/menuRoutes.ts';
import { loadOrdersAndKitchenSnapshot, ordersRouter } from './server/routes/ordersRoutes.ts';
import { loadPosSnapshot, posRouter } from './server/routes/posRoutes.ts';
import { usersRouter } from './server/routes/usersRoutes.ts';

async function buildBootstrapPayload() {
  const db = getMySqlDb();

  const floorSnap = await loadFloorSnapshot('br-gulberg');
  const tables = floorSnap.tables;
  const diningAreas = floorSnap.diningAreas;
  const waiters = floorSnap.waiters;
  const reservations = floorSnap.reservations;

  const catalog = await loadMenuCatalog('br-gulberg');
  const categories = catalog.categories;
  const menuItems = catalog.products;

  const ordersSnap = await loadOrdersAndKitchenSnapshot('br-gulberg');
  const orders = ordersSnap.orders;
  const kitchenTickets = ordersSnap.kitchenTickets;

  const restaurantRow = await db
    .prepare(
      `SELECT name, currency, locale, tax_bps, service_charge_bps, ntn, phone, address
       FROM restaurants WHERE id = 'rest-1'`
    )
    .get() as
    | {
        name: string;
        currency: string;
        locale: string;
        tax_bps: number;
        service_charge_bps: number;
        ntn: string | null;
        phone: string | null;
        address: string | null;
      }
    | undefined;

  const restaurantConfig = {
    name: restaurantRow?.name ?? 'Ember & Saffron Kitchen',
    currency: restaurantRow?.currency ?? 'PKR',
    locale: restaurantRow?.locale ?? 'en-PK',
    taxPercent: Math.round((restaurantRow?.tax_bps ?? 1600) / 100),
    serviceChargePercent: Math.round((restaurantRow?.service_charge_bps ?? 500) / 100),
    ntn: restaurantRow?.ntn ?? 'NTN-4829103-7',
    phone: restaurantRow?.phone ?? '+92 42 3578 4410',
    address: restaurantRow?.address ?? '42-B MM Alam Road, Gulberg III, Lahore',
  };

  const posSnap = await loadPosSnapshot('br-gulberg');

  const lowStockRows = await db
    .prepare(
      `SELECT id, name, unit, current_stock, reorder_level
       FROM ingredients
       WHERE branch_id = 'br-gulberg' AND deleted_at IS NULL AND current_stock <= reorder_level
       ORDER BY (current_stock / GREATEST(0.01, reorder_level)) ASC`
    )
    .all() as {
      id: string;
      name: string;
      unit: string;
      current_stock: number;
      reorder_level: number;
    }[];

  return {
    restaurantConfig,
    tables,
    diningAreas,
    waiters,
    reservations,
    categories,
    menuItems,
    orders,
    kitchenTickets,
    payments: posSnap.payments,
    cashSession: posSnap.cashSession,
    lowStockItems: lowStockRows.map((row) => ({
      id: row.id,
      name: row.name,
      remaining: `${Math.round(row.current_stock * 1000) / 1000} ${row.unit}`,
      reorderAt: `${Math.round(row.reorder_level * 1000) / 1000} ${row.unit}`,
    })),
    status: await getDatabaseStatus(),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  let initError: unknown = null;
  const initPromise = (async () => {
    // Create the MySQL schema if needed and seed the initial application records.
    await seedDatabase({ reset: false });
  })();

  let viteReadyPromise: Promise<void> | null = null;

  app.use(async (_req, res, next) => {
    try {
      await initPromise;
      if (viteReadyPromise) {
        await viteReadyPromise;
      }
      next();
    } catch (error) {
      initError = error;
      console.error('Server initialization error:', error);
      res.status(503).json({ error: 'Server is still initializing or failed to start.' });
    }
  });

  app.get('/api/health', async (_req, res) => {
    if (initError) {
      res.status(503).json({ ok: false, database: 'mysql' });
      return;
    }
    try {
      const connection = await checkMySqlConnection();
      res.json({ ok: true, database: 'mysql', version: connection.version });
    } catch (error) {
      console.error('MySQL health check failed:', error);
      res.status(503).json({ ok: false, database: 'mysql' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/menu', menuRouter);
  app.use('/api', floorRouter);
  app.use('/api', ordersRouter);
  app.use('/api', posRouter);
  app.use('/api', financeRouter);
  app.use('/api', inventoryRouter);
  app.use('/api', usersRouter);

  app.get('/api/db/status', requireAuth, requireRoles('OWNER', 'ADMIN'), async (_req, res) => {
    try {
      res.json(await getDatabaseStatus());
    } catch (error) {
      console.error('DB status error:', error);
      res.status(500).json({ error: 'Unable to read MySQL database status.' });
    }
  });

  const seedBodySchema = z.object({
    reset: z.boolean().optional(),
  });

  app.post('/api/db/seed', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res) => {
    const parsed = seedBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid seed request payload.' });
      return;
    }
    try {
      const reset = parsed.data.reset ?? false;
      const status = await seedDatabase({ reset });
      if (req.authUser) {
        await recordAuditLog({
          branchId: req.authUser.branchId,
          actorId: req.authUser.id,
          actorName: req.authUser.name,
          action: reset ? 'RESET_AND_SEED_DATABASE' : 'VERIFY_SEED_DATABASE',
          entityType: 'Restaurant',
          entityId: 'rest-1',
          details: `Triggered MySQL ${reset ? 'reset & re-seed' : 'verification'}.`,
        });
      }
      res.json({ status });
    } catch (error) {
      console.error('DB seed error:', error);
      res.status(500).json({ error: 'Unable to seed local database.' });
    }
  });

  app.get('/api/bootstrap', requireAuth, async (_req, res) => {
    try {
      res.json(await buildBootstrapPayload());
    } catch (error) {
      console.error('Bootstrap query error:', error);
      res.status(500).json({ error: 'Unable to load restaurant data from MySQL.' });
    }
  });

  const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    viteReadyPromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    })();
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`EmberPlate RMS server listening on http://0.0.0.0:${port}`);
  });

  await Promise.all([initPromise, viteReadyPromise].filter(Boolean));
}

void await startServer();
