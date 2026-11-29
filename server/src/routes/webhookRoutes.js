import express from 'express';
import { verifyWebhookSignature } from '../utils/razorpay.js';
import { getOrderWithDetails, markPaymentCaptured, markPaymentFailed } from '../services/orderService.js';

export function createWebhookRoutes({ pool, config, emitOrderEvent }) {
  const router = express.Router();

  router.post(
    '/razorpay/webhook',
    express.raw({ type: 'application/json' }),
    async (req, res) => {
      if (!config.razorpayWebhookSecret) {
        return res.status(503).json({ error: 'Razorpay webhook secret is not configured on the server.' });
      }

      const signature = req.get('x-razorpay-signature');
      const isValid = verifyWebhookSignature({ rawBody: req.body, signature, webhookSecret: config.razorpayWebhookSecret });
      if (!isValid) return res.status(400).json({ error: 'Invalid webhook signature' });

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

      if (!razorpayOrderId) return res.json({ received: true, ignored: 'No razorpay order_id in payload' });

      const order = await getOrderWithDetails(pool, 'razorpay_order_id = $1', razorpayOrderId);
      if (!order) return res.json({ received: true, ignored: 'Order not found locally' });

      if (eventType === 'payment.captured' || eventType === 'order.paid') {
        if (razorpayPaymentId) {
          await markPaymentCaptured({ pool, order, razorpayOrderId, razorpayPaymentId, razorpaySignature: signature, verifiedVia: 'webhook', rawPayload: event, emitOrderEvent });
        }
      } else if (eventType === 'payment.failed') {
        await markPaymentFailed({ pool, order, razorpayOrderId, razorpayPaymentId, verifiedVia: 'webhook', rawPayload: event, emitOrderEvent });
      }

      return res.json({ received: true, event: eventType });
    }
  );

  return router;
}
