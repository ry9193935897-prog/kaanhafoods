import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getConfig, maskDatabaseUrl } from '../config.js';
import { createPgPool, initDatabase, withTransaction } from './index.js';

/**
 * Safely migrates all existing data from local SQLite (read-only) to Neon PostgreSQL.
 * Never modifies or deletes the original SQLite database or its backups.
 */
export async function migrateSqliteToPostgres({ sqlitePath, pool }) {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite database file not found at: ${sqlitePath}`);
  }

  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const admins = sqlite.prepare('SELECT * FROM admins ORDER BY id ASC').all();
    const menuItems = sqlite.prepare('SELECT * FROM menu_items ORDER BY id ASC').all();
    const orders = sqlite.prepare('SELECT * FROM orders ORDER BY id ASC').all();
    const orderItems = sqlite.prepare('SELECT * FROM order_items ORDER BY id ASC').all();
    const payments = sqlite.prepare('SELECT * FROM payments ORDER BY id ASC').all();

    await initDatabase(pool);

    await withTransaction(pool, async (client) => {
      for (const a of admins) {
        await client.query(
          `INSERT INTO admins (id, username, password_hash, created_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (username) DO NOTHING`,
          [a.id, a.username, a.password_hash, a.created_at]
        );
      }

      for (const m of menuItems) {
        await client.query(
          `INSERT INTO menu_items (
            id, category, name_en, name_hi, description_en, description_hi,
            price_paise, price_confirmed, is_veg, is_available, is_popular,
            image_emoji, sort_order, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
          ON CONFLICT (id) DO NOTHING`,
          [
            m.id,
            m.category,
            m.name_en,
            m.name_hi,
            m.description_en,
            m.description_hi,
            m.price_paise,
            m.price_confirmed,
            m.is_veg,
            m.is_available,
            m.is_popular,
            m.image_emoji,
            m.sort_order,
            m.created_at,
            m.updated_at,
          ]
        );
      }

      for (const o of orders) {
        await client.query(
          `INSERT INTO orders (
            id, order_code, customer_name, customer_mobile, allergy_notes,
            special_instructions, order_source, table_label, language, status,
            rejection_reason, prep_time_minutes, prep_started_at, estimated_ready_at,
            total_paise, advance_paise, remaining_paise, payment_method, payment_status,
            razorpay_order_id, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
            $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
          )
          ON CONFLICT (order_code) DO NOTHING`,
          [
            o.id,
            o.order_code,
            o.customer_name,
            o.customer_mobile,
            o.allergy_notes,
            o.special_instructions,
            o.order_source,
            o.table_label,
            o.language,
            o.status,
            o.rejection_reason,
            o.prep_time_minutes,
            o.prep_started_at,
            o.estimated_ready_at,
            o.total_paise,
            o.advance_paise,
            o.remaining_paise,
            o.payment_method,
            o.payment_status,
            o.razorpay_order_id,
            o.created_at,
            o.updated_at,
          ]
        );
      }

      for (const oi of orderItems) {
        await client.query(
          `INSERT INTO order_items (
            id, order_id, menu_item_id, name_en, name_hi,
            unit_price_paise, quantity, line_total_paise
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (id) DO NOTHING`,
          [
            oi.id,
            oi.order_id,
            oi.menu_item_id,
            oi.name_en,
            oi.name_hi,
            oi.unit_price_paise,
            oi.quantity,
            oi.line_total_paise,
          ]
        );
      }

      for (const p of payments) {
        await client.query(
          `INSERT INTO payments (
            id, order_id, provider, razorpay_order_id, razorpay_payment_id,
            razorpay_signature, amount_paise, currency, status, verified_via,
            raw_payload, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
          ON CONFLICT (id) DO NOTHING`,
          [
            p.id,
            p.order_id,
            p.provider,
            p.razorpay_order_id,
            p.razorpay_payment_id,
            p.razorpay_signature,
            p.amount_paise,
            p.currency,
            p.status,
            p.verified_via,
            p.raw_payload,
            p.created_at,
            p.updated_at,
          ]
        );
      }

      // Synchronize PostgreSQL SERIAL sequences after explicit ID inserts
      for (const table of ['admins', 'menu_items', 'orders', 'order_items', 'payments']) {
        await client.query(
          `SELECT setval(
            pg_get_serial_sequence($1, 'id'),
            COALESCE((SELECT MAX(id) FROM ${table}), 1),
            (SELECT COUNT(*) > 0 FROM ${table})
          )`,
          [table]
        );
      }
    });

    return {
      admins: admins.length,
      menu_items: menuItems.length,
      orders: orders.length,
      order_items: orderItems.length,
      payments: payments.length,
    };
  } finally {
    sqlite.close();
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith('migrate-sqlite-to-pg.js');
if (isMain) {
  const config = getConfig();
  if (!config.databaseUrl) {
    console.error(
      'Error: DATABASE_URL is not set. Add your Neon PostgreSQL connection string to .env before running npm run migrate:pg.'
    );
    process.exit(1);
  }

  const pool = createPgPool({
    databaseUrl: config.databaseUrl,
    pgSslDisable: config.pgSslDisable,
    nodeEnv: config.nodeEnv,
  });

  try {
    const counts = await migrateSqliteToPostgres({
      sqlitePath: config.sqlitePath,
      pool,
    });
    console.log(
      `Migration completed to ${maskDatabaseUrl(config.databaseUrl)}:`,
      counts
    );
  } finally {
    await pool.end();
  }
}
