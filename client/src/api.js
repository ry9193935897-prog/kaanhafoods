import { io } from 'socket.io-client';

async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export const api = {
  getConfig: () => request('/api/config'),
  getMenu: (category) =>
    request(`/api/menu${category && category !== 'All' ? `?category=${encodeURIComponent(category)}` : ''}`),
  createOrder: (payload) =>
    request('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
  getOrder: (orderCode) =>
    request(`/api/orders/${encodeURIComponent(orderCode)}`),
  retryOrderPayment: (orderCode) =>
    request(`/api/orders/${encodeURIComponent(orderCode)}/retry-payment`, {
      method: 'POST',
    }),
  verifyRazorpayPayment: (payload) =>
    request('/api/payments/razorpay/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reportRazorpayFailure: (payload) =>
    request('/api/payments/razorpay/fail', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPublicQr: (table = 'Takeaway') =>
    request(`/api/qr?table=${encodeURIComponent(table)}`),

  // Admin APIs
  adminLogin: (credentials) =>
    request('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    }),
  adminLogout: () => request('/api/admin/logout', { method: 'POST' }),
  adminMe: () => request('/api/admin/me'),
  adminGetOrders: (params = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') q.set(k, v);
    });
    const qs = q.toString();
    return request(`/api/admin/orders${qs ? `?${qs}` : ''}`);
  },
  adminGetStats: (date) =>
    request(`/api/admin/stats${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  adminUpdateOrderStatus: (orderId, payload) =>
    request(`/api/admin/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminCollectRemaining: (orderId) =>
    request(`/api/admin/orders/${orderId}/collect-remaining`, {
      method: 'POST',
    }),
  adminGetMenu: () => request('/api/admin/menu'),
  adminCreateMenuItem: (payload) =>
    request('/api/admin/menu', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateMenuItem: (id, payload) =>
    request(`/api/admin/menu/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminDeleteMenuItem: (id) =>
    request(`/api/admin/menu/${id}`, {
      method: 'DELETE',
    }),
  adminGenerateQr: (table, baseUrl) => {
    const q = new URLSearchParams({ table });
    if (baseUrl) q.set('baseUrl', baseUrl);
    return request(`/api/admin/qr-generate?${q.toString()}`);
  },
};

export function createSocketConnection(authToken) {
  return io({
    withCredentials: true,
    auth: authToken ? { token: authToken } : undefined,
    transports: ['websocket', 'polling'],
  });
}

export function openRazorpayCheckout({
  razorpayData,
  order,
  restaurantName,
  onSuccess,
  onFailure,
}) {
  return new Promise((resolve) => {
    if (!window.Razorpay) {
      onFailure(new Error('Razorpay Checkout script failed to load. Please check your internet connection.'));
      resolve(false);
      return;
    }

    let settled = false;
    const options = {
      key: razorpayData.key_id,
      amount: razorpayData.amount,
      currency: razorpayData.currency || 'INR',
      name: restaurantName || 'Kaanhafoods',
      description: `50% Advance for Order ${order.order_code}`,
      order_id: razorpayData.razorpay_order_id,
      prefill: {
        name: order.customer_name,
        contact: `+91${order.customer_mobile}`,
      },
      notes: {
        order_code: order.order_code,
      },
      theme: {
        color: '#EA580C',
      },
      modal: {
        ondismiss: async () => {
          if (!settled) {
            settled = true;
            await onFailure(new Error('Payment modal closed before completion'));
            resolve(false);
          }
        },
      },
      handler: async (response) => {
        settled = true;
        await onSuccess(response);
        resolve(true);
      },
    };

    const rzp = new window.Razorpay(options);
    rzp.on('payment.failed', async (resp) => {
      if (!settled) {
        settled = true;
        const msg = resp?.error?.description || 'Payment failed';
        await onFailure(new Error(msg));
        resolve(false);
      }
    });
    rzp.open();
  });
}
