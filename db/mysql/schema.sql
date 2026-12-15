-- EmberPlate RMS: MySQL 8.0+ InnoDB schema
-- EmberPlate RMS normalized relational schema.
-- Tuned for high-concurrency POS, KDS, Floor, Inventory, and Reporting benchmarks.
-- Monetary values use integer BIGINT paisa (1 PKR = 100 paisa) to prevent floating-point drift.

CREATE DATABASE IF NOT EXISTS emberplate
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE emberplate;

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Core Restaurant & Branch Configuration
CREATE TABLE IF NOT EXISTS restaurants (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(191) NOT NULL,
  currency VARCHAR(16) NOT NULL DEFAULT 'PKR',
  locale VARCHAR(32) NOT NULL DEFAULT 'en-PK',
  tax_bps INT NOT NULL DEFAULT 1600,
  service_charge_bps INT NOT NULL DEFAULT 500,
  ntn VARCHAR(64) NULL,
  phone VARCHAR(64) NULL,
  address TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS branches (
  id VARCHAR(64) NOT NULL,
  restaurant_id VARCHAR(64) NOT NULL,
  name VARCHAR(191) NOT NULL,
  address TEXT NOT NULL,
  phone VARCHAR(64) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_branches_restaurant (restaurant_id, is_active),
  CONSTRAINT fk_branches_restaurant
    FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. RBAC, Users, Sessions & Employees
CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(64) NOT NULL,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  description TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id VARCHAR(64) NOT NULL,
  code VARCHAR(128) NOT NULL,
  module VARCHAR(64) NOT NULL,
  description TEXT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_permissions_code (code),
  KEY idx_permissions_module (module)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id VARCHAR(64) NOT NULL,
  permission_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  CONSTRAINT fk_rp_role
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  CONSTRAINT fk_rp_permission
    FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  role_id VARCHAR(64) NOT NULL,
  name VARCHAR(191) NOT NULL,
  email VARCHAR(191) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_branch_active (branch_id, is_active, deleted_at),
  CONSTRAINT fk_users_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_users_role
    FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_sessions (
  id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_sessions_token (token_hash),
  KEY idx_user_sessions_user (user_id),
  KEY idx_user_sessions_expires (expires_at),
  CONSTRAINT fk_user_sessions_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employees (
  id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NULL,
  branch_id VARCHAR(64) NOT NULL,
  full_name VARCHAR(191) NOT NULL,
  designation VARCHAR(128) NOT NULL,
  phone VARCHAR(64) NULL,
  monthly_salary_paisa BIGINT NOT NULL DEFAULT 0,
  shift_label VARCHAR(128) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employees_user (user_id),
  KEY idx_employees_branch (branch_id, is_active, deleted_at),
  CONSTRAINT fk_employees_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_employees_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Floor Management, Customers & Reservations
CREATE TABLE IF NOT EXISTS dining_areas (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dining_areas_branch_name (branch_id, name),
  CONSTRAINT fk_dining_areas_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS restaurant_tables (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  dining_area_id VARCHAR(64) NOT NULL,
  table_number VARCHAR(64) NOT NULL,
  capacity INT NOT NULL,
  guest_count INT NOT NULL DEFAULT 0,
  status ENUM('AVAILABLE', 'OCCUPIED', 'RESERVED', 'BILLING', 'PAID', 'CLEANING') NOT NULL DEFAULT 'AVAILABLE',
  assigned_waiter_id VARCHAR(64) NULL,
  active_order_id VARCHAR(64) NULL,
  seated_at VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tables_branch_number (branch_id, table_number),
  KEY idx_tables_branch_status (branch_id, status, deleted_at),
  KEY idx_tables_active_order (active_order_id),
  CONSTRAINT fk_tables_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_tables_area
    FOREIGN KEY (dining_area_id) REFERENCES dining_areas(id) ON DELETE CASCADE,
  CONSTRAINT fk_tables_waiter
    FOREIGN KEY (assigned_waiter_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customers (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  name VARCHAR(191) NOT NULL,
  phone VARCHAR(64) NULL,
  email VARCHAR(191) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_customers_branch_phone (branch_id, phone),
  KEY idx_customers_branch_name (branch_id, name),
  CONSTRAINT fk_customers_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reservations (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  table_id VARCHAR(64) NOT NULL,
  customer_id VARCHAR(64) NULL,
  guest_name VARCHAR(191) NOT NULL,
  guest_phone VARCHAR(64) NOT NULL,
  party_size INT NOT NULL,
  reserved_time VARCHAR(64) NOT NULL,
  status ENUM('CONFIRMED', 'SEATED', 'CANCELLED', 'NO_SHOW') NOT NULL DEFAULT 'CONFIRMED',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_reservations_branch_status (branch_id, status),
  KEY idx_reservations_table (table_id, status),
  CONSTRAINT fk_reservations_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_reservations_table
    FOREIGN KEY (table_id) REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  CONSTRAINT fk_reservations_customer
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Menu, Variants & Modifiers
CREATE TABLE IF NOT EXISTS categories (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_categories_branch_name (branch_id, name),
  KEY idx_categories_sort (branch_id, is_active, sort_order),
  CONSTRAINT fk_categories_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  category_id VARCHAR(64) NOT NULL,
  name VARCHAR(191) NOT NULL,
  description TEXT NOT NULL,
  station ENUM('General', 'Grill', 'Fryer', 'Pizza', 'Drinks', 'Desserts') NOT NULL,
  price_paisa BIGINT NOT NULL,
  prep_minutes INT NOT NULL DEFAULT 10,
  image_url VARCHAR(512) NULL,
  is_available TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_products_branch_cat (branch_id, category_id, is_available, deleted_at),
  CONSTRAINT chk_products_price_nonneg CHECK (price_paisa >= 0),
  CONSTRAINT fk_products_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_products_category
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_variants (
  id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  price_delta_paisa BIGINT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_variants_product (product_id, sort_order),
  CONSTRAINT fk_variants_product
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS modifiers (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  max_select INT NOT NULL DEFAULT 5,
  PRIMARY KEY (id),
  KEY idx_modifiers_branch (branch_id),
  CONSTRAINT fk_modifiers_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS modifier_options (
  id VARCHAR(64) NOT NULL,
  modifier_id VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  price_paisa BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_mod_options_modifier (modifier_id),
  CONSTRAINT fk_mod_options_modifier
    FOREIGN KEY (modifier_id) REFERENCES modifiers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_modifiers (
  product_id VARCHAR(64) NOT NULL,
  modifier_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (product_id, modifier_id),
  CONSTRAINT fk_pm_product
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT fk_pm_modifier
    FOREIGN KEY (modifier_id) REFERENCES modifiers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Orders, Kitchen Tickets & Line Items (High-Concurrency Write Hot Path)
CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  order_number VARCHAR(64) NOT NULL,
  table_id VARCHAR(64) NULL,
  customer_id VARCHAR(64) NULL,
  waiter_id VARCHAR(64) NULL,
  order_type ENUM('DINE_IN', 'TAKEAWAY', 'DELIVERY') NOT NULL,
  guest_count INT NOT NULL DEFAULT 1,
  customer_name VARCHAR(191) NULL,
  discount_bps INT NOT NULL DEFAULT 0,
  tax_bps INT NOT NULL DEFAULT 1600,
  service_charge_bps INT NOT NULL DEFAULT 500,
  paid_paisa BIGINT NOT NULL DEFAULT 0,
  tendered_paisa BIGINT NOT NULL DEFAULT 0,
  change_paisa BIGINT NOT NULL DEFAULT 0,
  status ENUM('OPEN', 'BILLING', 'PAID', 'HELD', 'VOIDED') NOT NULL DEFAULT 'OPEN',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_number (order_number),
  KEY idx_orders_branch_status_created (branch_id, status, created_at DESC),
  KEY idx_orders_table (table_id),
  CONSTRAINT fk_orders_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_orders_table
    FOREIGN KEY (table_id) REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  CONSTRAINT fk_orders_customer
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  CONSTRAINT fk_orders_waiter
    FOREIGN KEY (waiter_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitchen_tickets (
  id VARCHAR(64) NOT NULL,
  order_id VARCHAR(64) NOT NULL,
  ticket_number VARCHAR(64) NOT NULL,
  station ENUM('General', 'Grill', 'Fryer', 'Pizza', 'Drinks', 'Desserts') NOT NULL,
  status ENUM('NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED') NOT NULL DEFAULT 'NEW',
  priority ENUM('NORMAL', 'HIGH', 'RUSH') NOT NULL DEFAULT 'NORMAL',
  elapsed_minutes INT NOT NULL DEFAULT 0,
  prep_started_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_kitchen_tickets_number (ticket_number),
  KEY idx_kitchen_tickets_order (order_id),
  KEY idx_kitchen_tickets_status_station (status, station, priority),
  CONSTRAINT fk_kt_order
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_items (
  id VARCHAR(64) NOT NULL,
  order_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  variant_id VARCHAR(64) NULL,
  kitchen_ticket_id VARCHAR(64) NULL,
  item_name VARCHAR(191) NOT NULL,
  variant_name VARCHAR(128) NULL,
  station VARCHAR(64) NOT NULL,
  quantity INT NOT NULL,
  unit_price_paisa BIGINT NOT NULL,
  notes TEXT NULL,
  status ENUM('NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED') NOT NULL DEFAULT 'NEW',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_order_items_order (order_id),
  KEY idx_order_items_ticket (kitchen_ticket_id),
  CONSTRAINT chk_order_items_qty_pos CHECK (quantity > 0),
  CONSTRAINT chk_order_items_price_nonneg CHECK (unit_price_paisa >= 0),
  CONSTRAINT fk_oi_order
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_oi_product
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  CONSTRAINT fk_oi_variant
    FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL,
  CONSTRAINT fk_oi_ticket
    FOREIGN KEY (kitchen_ticket_id) REFERENCES kitchen_tickets(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_item_modifiers (
  id VARCHAR(64) NOT NULL,
  order_item_id VARCHAR(64) NOT NULL,
  modifier_option_id VARCHAR(64) NULL,
  name VARCHAR(128) NOT NULL,
  price_paisa BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_oim_order_item (order_item_id),
  CONSTRAINT fk_oim_order_item
    FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE,
  CONSTRAINT fk_oim_option
    FOREIGN KEY (modifier_option_id) REFERENCES modifier_options(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitchen_ticket_items (
  id VARCHAR(64) NOT NULL,
  kitchen_ticket_id VARCHAR(64) NOT NULL,
  order_item_id VARCHAR(64) NOT NULL,
  is_ready TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_kti_ticket (kitchen_ticket_id, is_ready),
  CONSTRAINT fk_kti_ticket
    FOREIGN KEY (kitchen_ticket_id) REFERENCES kitchen_tickets(id) ON DELETE CASCADE,
  CONSTRAINT fk_kti_order_item
    FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Billing, Cash Drawer Sessions & Payments
CREATE TABLE IF NOT EXISTS invoices (
  id VARCHAR(64) NOT NULL,
  order_id VARCHAR(64) NOT NULL,
  invoice_number VARCHAR(64) NOT NULL,
  subtotal_paisa BIGINT NOT NULL,
  discount_paisa BIGINT NOT NULL DEFAULT 0,
  tax_paisa BIGINT NOT NULL DEFAULT 0,
  service_charge_paisa BIGINT NOT NULL DEFAULT 0,
  grand_total_paisa BIGINT NOT NULL,
  issued_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_invoices_order (order_id),
  UNIQUE KEY uq_invoices_number (invoice_number),
  KEY idx_invoices_issued (issued_at DESC),
  CONSTRAINT fk_invoices_order
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cash_sessions (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  cashier_id VARCHAR(64) NOT NULL,
  session_code VARCHAR(64) NOT NULL,
  opening_balance_paisa BIGINT NOT NULL DEFAULT 0,
  cash_received_paisa BIGINT NOT NULL DEFAULT 0,
  cash_paid_out_paisa BIGINT NOT NULL DEFAULT 0,
  card_sales_paisa BIGINT NOT NULL DEFAULT 0,
  bank_transfer_paisa BIGINT NOT NULL DEFAULT 0,
  actual_closing_paisa BIGINT NULL,
  status ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  opened_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cash_sessions_code (session_code),
  KEY idx_cash_sessions_branch_status (branch_id, status, opened_at DESC),
  CONSTRAINT fk_cash_sessions_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_cash_sessions_cashier
    FOREIGN KEY (cashier_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id VARCHAR(64) NOT NULL,
  order_id VARCHAR(64) NOT NULL,
  invoice_id VARCHAR(64) NOT NULL,
  cash_session_id VARCHAR(64) NULL,
  cashier_id VARCHAR(64) NOT NULL,
  amount_paisa BIGINT NOT NULL,
  method ENUM('CASH', 'CARD', 'BANK_TRANSFER', 'DIGITAL_WALLET') NOT NULL,
  reference VARCHAR(128) NULL,
  is_refund TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_payments_order (order_id),
  KEY idx_payments_invoice (invoice_id),
  KEY idx_payments_session_created (cash_session_id, created_at DESC),
  KEY idx_payments_created_method (created_at DESC, method, is_refund),
  CONSTRAINT chk_payments_amount_pos CHECK (amount_paisa > 0),
  CONSTRAINT fk_payments_order
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_payments_invoice
    FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  CONSTRAINT fk_payments_session
    FOREIGN KEY (cash_session_id) REFERENCES cash_sessions(id) ON DELETE SET NULL,
  CONSTRAINT fk_payments_cashier
    FOREIGN KEY (cashier_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Inventory, Recipes (BOM), Suppliers & Purchasing
CREATE TABLE IF NOT EXISTS suppliers (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  name VARCHAR(191) NOT NULL,
  contact_name VARCHAR(191) NULL,
  phone VARCHAR(64) NULL,
  email VARCHAR(191) NULL,
  address TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_suppliers_branch (branch_id, deleted_at),
  CONSTRAINT fk_suppliers_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ingredients (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  supplier_id VARCHAR(64) NULL,
  name VARCHAR(191) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  current_stock DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
  reorder_level DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
  unit_cost_paisa BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_ingredients_branch_stock (branch_id, deleted_at, current_stock, reorder_level),
  CONSTRAINT fk_ingredients_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_ingredients_supplier
    FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recipes (
  id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  notes TEXT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_recipes_product (product_id),
  CONSTRAINT fk_recipes_product
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recipe_items (
  id VARCHAR(64) NOT NULL,
  recipe_id VARCHAR(64) NOT NULL,
  ingredient_id VARCHAR(64) NOT NULL,
  quantity DECIMAL(12, 3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_recipe_items_pair (recipe_id, ingredient_id),
  CONSTRAINT chk_recipe_items_qty_pos CHECK (quantity > 0),
  CONSTRAINT fk_ri_recipe
    FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE,
  CONSTRAINT fk_ri_ingredient
    FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_movements (
  id VARCHAR(64) NOT NULL,
  ingredient_id VARCHAR(64) NOT NULL,
  movement_type ENUM('PURCHASE_RECEIPT', 'RECIPE_DEDUCTION', 'ADJUSTMENT', 'WASTAGE') NOT NULL,
  quantity_delta DECIMAL(12, 3) NOT NULL,
  reference_type VARCHAR(64) NULL,
  reference_id VARCHAR(64) NULL,
  performed_by_id VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_stock_movements_ing_created (ingredient_id, created_at DESC),
  CONSTRAINT fk_sm_ingredient
    FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE,
  CONSTRAINT fk_sm_user
    FOREIGN KEY (performed_by_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchase_orders (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  supplier_id VARCHAR(64) NOT NULL,
  po_number VARCHAR(64) NOT NULL,
  status ENUM('DRAFT', 'ORDERED', 'RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'ORDERED',
  total_paisa BIGINT NOT NULL DEFAULT 0,
  received_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_purchase_orders_number (po_number),
  KEY idx_po_branch_status (branch_id, status, created_at DESC),
  CONSTRAINT fk_po_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_po_supplier
    FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchase_items (
  id VARCHAR(64) NOT NULL,
  purchase_order_id VARCHAR(64) NOT NULL,
  ingredient_id VARCHAR(64) NOT NULL,
  quantity DECIMAL(12, 3) NOT NULL,
  unit_cost_paisa BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_pi_po (purchase_order_id),
  CONSTRAINT chk_pi_qty_pos CHECK (quantity > 0),
  CONSTRAINT chk_pi_cost_nonneg CHECK (unit_cost_paisa >= 0),
  CONSTRAINT fk_pi_po
    FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_pi_ingredient
    FOREIGN KEY (ingredient_id) REFERENCES ingredients(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Expenses & Audit Trail
CREATE TABLE IF NOT EXISTS expenses (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  category VARCHAR(128) NOT NULL,
  title VARCHAR(191) NOT NULL,
  amount_paisa BIGINT NOT NULL,
  expense_date DATE NOT NULL,
  recorded_by_id VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_expenses_branch_date (branch_id, expense_date DESC),
  CONSTRAINT chk_expenses_amount_pos CHECK (amount_paisa > 0),
  CONSTRAINT fk_expenses_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_expenses_user
    FOREIGN KEY (recorded_by_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NULL,
  actor_id VARCHAR(64) NULL,
  actor_name VARCHAR(191) NOT NULL,
  action VARCHAR(128) NOT NULL,
  entity_type VARCHAR(128) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  details TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_logs_branch_created (branch_id, created_at DESC),
  KEY idx_audit_logs_entity (entity_type, entity_id),
  CONSTRAINT fk_audit_branch
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_actor
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
