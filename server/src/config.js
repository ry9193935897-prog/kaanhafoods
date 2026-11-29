import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(rootDir, '.env') });

const DEV_JWT_FALLBACK = 'dev-kaanhafoods-jwt-secret-change-in-production';

export function getConfig() {
  const extraOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port: Number(process.env.PORT || 5000),
    nodeEnv: process.env.NODE_ENV || 'development',
    clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').trim(),
    renderExternalUrl: (process.env.RENDER_EXTERNAL_URL || '').trim(),
    corsOrigins: extraOrigins,
    databaseUrl: (process.env.DATABASE_URL || '').trim(),
    pgSslDisable: String(process.env.PG_SSL_DISABLE || '').toLowerCase() === 'true',
    sqlitePath: process.env.DB_PATH
      ? path.resolve(rootDir, process.env.DB_PATH)
      : path.join(rootDir, 'server', 'data', 'kaanhafoods.sqlite'),
    adminUsername: (process.env.ADMIN_USERNAME || 'admin').trim(),
    adminPassword: process.env.ADMIN_PASSWORD || '',
    jwtSecret: (process.env.JWT_SECRET || '').trim() || DEV_JWT_FALLBACK,
    razorpayKeyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    razorpayKeySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    razorpayWebhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    whatsappNumber: (process.env.WHATSAPP_NUMBER || '918267935897').trim(),
    restaurantName: process.env.RESTAURANT_NAME || 'Kaanhafoods',
    pickupAddress: process.env.PICKUP_ADDRESS || 'Patepur near Sainik Dhaba, India',
    rootDir,
  };
}

export function maskDatabaseUrl(rawUrl) {
  if (!rawUrl) return '(not configured)';
  try {
    const parsed = new URL(rawUrl);
    const dbName = parsed.pathname?.replace(/^\//, '') || 'postgres';
    return `${parsed.protocol}//${parsed.host}/${dbName}`;
  } catch {
    return '(configured)';
  }
}

export function validateRuntimeConfig(config, { hasInjectedPool = false } = {}) {
  if (!hasInjectedPool && !config.databaseUrl) {
    throw new Error(
      'DATABASE_URL is not configured. Set DATABASE_URL in .env (local) or Render Environment Variables (production) using your Neon PostgreSQL connection string.'
    );
  }

  if (config.nodeEnv === 'production') {
    if (
      !config.jwtSecret ||
      config.jwtSecret === DEV_JWT_FALLBACK ||
      config.jwtSecret.startsWith('dev-') ||
      config.jwtSecret.startsWith('replace-with-') ||
      config.jwtSecret.length < 16
    ) {
      throw new Error(
        'JWT_SECRET must be set to a strong secret (at least 16 characters) in production.'
      );
    }
  }
}
