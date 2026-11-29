import crypto from 'node:crypto';
import Razorpay from 'razorpay';

/**
 * Constant-time hex signature comparison to prevent timing side-channels.
 */
function safeCompareHex(expectedHex, actualHex) {
  if (!expectedHex || !actualHex || typeof actualHex !== 'string') {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  const actualBuf = Buffer.from(actualHex.trim().toLowerCase(), 'utf8');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Verifies Razorpay Checkout signature:
 * HMAC_SHA256(razorpay_order_id + "|" + razorpay_payment_id, key_secret)
 */
export function verifyCheckoutSignature({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  keySecret,
}) {
  if (!keySecret || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }
  const payload = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(payload)
    .digest('hex');
  return safeCompareHex(expected, razorpaySignature);
}

/**
 * Verifies Razorpay Webhook signature:
 * HMAC_SHA256(rawBody, webhookSecret) against X-Razorpay-Signature header.
 */
export function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
  if (!webhookSecret || !signature || !rawBody) {
    return false;
  }
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(bodyBuffer)
    .digest('hex');
  return safeCompareHex(expected, signature);
}

export function createRazorpayClient({ keyId, keySecret }) {
  if (!keyId || !keySecret) {
    return null;
  }
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
}
