import express from 'express';
import QRCode from 'qrcode';
import { FOOD_CATEGORIES } from '../db/index.js';
import {
  createOrderSchema,
  failRazorpaySchema,
  verifyRazorpaySchema,
} from '../utils/validation.js';
import { verifyCheckoutSignature } from '../utils/razorpay.js';
import {
  createCustomerOrder,
  getOrderWithDetails,
  getPublicOrderByCode,
  markPaymentCaptured,
  markPaymentFailed,
  serializeMenuItem,
} from '../services/orderService.js';

export function createPublicRoutes({ db, config, razorpayClient, emitOrderEvent }) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      restaurant: config.restaurantName,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/config', (_req, res) => {
    res.json({
      restaurantName: config.restaurantName,
      whatsappNumber: config.whatsappNumber,
      pickupAddress: config.pickupAddress,
      currency: 'INR',
      categories: FOOD_CATEGORIES,
      razorpayEnabled: Boolean(razorpayClient && config.razorpayKeyId && config.razorpayKeySecret),
      razorpayKeyId:
        razorpayClient && config.razorpayKeyId && config.razorpayKeySecret
          ? config.razorpayKeyId
          : null,
    });
  });

  // Public customer menu: strictly hide items without confirmed prices or unavailable items
  router.get('/menu', (req, res) => {
    const { category } = req.query;
    let rows;
    if (category && FOOD_CATEGORIES.includes(String(category))) {
      rows = db
        .prepare(`
          SELECT * FROM menu_items
          WHERE price_confirmed = 1
            AND price_paise IS NOT NULL
            AND price_paise > 0
            AND is_available = 1
            AND category = ?
          ORDER BY sort_order ASC, id ASC
        `)
        .all(String(category));
    } else {
      rows = db
        .prepare(`
          SELECT * FROM menu_items
          WHERE price_confirmed = 1
            AND price_paise IS NOT NULL
            AND price_paise > 0
            AND is_available = 1
          ORDER BY category ASC, sort_order ASC, id ASC
        `)
        .all();
    }

    res.json({
      categories: FOOD_CATEGORIES,
      items: rows.map(serializeMenuItem),
    });
  });

  router.post('/orders', async (req, res, next) => {
    try {
      const parsed = createOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid order details.',
          issues: parsed.error.issues,
        });
      }

      const result = await createCustomerOrder({
        db,
        payload: parsed.data,
        razorpayClient,
        config,
        emitOrderEvent,
      });

      return res.status(201).json(result);
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      return next(err);
    }
  });

  router.get('/orders/:orderCode', (req, res) => {
    const order = getPublicOrderByCode(db, req.params.orderCode);
    if (!order) {
      return res.status(404).json({ error: 'Order not found. Please check your order code.' });
    }
    return res.json({ order });
  });

  router.post('/orders/:orderCode/retry-payment', async (req, res, next) => {
    try {
      const order = getPublicOrderByCode(db, req.params.orderCode);
      if (!order) {
        return res.status(404).json({ error: 'Order not found.' });
      }
      if (order.payment_status === 'paid_partial' || order.payment_status === 'paid_full') {
        return res.status(400).json({ error: 'Advance payment is already completed for this order.' });
      }
      if (order.status === 'rejected') {
        return res.status(400).json({ error: 'Cannot pay for a rejected order.' });
      }
      if (!razorpayClient) {
        return res.status(503).json({
          error: 'Online payment gateway (Razorpay) is not configured.',
          code: 'RAZORPAY_NOT_CONFIGURED',
        });
      }

      const razorpayOrder = await razorpayClient.orders.create({
        amount: order.advance_paise,
        currency: 'INR',
        receipt: `${order.order_code}-RETRY-${Date.now()}`,
        notes: {
          order_code: order.order_code,
          customer_name: order.customer_name,
          customer_mobile: order.customer_mobile,
        },
      });

      db.exec('BEGIN');
      try {
        db.prepare(`
          UPDATE orders
          SET payment_method = 'razorpay', payment_status = 'pending', razorpay_order_id = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?
        `).run(razorpayOrder.id, order.id);

        db.prepare(`
          INSERT INTO payments (
            order_id, provider, razorpay_order_id, amount_paise, currency, status, verified_via
          ) VALUES (?, 'razorpay', ?, ?, 'INR', 'created', 'checkout')
        `).run(order.id, razorpayOrder.id, order.advance_paise);

        db.exec('COMMIT');
      } catch (dbErr) {
        db.exec('ROLLBACK');
        throw dbErr;
      }

      const updated = getOrderWithDetails(db, 'id = ?', order.id);
      emitOrderEvent('order:updated', updated);

      return res.json({
        order: updated,
        razorpay: {
          key_id: config.razorpayKeyId,
          razorpay_order_id: razorpayOrder.id,
          amount: order.advance_paise,
          currency: 'INR',
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/payments/razorpay/verify', (req, res) => {
    const parsed = verifyRazorpaySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid payment verification payload.' });
    }

    const { order_code, razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
    const order = getPublicOrderByCode(db, order_code);
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    if (order.razorpay_order_id !== razorpay_order_id) {
      return res.status(400).json({ error: 'Razorpay order ID mismatch.' });
    }

    const isValid = verifyCheckoutSignature({
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      keySecret: config.razorpayKeySecret,
    });

    if (!isValid) {
      markPaymentFailed({
        db,
        order,
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        verifiedVia: 'checkout',
        rawPayload: { reason: 'Invalid HMAC signature' },
        emitOrderEvent,
      });
      return res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
    }

    const updatedOrder = markPaymentCaptured({
      db,
      order,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      verifiedVia: 'checkout',
      rawPayload: { order_code, razorpay_order_id, razorpay_payment_id },
      emitOrderEvent,
    });

    return res.json({ verified: true, order: updatedOrder });
  });

  router.post('/payments/razorpay/fail', (req, res) => {
    const parsed = failRazorpaySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid failure report payload.' });
    }

    const { order_code, razorpay_order_id, reason } = parsed.data;
    const order = getPublicOrderByCode(db, order_code);
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    const updatedOrder = markPaymentFailed({
      db,
      order,
      razorpayOrderId: razorpay_order_id || order.razorpay_order_id,
      razorpayPaymentId: null,
      verifiedVia: 'checkout',
      rawPayload: { reason },
      emitOrderEvent,
    });

    return res.json({ order: updatedOrder });
  });

  // Public QR code SVG/DataURL for customer table/counter menu sharing
  router.get('/qr', async (req, res, next) => {
    try {
      const table = String(req.query.table || 'Takeaway').slice(0, 30);
      const origin = `${req.protocol}://${req.get('host')}`;
      const targetUrl = `${origin}/?source=qr&table=${encodeURIComponent(table)}`;
      const dataUrl = await QRCode.toDataURL(targetUrl, {
        width: 360,
        margin: 2,
        color: { dark: '#3B1F0E', light: '#FFFFFF' },
      });
      res.json({ url: targetUrl, table, dataUrl });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
