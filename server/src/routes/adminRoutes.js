import express from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import { ADMIN_COOKIE_NAME, createRequireAdmin, signAdminToken } from '../middleware/auth.js';
import { adminLoginSchema, menuItemPatchSchema, menuItemSchema, updateOrderStatusSchema } from '../utils/validation.js';
import { getAdminDailyStats, getOrderWithDetails, serializeMenuItem } from '../services/orderService.js';

export function createAdminRoutes({ pool, config, emitOrderEvent, emitMenuUpdated }) {
  const router = express.Router();
  const requireAdmin = createRequireAdmin(config.jwtSecret);

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, max: 25,
    standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const parsed = adminLoginSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Username and password are required.' });

      const { username, password } = parsed.data;
      const result = await pool.query('SELECT * FROM admins WHERE username = $1', [username]);
      const admin = result.rows[0];
      if (!admin || !bcrypt.compareSync(password, admin.password_hash))
        return res.status(401).json({ error: 'Invalid username or password.' });

      const token = signAdminToken(admin, config.jwtSecret);
      res.cookie(ADMIN_COOKIE_NAME, token, {
        httpOnly: true, sameSite: 'lax',
        secure: config.nodeEnv === 'production',
        maxAge: 12 * 60 * 60 * 1000,
      });
      return res.json({ admin: { id: admin.id, username: admin.username }, token });
    } catch (err) { next(err); }
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(ADMIN_COOKIE_NAME);
    return res.json({ ok: true });
  });

  router.get('/me', requireAdmin, (req, res) => res.json({ admin: req.admin }));

  router.get('/orders', requireAdmin, async (req, res, next) => {
    try {
      const { status, payment_status, search, date } = req.query;
      const conditions = [], params = [];
      let idx = 1;

      if (status && status !== 'all') { conditions.push(`status = $${idx++}`); params.push(String(status)); }
      if (payment_status && payment_status !== 'all') { conditions.push(`payment_status = $${idx++}`); params.push(String(payment_status)); }
      if (date) { conditions.push(`(created_at AT TIME ZONE 'Asia/Kolkata')::date = $${idx++}::date`); params.push(String(date)); }
      if (search) {
        const like = `%${String(search).trim()}%`;
        conditions.push(`(order_code ILIKE $${idx} OR customer_name ILIKE $${idx+1} OR customer_mobile ILIKE $${idx+2})`);
        params.push(like, like, like);
        idx += 3;
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await pool.query(
        `SELECT id FROM orders ${where} ORDER BY created_at DESC LIMIT 200`,
        params
      );

      const orders = await Promise.all(
        rows.rows.map((r) => getOrderWithDetails(pool, 'id = $1', r.id))
      );
      res.json({ orders });
    } catch (err) { next(err); }
  });

  router.get('/stats', requireAdmin, async (req, res, next) => {
    try {
      const dateStr = req.query.date ? String(req.query.date) : null;
      res.json(await getAdminDailyStats(pool, dateStr));
    } catch (err) { next(err); }
  });

  router.patch('/orders/:id/status', requireAdmin, async (req, res, next) => {
    try {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) return res.status(400).json({ error: 'Invalid order ID.' });

      const parsed = updateOrderStatusSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid status update payload.' });

      const existingRes = await pool.query('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (existingRes.rows.length === 0) return res.status(404).json({ error: 'Order not found.' });
      const existing = existingRes.rows[0];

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
        existing.prep_time_minutes && !existing.estimated_ready_at
      ) {
        const nowMs = Date.now();
        nextPrepStartedAt = new Date(nowMs).toISOString();
        nextEstimatedReadyAt = new Date(nowMs + existing.prep_time_minutes * 60_000).toISOString();
      }

      const nextRejectionReason =
        status === 'rejected' ? rejection_reason || existing.rejection_reason || 'Order declined by restaurant' : '';

      await pool.query(
        `UPDATE orders SET status=$1, prep_time_minutes=$2, prep_started_at=$3,
         estimated_ready_at=$4, rejection_reason=$5, updated_at=NOW() WHERE id=$6`,
        [status, nextPrepMinutes, nextPrepStartedAt, nextEstimatedReadyAt, nextRejectionReason, orderId]
      );

      const updated = await getOrderWithDetails(pool, 'id = $1', orderId);
      emitOrderEvent('order:updated', updated);
      return res.json({ order: updated });
    } catch (err) { next(err); }
  });

  router.post('/orders/:id/collect-remaining', requireAdmin, async (req, res, next) => {
    try {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) return res.status(400).json({ error: 'Invalid order ID.' });

      const existingRes = await pool.query('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (existingRes.rows.length === 0) return res.status(404).json({ error: 'Order not found.' });
      const existing = existingRes.rows[0];

      if (existing.payment_status === 'paid_full') return res.json({ order: await getOrderWithDetails(pool, 'id = $1', orderId) });

      const amountToCollect = existing.payment_status === 'paid_partial'
        ? Number(existing.remaining_paise) : Number(existing.total_paise);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`UPDATE orders SET payment_status='paid_full', updated_at=NOW() WHERE id=$1`, [orderId]);
        await client.query(
          `INSERT INTO payments (order_id, provider, amount_paise, currency, status, verified_via, raw_payload)
           VALUES ($1,'pickup_counter',$2,'INR','pickup_settled','admin',$3)`,
          [orderId, amountToCollect, JSON.stringify({ collected_by: req.admin.username })]
        );
        await client.query('COMMIT');
      } catch (err) { await client.query('ROLLBACK'); throw err; }
      finally { client.release(); }

      const updated = await getOrderWithDetails(pool, 'id = $1', orderId);
      emitOrderEvent('order:updated', updated);
      return res.json({ order: updated });
    } catch (err) { next(err); }
  });

  router.get('/menu', requireAdmin, async (_req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT * FROM menu_items ORDER BY category ASC, sort_order ASC, id ASC'
      );
      res.json({ items: result.rows.map(serializeMenuItem) });
    } catch (err) { next(err); }
  });

  router.post('/menu', requireAdmin, async (req, res, next) => {
    try {
      const parsed = menuItemSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid menu item payload.', issues: parsed.error.issues });

      const d = parsed.data;
      const pricePaise = d.price_rupees !== null && d.price_rupees !== undefined ? Math.round(d.price_rupees * 100) : null;
      const priceConfirmed = d.price_confirmed && pricePaise && pricePaise > 0 ? 1 : 0;

      const result = await pool.query(
        `INSERT INTO menu_items (category,name_en,name_hi,description_en,description_hi,
          price_paise,price_confirmed,is_veg,is_available,is_popular,image_emoji,sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [d.category, d.name_en, d.name_hi, d.description_en||'', d.description_hi||'', pricePaise, priceConfirmed,
         d.is_veg?1:0, d.is_available?1:0, d.is_popular?1:0, d.image_emoji||'🍽️', d.sort_order??0]
      );

      emitMenuUpdated();
      return res.status(201).json({ item: serializeMenuItem(result.rows[0]) });
    } catch (err) { next(err); }
  });

  router.patch('/menu/:id', requireAdmin, async (req, res, next) => {
    try {
      const itemId = Number(req.params.id);
      if (!Number.isInteger(itemId) || itemId <= 0) return res.status(400).json({ error: 'Invalid menu item ID.' });

      const existingRes = await pool.query('SELECT * FROM menu_items WHERE id = $1', [itemId]);
      if (existingRes.rows.length === 0) return res.status(404).json({ error: 'Menu item not found.' });
      const existing = existingRes.rows[0];

      const parsed = menuItemPatchSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });

      const d = parsed.data;
      const nextPricePaise = d.price_rupees !== undefined
        ? (d.price_rupees === null ? null : Math.round(d.price_rupees * 100))
        : existing.price_paise;
      const requestedConfirmed = d.price_confirmed !== undefined ? d.price_confirmed : Boolean(existing.price_confirmed);
      const nextPriceConfirmed = requestedConfirmed && nextPricePaise !== null && nextPricePaise > 0 ? 1 : 0;

      const result = await pool.query(
        `UPDATE menu_items SET category=$1,name_en=$2,name_hi=$3,description_en=$4,description_hi=$5,
         price_paise=$6,price_confirmed=$7,is_veg=$8,is_available=$9,is_popular=$10,
         image_emoji=$11,sort_order=$12,updated_at=NOW() WHERE id=$13 RETURNING *`,
        [
          d.category??existing.category, d.name_en??existing.name_en, d.name_hi??existing.name_hi,
          d.description_en??existing.description_en, d.description_hi??existing.description_hi,
          nextPricePaise, nextPriceConfirmed,
          d.is_veg!==undefined?(d.is_veg?1:0):existing.is_veg,
          d.is_available!==undefined?(d.is_available?1:0):existing.is_available,
          d.is_popular!==undefined?(d.is_popular?1:0):existing.is_popular,
          d.image_emoji??existing.image_emoji, d.sort_order??existing.sort_order,
          itemId
        ]
      );

      emitMenuUpdated();
      return res.json({ item: serializeMenuItem(result.rows[0]) });
    } catch (err) { next(err); }
  });

  router.delete('/menu/:id', requireAdmin, async (req, res, next) => {
    try {
      const itemId = Number(req.params.id);
      if (!Number.isInteger(itemId) || itemId <= 0) return res.status(400).json({ error: 'Invalid menu item ID.' });
      const result = await pool.query('DELETE FROM menu_items WHERE id = $1 RETURNING id', [itemId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'Menu item not found.' });
      emitMenuUpdated();
      return res.json({ ok: true });
    } catch (err) { next(err); }
  });

  router.get('/qr-generate', requireAdmin, async (req, res, next) => {
    try {
      const table = String(req.query.table || 'Counter').trim().slice(0, 40) || 'Counter';
      const baseOrigin = String(req.query.baseUrl || '').trim() || `${req.protocol}://${req.get('host')}`;
      const targetUrl = `${baseOrigin.replace(/\/$/, '')}/?source=qr&table=${encodeURIComponent(table)}`;
      const dataUrl = await QRCode.toDataURL(targetUrl, { width: 480, margin: 2, color: { dark: '#3B1F0E', light: '#FFFFFF' } });
      res.json({ table, url: targetUrl, dataUrl });
    } catch (err) { next(err); }
  });

  return router;
}
