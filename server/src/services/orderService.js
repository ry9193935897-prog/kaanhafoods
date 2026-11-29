import crypto from 'node:crypto';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export async function generateOrderCode(pool) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const bytes = crypto.randomBytes(5);
    let suffix = '';
    for (let i = 0; i < 5; i += 1) {
      suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    const code = `KF-${suffix}`;
    const exists = await pool.query('SELECT 1 FROM orders WHERE order_code = $1', [code]);
    if (exists.rows.length === 0) return code;
  }
  return `KF-${Date.now().toString(36).toUpperCase()}`;
}

export function serializeMenuItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    category: row.category,
    name_en: row.name_en,
    name_hi: row.name_hi,
    description_en: row.description_en,
    description_hi: row.description_hi,
    price_paise: row.price_paise !== null ? Number(row.price_paise) : null,
    price_rupees:
      row.price_paise !== null && row.price_paise !== undefined
        ? Number(row.price_paise) / 100
        : null,
    price_confirmed: row.price_confirmed === 1 || row.price_confirmed === true,
    is_veg: row.is_veg === 1 || row.is_veg === true,
    is_available: row.is_available === 1 || row.is_available === true,
    is_popular: row.is_popular === 1 || row.is_popular === true,
    image_emoji: row.image_emoji,
    sort_order: row.sort_order,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function getOrderWithDetails(pool, whereClause, param) {
  const orderRes = await pool.query(
    `SELECT * FROM orders WHERE ${whereClause}`,
    [param]
  );
  if (orderRes.rows.length === 0) return null;
  const order = orderRes.rows[0];

  const itemsRes = await pool.query(
    'SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC',
    [order.id]
  );

  const paymentsRes = await pool.query(
    `SELECT id, provider, razorpay_order_id, razorpay_payment_id, amount_paise,
            currency, status, verified_via, created_at
     FROM payments WHERE order_id = $1 ORDER BY id DESC`,
    [order.id]
  );

  return formatOrder(order, itemsRes.rows, paymentsRes.rows);
}

function formatOrder(order, items, payments) {
  const total = Number(order.total_paise);
  const advance = Number(order.advance_paise);
  const remaining = Number(order.remaining_paise);
  return {
    id: order.id,
    order_code: order.order_code,
    customer_name: order.customer_name,
    customer_mobile: order.customer_mobile,
    allergy_notes: order.allergy_notes,
    special_instructions: order.special_instructions,
    order_source: order.order_source,
    table_label: order.table_label,
    language: order.language,
    status: order.status,
    rejection_reason: order.rejection_reason,
    prep_time_minutes: order.prep_time_minutes,
    prep_started_at: order.prep_started_at,
    estimated_ready_at: order.estimated_ready_at,
    total_paise: total,
    advance_paise: advance,
    remaining_paise: remaining,
    total_rupees: total / 100,
    advance_rupees: advance / 100,
    remaining_rupees: remaining / 100,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    razorpay_order_id: order.razorpay_order_id,
    created_at: order.created_at,
    updated_at: order.updated_at,
    items: items.map((item) => ({
      id: item.id,
      menu_item_id: item.menu_item_id,
      name_en: item.name_en,
      name_hi: item.name_hi,
      unit_price_paise: Number(item.unit_price_paise),
      unit_price_rupees: Number(item.unit_price_paise) / 100,
      quantity: item.quantity,
      line_total_paise: Number(item.line_total_paise),
      line_total_rupees: Number(item.line_total_paise) / 100,
    })),
    payments,
  };
}

export async function getPublicOrderByCode(pool, orderCode) {
  return getOrderWithDetails(pool, 'order_code = $1', orderCode.toUpperCase());
}

export async function createCustomerOrder({
  pool,
  payload,
  razorpayClient,
  config,
  emitOrderEvent,
}) {
  const qtyById = new Map();
  for (const line of payload.items) {
    qtyById.set(line.menu_item_id, (qtyById.get(line.menu_item_id) || 0) + line.quantity);
  }

  const itemIds = [...qtyById.keys()];
  const placeholders = itemIds.map((_, i) => `$${i + 1}`).join(',');
  const dbItemsRes = await pool.query(
    `SELECT * FROM menu_items WHERE id IN (${placeholders})`,
    itemIds
  );

  if (dbItemsRes.rows.length !== itemIds.length) {
    const err = new Error('One or more selected menu items do not exist.');
    err.statusCode = 400;
    throw err;
  }

  const dbItemMap = new Map(dbItemsRes.rows.map((row) => [row.id, row]));
  const verifiedLines = [];
  let totalPaise = 0;

  for (const [id, quantity] of qtyById.entries()) {
    const item = dbItemMap.get(id);
    if (!item.is_available) {
      const err = new Error(`"${item.name_en}" is currently unavailable.`);
      err.statusCode = 400;
      throw err;
    }
    if (!item.price_confirmed || !item.price_paise || Number(item.price_paise) <= 0) {
      const err = new Error(
        `"${item.name_en}" does not have a confirmed price yet and cannot be ordered.`
      );
      err.statusCode = 400;
      throw err;
    }
    const unitPrice = Number(item.price_paise);
    const lineTotal = unitPrice * quantity;
    totalPaise += lineTotal;
    verifiedLines.push({
      menu_item_id: item.id,
      name_en: item.name_en,
      name_hi: item.name_hi,
      unit_price_paise: unitPrice,
      quantity,
      line_total_paise: lineTotal,
    });
  }

  if (totalPaise <= 0) {
    const err = new Error('Order total must be greater than zero.');
    err.statusCode = 400;
    throw err;
  }

  const advancePaise = Math.round(totalPaise / 2);
  const remainingPaise = totalPaise - advancePaise;
  const orderCode = await generateOrderCode(pool);

  let razorpayOrder = null;
  if (payload.payment_method === 'razorpay') {
    if (!razorpayClient) {
      const err = new Error(
        'Online payment gateway (Razorpay) is not configured yet. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET or use Direct WhatsApp Order.'
      );
      err.statusCode = 503;
      err.code = 'RAZORPAY_NOT_CONFIGURED';
      throw err;
    }
    razorpayOrder = await razorpayClient.orders.create({
      amount: advancePaise,
      currency: 'INR',
      receipt: orderCode,
      notes: {
        order_code: orderCode,
        customer_name: payload.customer_name,
        customer_mobile: payload.customer_mobile,
      },
    });
  }

  const initialPaymentStatus =
    payload.payment_method === 'razorpay' ? 'pending' : 'pending_pickup';

  const client = await pool.connect();
  let orderId;
  try {
    await client.query('BEGIN');

    const insertOrderRes = await client.query(
      `INSERT INTO orders (
        order_code, customer_name, customer_mobile, allergy_notes, special_instructions,
        order_source, table_label, language, status,
        total_paise, advance_paise, remaining_paise,
        payment_method, payment_status, razorpay_order_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'received',$9,$10,$11,$12,$13,$14)
      RETURNING id`,
      [
        orderCode,
        payload.customer_name,
        payload.customer_mobile,
        payload.allergy_notes || '',
        payload.special_instructions || '',
        payload.order_source || 'web',
        payload.table_label || '',
        payload.language || 'en',
        totalPaise,
        advancePaise,
        remainingPaise,
        payload.payment_method,
        initialPaymentStatus,
        razorpayOrder ? razorpayOrder.id : null,
      ]
    );
    orderId = insertOrderRes.rows[0].id;

    for (const line of verifiedLines) {
      await client.query(
        `INSERT INTO order_items (
          order_id, menu_item_id, name_en, name_hi,
          unit_price_paise, quantity, line_total_paise
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          orderId,
          line.menu_item_id,
          line.name_en,
          line.name_hi,
          line.unit_price_paise,
          line.quantity,
          line.line_total_paise,
        ]
      );
    }

    if (razorpayOrder) {
      await client.query(
        `INSERT INTO payments (
          order_id, provider, razorpay_order_id, amount_paise, currency, status, verified_via
        ) VALUES ($1,'razorpay',$2,$3,'INR','created','checkout')`,
        [orderId, razorpayOrder.id, advancePaise]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const createdOrder = await getOrderWithDetails(pool, 'id = $1', orderId);
  if (emitOrderEvent) emitOrderEvent('order:new', createdOrder);

  return {
    order: createdOrder,
    razorpay: razorpayOrder
      ? {
          key_id: config.razorpayKeyId,
          razorpay_order_id: razorpayOrder.id,
          amount: advancePaise,
          currency: 'INR',
        }
      : null,
  };
}

export async function markPaymentCaptured({
  pool,
  order,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  verifiedVia,
  rawPayload,
  emitOrderEvent,
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query(
      "SELECT id, status FROM payments WHERE razorpay_payment_id = $1",
      [razorpayPaymentId]
    );
    if (existing.rows.length > 0 && existing.rows[0].status === 'captured') {
      await client.query('COMMIT');
      return getOrderWithDetails(pool, 'id = $1', order.id);
    }

    const nextPaymentStatus =
      order.payment_status === 'paid_full' ? 'paid_full' : 'paid_partial';

    await client.query(
      `UPDATE orders SET payment_status = $1, updated_at = NOW() WHERE id = $2`,
      [nextPaymentStatus, order.id]
    );

    const pendingRow = await client.query(
      `SELECT id FROM payments
       WHERE order_id = $1 AND razorpay_order_id = $2 AND status IN ('created','failed')
       ORDER BY id DESC LIMIT 1`,
      [order.id, razorpayOrderId]
    );

    if (pendingRow.rows.length > 0) {
      await client.query(
        `UPDATE payments
         SET razorpay_payment_id=$1, razorpay_signature=$2, status='captured',
             verified_via=$3, raw_payload=$4, updated_at=NOW()
         WHERE id=$5`,
        [
          razorpayPaymentId,
          razorpaySignature || null,
          verifiedVia,
          rawPayload ? JSON.stringify(rawPayload) : null,
          pendingRow.rows[0].id,
        ]
      );
    } else {
      await client.query(
        `INSERT INTO payments (
          order_id, provider, razorpay_order_id, razorpay_payment_id, razorpay_signature,
          amount_paise, currency, status, verified_via, raw_payload
        ) VALUES ($1,'razorpay',$2,$3,$4,$5,'INR','captured',$6,$7)`,
        [
          order.id,
          razorpayOrderId,
          razorpayPaymentId,
          razorpaySignature || null,
          order.advance_paise,
          verifiedVia,
          rawPayload ? JSON.stringify(rawPayload) : null,
        ]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const updated = await getOrderWithDetails(pool, 'id = $1', order.id);
  if (emitOrderEvent) emitOrderEvent('order:updated', updated);
  return updated;
}

export async function markPaymentFailed({
  pool,
  order,
  razorpayOrderId,
  razorpayPaymentId,
  verifiedVia,
  rawPayload,
  emitOrderEvent,
}) {
  if (order.payment_status === 'paid_partial' || order.payment_status === 'paid_full') {
    return getOrderWithDetails(pool, 'id = $1', order.id);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE orders SET payment_status='failed', updated_at=NOW() WHERE id=$1`,
      [order.id]
    );

    const existing = razorpayOrderId
      ? await client.query(
          `SELECT id FROM payments WHERE order_id=$1 AND razorpay_order_id=$2 ORDER BY id DESC LIMIT 1`,
          [order.id, razorpayOrderId]
        )
      : { rows: [] };

    if (existing.rows.length > 0) {
      await client.query(
        `UPDATE payments
         SET status='failed', razorpay_payment_id=COALESCE($1,razorpay_payment_id),
             verified_via=$2, raw_payload=$3, updated_at=NOW()
         WHERE id=$4`,
        [
          razorpayPaymentId || null,
          verifiedVia,
          rawPayload ? JSON.stringify(rawPayload) : null,
          existing.rows[0].id,
        ]
      );
    } else {
      await client.query(
        `INSERT INTO payments (
          order_id, provider, razorpay_order_id, razorpay_payment_id,
          amount_paise, currency, status, verified_via, raw_payload
        ) VALUES ($1,'razorpay',$2,$3,$4,'INR','failed',$5,$6)`,
        [
          order.id,
          razorpayOrderId || order.razorpay_order_id,
          razorpayPaymentId || null,
          order.advance_paise,
          verifiedVia,
          rawPayload ? JSON.stringify(rawPayload) : null,
        ]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const updated = await getOrderWithDetails(pool, 'id = $1', order.id);
  if (emitOrderEvent) emitOrderEvent('order:updated', updated);
  return updated;
}

export async function getAdminDailyStats(pool, dateStr) {
  const targetDate =
    dateStr ||
    new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // IST = UTC + 5:30 → cast created_at to IST using AT TIME ZONE
  const rowsRes = await pool.query(
    `SELECT * FROM orders
     WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date`,
    [targetDate]
  );
  const rows = rowsRes.rows;

  let totalOrders = rows.length;
  let activeOrders = 0, completedOrders = 0, rejectedOrders = 0;
  let grossSalesPaise = 0, advanceCollectedPaise = 0;
  let totalCollectedPaise = 0, pendingCollectionPaise = 0;

  for (const row of rows) {
    if (row.status === 'rejected') { rejectedOrders++; continue; }
    if (row.status === 'completed') completedOrders++;
    else activeOrders++;

    const total = Number(row.total_paise);
    const advance = Number(row.advance_paise);
    const remaining = Number(row.remaining_paise);
    grossSalesPaise += total;

    if (row.payment_status === 'paid_partial') {
      advanceCollectedPaise += advance;
      totalCollectedPaise += advance;
      pendingCollectionPaise += remaining;
    } else if (row.payment_status === 'paid_full') {
      advanceCollectedPaise += advance;
      totalCollectedPaise += total;
    } else {
      pendingCollectionPaise += total;
    }
  }

  const catRes = await pool.query(
    `SELECT COALESCE(m.category,'Other') AS category,
            SUM(oi.quantity)::int AS units_sold,
            SUM(oi.line_total_paise)::bigint AS revenue_paise
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN menu_items m ON m.id = oi.menu_item_id
     WHERE (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date
       AND o.status != 'rejected'
     GROUP BY COALESCE(m.category,'Other')
     ORDER BY revenue_paise DESC`,
    [targetDate]
  );

  return {
    date: targetDate,
    total_orders: totalOrders,
    active_orders: activeOrders,
    completed_orders: completedOrders,
    rejected_orders: rejectedOrders,
    gross_sales_paise: grossSalesPaise,
    advance_collected_paise: advanceCollectedPaise,
    total_collected_paise: totalCollectedPaise,
    pending_collection_paise: pendingCollectionPaise,
    category_breakdown: catRes.rows.map((r) => ({
      ...r,
      revenue_paise: Number(r.revenue_paise),
    })),
  };
}
