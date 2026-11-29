import pg from 'pg';

const { Pool } = pg;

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

export function shouldEnableSsl(databaseUrl, { pgSslDisable = false, nodeEnv = 'development' } = {}) {
  if (pgSslDisable) return false;
  if (!databaseUrl) return false;

  try {
    const parsed = new URL(databaseUrl);
    const sslMode = parsed.searchParams.get('sslmode');
    if (sslMode === 'disable') return false;
    if (sslMode === 'require' || sslMode === 'verify-full' || sslMode === 'verify-ca') {
      return true;
    }
    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    if (isLocalHost && nodeEnv !== 'production') {
      return false;
    }
    return true;
  } catch {
    return nodeEnv === 'production';
  }
}

export function createPgPool({ databaseUrl, pgSslDisable = false, nodeEnv = 'development' }) {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to create PostgreSQL pool.');
  }

  const useSsl = shouldEnableSsl(databaseUrl, { pgSslDisable, nodeEnv });

  // Remove sslmode/channel_binding query flags if passing explicit ssl object to pg
  // so pg doesn't enforce strict CA verification against serverless pooler certs.
  let normalizedUrl = databaseUrl;
  try {
    const parsed = new URL(databaseUrl);
    if (useSsl && parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('channel_binding');
      normalizedUrl = parsed.toString();
    }
  } catch {
    // Keep original URL if URL parsing fails
  }

  return new Pool({
    connectionString: normalizedUrl,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
}

export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Initialize the database schema.
 * Each statement is sent separately so this works with PGlite (used in tests)
 * which does not support multi-command strings, as well as with real PostgreSQL.
 */
export async function initDatabase(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS menu_items (
      id SERIAL PRIMARY KEY,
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
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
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
      prep_started_at TIMESTAMPTZ,
      estimated_ready_at TIMESTAMPTZ,
      total_paise INTEGER NOT NULL CHECK(total_paise >= 0),
      advance_paise INTEGER NOT NULL CHECK(advance_paise >= 0),
      remaining_paise INTEGER NOT NULL CHECK(remaining_paise >= 0),
      payment_method TEXT NOT NULL CHECK(payment_method IN ('razorpay', 'whatsapp')),
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'paid_partial', 'paid_full', 'failed', 'pending_pickup')),
      razorpay_order_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_items (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
      name_en TEXT NOT NULL,
      name_hi TEXT NOT NULL,
      unit_price_paise INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      line_total_paise INTEGER NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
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
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_menu_category ON menu_items(category)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(order_code)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_payments_rzp_order ON payments(razorpay_order_id)`);
  await pool.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_rzp_payment_unique
     ON payments(razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL`
  );

  return pool;
}
