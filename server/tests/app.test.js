import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../src/app.js';

// ── PGlite pool adapter ───────────────────────────────────────────────────────
// Wraps PGlite (in-memory PostgreSQL) with a pg.Pool-compatible interface.
// PGlite runs in-process, so queries are always synchronous under the hood.

function createPglitePool() {
  const db = new PGlite();

  async function query(text, params) {
    const result = await db.query(text, params);
    return result;
  }

  async function connect() {
    // Return a client-like object using the same PGlite instance
    return {
      query,
      release() {},
    };
  }

  async function end() {
    await db.close();
  }

  return { query, connect, end };
}

// ── Test constants ───────────────────────────────────────────────────────────
const TEST_KEY_ID = 'rzp_test_kaanha123';
const TEST_KEY_SECRET = 'rzp_test_secret_987654321';
const TEST_WEBHOOK_SECRET = 'whsec_test_kaanha_456';
const TEST_JWT_SECRET = 'test-jwt-secret-kaanhafoods';

// ── Test suite ───────────────────────────────────────────────────────────────
describe('Kaanhafoods Full-Stack Integration Tests', () => {
  let ctx;
  let baseUrl;
  let adminCookie;
  let adminToken;
  let confirmedItem;
  let unconfirmedItem;
  let rzpOrderCounter = 0;

  before(async () => {
    const fakeRazorpayClient = {
      orders: {
        create: async (opts) => {
          rzpOrderCounter += 1;
          return {
            id: `order_mock_${rzpOrderCounter}`,
            amount: opts.amount,
            currency: opts.currency,
            receipt: opts.receipt,
            status: 'created',
          };
        },
      },
    };

    const pool = createPglitePool();

    ctx = await createApp({
      pool,
      nodeEnv: 'test',
      jwtSecret: TEST_JWT_SECRET,
      adminUsername: 'admin',
      adminPassword: 'TestPassword!2026',
      razorpayKeyId: TEST_KEY_ID,
      razorpayKeySecret: TEST_KEY_SECRET,
      razorpayWebhookSecret: TEST_WEBHOOK_SECRET,
      razorpayClient: fakeRazorpayClient,
    });

    await new Promise((resolve) => {
      ctx.server.listen(0, '127.0.0.1', () => {
        const addr = ctx.server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => ctx.server.close(resolve));
    await ctx.pool.end();
  });

  it('exposes public config without leaking secret keys', async () => {
    const res = await request(ctx.app).get('/api/config').expect(200);
    assert.equal(res.body.restaurantName, 'Kaanhafoods');
    assert.equal(res.body.whatsappNumber, '918267935897');
    assert.equal(res.body.pickupAddress, 'Patepur near Sainik Dhaba, India');
    assert.equal(res.body.currency, 'INR');
    assert.equal(res.body.razorpayEnabled, true);
    assert.equal(res.body.razorpayKeyId, TEST_KEY_ID);
    assert.equal(res.body.razorpayKeySecret, undefined);
    assert.equal(res.body.razorpayWebhookSecret, undefined);
  });

  it('hides menu items without confirmed prices from public /api/menu', async () => {
    const publicRes = await request(ctx.app).get('/api/menu').expect(200);
    assert.ok(publicRes.body.items.length >= 18);
    assert.ok(
      publicRes.body.items.every((i) => i.price_confirmed === true && i.price_paise > 0)
    );
    const hiddenInPublic = publicRes.body.items.find(
      (i) => i.name_en === 'Chef Special Combo Platter'
    );
    assert.equal(hiddenInPublic, undefined);
    confirmedItem = publicRes.body.items[0];
  });

  it('requires admin authentication and allows admin login', async () => {
    await request(ctx.app).get('/api/admin/orders').expect(401);

    await request(ctx.app)
      .post('/api/admin/login')
      .send({ username: 'admin', password: 'wrong-password' })
      .expect(401);

    const loginRes = await request(ctx.app)
      .post('/api/admin/login')
      .send({ username: 'admin', password: 'TestPassword!2026' })
      .expect(200);

    assert.equal(loginRes.body.admin.username, 'admin');
    assert.ok(loginRes.body.token);
    adminToken = loginRes.body.token;
    adminCookie = loginRes.headers['set-cookie'];

    const adminMenuRes = await request(ctx.app)
      .get('/api/admin/menu')
      .set('Cookie', adminCookie)
      .expect(200);

    unconfirmedItem = adminMenuRes.body.items.find(
      (i) => i.name_en === 'Chef Special Combo Platter'
    );
    assert.ok(unconfirmedItem);
    assert.equal(unconfirmedItem.price_confirmed, false);
  });

  it('rejects customer orders containing unconfirmed-price items or invalid phone numbers', async () => {
    await request(ctx.app)
      .post('/api/orders')
      .send({
        customer_name: 'Aman',
        customer_mobile: '12345',
        payment_method: 'whatsapp',
        items: [{ menu_item_id: confirmedItem.id, quantity: 1 }],
      })
      .expect(400);

    const unconfirmedRes = await request(ctx.app)
      .post('/api/orders')
      .send({
        customer_name: 'Aman Verma',
        customer_mobile: '9876543210',
        payment_method: 'whatsapp',
        items: [{ menu_item_id: unconfirmedItem.id, quantity: 1 }],
      })
      .expect(400);

    assert.match(unconfirmedRes.body.error, /confirmed price/i);
  });

  it('supports WhatsApp QR order creation, Socket.IO real-time updates, prep timer, and pickup settlement', async () => {
    const adminSocket = ioClient(baseUrl, {
      auth: { token: adminToken },
      transports: ['websocket'],
    });

    await new Promise((resolve, reject) => {
      adminSocket.on('connect', () => {
        adminSocket.emit('join:admin', (ack) => {
          if (ack?.ok) resolve();
          else reject(new Error('Admin socket join failed'));
        });
      });
      adminSocket.on('connect_error', reject);
    });

    const newOrderPromise = new Promise((resolve) => {
      adminSocket.once('order:new', resolve);
    });

    const orderRes = await request(ctx.app)
      .post('/api/orders')
      .send({
        customer_name: 'Priya Sharma',
        customer_mobile: '+91 98765 43210',
        allergy_notes: 'No Peanuts',
        special_instructions: 'Extra mint chutney',
        order_source: 'qr',
        table_label: 'Table-2',
        language: 'hi',
        payment_method: 'whatsapp',
        items: [{ menu_item_id: confirmedItem.id, quantity: 2 }],
      })
      .expect(201);

    const order = orderRes.body.order;
    assert.equal(order.customer_mobile, '9876543210');
    assert.equal(order.order_source, 'qr');
    assert.equal(order.table_label, 'Table-2');
    assert.equal(order.total_paise, confirmedItem.price_paise * 2);
    assert.equal(order.advance_paise, Math.round((confirmedItem.price_paise * 2) / 2));
    assert.equal(order.payment_status, 'pending_pickup');

    const socketNewOrder = await newOrderPromise;
    assert.equal(socketNewOrder.order_code, order.order_code);

    // Connect customer tracking socket
    const customerSocket = ioClient(baseUrl, { transports: ['websocket'] });
    await new Promise((resolve) => {
      customerSocket.on('connect', () => {
        customerSocket.emit('join:order', order.order_code, () => resolve());
      });
    });

    const customerUpdatedPromise = new Promise((resolve) => {
      customerSocket.once('order:updated', resolve);
    });

    // Admin accepts order and sets 15 min prep timer
    const patchRes = await request(ctx.app)
      .patch(`/api/admin/orders/${order.id}/status`)
      .set('Cookie', adminCookie)
      .send({ status: 'preparing', prep_time_minutes: 15 })
      .expect(200);

    assert.equal(patchRes.body.order.status, 'preparing');
    assert.equal(patchRes.body.order.prep_time_minutes, 15);
    assert.ok(patchRes.body.order.estimated_ready_at);

    const pushedOrder = await customerUpdatedPromise;
    assert.equal(pushedOrder.status, 'preparing');
    assert.equal(pushedOrder.prep_time_minutes, 15);

    // Collect remaining payment at pickup
    const collectRes = await request(ctx.app)
      .post(`/api/admin/orders/${order.id}/collect-remaining`)
      .set('Cookie', adminCookie)
      .expect(200);
    assert.equal(collectRes.body.order.payment_status, 'paid_full');

    customerSocket.disconnect();
    adminSocket.disconnect();
  });

  it('verifies Razorpay 50% advance checkout signature and rejects forged signatures', async () => {
    const createRes = await request(ctx.app)
      .post('/api/orders')
      .send({
        customer_name: 'Rohan Singh',
        customer_mobile: '8123456789',
        payment_method: 'razorpay',
        items: [{ menu_item_id: confirmedItem.id, quantity: 3 }],
      })
      .expect(201);

    const { order, razorpay } = createRes.body;
    assert.equal(order.payment_status, 'pending');
    assert.equal(razorpay.amount, order.advance_paise);
    assert.equal(razorpay.key_id, TEST_KEY_ID);

    // Reject forged signature
    await request(ctx.app)
      .post('/api/payments/razorpay/verify')
      .send({
        order_code: order.order_code,
        razorpay_order_id: razorpay.razorpay_order_id,
        razorpay_payment_id: 'pay_forged_1',
        razorpay_signature: 'deadbeefdeadbeefdeadbeef',
      })
      .expect(400);

    const afterFail = await request(ctx.app)
      .get(`/api/orders/${order.order_code}`)
      .expect(200);
    assert.equal(afterFail.body.order.payment_status, 'failed');

    // Valid HMAC-SHA256 signature verification
    const validPaymentId = 'pay_valid_123';
    const validSignature = crypto
      .createHmac('sha256', TEST_KEY_SECRET)
      .update(`${razorpay.razorpay_order_id}|${validPaymentId}`)
      .digest('hex');

    const verifyRes = await request(ctx.app)
      .post('/api/payments/razorpay/verify')
      .send({
        order_code: order.order_code,
        razorpay_order_id: razorpay.razorpay_order_id,
        razorpay_payment_id: validPaymentId,
        razorpay_signature: validSignature,
      })
      .expect(200);

    assert.equal(verifyRes.body.verified, true);
    assert.equal(verifyRes.body.order.payment_status, 'paid_partial');
  });

  it('verifies Razorpay webhook HMAC-SHA256 signature and processes payment.captured', async () => {
    const createRes = await request(ctx.app)
      .post('/api/orders')
      .send({
        customer_name: 'Neha Gupta',
        customer_mobile: '7012345678',
        payment_method: 'razorpay',
        items: [{ menu_item_id: confirmedItem.id, quantity: 1 }],
      })
      .expect(201);

    const { order, razorpay } = createRes.body;
    const webhookPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_webhook_789',
            order_id: razorpay.razorpay_order_id,
            amount: order.advance_paise,
          },
        },
      },
    });

    // Reject invalid webhook signature
    await request(ctx.app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', 'invalid_sig')
      .send(webhookPayload)
      .expect(400);

    const validWebhookSig = crypto
      .createHmac('sha256', TEST_WEBHOOK_SECRET)
      .update(webhookPayload)
      .digest('hex');

    const okRes = await request(ctx.app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', validWebhookSig)
      .send(webhookPayload)
      .expect(200);

    assert.equal(okRes.body.received, true);

    const tracked = await request(ctx.app)
      .get(`/api/orders/${order.order_code}`)
      .expect(200);
    assert.equal(tracked.body.order.payment_status, 'paid_partial');
  });

  it('computes daily sales stats, manages menu items, and generates QR codes', async () => {
    const statsRes = await request(ctx.app)
      .get('/api/admin/stats')
      .set('Cookie', adminCookie)
      .expect(200);

    assert.ok(statsRes.body.total_orders >= 3);
    assert.ok(statsRes.body.gross_sales_paise > 0);
    assert.ok(statsRes.body.advance_collected_paise > 0);

    // Admin creates a new item and confirms its price
    const createdMenu = await request(ctx.app)
      .post('/api/admin/menu')
      .set('Cookie', adminCookie)
      .send({
        category: 'Sandwiches',
        name_en: 'Test Club Sandwich',
        name_hi: 'टेस्ट क्लब सैंडविच',
        price_rupees: 110,
        price_confirmed: true,
        is_veg: true,
        is_available: true,
      })
      .expect(201);

    assert.equal(createdMenu.body.item.price_paise, 11000);

    const publicMenu = await request(ctx.app).get('/api/menu').expect(200);
    assert.ok(publicMenu.body.items.some((i) => i.id === createdMenu.body.item.id));

    // QR generation
    const qrRes = await request(ctx.app)
      .get('/api/admin/qr-generate?table=Counter')
      .set('Cookie', adminCookie)
      .expect(200);

    assert.match(qrRes.body.dataUrl, /^data:image\/png;base64,/);
    assert.match(qrRes.body.url, /source=qr&table=Counter/);
  });
});
