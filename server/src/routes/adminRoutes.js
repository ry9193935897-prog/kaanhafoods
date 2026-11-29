import express from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import {
  ADMIN_COOKIE_NAME,
  createRequireAdmin,
  signAdminToken,
} from '../middleware/auth.js';
import {
  adminLoginSchema,
  menuItemPatchSchema,
  menuItemSchema,
  updateOrderStatusSchema,
} from '../utils/validation.js';
import {
  getAdminDailyStats,
  getOrderWithDetails,
  serializeMenuItem,
} from '../services/orderService.js';

export function createAdminRoutes({ db, config, emitOrderEvent, emitMenuUpdated }) {
  const router = express.Router();
  const requireAdmin = createRequireAdmin(config.jwtSecret);

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
  });

  router.post('/login', loginLimiter, (req, res) => {
    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const { username, password } = parsed.data;
    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const token = signAdminToken(admin, config.jwtSecret);
    res.cookie(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 12 * 60 * 60 * 1000,
    });

    return res.json({
      admin: { id: admin.id, username: admin.username },
      token,
    });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(ADMIN_COOKIE_NAME);
    return res.json({ ok: true });
  });

  router.get('/me', requireAdmin, (req, res) => {
    res.json({ admin: req.admin });
  });

  // Orders listing with filters
  router.get('/orders', requireAdmin, (req, res) => {
    const { status, payment_status, search, date } = req.query;
    const conditions = [];
    const params = [];

    if (status && status !== 'all') {
      conditions.push('status = ?');
      params.push(String(status));
    }
    if (payment_status && payment_status !== 'all') {
      conditions.push('payment_status = ?');
      params.push(String(payment_status));
    }
    if (date) {
      conditions.push("date(datetime(created_at, '+330 minutes')) = ?");
      params.push(String(date));
    }
    if (search) {
      const like = `%${String(search).trim()}%`;
      conditions.push('(order_code LIKE ? OR customer_name LIKE ? OR customer_mobile LIKE ?)');
      params.push(like, like, like);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT id FROM orders ${where} ORDER BY created_at DESC LIMIT 200`)
      .all(...params);

    const orders = rows.map((r) => getOrderWithDetails(db, 'id = ?', r.id));
    res.json({ orders });
  });

  router.get('/stats', requireAdmin, (req, res) => {
    const dateStr = req.query.date ? String(req.query.date) : null;
    const stats = getAdminDailyStats(db, dateStr);
    res.json(stats);
  });

  router.patch('/orders/:id/status', requireAdmin, (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order ID.' });
    }

    const parsed = updateOrderStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid status update payload.',
      });
    }

    const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!existing) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    const { status, prep_time_minutes, rejection_reason } = parsed.data;
    let nextPrepMinutes = existing.prep_time_minutes;
    let nextPrepStartedAt = existing.prep_started_at;
    let nextEstimatedReadyAt = existing.estimated_ready_at;

    if (prep_time_minutes !== undefined && prep_time_minutes !== null) {
      nextPrepMinutes = prep_time_minutes;
      const nowMs = Date.now();
      nextPrepStartedAt = new Date(nowMs).toISOString();
      nextEstimatedReadyAt = new Date(nowMs + prep_time_minutes * 60_000).toISOString();
    } else if (
      (status === 'accepted' || status === 'preparing') &&
      existing.prep_time_minutes &&
      !existing.estimated_ready_at
    ) {
      const nowMs = Date.now();
      nextPrepStartedAt = new Date(nowMs).toISOString();
      nextEstimatedReadyAt = new Date(nowMs + existing.prep_time_minutes * 60_000).toISOString();
    }

    const nextRejectionReason =
      status === 'rejected' ? rejection_reason || existing.rejection_reason || 'Order declined by restaurant' : '';

    db.prepare(`
      UPDATE orders
      SET status = ?,
          prep_time_minutes = ?,
          prep_started_at = ?,
          estimated_ready_at = ?,
          rejection_reason = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `).run(
      status,
      nextPrepMinutes,
      nextPrepStartedAt,
      nextEstimatedReadyAt,
      nextRejectionReason,
      orderId
    );

    const updated = getOrderWithDetails(db, 'id = ?', orderId);
    emitOrderEvent('order:updated', updated);
    return res.json({ order: updated });
  });

  router.post('/orders/:id/collect-remaining', requireAdmin, (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order ID.' });
    }

    const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!existing) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    if (existing.payment_status === 'paid_full') {
      return res.json({ order: getOrderWithDetails(db, 'id = ?', orderId) });
    }

    const amountToCollect =
      existing.payment_status === 'paid_partial'
        ? existing.remaining_paise
        : existing.total_paise;

    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE orders
        SET payment_status = 'paid_full',
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(orderId);

      db.prepare(`
        INSERT INTO payments (
          order_id, provider, amount_paise, currency, status, verified_via, raw_payload
        ) VALUES (?, 'pickup_counter', ?, 'INR', 'pickup_settled', 'admin', ?)
      `).run(
        orderId,
        amountToCollect,
        JSON.stringify({ collected_by: req.admin.username })
      );

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = getOrderWithDetails(db, 'id = ?', orderId);
    emitOrderEvent('order:updated', updated);
    return res.json({ order: updated });
  });

  // Admin Menu CRUD (returns ALL items including unconfirmed prices)
  router.get('/menu', requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM menu_items ORDER BY category ASC, sort_order ASC, id ASC')
      .all();
    res.json({ items: rows.map(serializeMenuItem) });
  });

  router.post('/menu', requireAdmin, (req, res) => {
    const parsed = menuItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid menu item payload.',
        issues: parsed.error.issues,
      });
    }

    const d = parsed.data;
    const pricePaise =
      d.price_rupees !== null && d.price_rupees !== undefined
        ? Math.round(d.price_rupees * 100)
        : null;
    const priceConfirmed = d.price_confirmed && pricePaise && pricePaise > 0 ? 1 : 0;

    const result = db
      .prepare(`
        INSERT INTO menu_items (
          category, name_en, name_hi, description_en, description_hi,
          price_paise, price_confirmed, is_veg, is_available, is_popular,
          image_emoji, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        d.category,
        d.name_en,
        d.name_hi,
        d.description_en || '',
        d.description_hi || '',
        pricePaise,
        priceConfirmed,
        d.is_veg ? 1 : 0,
        d.is_available ? 1 : 0,
        d.is_popular ? 1 : 0,
        d.image_emoji || '🍽️',
        d.sort_order ?? 0
      );

    const created = db
      .prepare('SELECT * FROM menu_items WHERE id = ?')
      .get(Number(result.lastInsertRowid));

    emitMenuUpdated();
    return res.status(201).json({ item: serializeMenuItem(created) });
  });

  router.patch('/menu/:id', requireAdmin, (req, res) => {
    const itemId = Number(req.params.id);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      return res.status(400).json({ error: 'Invalid menu item ID.' });
    }

    const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(itemId);
    if (!existing) {
      return res.status(404).json({ error: 'Menu item not found.' });
    }

    const parsed = menuItemPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid update payload.',
      });
    }

    const d = parsed.data;
    const nextPricePaise =
      d.price_rupees !== undefined
        ? d.price_rupees === null
          ? null
          : Math.round(d.price_rupees * 100)
        : existing.price_paise;

    const requestedConfirmed =
      d.price_confirmed !== undefined ? d.price_confirmed : Boolean(existing.price_confirmed);
    const nextPriceConfirmed =
      requestedConfirmed && nextPricePaise !== null && nextPricePaise > 0 ? 1 : 0;

    db.prepare(`
      UPDATE menu_items
      SET category = ?,
          name_en = ?,
          name_hi = ?,
          description_en = ?,
          description_hi = ?,
          price_paise = ?,
          price_confirmed = ?,
          is_veg = ?,
          is_available = ?,
          is_popular = ?,
          image_emoji = ?,
          sort_order = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `).run(
      d.category ?? existing.category,
      d.name_en ?? existing.name_en,
      d.name_hi ?? existing.name_hi,
      d.description_en ?? existing.description_en,
      d.description_hi ?? existing.description_hi,
      nextPricePaise,
      nextPriceConfirmed,
      d.is_veg !== undefined ? (d.is_veg ? 1 : 0) : existing.is_veg,
      d.is_available !== undefined ? (d.is_available ? 1 : 0) : existing.is_available,
      d.is_popular !== undefined ? (d.is_popular ? 1 : 0) : existing.is_popular,
      d.image_emoji ?? existing.image_emoji,
      d.sort_order ?? existing.sort_order,
      itemId
    );

    const updated = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(itemId);
    emitMenuUpdated();
    return res.json({ item: serializeMenuItem(updated) });
  });

  router.delete('/menu/:id', requireAdmin, (req, res) => {
    const itemId = Number(req.params.id);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      return res.status(400).json({ error: 'Invalid menu item ID.' });
    }
    const result = db.prepare('DELETE FROM menu_items WHERE id = ?').run(itemId);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Menu item not found.' });
    }
    emitMenuUpdated();
    return res.json({ ok: true });
  });

  router.get('/qr-generate', requireAdmin, async (req, res, next) => {
    try {
      const table = String(req.query.table || 'Counter').trim().slice(0, 40) || 'Counter';
      const baseOrigin =
        String(req.query.baseUrl || '').trim() || `${req.protocol}://${req.get('host')}`;
      const targetUrl = `${baseOrigin.replace(/\/$/, '')}/?source=qr&table=${encodeURIComponent(table)}`;
      const dataUrl = await QRCode.toDataURL(targetUrl, {
        width: 480,
        margin: 2,
        color: { dark: '#3B1F0E', light: '#FFFFFF' },
      });
      res.json({ table, url: targetUrl, dataUrl });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
