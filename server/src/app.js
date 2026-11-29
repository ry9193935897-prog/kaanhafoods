import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { Server as SocketIOServer } from 'socket.io';
import { getConfig } from './config.js';
import { initDatabase } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { createRazorpayClient } from './utils/razorpay.js';
import { verifySocketAdminToken } from './middleware/auth.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { createWebhookRoutes } from './routes/webhookRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';

export function createApp(overrides = {}) {
  const baseConfig = getConfig();
  const config = { ...baseConfig, ...overrides };

  const db = overrides.db || initDatabase(config.dbPath);
  if (overrides.seed !== false) {
    seedDatabase(db, {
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

  const allowedOrigins = [config.clientUrl, `http://localhost:${config.port}`].filter(Boolean);
  const io = new SocketIOServer(server, {
    cors: {
      origin: config.nodeEnv === 'production' ? allowedOrigins : true,
      credentials: true,
    },
  });

  function emitOrderEvent(event, order) {
    io.to('admin:orders').emit(event, order);
    if (order?.order_code) {
      io.to(`order:${order.order_code.toUpperCase()}`).emit(event, order);
    }
  }

  function emitMenuUpdated() {
    io.emit('menu:updated', { at: new Date().toISOString() });
  }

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

  // Webhook route MUST come before express.json() so raw buffer is preserved
  app.use(
    '/api/payments',
    createWebhookRoutes({ db, config, emitOrderEvent })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use(
    '/api',
    createPublicRoutes({ db, config, razorpayClient, emitOrderEvent })
  );
  app.use(
    '/api/admin',
    createAdminRoutes({ db, config, emitOrderEvent, emitMenuUpdated })
  );

  // Serve built frontend in production or whenever client/dist exists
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

  app.use((err, _req, res, _next) => {
    console.error('[Server Error]', err);
    res.status(err.statusCode || 500).json({
      error: err.message || 'Internal server error',
    });
  });

  return { app, server, io, db, config };
}
