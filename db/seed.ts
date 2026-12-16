import path from 'node:path';
import { closeMySqlPool, getMySqlDb, withMySqlTransaction } from './mysql/client.ts';
import { runMySqlMigrations } from './mysql/migrate.ts';

const toPaisa = (rs: number) => Math.round(rs * 100);
const timestampMinutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 23).replace('T', ' ');
const dateDaysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

export interface DbStatusCounts {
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

export async function getDatabaseStatus(): Promise<DbStatusCounts> {
  const db = getMySqlDb();
  const count = async (table: string): Promise<number> => {
    const row = await db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
    return Number(row?.c ?? 0);
  };

  const restaurants = await count('restaurants');
  return {
    databaseName: process.env.MYSQL_DATABASE || 'emberplate',
    seeded: restaurants > 0,
    restaurants,
    tables: await count('restaurant_tables'),
    products: await count('products'),
    orders: await count('orders'),
    kitchenTickets: await count('kitchen_tickets'),
    payments: await count('payments'),
    ingredients: await count('ingredients'),
    users: await count('users'),
  };
}

const PERMISSIONS_CATALOG: [string, string, string, string][] = [
  ['perm-dashboard-owner', 'dashboard.owner', 'Dashboards', 'View owner executive KPIs and analytics'],
  ['perm-floor-manage', 'floor.manage', 'Dashboards', 'Manage dining areas, tables, and floor status'],
  ['perm-orders-take', 'orders.take', 'Dashboards', 'Create dine-in, takeaway, and delivery orders'],
  ['perm-kitchen-display', 'kitchen.display', 'Dashboards', 'Operate KDS tickets and preparation stages'],
  ['perm-pos-billing', 'pos.billing', 'Dashboards', 'Process invoices, discounts, splits, and cash sessions'],
  ['perm-menu-manage', 'menu.manage', 'Operations', 'Manage menu categories, items, variants, and modifiers'],
  ['perm-inventory-manage', 'inventory.manage', 'Operations', 'Track ingredients, recipes, suppliers, and stock'],
  ['perm-finance-manage', 'finance.manage', 'Operations', 'Record operating expenses and export financial reports'],
  ['perm-users-manage', 'users.manage', 'Administration', 'Create staff accounts, assign roles, and toggle access'],
  ['perm-settings-manage', 'settings.manage', 'Administration', 'Configure restaurant taxes, currency, and MySQL database'],
  ['perm-audit-view', 'audit.view', 'Administration', 'Inspect immutable security and transaction audit logs'],
];

const ROLE_PERMISSION_MAP: Record<string, string[]> = {
  'role-owner': PERMISSIONS_CATALOG.map((p) => p[0]),
  'role-admin': PERMISSIONS_CATALOG.map((p) => p[0]),
  'role-manager': [
    'perm-dashboard-owner',
    'perm-floor-manage',
    'perm-orders-take',
    'perm-kitchen-display',
    'perm-pos-billing',
    'perm-menu-manage',
    'perm-inventory-manage',
    'perm-finance-manage',
  ],
  'role-waiter': ['perm-floor-manage', 'perm-orders-take'],
  'role-kitchen': ['perm-kitchen-display', 'perm-inventory-manage'],
  'role-cashier': ['perm-pos-billing', 'perm-floor-manage', 'perm-orders-take', 'perm-finance-manage'],
};

const EMPLOYEE_SEED_ROWS: [string, string, string, string, string, number, string][] = [
  ['emp-owner', 'usr-owner', 'Ayesha Tariq', 'Founder & Managing Owner', '+92 300 4100101', toPaisa(0), 'Executive'],
  ['emp-admin', 'usr-admin', 'Hamza Siddiqui', 'Systems Administrator', '+92 300 4100102', toPaisa(145000), 'Morning / Evening'],
  ['emp-manager', 'usr-manager', 'Zainab Malik', 'Floor Operations Manager', '+92 321 4100103', toPaisa(115000), 'Evening Rush (3 PM - 12 AM)'],
  ['emp-waiter-1', 'usr-waiter-1', 'Bilal Ahmed', 'Senior Captain Waiter', '+92 301 4100104', toPaisa(48000), 'Evening Rush (3 PM - 12 AM)'],
  ['emp-waiter-2', 'usr-waiter-2', 'Maria Khan', 'VIP Lounge Server', '+92 333 4100105', toPaisa(46000), 'Evening Rush (3 PM - 12 AM)'],
  ['emp-waiter-3', 'usr-waiter-3', 'Hassan Raza', 'Rooftop Terrace Server', '+92 302 4100106', toPaisa(42000), 'Evening Rush (3 PM - 12 AM)'],
  ['emp-waiter-4', 'usr-waiter-4', 'Saad Tariq', 'Dining Hall Server', '+92 304 4100107', toPaisa(40000), 'Split Shift'],
  ['emp-kitchen', 'usr-kitchen', 'Chef Usman Raza', 'Executive Head Chef', '+92 322 4100108', toPaisa(165000), 'Kitchen Full Shift'],
  ['emp-cashier', 'usr-cashier', 'Sana Farooq', 'Lead POS Cashier', '+92 305 4100109', toPaisa(58000), 'Evening Shift (4 PM - 1 AM)'],
];

async function ensurePermissionsSeeded(tx: ReturnType<typeof getMySqlDb>) {
  const insertPerm = tx.prepare(
    `INSERT IGNORE INTO permissions (id, code, module, description) VALUES (?, ?, ?, ?)`
  );
  for (const p of PERMISSIONS_CATALOG) await insertPerm.run(...p);

  const insertRolePerm = tx.prepare(
    `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`
  );
  for (const [roleId, permIds] of Object.entries(ROLE_PERMISSION_MAP)) {
    for (const permId of permIds) {
      await insertRolePerm.run(roleId, permId);
    }
  }
}

async function ensurePermissionsAndEmployeesSeeded(tx: ReturnType<typeof getMySqlDb>) {
  await ensurePermissionsSeeded(tx);

  const insertEmp = tx.prepare(
    `INSERT IGNORE INTO employees (id, user_id, branch_id, full_name, designation, phone, monthly_salary_paisa, shift_label)
     VALUES (?, ?, 'br-gulberg', ?, ?, ?, ?, ?)`
  );
  for (const emp of EMPLOYEE_SEED_ROWS) {
    const userExists = await tx
      .prepare(`SELECT id FROM users WHERE id = ?`)
      .get(emp[1]) as { id: string } | undefined;
    if (userExists) {
      await insertEmp.run(...emp);
    }
  }
}

const MODIFIER_GROUP_SEED: [string, string, number][] = [
  ['mod-karahi', 'Karahi & Handi Add-ons', 4],
  ['mod-grill', 'Charcoal Grill Extras', 4],
  ['mod-biryani', 'Biryani Accompaniments', 3],
  ['mod-burger', 'Burger & Fryer Sides', 4],
  ['mod-pizza', 'Pizza Crust Upgrades', 2],
];

const MODIFIER_OPTION_SEED: [string, string, string, number][] = [
  ['mo-ghee', 'mod-karahi', 'Desi Ghee Tarka', toPaisa(350)],
  ['mo-chili', 'mod-karahi', 'Extra Green Chilies', toPaisa(60)],
  ['mo-raita-k', 'mod-karahi', 'Mint Zeera Raita', toPaisa(180)],
  ['mo-seekh', 'mod-grill', 'Extra Seekh Skewer', toPaisa(420)],
  ['mo-tamarind', 'mod-grill', 'Smoked Tamarind Dip', toPaisa(120)],
  ['mo-cheddar', 'mod-grill', 'Cheddar Melt Finish', toPaisa(240)],
  ['mo-raita-g', 'mod-grill', 'Mint Zeera Raita', toPaisa(180)],
  ['mo-egg', 'mod-biryani', 'Boiled Saffron Egg', toPaisa(110)],
  ['mo-salan', 'mod-biryani', 'Side Mirchi Salan', toPaisa(220)],
  ['mo-truffle', 'mod-burger', 'Add Truffle Fries', toPaisa(390)],
  ['mo-jalapeno', 'mod-burger', 'Pickled Jalapenos', toPaisa(90)],
  ['mo-loaded', 'mod-burger', 'Add Loaded Fries', toPaisa(420)],
  ['mo-crust', 'mod-pizza', 'Stuffed Cheese Crust', toPaisa(320)],
  ['mo-burrata', 'mod-pizza', 'Extra Burrata Ball', toPaisa(480)],
];

const PRODUCT_MODIFIER_SEED: [string, string][] = [
  ['menu-1', 'mod-karahi'],
  ['menu-2', 'mod-karahi'],
  ['menu-3', 'mod-grill'],
  ['menu-4', 'mod-grill'],
  ['menu-5', 'mod-biryani'],
  ['menu-6', 'mod-burger'],
  ['menu-7', 'mod-burger'],
  ['menu-8', 'mod-pizza'],
];

async function ensureModifiersSeeded(tx: ReturnType<typeof getMySqlDb>) {
  const existingCount = await tx.prepare(`SELECT COUNT(*) AS c FROM modifiers`).get() as { c: number };
  if (Number(existingCount?.c ?? 0) > 0) return;

  const insertGroup = tx.prepare(
    `INSERT IGNORE INTO modifiers (id, branch_id, name, max_select) VALUES (?, 'br-gulberg', ?, ?)`
  );
  for (const g of MODIFIER_GROUP_SEED) await insertGroup.run(...g);

  const insertOpt = tx.prepare(
    `INSERT IGNORE INTO modifier_options (id, modifier_id, name, price_paisa) VALUES (?, ?, ?, ?)`
  );
  for (const o of MODIFIER_OPTION_SEED) await insertOpt.run(...o);

  const insertLink = tx.prepare(
    `INSERT IGNORE INTO product_modifiers (product_id, modifier_id)
     SELECT p.id, m.id FROM products p JOIN modifiers m ON m.id = ? WHERE p.id = ?`
  );
  for (const [productId, modifierId] of PRODUCT_MODIFIER_SEED) {
    await insertLink.run(modifierId, productId);
  }
}

const CUSTOMER_SEED_ROWS: [string, string, string, string, string][] = [
  ['cust-1', 'Usman Sheikh', '+92 300 8421902', 'usman.sheikh@lahorebiz.pk', 'Prefers corner table, medium spice'],
  ['cust-2', 'Dr. Kamran Qureshi', '+92 321 4490211', 'k.qureshi@medcare.pk', 'Rooftop Terrace regular, VIP guest'],
  ['cust-3', 'Fawad & Associates', '+92 300 4190822', 'events@fawadlaw.pk', 'Corporate dining account — Private Lounge'],
  ['cust-4', 'Salman Gillani', '+92 333 4189021', 'salman.g@gmail.com', 'Saffron Biryani & Mixed Grill regular'],
  ['cust-5', 'Nadia Humayun', '+92 301 9920144', 'nadia.h@designpk.com', 'Allergic to tree nuts'],
];

async function ensureCustomersSeeded(tx: ReturnType<typeof getMySqlDb>) {
  const existing = await tx.prepare(`SELECT COUNT(*) AS c FROM customers`).get() as { c: number };
  if (Number(existing?.c ?? 0) > 0) return;

  const insertCust = tx.prepare(
    `INSERT IGNORE INTO customers (id, branch_id, name, phone, email, notes)
     VALUES (?, 'br-gulberg', ?, ?, ?, ?)`
  );
  for (const c of CUSTOMER_SEED_ROWS) await insertCust.run(...c);

  await tx.prepare(`UPDATE reservations SET customer_id = 'cust-1' WHERE id = 'res-1' AND customer_id IS NULL`).run();
  await tx.prepare(`UPDATE reservations SET customer_id = 'cust-2' WHERE id = 'res-2' AND customer_id IS NULL`).run();
}

const EXPENSE_SEED_ROWS: [string, string, string, number, number][] = [
  ['exp-1', 'Utilities & Gas', 'SNGPL Commercial Gas & LESCO Billing', 48500, 0],
  ['exp-2', 'Kitchen Fuel', 'Babul Charcoal & Hardwood Delivery (800 kg)', 26400, 1],
  ['exp-3', 'Packaging & Supplies', '80mm Thermal Rolls & Kraft Takeaway Boxes', 14200, 2],
  ['exp-4', 'Maintenance', 'Exhaust Hood & Tandoor Burner Servicing', 18500, 3],
  ['exp-5', 'Staff Welfare', 'Late-Shift Rider & Kitchen Transport Allowance', 9800, 4],
  ['exp-6', 'Rent & Facility', 'Gulberg III Property Monthly Lease (Prorated)', 145000, 5],
];

async function ensureExpensesSeeded(tx: ReturnType<typeof getMySqlDb>) {
  const existing = await tx.prepare(`SELECT COUNT(*) AS c FROM expenses`).get() as { c: number };
  if (Number(existing?.c ?? 0) > 0) return;

  const insertExp = tx.prepare(
    `INSERT IGNORE INTO expenses (id, branch_id, category, title, amount_paisa, expense_date, recorded_by_id)
     VALUES (?, 'br-gulberg', ?, ?, ?, ?, 'usr-owner')`
  );
  for (const [id, category, title, amountRs, daysAgo] of EXPENSE_SEED_ROWS) {
    await insertExp.run(id, category, title, toPaisa(amountRs), dateDaysAgo(daysAgo));
  }
}

async function ensureInventoryAndPurchasingSeeded(tx: ReturnType<typeof getMySqlDb>) {
  // Enrich supplier contacts and add staple vendor idempotently
  const extraSuppliers: [string, string, string, string, string, string][] = [
    ['sup-1', 'Lahore Prime Meats', 'Tariq Mahmood', '+92 300 4119922', 'orders@lahoremeats.pk', 'Shahdara Cold Storage, Lahore'],
    ['sup-2', 'Aroma Spices Co.', 'Salman Butt', '+92 321 8872100', 'sales@aromaspices.pk', 'Akbari Mandi, Walled City, Lahore'],
    ['sup-3', 'DairyCraft PK', 'Hina Farhan', '+92 42 35901122', 'supply@dairycraft.pk', 'Sundar Industrial Estate, Lahore'],
    ['sup-4', 'Multan Orchards', 'Raza Gillani', '+92 301 7740912', 'dispatch@multanorchards.pk', 'Bosan Road, Multan'],
    ['sup-5', 'Metro Wholesale Kitchen', 'Imran Qadir', '+92 42 37509000', 'b2b@metrokitchen.pk', 'Thokar Niaz Baig, Lahore'],
  ];

  const updateSup = tx.prepare(
    `UPDATE suppliers
     SET contact_name = COALESCE(contact_name, ?),
         email = COALESCE(email, ?),
         address = COALESCE(address, ?)
     WHERE id = ?`
  );
  const insertSup = tx.prepare(
    `INSERT IGNORE INTO suppliers (id, branch_id, name, contact_name, phone, email, address)
     VALUES (?, 'br-gulberg', ?, ?, ?, ?, ?)`
  );
  for (const [id, name, contact, phone, email, address] of extraSuppliers) {
    await insertSup.run(id, name, contact, phone, email, address);
    await updateSup.run(contact, email, address, id);
  }

  // Add healthy staple ingredients alongside the 4 low-stock watchlist items
  const stapleIngredients: [string, string, string, string, number, number, number][] = [
    ['ing-5', 'sup-2', 'Super Kernel Basmati Rice', 'kg', 42.0, 15.0, toPaisa(380)],
    ['ing-6', 'sup-1', 'Free-Range Chicken Karahi Cut', 'kg', 28.5, 12.0, toPaisa(760)],
    ['ing-7', 'sup-5', 'Fine Chakki & Naan Flour', 'kg', 55.0, 20.0, toPaisa(195)],
    ['ing-8', 'sup-3', 'Pure Desi Ghee', 'L', 14.0, 5.0, toPaisa(2400)],
  ];
  const insertIng = tx.prepare(
    `INSERT IGNORE INTO ingredients (id, branch_id, supplier_id, name, unit, current_stock, reorder_level, unit_cost_paisa)
     VALUES (?, 'br-gulberg', ?, ?, ?, ?, ?, ?)`
  );
  for (const ing of stapleIngredients) {
    await insertIng.run(...ing);
  }

  // Seed BOM Recipes only if recipes table is empty
  const existingRecipes = await tx.prepare(`SELECT COUNT(*) AS c FROM recipes`).get() as { c: number };
  if (Number(existingRecipes?.c ?? 0) === 0) {
    const recipeDefs: [string, string, string, [string, string, number][]][] = [
      [
        'rec-1',
        'menu-1',
        '1 kg base karahi yield — sear mutton over high flame with crushed black pepper',
        [
          ['ri-1', 'ing-1', 0.85],
          ['ri-2', 'ing-8', 0.12],
        ],
      ],
      [
        'rec-2',
        'menu-2',
        'Wok-seared bone-in chicken karahi with butter & desi ghee finish',
        [
          ['ri-3', 'ing-6', 0.85],
          ['ri-4', 'ing-8', 0.1],
        ],
      ],
      [
        'rec-3',
        'menu-5',
        'Dum-steamed basmati layered with spiced mutton & saffron infusion',
        [
          ['ri-5', 'ing-5', 0.35],
          ['ri-6', 'ing-1', 0.3],
          ['ri-7', 'ing-2', 1.5],
        ],
      ],
      [
        'rec-4',
        'menu-6',
        'Double smashed patties topped with 2 aged cheddar slices',
        [['ri-8', 'ing-3', 0.06]],
      ],
      [
        'rec-5',
        'menu-9',
        'Single tandoor naan dough ball brushed with clarified butter',
        [
          ['ri-9', 'ing-7', 0.18],
          ['ri-10', 'ing-8', 0.02],
        ],
      ],
      [
        'rec-6',
        'menu-10',
        'Chilled mango cooler with saffron garnish',
        [
          ['ri-11', 'ing-4', 0.25],
          ['ri-12', 'ing-2', 0.25],
        ],
      ],
    ];

    const insertRec = tx.prepare(
      `INSERT IGNORE INTO recipes (id, product_id, notes) VALUES (?, ?, ?)`
    );
    const insertRI = tx.prepare(
      `INSERT IGNORE INTO recipe_items (id, recipe_id, ingredient_id, quantity)
       SELECT ?, ?, i.id, ? FROM ingredients i WHERE i.id = ?`
    );

    for (const [recId, productId, notes, items] of recipeDefs) {
      const prodExists = await tx.prepare(`SELECT id FROM products WHERE id = ?`).get(productId) as
        | { id: string }
        | undefined;
      if (!prodExists) continue;
      await insertRec.run(recId, productId, notes);
      for (const [riId, ingId, qty] of items) {
        await insertRI.run(riId, recId, qty, ingId);
      }
    }
  }

  // Seed Purchase Orders & initial Stock Movements if empty
  const existingPos = await tx.prepare(`SELECT COUNT(*) AS c FROM purchase_orders`).get() as { c: number };
  if (Number(existingPos?.c ?? 0) === 0) {
    await tx.prepare(
      `INSERT INTO purchase_orders (id, branch_id, supplier_id, po_number, status, total_paisa, received_at, created_at)
       VALUES ('po-1', 'br-gulberg', 'sup-1', 'PO-2026-101', 'RECEIVED', ?, DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 2 DAY), DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 3 DAY))`
    ).run(toPaisa(43000) + toPaisa(19000));

    await tx.prepare(
      `INSERT INTO purchase_items (id, purchase_order_id, ingredient_id, quantity, unit_cost_paisa)
       VALUES ('pi-1', 'po-1', 'ing-1', 20, ?), ('pi-2', 'po-1', 'ing-6', 25, ?)`
    ).run(toPaisa(2150), toPaisa(760));

    await tx.prepare(
      `INSERT INTO purchase_orders (id, branch_id, supplier_id, po_number, status, total_paisa, created_at)
       VALUES ('po-2', 'br-gulberg', 'sup-2', 'PO-2026-102', 'ORDERED', ?, DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 DAY))`
    ).run(toPaisa(95000) + toPaisa(9500));

    await tx.prepare(
      `INSERT INTO purchase_items (id, purchase_order_id, ingredient_id, quantity, unit_cost_paisa)
       VALUES ('pi-3', 'po-2', 'ing-2', 100, ?), ('pi-4', 'po-2', 'ing-5', 25, ?)`
    ).run(toPaisa(950), toPaisa(380));
  }

  const existingMoves = await tx.prepare(`SELECT COUNT(*) AS c FROM stock_movements`).get() as { c: number };
  if (Number(existingMoves?.c ?? 0) === 0) {
    const insertMove = tx.prepare(
      `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity_delta, reference_type, reference_id, performed_by_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    await insertMove.run('sm-1', 'ing-1', 'PURCHASE_RECEIPT', 20, 'PURCHASE_ORDER', 'PO-2026-101', 'usr-owner', timestampMinutesAgo(2880));
    await insertMove.run('sm-2', 'ing-6', 'PURCHASE_RECEIPT', 25, 'PURCHASE_ORDER', 'PO-2026-101', 'usr-owner', timestampMinutesAgo(2880));
    await insertMove.run('sm-3', 'ing-1', 'RECIPE_DEDUCTION', -1.7, 'ORDER', 'ORD-1039', 'usr-kitchen', timestampMinutesAgo(120));
    await insertMove.run('sm-4', 'ing-3', 'WASTAGE', -0.4, 'MANUAL', 'Prep trim & expiry', 'usr-kitchen', timestampMinutesAgo(300));
  }
}

export async function seedDatabase(options: { reset?: boolean } = {}): Promise<DbStatusCounts> {
  await runMySqlMigrations();
  const db = getMySqlDb();

  if (!options.reset) {
    const existing = await db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number };
    if (existing.c > 0) {
      const resetMarker = await db
        .prepare(`SELECT COUNT(*) as c FROM audit_logs WHERE action = 'SYSTEM_FACTORY_RESET'`)
        .get() as { c: number };
      await withMySqlTransaction(async (tx) => {
        if (Number(resetMarker?.c ?? 0) > 0) {
          await ensurePermissionsSeeded(tx);
        } else {
          await ensurePermissionsAndEmployeesSeeded(tx);
          await ensureModifiersSeeded(tx);
          await ensureCustomersSeeded(tx);
          await ensureExpensesSeeded(tx);
          await ensureInventoryAndPurchasingSeeded(tx);
        }
      });
      return await getDatabaseStatus();
    }
  }

  await withMySqlTransaction(async (tx) => {
    if (options.reset) {
      const clearOrder = [
        'user_sessions',
        'audit_logs',
        'expenses',
        'purchase_items',
        'purchase_orders',
        'stock_movements',
        'recipe_items',
        'recipes',
        'ingredients',
        'suppliers',
        'payments',
        'cash_sessions',
        'invoices',
        'kitchen_ticket_items',
        'order_item_modifiers',
        'order_items',
        'kitchen_tickets',
        'orders',
        'reservations',
        'customers',
        'restaurant_tables',
        'dining_areas',
        'product_modifiers',
        'modifier_options',
        'modifiers',
        'product_variants',
        'products',
        'categories',
        'employees',
        'users',
        'role_permissions',
        'permissions',
        'roles',
        'branches',
        'restaurants',
      ];
      for (const tbl of clearOrder) {
        await tx.prepare(`DELETE FROM ${tbl}`).run();
      }
    }

    // 1. Restaurant & Branch
    await tx.prepare(
      `INSERT INTO restaurants (id, name, currency, locale, tax_bps, service_charge_bps, ntn, phone, address)
       VALUES (?, ?, 'PKR', 'en-PK', 1600, 500, ?, ?, ?)`
    ).run(
      'rest-1',
      'Ember & Saffron Kitchen',
      'NTN-4829103-7',
      '+92 42 3578 4410',
      '42-B MM Alam Road, Gulberg III, Lahore'
    );

    await tx.prepare(
      `INSERT INTO branches (id, restaurant_id, name, address, phone)
       VALUES (?, ?, ?, ?, ?)`
    ).run(
      'br-gulberg',
      'rest-1',
      'Gulberg III Flagship, Lahore',
      '42-B MM Alam Road, Gulberg III, Lahore',
      '+92 42 3578 4410'
    );

    // 2. Roles, Permissions & Users
    const roles = [
      ['role-owner', 'OWNER', 'Owner', 'Full financial and operational access'],
      ['role-admin', 'ADMIN', 'Administrator', 'System configuration and user management'],
      ['role-manager', 'MANAGER', 'Floor Manager', 'Floor, menu, staff, and inventory operations'],
      ['role-waiter', 'WAITER', 'Waiter', 'Table service and order taking'],
      ['role-kitchen', 'KITCHEN', 'Kitchen Staff', 'Kitchen Display System operations'],
      ['role-cashier', 'CASHIER', 'Cashier', 'POS billing, payments, and cash drawer'],
    ];
    const insertRole = tx.prepare(
      `INSERT INTO roles (id, code, name, description) VALUES (?, ?, ?, ?)`
    );
    for (const r of roles) await insertRole.run(...r);

    // Seeded accounts remain locked ('PHASE3_PENDING_HASH') until claimed on first run or provisioned by an Owner/Admin
    const demoUsers = [
      ['usr-owner', 'br-gulberg', 'role-owner', 'Ayesha Tariq', 'ayesha@emberplate.pk'],
      ['usr-admin', 'br-gulberg', 'role-admin', 'Hamza Siddiqui', 'hamza.admin@emberplate.pk'],
      ['usr-manager', 'br-gulberg', 'role-manager', 'Zainab Malik', 'zainab@emberplate.pk'],
      ['usr-waiter-1', 'br-gulberg', 'role-waiter', 'Bilal Ahmed', 'bilal@emberplate.pk'],
      ['usr-waiter-2', 'br-gulberg', 'role-waiter', 'Maria Khan', 'maria@emberplate.pk'],
      ['usr-waiter-3', 'br-gulberg', 'role-waiter', 'Hassan Raza', 'hassan@emberplate.pk'],
      ['usr-waiter-4', 'br-gulberg', 'role-waiter', 'Saad Tariq', 'saad@emberplate.pk'],
      ['usr-kitchen', 'br-gulberg', 'role-kitchen', 'Chef Usman Raza', 'usman.kds@emberplate.pk'],
      ['usr-cashier', 'br-gulberg', 'role-cashier', 'Sana Farooq', 'sana.pos@emberplate.pk'],
    ];
    const insertUser = tx.prepare(
      `INSERT INTO users (id, branch_id, role_id, name, email, password_hash) VALUES (?, ?, ?, ?, ?, 'PHASE3_PENDING_HASH')`
    );
    for (const u of demoUsers) await insertUser.run(...u);

    await ensurePermissionsAndEmployeesSeeded(tx);

    // 3. Dining Areas & Tables
    const areas = [
      ['area-main', 'br-gulberg', 'Main Dining', 1],
      ['area-rooftop', 'br-gulberg', 'Rooftop Terrace', 2],
      ['area-vip', 'br-gulberg', 'Private Lounge', 3],
    ];
    const insertArea = tx.prepare(
      `INSERT INTO dining_areas (id, branch_id, name, sort_order) VALUES (?, ?, ?, ?)`
    );
    for (const a of areas) await insertArea.run(...a);

    const tables = [
      ['tbl-01', 'br-gulberg', 'area-main', 'T-01', 4, 4, 'OCCUPIED', 'usr-waiter-1', 'ord-1042', '34m ago'],
      ['tbl-02', 'br-gulberg', 'area-main', 'T-02', 2, 0, 'AVAILABLE', null, null, null],
      ['tbl-03', 'br-gulberg', 'area-main', 'T-03', 6, 5, 'BILLING', 'usr-waiter-2', 'ord-1040', '58m ago'],
      ['tbl-04', 'br-gulberg', 'area-main', 'T-04', 4, 0, 'RESERVED', null, null, null],
      ['tbl-05', 'br-gulberg', 'area-main', 'T-05', 4, 3, 'OCCUPIED', 'usr-waiter-1', 'ord-1043', '12m ago'],
      ['tbl-06', 'br-gulberg', 'area-main', 'T-06', 2, 0, 'CLEANING', 'usr-waiter-3', null, 'Cleared 3m ago'],
      ['tbl-07', 'br-gulberg', 'area-rooftop', 'T-07', 4, 4, 'OCCUPIED', 'usr-waiter-3', 'ord-1041', '27m ago'],
      ['tbl-08', 'br-gulberg', 'area-rooftop', 'T-08', 6, 0, 'AVAILABLE', null, null, null],
      ['tbl-09', 'br-gulberg', 'area-rooftop', 'T-09', 4, 0, 'RESERVED', null, null, null],
      ['tbl-10', 'br-gulberg', 'area-rooftop', 'T-10', 2, 2, 'OCCUPIED', 'usr-waiter-4', 'ord-1044', '8m ago'],
      ['tbl-11', 'br-gulberg', 'area-vip', 'VIP-01', 10, 8, 'OCCUPIED', 'usr-waiter-2', 'ord-1039', '46m ago'],
      ['tbl-12', 'br-gulberg', 'area-vip', 'VIP-02', 8, 0, 'AVAILABLE', null, null, null],
    ];
    const insertTable = tx.prepare(
      `INSERT INTO restaurant_tables (id, branch_id, dining_area_id, table_number, capacity, guest_count, status, assigned_waiter_id, active_order_id, seated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const t of tables) await insertTable.run(...t);

    // Reservations
    await tx.prepare(
      `INSERT INTO reservations (id, branch_id, table_id, guest_name, guest_phone, party_size, reserved_time)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('res-1', 'br-gulberg', 'tbl-04', 'Usman Sheikh', '+92 300 8421902', 4, '8:30 PM');

    await tx.prepare(
      `INSERT INTO reservations (id, branch_id, table_id, guest_name, guest_phone, party_size, reserved_time)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('res-2', 'br-gulberg', 'tbl-09', 'Dr. Kamran Qureshi', '+92 321 4490211', 4, '9:00 PM');

    await ensureCustomersSeeded(tx);

    // 4. Categories, Products, Variants & Modifiers
    const categories = [
      ['cat-karahi', 'Signature Karahi', 1],
      ['cat-grill', 'Charcoal Grill', 2],
      ['cat-biryani', 'Handi & Biryani', 3],
      ['cat-burgers', 'Artisan Burgers', 4],
      ['cat-pizza', 'Wood-Fired Pizza', 5],
      ['cat-sides', 'Sides & Naan', 6],
      ['cat-drinks', 'Craft Drinks', 7],
      ['cat-desserts', 'Desserts', 8],
    ];
    const insertCat = tx.prepare(
      `INSERT INTO categories (id, branch_id, name, sort_order) VALUES (?, 'br-gulberg', ?, ?)`
    );
    for (const c of categories) await insertCat.run(...c);

    const products = [
      ['menu-1', 'cat-karahi', 'Peshawari Mutton Karahi', 'Slow-braised mutton in black iron wok with vine tomatoes, crushed black pepper, and fresh ginger.', 'General', toPaisa(2850), 22, '/src/assets/images/dish_chicken_karahi_1797142721042.jpg'],
      ['menu-2', 'cat-karahi', 'Charcoal Chicken Karahi', 'Free-range chicken wok-seared over high flame with smoked garlic and fresh coriander.', 'General', toPaisa(2150), 18, '/src/assets/images/dish_chicken_karahi_1797142721042.jpg'],
      ['menu-3', 'cat-grill', 'Ember Mixed Grill Platter', 'Beef seekh kebabs, chicken malai boti, and lamb chops served with charred garlic naan and chutney.', 'Grill', toPaisa(2650), 16, '/src/assets/images/dish_seekh_platter_1797142720875.jpg'],
      ['menu-4', 'cat-grill', 'Reshmi Chicken Malai Boti', 'Cream-marinated boneless chicken thighs grilled over live babul charcoal.', 'Grill', toPaisa(1480), 14, null],
      ['menu-5', 'cat-biryani', 'Saffron Mutton Dum Biryani', 'Aged basmati steamed with Kashmiri saffron, caramelized onions, and tender spiced mutton.', 'General', toPaisa(1650), 12, '/src/assets/images/dish_biryani_pot_1797142721108.jpg'],
      ['menu-6', 'cat-burgers', 'Double Wagyu Smash Burger', 'Two lacy-edged beef patties, aged cheddar, caramelized onions, and ember house sauce on toasted brioche.', 'Grill', toPaisa(1350), 11, '/src/assets/images/dish_smash_burger_1797142721166.jpg'],
      ['menu-7', 'cat-burgers', 'Crispy Peri-Peri Tenders', 'Buttermilk-brined chicken tenders tossed in roasted peri-peri dust with garlic aioli.', 'Fryer', toPaisa(920), 9, null],
      ['menu-8', 'cat-pizza', 'Smoked Tikka & Burrata Pizza', '48-hour fermented sourdough crust topped with char-grilled chicken tikka, san marzano sauce, and fresh basil.', 'Pizza', toPaisa(1890), 13, null],
      ['menu-9', 'cat-sides', 'Roghni Garlic Naan', 'Tandoor-baked leavened bread brushed with roasted garlic butter and sesame.', 'General', toPaisa(220), 5, null],
      ['menu-10', 'cat-drinks', 'Saffron Mango & Mint Coolers', 'Chilled Sindhri mango nectar with saffron threads or crushed garden mint lemon soda.', 'Drinks', toPaisa(550), 4, '/src/assets/images/dish_craft_drinks_1797142721695.jpg'],
      ['menu-11', 'cat-desserts', 'Pistachio Kunafa Skillet', 'Crisp kataifi pastry layered with warm akkawi cheese, orange blossom syrup, and crushed Iranian pistachios.', 'Desserts', toPaisa(890), 10, null],
    ];
    const insertProd = tx.prepare(
      `INSERT INTO products (id, branch_id, category_id, name, description, station, price_paisa, prep_minutes, image_url)
       VALUES (?, 'br-gulberg', ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of products) await insertProd.run(...p);

    const variants = [
      ['v-half', 'menu-1', 'Half Kg (2-3 Guests)', 0, 1],
      ['v-full', 'menu-1', 'Full Kg (4-6 Guests)', toPaisa(2450), 2],
      ['v-m2-half', 'menu-2', 'Half Kg', 0, 1],
      ['v-m2-full', 'menu-2', 'Full Kg', toPaisa(1750), 2],
      ['v-reg', 'menu-3', 'Standard (2 Guests)', 0, 1],
      ['v-feast', 'menu-3', 'Royal Platter (4 Guests)', toPaisa(2200), 2],
      ['v-single', 'menu-5', 'Single Handi', 0, 1],
      ['v-family', 'menu-5', 'Family Handi (3-4 Guests)', toPaisa(1950), 2],
      ['v-double', 'menu-6', 'Double Patty', 0, 1],
      ['v-triple', 'menu-6', 'Triple Patty', toPaisa(450), 2],
      ['v-10', 'menu-8', '10" Regular', 0, 1],
      ['v-14', 'menu-8', '14" Large', toPaisa(650), 2],
      ['v-mango', 'menu-10', 'Saffron Mango Cooler', 0, 1],
      ['v-mint', 'menu-10', 'Fresh Mint Lemonade', toPaisa(-70), 2],
    ];
    const insertVar = tx.prepare(
      `INSERT INTO product_variants (id, product_id, name, price_delta_paisa, sort_order) VALUES (?, ?, ?, ?, ?)`
    );
    for (const v of variants) await insertVar.run(...v);

    await ensureModifiersSeeded(tx);

    // 5. Orders, Invoices, Order Items, Kitchen Tickets, Payments & Cash Session
    const orders = [
      ['ord-1039', 'ORD-1039', 'tbl-11', 'usr-waiter-2', 'DINE_IN', 8, 'Fawad & Associates', 500, 0, 'OPEN', 46],
      ['ord-1040', 'ORD-1040', 'tbl-03', 'usr-waiter-2', 'DINE_IN', 5, 'Salman Gillani', 0, toPaisa(4000), 'BILLING', 63],
      ['ord-1041', 'ORD-1041', 'tbl-07', 'usr-waiter-3', 'DINE_IN', 4, null, 0, 0, 'OPEN', 34],
      ['ord-1042', 'ORD-1042', 'tbl-01', 'usr-waiter-1', 'DINE_IN', 4, null, 0, 0, 'OPEN', 39],
      ['ord-1043', 'ORD-1043', 'tbl-05', 'usr-waiter-1', 'DINE_IN', 3, null, 0, 0, 'OPEN', 17],
      ['ord-1044', 'ORD-1044', 'tbl-10', 'usr-waiter-4', 'DINE_IN', 2, null, 0, 0, 'OPEN', 21],
    ];
    const insertOrder = tx.prepare(
      `INSERT INTO orders (id, branch_id, order_number, table_id, waiter_id, order_type, guest_count, customer_name, discount_bps, paid_paisa, status, created_at)
       VALUES (?, 'br-gulberg', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const order of orders) {
      await insertOrder.run(...order.slice(0, -1), timestampMinutesAgo(Number(order[order.length - 1])));
    }

    const tickets = [
      ['kt-1', 'ord-1043', 'KOT-893', 'Grill', 'NEW', 'RUSH', 2, 2],
      ['kt-2', 'ord-1039', 'KOT-892', 'Desserts', 'PREPARING', 'HIGH', 5, 5],
      ['kt-3', 'ord-1044', 'KOT-891', 'Grill', 'ACCEPTED', 'NORMAL', 6, 6],
      ['kt-4', 'ord-1042', 'KOT-890', 'General', 'PREPARING', 'HIGH', 21, 21],
      ['kt-5', 'ord-1041', 'KOT-888', 'Pizza', 'READY', 'NORMAL', 14, 14],
      ['kt-6', 'ord-1039', 'KOT-881', 'General', 'SERVED', 'NORMAL', 35, 35],
      ['kt-7', 'ord-1040', 'KOT-879', 'General', 'SERVED', 'NORMAL', 45, 45],
    ];
    const insertTicket = tx.prepare(
      `INSERT INTO kitchen_tickets (id, order_id, ticket_number, station, status, priority, elapsed_minutes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const ticket of tickets) {
      await insertTicket.run(...ticket.slice(0, -1), timestampMinutesAgo(Number(ticket[ticket.length - 1])));
    }

    const orderItems = [
      ['oi-1', 'ord-1039', 'menu-1', 'kt-6', 'Peshawari Mutton Karahi', 'Full Kg (4-6 Guests)', 'General', 2, toPaisa(5300), null, 'SERVED'],
      ['oi-2', 'ord-1039', 'menu-3', 'kt-6', 'Ember Mixed Grill Platter', 'Royal Platter (4 Guests)', 'Grill', 1, toPaisa(4850), null, 'SERVED'],
      ['oi-3', 'ord-1039', 'menu-9', 'kt-6', 'Roghni Garlic Naan', null, 'General', 8, toPaisa(220), null, 'SERVED'],
      ['oi-4', 'ord-1039', 'menu-11', 'kt-2', 'Pistachio Kunafa Skillet', null, 'Desserts', 2, toPaisa(890), 'Warm syrup on side', 'PREPARING'],
      ['oi-5', 'ord-1040', 'menu-5', 'kt-7', 'Saffron Mutton Dum Biryani', 'Family Handi (3-4 Guests)', 'General', 1, toPaisa(3600), null, 'SERVED'],
      ['oi-6', 'ord-1040', 'menu-3', 'kt-7', 'Ember Mixed Grill Platter', 'Standard (2 Guests)', 'Grill', 1, toPaisa(2650), null, 'SERVED'],
      ['oi-7', 'ord-1040', 'menu-10', 'kt-7', 'Saffron Mango & Mint Coolers', 'Saffron Mango Cooler', 'Drinks', 5, toPaisa(550), null, 'SERVED'],
      ['oi-8', 'ord-1041', 'menu-8', 'kt-5', 'Smoked Tikka & Burrata Pizza', '14" Large', 'Pizza', 2, toPaisa(2540), null, 'READY'],
      ['oi-9', 'ord-1041', 'menu-7', 'kt-5', 'Crispy Peri-Peri Tenders', null, 'Fryer', 2, toPaisa(920), null, 'READY'],
      ['oi-10', 'ord-1042', 'menu-2', 'kt-4', 'Charcoal Chicken Karahi', 'Full Kg', 'General', 1, toPaisa(3900), 'Medium spice, extra ginger garnish', 'PREPARING'],
      ['oi-11', 'ord-1042', 'menu-9', 'kt-4', 'Roghni Garlic Naan', null, 'General', 4, toPaisa(220), null, 'PREPARING'],
      ['oi-12', 'ord-1042', 'menu-10', 'kt-4', 'Saffron Mango & Mint Coolers', 'Fresh Mint Lemonade', 'Drinks', 4, toPaisa(480), null, 'READY'],
      ['oi-13', 'ord-1043', 'menu-6', 'kt-1', 'Double Wagyu Smash Burger', 'Double Patty', 'Grill', 3, toPaisa(1350), 'One burger without onions', 'NEW'],
      ['oi-14', 'ord-1044', 'menu-4', 'kt-3', 'Reshmi Chicken Malai Boti', null, 'Grill', 1, toPaisa(1480), null, 'ACCEPTED'],
      ['oi-15', 'ord-1044', 'menu-5', 'kt-3', 'Saffron Mutton Dum Biryani', 'Single Handi', 'General', 1, toPaisa(1650), null, 'ACCEPTED'],
    ];
    const insertOI = tx.prepare(
      `INSERT INTO order_items (id, order_id, product_id, kitchen_ticket_id, item_name, variant_name, station, quantity, unit_price_paisa, notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const oi of orderItems) await insertOI.run(...oi);

    const oiMods = [
      ['oim-1', 'oi-1', 'Desi Ghee Tarka', toPaisa(350)],
      ['oim-2', 'oi-5', 'Side Mirchi Salan', toPaisa(220)],
      ['oim-3', 'oi-8', 'Stuffed Cheese Crust', toPaisa(320)],
      ['oim-4', 'oi-10', 'Desi Ghee Tarka', toPaisa(350)],
      ['oim-5', 'oi-13', 'Add Truffle Fries', toPaisa(390)],
      ['oim-6', 'oi-14', 'Mint Zeera Raita', toPaisa(180)],
    ];
    const insertOIM = tx.prepare(
      `INSERT INTO order_item_modifiers (id, order_item_id, name, price_paisa) VALUES (?, ?, ?, ?)`
    );
    for (const m of oiMods) await insertOIM.run(...m);

    // Invoices & Cash Session & Partial Payment
    const invoices = [
      ['inv-4101', 'ord-1039', 'INV-2026-4101', toPaisa(19690), toPaisa(985), toPaisa(2993), toPaisa(935), toPaisa(22633)],
      ['inv-4102', 'ord-1040', 'INV-2026-4102', toPaisa(9220), 0, toPaisa(1475), toPaisa(461), toPaisa(11156)],
      ['inv-4103', 'ord-1041', 'INV-2026-4103', toPaisa(7560), 0, toPaisa(1210), toPaisa(378), toPaisa(9148)],
      ['inv-4104', 'ord-1042', 'INV-2026-4104', toPaisa(7050), 0, toPaisa(1128), toPaisa(353), toPaisa(8531)],
      ['inv-4105', 'ord-1043', 'INV-2026-4105', toPaisa(5220), 0, toPaisa(835), toPaisa(261), toPaisa(6316)],
      ['inv-4106', 'ord-1044', 'INV-2026-4106', toPaisa(3310), 0, toPaisa(530), toPaisa(166), toPaisa(4006)],
    ];
    const insertInv = tx.prepare(
      `INSERT INTO invoices (id, order_id, invoice_number, subtotal_paisa, discount_paisa, tax_paisa, service_charge_paisa, grand_total_paisa)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const inv of invoices) await insertInv.run(...inv);

    await tx.prepare(
      `INSERT INTO cash_sessions (id, branch_id, cashier_id, session_code, opening_balance_paisa, cash_received_paisa, cash_paid_out_paisa, card_sales_paisa, bank_transfer_paisa, status, opened_at)
       VALUES (?, 'br-gulberg', 'usr-cashier', ?, ?, ?, ?, ?, ?, 'OPEN', CURRENT_TIMESTAMP(3))`
    ).run(
      'csh-1',
      'CSH-2026-1212-EVE',
      toPaisa(25000),
      toPaisa(48650),
      toPaisa(4200),
      toPaisa(72400),
      toPaisa(21500)
    );

    await tx.prepare(
      `INSERT INTO payments (id, order_id, invoice_id, cash_session_id, cashier_id, amount_paisa, method, reference, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'pay-4',
      'ord-1040',
      'inv-4102',
      'csh-1',
      'usr-cashier',
      toPaisa(4000),
      'CASH',
      'Partial Deposit',
      timestampMinutesAgo(30)
    );

    // 6. Suppliers, Ingredients & Initial Audit Log
    const suppliers = [
      ['sup-1', 'Lahore Prime Meats', '+92 300 4119922'],
      ['sup-2', 'Aroma Spices Co.', '+92 321 8872100'],
      ['sup-3', 'DairyCraft PK', '+92 42 35901122'],
      ['sup-4', 'Multan Orchards', '+92 301 7740912'],
    ];
    const insertSup = tx.prepare(
      `INSERT INTO suppliers (id, branch_id, name, phone) VALUES (?, 'br-gulberg', ?, ?)`
    );
    for (const s of suppliers) await insertSup.run(...s);

    const ingredients = [
      ['ing-1', 'sup-1', 'Mutton Karahi Cut', 'kg', 4.5, 8.0, toPaisa(2150)],
      ['ing-2', 'sup-2', 'Kashmiri Saffron', 'g', 35, 100, toPaisa(950)],
      ['ing-3', 'sup-3', 'Aged Cheddar Slices', 'kg', 1.8, 4.0, toPaisa(1850)],
      ['ing-4', 'sup-4', 'Sindhri Mango Pulp', 'L', 6.0, 12.0, toPaisa(420)],
    ];
    const insertIng = tx.prepare(
      `INSERT INTO ingredients (id, branch_id, supplier_id, name, unit, current_stock, reorder_level, unit_cost_paisa)
       VALUES (?, 'br-gulberg', ?, ?, ?, ?, ?, ?)`
    );
    for (const ing of ingredients) await insertIng.run(...ing);

    await ensureExpensesSeeded(tx);
    await ensureInventoryAndPurchasingSeeded(tx);

    await tx.prepare(
      `INSERT INTO audit_logs (id, branch_id, actor_id, actor_name, action, entity_type, entity_id, details)
       VALUES (?, 'br-gulberg', 'usr-owner', 'Ayesha Tariq', 'SEED_DATABASE', 'Restaurant', 'rest-1', ?)`
    ).run('audit-1', 'Initialized MySQL schema and seeded Ember & Saffron Kitchen records.');
  });

  return await getDatabaseStatus();
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (invokedDirectly) {
  try {
    const status = await seedDatabase();
    console.log('Seeded MySQL database:', status);
  } finally {
    await closeMySqlPool();
  }
}
