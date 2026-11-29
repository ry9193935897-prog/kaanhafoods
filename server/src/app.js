import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { Server as SocketIOServer } from 'socket.io';
import { getConfig, validateRuntimeConfig, maskDatabaseUrl } from './config.js';
import { createPgPool, initDatabase } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { createRazorpayClient } from './utils/razorpay.js';
import { verifySocketAdminToken } from './middleware/auth.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { createWebhookRoutes } from './routes/webhookRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';

/**
 * Creates the Express + Socket.IO application.
 *
 * @param {object} overrides - Optional overrides for testing:
 *   - pool: a pg-compatible pool (skips creating a real one and skips DATABASE_URL check)
 *   - seed: set false to skip seeding (default: true)
 *   - razorpayClient: mock Razorpay client
 *   - Any config key to override (nodeEnv, jwtSecret, adminUsername, adminPassword, etc.)
 *
 * @returns {{ app, server, io, pool, config }}
 */
export async function createApp(overrides = {}) {
  const baseConfig = getConfig();
  // Merge config-level overrides (nodeEnv, jwtSecret, etc.)
  const config = { ...baseConfig, ...overrides };

  // Validate config — skip DATABASE_URL check when pool is injected
  validateRuntimeConfig(config, { hasInjectedPool: Boolean(overrides.pool) });

  // Use injected pool (tests) or create a real pg pool
  const pool = overrides.pool || createPgPool(config);

  // Init schema + seed data
  await initDatabase(pool);
  if (overrides.seed !== false) {
    await seedDatabase(pool, {
      adminUsername: config.adminUsername,
      adminPassword: config.adminPassword,
    });
  }

  const razorpayClient =
    overrides.razorpayClient !== undefined
      ? overrides.razorpayClient
      : createRazorpayClient({
          keyId: config.razorpayKeyId,
          keySecret: config.razorpayKeySecret,
        });

  const app = express();
  const server = http.createServer(app);

  // Build CORS allowed origins list
  const allowedOrigins = [
    config.clientUrl,
    `http://localhost:${config.port}`,
    config.renderExternalUrl,
    ...config.corsOrigins,
  ].filter(Boolean);

  const io = new SocketIOServer(server, {
    cors: {
      origin: config.nodeEnv === 'production' ? allowedOrigins : true,
      credentials: true,
    },
  });

  // ── Socket.IO event helpers ───────────────────────────────────────────────
  function emitOrderEvent(event, order) {
    io.to('admin:orders').emit(event, order);
    if (order?.order_code) {
      io.to(`order:${order.order_code.toUpperCase()}`).emit(event, order);
    }
  }

  function emitMenuUpdated() {
    io.emit('menu:updated', { at: new Date().toISOString() });
  }

  // ── Socket.IO connection handler ──────────────────────────────────────────
  io.on('connection', (socket) => {
    const admin = verifySocketAdminToken(socket, config.jwtSecret);
    if (admin) {
      socket.data.admin = admin;
    }

    socket.on('join:order', (orderCode, ack) => {
      if (typeof orderCode === 'string' && orderCode.trim().length >= 3) {
        const room = `order:${orderCode.trim().toUpperCase()}`;
        socket.join(room);
        if (typeof ack === 'function') ack({ ok: true, room });
      } else if (typeof ack === 'function') {
        ack({ ok: false, error: 'Invalid order code' });
      }
    });

    socket.on('leave:order', (orderCode) => {
      if (typeof orderCode === 'string' && orderCode.trim()) {
        socket.leave(`order:${orderCode.trim().toUpperCase()}`);
      }
    });

    socket.on('join:admin', (ack) => {
      const verified = socket.data.admin || verifySocketAdminToken(socket, config.jwtSecret);
      if (!verified) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized' });
        return;
      }
      socket.data.admin = verified;
      socket.join('admin:orders');
      if (typeof ack === 'function') ack({ ok: true, admin: verified });
    });
  });

  // ── Express middleware ────────────────────────────────────────────────────
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://checkout.razorpay.com'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://*.razorpay.com'],
          connectSrc: [
            "'self'",
            'ws:',
            'wss:',
            'https://api.razorpay.com',
            'https://lumberjack.razorpay.com',
          ],
          frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
        },
      },
    })
  );

  app.use(
    cors({
      origin: config.nodeEnv === 'production' ? allowedOrigins : true,
      credentials: true,
    })
  );

  // Webhook routes MUST come before express.json() to preserve raw request buffer
  app.use('/api/payments', createWebhookRoutes({ pool, config, emitOrderEvent }));

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api', createPublicRoutes({ pool, config, razorpayClient, emitOrderEvent }));
  app.use('/api/admin', createAdminRoutes({ pool, config, emitOrderEvent, emitMenuUpdated }));

  // Serve built frontend in production / when client/dist exists
  const clientDistDir = path.join(config.rootDir, 'client', 'dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        return next();
      }
      return res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Global error handler
  app.use((err, _req, res, _next) => {
    console.error('[Server Error]', err);
    res.status(err.statusCode || 500).json({
      error: err.message || 'Internal server error',
    });
  });

  return { app, server, io, pool, config };
}
