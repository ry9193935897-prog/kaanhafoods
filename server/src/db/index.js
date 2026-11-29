import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const FOOD_CATEGORIES = [
  'Burgers',
  'Pizza',
  'Pasta',
  'Chinese',
  'Patties',
  'Sandwiches',
];

export const ORDER_STATUSES = [
  'received',
  'accepted',
  'preparing',
  'ready',
  'completed',
  'rejected',
];

export const PAYMENT_STATUSES = [
  'pending',
  'paid_partial',
  'paid_full',
  'failed',
  'pending_pickup',
];

export function initDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL CHECK(category IN ('Burgers', 'Pizza', 'Pasta', 'Chinese', 'Patties', 'Sandwiches')),
      name_en TEXT NOT NULL,
      name_hi TEXT NOT NULL,
      description_en TEXT NOT NULL DEFAULT '',
      description_hi TEXT NOT NULL DEFAULT '',
      price_paise INTEGER,
      price_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(price_confirmed IN (0, 1)),
      is_veg INTEGER NOT NULL DEFAULT 1 CHECK(is_veg IN (0, 1)),
      is_available INTEGER NOT NULL DEFAULT 1 CHECK(is_available IN (0, 1)),
      is_popular INTEGER NOT NULL DEFAULT 0 CHECK(is_popular IN (0, 1)),
      image_emoji TEXT NOT NULL DEFAULT '🍽️',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_mobile TEXT NOT NULL,
      allergy_notes TEXT NOT NULL DEFAULT '',
      special_instructions TEXT NOT NULL DEFAULT '',
      order_source TEXT NOT NULL DEFAULT 'web' CHECK(order_source IN ('web', 'qr')),
      table_label TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'hi')),
      status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received', 'accepted', 'preparing', 'ready', 'completed', 'rejected')),
      rejection_reason TEXT NOT NULL DEFAULT '',
      prep_time_minutes INTEGER,
      prep_started_at TEXT,
      estimated_ready_at TEXT,
      total_paise INTEGER NOT NULL CHECK(total_paise >= 0),
      advance_paise INTEGER NOT NULL CHECK(advance_paise >= 0),
      remaining_paise INTEGER NOT NULL CHECK(remaining_paise >= 0),
      payment_method TEXT NOT NULL CHECK(payment_method IN ('razorpay', 'whatsapp')),
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'paid_partial', 'paid_full', 'failed', 'pending_pickup')),
      razorpay_order_id TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
      name_en TEXT NOT NULL,
      name_hi TEXT NOT NULL,
      unit_price_paise INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      line_total_paise INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'razorpay',
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      razorpay_signature TEXT,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL CHECK(status IN ('created', 'captured', 'failed', 'pickup_settled')),
      verified_via TEXT NOT NULL DEFAULT 'checkout' CHECK(verified_via IN ('checkout', 'webhook', 'admin')),
      raw_payload TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_menu_category ON menu_items(category);
    CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(order_code);
    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
    CREATE INDEX IF NOT EXISTS idx_payments_rzp_order ON payments(razorpay_order_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_rzp_payment_unique
      ON payments(razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
  `);

  return db;
}
