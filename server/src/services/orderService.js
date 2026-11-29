import crypto from 'node:crypto';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateOrderCode(db) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const bytes = crypto.randomBytes(5);
    let suffix = '';
    for (let i = 0; i < 5; i += 1) {
      suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    const code = `KF-${suffix}`;
    const exists = db.prepare('SELECT 1 FROM orders WHERE order_code = ?').get(code);
    if (!exists) return code;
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
    price_paise: row.price_paise,
    price_rupees: row.price_paise !== null && row.price_paise !== undefined ? row.price_paise / 100 : null,
    price_confirmed: Boolean(row.price_confirmed),
    is_veg: Boolean(row.is_veg),
    is_available: Boolean(row.is_available),
    is_popular: Boolean(row.is_popular),
    image_emoji: row.image_emoji,
    sort_order: row.sort_order,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getOrderWithDetails(db, whereClause, param) {
  const order = db.prepare(`SELECT * FROM orders WHERE ${whereClause}`).get(param);
  if (!order) return null;

  const items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
    .all(order.id);

  const payments = db
    .prepare('SELECT id, provider, razorpay_order_id, razorpay_payment_id, amount_paise, currency, status, verified_via, created_at FROM payments WHERE order_id = ? ORDER BY id DESC')
    .all(order.id);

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
    total_paise: order.total_paise,
    advance_paise: order.advance_paise,
    remaining_paise: order.remaining_paise,
    total_rupees: order.total_paise / 100,
    advance_rupees: order.advance_paise / 100,
    remaining_rupees: order.remaining_paise / 100,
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
      unit_price_paise: item.unit_price_paise,
      unit_price_rupees: item.unit_price_paise / 100,
      quantity: item.quantity,
      line_total_paise: item.line_total_paise,
      line_total_rupees: item.line_total_paise / 100,
    })),
    payments,
  };
}

export function getPublicOrderByCode(db, orderCode) {
  return getOrderWithDetails(db, 'order_code = ?', orderCode.toUpperCase());
}

export async function createCustomerOrder({
  db,
  payload,
  razorpayClient,
  config,
  emitOrderEvent,
}) {
  // Aggregate quantities by menu_item_id
  const qtyById = new Map();
  for (const line of payload.items) {
    qtyById.set(line.menu_item_id, (qtyById.get(line.menu_item_id) || 0) + line.quantity);
  }

  const itemIds = [...qtyById.keys()];
  const placeholders = itemIds.map(() => '?').join(',');
  const dbItems = db
    .prepare(`SELECT * FROM menu_items WHERE id IN (${placeholders})`)
    .all(...itemIds);

  if (dbItems.length !== itemIds.length) {
    const err = new Error('One or more selected menu items do not exist.');
    err.statusCode = 400;
    throw err;
  }

  const dbItemMap = new Map(dbItems.map((row) => [row.id, row]));
  const verifiedLines = [];
  let totalPaise = 0;

  for (const [id, quantity] of qtyById.entries()) {
    const item = dbItemMap.get(id);
    if (!item.is_available) {
      const err = new Error(`"${item.name_en}" is currently unavailable.`);
      err.statusCode = 400;
      throw err;
    }
    if (!item.price_confirmed || !item.price_paise || item.price_paise <= 0) {
      const err = new Error(`"${item.name_en}" does not have a confirmed price yet and cannot be ordered.`);
      err.statusCode = 400;
      throw err;
    }
    const lineTotal = item.price_paise * quantity;
    totalPaise += lineTotal;
    verifiedLines.push({
      menu_item_id: item.id,
      name_en: item.name_en,
      name_hi: item.name_hi,
      unit_price_paise: item.price_paise,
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
  const orderCode = generateOrderCode(db);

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

  let orderId;
  db.exec('BEGIN');
  try {
    const insertOrder = db.prepare(`
      INSERT INTO orders (
        order_code, customer_name, customer_mobile, allergy_notes, special_instructions,
        order_source, table_label, language, status,
        total_paise, advance_paise, remaining_paise,
        payment_method, payment_status, razorpay_order_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?)
    `);

    const result = insertOrder.run(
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
      razorpayOrder ? razorpayOrder.id : null
    );
    orderId = Number(result.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, menu_item_id, name_en, name_hi,
        unit_price_paise, quantity, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of verifiedLines) {
      insertItem.run(
        orderId,
        line.menu_item_id,
        line.name_en,
        line.name_hi,
        line.unit_price_paise,
        line.quantity,
        line.line_total_paise
      );
    }

    if (razorpayOrder) {
      db.prepare(`
        INSERT INTO payments (
          order_id, provider, razorpay_order_id, amount_paise, currency, status, verified_via
        ) VALUES (?, 'razorpay', ?, ?, 'INR', 'created', 'checkout')
      `).run(orderId, razorpayOrder.id, advancePaise);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const createdOrder = getOrderWithDetails(db, 'id = ?', orderId);
  if (emitOrderEvent) {
    emitOrderEvent('order:new', createdOrder);
  }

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

export function markPaymentCaptured({
  db,
  order,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  verifiedVia,
  rawPayload,
  emitOrderEvent,
}) {
  db.exec('BEGIN');
  try {
    // Idempotency check: if already recorded as captured for this payment_id, return existing
    const existingPayment = db
      .prepare('SELECT id, status FROM payments WHERE razorpay_payment_id = ?')
      .get(razorpayPaymentId);

    if (existingPayment && existingPayment.status === 'captured') {
      db.exec('COMMIT');
      return getOrderWithDetails(db, 'id = ?', order.id);
    }

    const nextPaymentStatus =
      order.payment_status === 'paid_full' ? 'paid_full' : 'paid_partial';

    db.prepare(`
      UPDATE orders
      SET payment_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `).run(nextPaymentStatus, order.id);

    const pendingRow = db
      .prepare(
        "SELECT id FROM payments WHERE order_id = ? AND razorpay_order_id = ? AND status IN ('created', 'failed') ORDER BY id DESC LIMIT 1"
      )
      .get(order.id, razorpayOrderId);

    if (pendingRow) {
      db.prepare(`
        UPDATE payments
        SET razorpay_payment_id = ?, razorpay_signature = ?, status = 'captured',
            verified_via = ?, raw_payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        razorpayPaymentId,
        razorpaySignature || null,
        verifiedVia,
        rawPayload ? JSON.stringify(rawPayload) : null,
        pendingRow.id
      );
    } else {
      db.prepare(`
        INSERT INTO payments (
          order_id, provider, razorpay_order_id, razorpay_payment_id, razorpay_signature,
          amount_paise, currency, status, verified_via, raw_payload
        ) VALUES (?, 'razorpay', ?, ?, ?, ?, 'INR', 'captured', ?, ?)
      `).run(
        order.id,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature || null,
        order.advance_paise,
        verifiedVia,
        rawPayload ? JSON.stringify(rawPayload) : null
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const updated = getOrderWithDetails(db, 'id = ?', order.id);
  if (emitOrderEvent) {
    emitOrderEvent('order:updated', updated);
  }
  return updated;
}

export function markPaymentFailed({
  db,
  order,
  razorpayOrderId,
  razorpayPaymentId,
  verifiedVia,
  rawPayload,
  emitOrderEvent,
}) {
  // Never downgrade an already paid order
  if (order.payment_status === 'paid_partial' || order.payment_status === 'paid_full') {
    return getOrderWithDetails(db, 'id = ?', order.id);
  }

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE orders
      SET payment_status = 'failed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `).run(order.id);

    const existingRow = razorpayOrderId
      ? db
          .prepare('SELECT id FROM payments WHERE order_id = ? AND razorpay_order_id = ? ORDER BY id DESC LIMIT 1')
          .get(order.id, razorpayOrderId)
      : null;

    if (existingRow) {
      db.prepare(`
        UPDATE payments
        SET status = 'failed', razorpay_payment_id = COALESCE(?, razorpay_payment_id),
            verified_via = ?, raw_payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        razorpayPaymentId || null,
        verifiedVia,
        rawPayload ? JSON.stringify(rawPayload) : null,
        existingRow.id
      );
    } else {
      db.prepare(`
        INSERT INTO payments (
          order_id, provider, razorpay_order_id, razorpay_payment_id,
          amount_paise, currency, status, verified_via, raw_payload
        ) VALUES (?, 'razorpay', ?, ?, ?, 'INR', 'failed', ?, ?)
      `).run(
        order.id,
        razorpayOrderId || order.razorpay_order_id,
        razorpayPaymentId || null,
        order.advance_paise,
        verifiedVia,
        rawPayload ? JSON.stringify(rawPayload) : null
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const updated = getOrderWithDetails(db, 'id = ?', order.id);
  if (emitOrderEvent) {
    emitOrderEvent('order:updated', updated);
  }
  return updated;
}

export function getAdminDailyStats(db, dateStr) {
  // Default to today in IST (+05:30)
  const targetDate =
    dateStr ||
    new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // Convert UTC created_at to IST date using SQLite datetime(created_at, '+330 minutes')
  const rows = db
    .prepare(`
      SELECT * FROM orders
      WHERE date(datetime(created_at, '+330 minutes')) = ?
    `)
    .all(targetDate);

  let totalOrders = rows.length;
  let activeOrders = 0;
  let completedOrders = 0;
  let rejectedOrders = 0;
  let grossSalesPaise = 0;
  let advanceCollectedPaise = 0;
  let totalCollectedPaise = 0;
  let pendingCollectionPaise = 0;

  for (const row of rows) {
    if (row.status === 'rejected') {
      rejectedOrders += 1;
      continue;
    }
    if (row.status === 'completed') {
      completedOrders += 1;
    } else {
      activeOrders += 1;
    }

    grossSalesPaise += row.total_paise;

    if (row.payment_status === 'paid_partial') {
      advanceCollectedPaise += row.advance_paise;
      totalCollectedPaise += row.advance_paise;
      pendingCollectionPaise += row.remaining_paise;
    } else if (row.payment_status === 'paid_full') {
      advanceCollectedPaise += row.advance_paise;
      totalCollectedPaise += row.total_paise;
    } else {
      pendingCollectionPaise += row.total_paise;
    }
  }

  const categoryBreakdown = db
    .prepare(`
      SELECT COALESCE(m.category, 'Other') as category,
             SUM(oi.quantity) as units_sold,
             SUM(oi.line_total_paise) as revenue_paise
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      LEFT JOIN menu_items m ON m.id = oi.menu_item_id
      WHERE date(datetime(o.created_at, '+330 minutes')) = ?
        AND o.status != 'rejected'
      GROUP BY COALESCE(m.category, 'Other')
      ORDER BY revenue_paise DESC
    `)
    .all(targetDate);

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
    category_breakdown: categoryBreakdown,
  };
}
