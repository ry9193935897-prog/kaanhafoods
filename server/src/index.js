import { createApp } from './app.js';

const { server, config, db } = createApp();

server.listen(config.port, () => {
  console.log(
    `Kaanhafoods server listening on http://localhost:${config.port} (${config.nodeEnv})`
  );
  console.log(`Database: ${config.dbPath}`);
  console.log(
    `Razorpay: ${
      config.razorpayKeyId && config.razorpayKeySecret
        ? 'Configured'
        : 'Not configured (WhatsApp ordering active; add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env to enable online advance payments)'
    }`
  );
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
