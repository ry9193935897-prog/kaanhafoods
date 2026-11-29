import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(rootDir, '.env') });

export function getConfig() {
  return {
    port: Number(process.env.PORT || 5000),
    nodeEnv: process.env.NODE_ENV || 'development',
    clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
    dbPath: process.env.DB_PATH
      ? path.resolve(rootDir, process.env.DB_PATH)
      : path.join(rootDir, 'server', 'data', 'kaanhafoods.sqlite'),
    adminUsername: process.env.ADMIN_USERNAME || 'admin',
    adminPassword: process.env.ADMIN_PASSWORD || 'Kaanhafoods@2026!',
    jwtSecret: process.env.JWT_SECRET || 'dev-kaanhafoods-jwt-secret-change-in-production',
    razorpayKeyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    razorpayKeySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    razorpayWebhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    whatsappNumber: (process.env.WHATSAPP_NUMBER || '918267935897').trim(),
    restaurantName: process.env.RESTAURANT_NAME || 'Kaanhafoods',
    pickupAddress: process.env.PICKUP_ADDRESS || 'Patepur near Sainik Dhaba, India',
    rootDir,
  };
}
