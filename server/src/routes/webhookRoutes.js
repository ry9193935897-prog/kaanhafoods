import express from 'express';
import { verifyWebhookSignature } from '../utils/razorpay.js';
import {
  getOrderWithDetails,
  markPaymentCaptured,
  markPaymentFailed,
} from '../services/orderService.js';

export function createWebhookRoutes({ db, config, emitOrderEvent }) {
  const router = express.Router();

  // Razorpay requires raw request body for HMAC-SHA256 webhook verification
  router.post(
    '/razorpay/webhook',
    express.raw({ type: 'application/json' }),
    (req, res) => {
      if (!config.razorpayWebhookSecret) {
        return res.status(503).json({
          error: 'Razorpay webhook secret is not configured on the server.',
        });
      }

      const signature = req.get('x-razorpay-signature');
      const isValid = verifyWebhookSignature({
        rawBody: req.body,
        signature,
        webhookSecret: config.razorpayWebhookSecret,
      });

      if (!isValid) {
        return res.status(400).json({ error: 'Invalid webhook signature' });
      }

      let event;
      try {
        event = JSON.parse(req.body.toString('utf8'));
      } catch {
        return res.status(400).json({ error: 'Invalid JSON webhook body' });
      }

      const eventType = event.event;
      const paymentEntity = event.payload?.payment?.entity;
      const orderEntity = event.payload?.order?.entity;
      const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
      const razorpayPaymentId = paymentEntity?.id || null;

      if (!razorpayOrderId) {
        return res.json({ received: true, ignored: 'No razorpay order_id in payload' });
      }

      const order = getOrderWithDetails(db, 'razorpay_order_id = ?', razorpayOrderId);
      if (!order) {
        return res.json({ received: true, ignored: 'Order not found locally' });
      }

      if (eventType === 'payment.captured' || eventType === 'order.paid') {
        if (razorpayPaymentId) {
          markPaymentCaptured({
            db,
            order,
            razorpayOrderId,
            razorpayPaymentId,
            razorpaySignature: signature,
            verifiedVia: 'webhook',
            rawPayload: event,
            emitOrderEvent,
          });
        }
      } else if (eventType === 'payment.failed') {
        markPaymentFailed({
          db,
          order,
          razorpayOrderId,
          razorpayPaymentId,
          verifiedVia: 'webhook',
          rawPayload: event,
          emitOrderEvent,
        });
      }

      return res.json({ received: true, event: eventType });
    }
  );

  return router;
}
