import { createApp } from './app.js';
import { maskDatabaseUrl } from './config.js';

const { server, config, pool } = await createApp();

server.listen(config.port, () => {
  console.log(
    `Kaanhafoods server listening on http://localhost:${config.port} (${config.nodeEnv})`
  );
  console.log(`Database: ${maskDatabaseUrl(config.databaseUrl)}`);
  console.log(
    `Razorpay: ${
      config.razorpayKeyId && config.razorpayKeySecret
        ? 'Configured'
        : 'Not configured (WhatsApp ordering active; add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env to enable online advance payments)'
    }`
  );
});

async function shutdown() {
  console.log('Shutting down gracefully...');
  server.close(async () => {
    try {
      await pool.end();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
