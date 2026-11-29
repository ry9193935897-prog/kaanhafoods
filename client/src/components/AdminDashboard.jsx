import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  BellOff,
  Check,
  ChefHat,
  Clock,
  CreditCard,
  Download,
  Edit3,
  EyeOff,
  LogOut,
  Phone,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { api, createSocketConnection } from '../api.js';
import { formatINR } from '../i18n.js';

const CATEGORIES = ['Burgers', 'Pizza', 'Pasta', 'Chinese', 'Patties', 'Sandwiches'];

function playNotificationTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Audio playback may require user interaction first
  }
}

function getTodayIST() {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const EMPTY_MENU_FORM = {
  category: 'Burgers',
  name_en: '',
  name_hi: '',
  description_en: '',
  description_hi: '',
  price_rupees: '',
  price_confirmed: true,
  is_veg: true,
  is_available: true,
  is_popular: false,
  image_emoji: '🍔',
  sort_order: 0,
};

export default function AdminDashboard({ onMenuUpdated }) {
  const [admin, setAdmin] = useState(null);
  const [authToken, setAuthToken] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [tab, setTab] = useState('orders'); // 'orders' | 'stats' | 'menu' | 'qr'
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [socketConnected, setSocketConnected] = useState(false);

  // Orders state
  const [orders, setOrders] = useState([]);
  const [orderFilterStatus, setOrderFilterStatus] = useState('all');
  const [orderFilterPayment, setOrderFilterPayment] = useState('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [prepInputByOrder, setPrepInputByOrder] = useState({});
  const [rejectReasonByOrder, setRejectReasonByOrder] = useState({});
  const [rejectingOrderId, setRejectingOrderId] = useState(null);

  // Stats state
  const [statsDate, setStatsDate] = useState(getTodayIST());
  const [stats, setStats] = useState(null);

  // Menu state
  const [menuItems, setMenuItems] = useState([]);
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState(null);
  const [menuForm, setMenuForm] = useState(EMPTY_MENU_FORM);
  const [menuError, setMenuError] = useState('');

  // QR generator state
  const [qrTable, setQrTable] = useState('Counter');
  const [qrResult, setQrResult] = useState(null);

  useEffect(() => {
    api
      .adminMe()
      .then((res) => setAdmin(res.admin))
      .catch(() => setAdmin(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  const loadOrders = useCallback(async () => {
    const res = await api.adminGetOrders({
      status: orderFilterStatus,
      payment_status: orderFilterPayment,
      search: orderSearch,
    });
    setOrders(res.orders);
  }, [orderFilterStatus, orderFilterPayment, orderSearch]);

  const loadStats = useCallback(async () => {
    const res = await api.adminGetStats(statsDate);
    setStats(res);
  }, [statsDate]);

  const loadMenu = useCallback(async () => {
    const res = await api.adminGetMenu();
    setMenuItems(res.items);
  }, []);

  useEffect(() => {
    if (!admin) return;
    loadOrders().catch(() => {});
    loadStats().catch(() => {});
    loadMenu().catch(() => {});
  }, [admin, loadOrders, loadStats, loadMenu]);

  // Socket.IO live admin order feed
  useEffect(() => {
    if (!admin) return undefined;
    const socket = createSocketConnection(authToken);

    socket.on('connect', () => {
      socket.emit('join:admin', (ack) => {
        setSocketConnected(Boolean(ack?.ok));
      });
    });

    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('order:new', (newOrder) => {
      setOrders((prev) => {
        if (prev.some((o) => o.id === newOrder.id)) return prev;
        return [newOrder, ...prev];
      });
      if (soundEnabled) playNotificationTone();
      loadStats().catch(() => {});
    });

    socket.on('order:updated', (updatedOrder) => {
      setOrders((prev) =>
        prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
      );
      loadStats().catch(() => {});
    });

    return () => {
      socket.disconnect();
    };
  }, [admin, authToken, soundEnabled, loadStats]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError('');
    try {
      const res = await api.adminLogin(loginForm);
      setAdmin(res.admin);
      setAuthToken(res.token);
    } catch (err) {
      setLoginError(err.message);
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await api.adminLogout().catch(() => {});
    setAdmin(null);
    setAuthToken(null);
  }

  async function handleStatusUpdate(order, status, overridePrep) {
    const prepVal =
      overridePrep !== undefined
        ? overridePrep
        : prepInputByOrder[order.id] !== undefined
        ? Number(prepInputByOrder[order.id])
        : order.prep_time_minutes || (status === 'accepted' || status === 'preparing' ? 15 : null);

    await api.adminUpdateOrderStatus(order.id, {
      status,
      prep_time_minutes: prepVal ? Number(prepVal) : null,
      rejection_reason: status === 'rejected' ? rejectReasonByOrder[order.id] || '' : '',
    });
    setRejectingOrderId(null);
    await loadStats();
  }

  async function handleCollectRemaining(orderId) {
    await api.adminCollectRemaining(orderId);
    await loadStats();
  }

  function openNewMenuModal() {
    setEditingItemId(null);
    setMenuForm(EMPTY_MENU_FORM);
    setMenuError('');
    setMenuModalOpen(true);
  }

  function openEditMenuModal(item) {
    setEditingItemId(item.id);
    setMenuForm({
      category: item.category,
      name_en: item.name_en,
      name_hi: item.name_hi,
      description_en: item.description_en || '',
      description_hi: item.description_hi || '',
      price_rupees: item.price_rupees !== null ? String(item.price_rupees) : '',
      price_confirmed: item.price_confirmed,
      is_veg: item.is_veg,
      is_available: item.is_available,
      is_popular: item.is_popular,
      image_emoji: item.image_emoji || '🍽️',
      sort_order: item.sort_order || 0,
    });
    setMenuError('');
    setMenuModalOpen(true);
  }

  async function handleSaveMenuItem(e) {
    e.preventDefault();
    setMenuError('');
    const parsedPrice =
      menuForm.price_rupees === '' || menuForm.price_rupees === null
        ? null
        : Number(menuForm.price_rupees);

    if (parsedPrice !== null && (Number.isNaN(parsedPrice) || parsedPrice < 0)) {
      setMenuError('Please enter a valid non-negative price in INR.');
      return;
    }

    const payload = {
      category: menuForm.category,
      name_en: menuForm.name_en.trim(),
      name_hi: menuForm.name_hi.trim(),
      description_en: menuForm.description_en.trim(),
      description_hi: menuForm.description_hi.trim(),
      price_rupees: parsedPrice,
      price_confirmed: Boolean(menuForm.price_confirmed && parsedPrice && parsedPrice > 0),
      is_veg: Boolean(menuForm.is_veg),
      is_available: Boolean(menuForm.is_available),
      is_popular: Boolean(menuForm.is_popular),
      image_emoji: menuForm.image_emoji || '🍽️',
      sort_order: Number(menuForm.sort_order || 0),
    };

    try {
      if (editingItemId) {
        await api.adminUpdateMenuItem(editingItemId, payload);
      } else {
        await api.adminCreateMenuItem(payload);
      }
      setMenuModalOpen(false);
      await loadMenu();
      onMenuUpdated?.();
    } catch (err) {
      setMenuError(err.message);
    }
  }

  async function handleQuickToggleMenu(item, field) {
    await api.adminUpdateMenuItem(item.id, { [field]: !item[field] });
    await loadMenu();
    onMenuUpdated?.();
  }

  async function handleDeleteMenuItem(id) {
    if (!window.confirm('Delete this menu item permanently?')) return;
    await api.adminDeleteMenuItem(id);
    await loadMenu();
    onMenuUpdated?.();
  }

  async function handleGenerateQr(e) {
    e?.preventDefault();
    const res = await api.adminGenerateQr(qrTable, window.location.origin);
    setQrResult(res);
  }

  useEffect(() => {
    if (admin && tab === 'qr' && !qrResult) {
      api
        .adminGenerateQr(qrTable, window.location.origin)
        .then(setQrResult)
        .catch(() => {});
    }
  }, [admin, tab, qrResult, qrTable]);

  if (checkingAuth) {
    return (
      <div className="max-w-md mx-auto mt-16 p-6 text-center text-sm text-[#6B4A35]">
        Checking admin session...
      </div>
    );
  }

  if (!admin) {
    return (
      <main className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white rounded-3xl border border-orange-200 shadow-lg p-6 sm:p-8">
          <div className="w-12 h-12 rounded-2xl bg-orange-600 text-white flex items-center justify-center mb-4">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-extrabold text-[#3B1F0E]">
            Kaanhafoods Admin Login
          </h1>
          <p className="text-xs text-[#6B4A35] mt-1">
            Sign in to manage live orders, preparation timers, menu prices, and daily sales.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#3B1F0E] mb-1">
                Username
              </label>
              <input
                type="text"
                value={loginForm.username}
                onChange={(e) =>
                  setLoginForm((f) => ({ ...f, username: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-orange-200 focus:border-orange-500 outline-none text-sm"
                required
                autoComplete="username"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#3B1F0E] mb-1">
                Password
              </label>
              <input
                type="password"
                value={loginForm.password}
                onChange={(e) =>
                  setLoginForm((f) => ({ ...f, password: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-orange-200 focus:border-orange-500 outline-none text-sm"
                required
                autoComplete="current-password"
              />
            </div>

            {loginError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full py-3 rounded-xl bg-[#3B1F0E] hover:bg-[#2A1508] text-white font-extrabold text-sm cursor-pointer transition"
            >
              {loggingIn ? 'Signing in...' : 'Sign In to Dashboard'}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-6xl mx-auto px-3 sm:px-6 py-5 space-y-5">
      {/* Top Bar */}
      <div className="bg-white rounded-2xl border border-orange-200 p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs no-print">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-extrabold text-[#3B1F0E]">
              Kitchen & Admin Dashboard
            </h1>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                socketConnected
                  ? 'bg-green-100 text-green-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  socketConnected ? 'bg-green-600 animate-pulse' : 'bg-amber-600'
                }`}
              />
              {socketConnected ? 'Live Socket Connected' : 'Connecting...'}
            </span>
          </div>
          <p className="text-xs text-[#6B4A35]">
            Signed in as <span className="font-bold">{admin.username}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 cursor-pointer ${
              soundEnabled
                ? 'bg-orange-50 text-orange-700 border-orange-200'
                : 'bg-gray-50 text-gray-600 border-gray-200'
            }`}
          >
            {soundEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
            <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              loadOrders();
              loadStats();
            }}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-orange-50 hover:bg-orange-100 text-[#3B1F0E] border border-orange-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-[#3B1F0E] text-white hover:bg-[#2A1508] flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 no-print">
        {[
          { id: 'orders', label: 'Live Orders & History', icon: ChefHat },
          { id: 'stats', label: 'Daily Sales & Stats', icon: BarChart3 },
          { id: 'menu', label: 'Menu & Prices', icon: UtensilsCrossed },
          { id: 'qr', label: 'QR Code Generator', icon: QrCode },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold border transition cursor-pointer ${
                active
                  ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                  : 'bg-white text-[#3B1F0E] border-orange-200 hover:bg-orange-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: LIVE ORDERS & HISTORY */}
      {tab === 'orders' && (
        <section className="space-y-4">
          {/* Quick Today Summary Strip */}
          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white rounded-2xl border border-orange-100 p-3.5">
                <div className="text-[11px] font-bold text-[#6B4A35]">Today Orders</div>
                <div className="text-2xl font-extrabold text-[#3B1F0E]">{stats.total_orders}</div>
              </div>
              <div className="bg-white rounded-2xl border border-orange-100 p-3.5">
                <div className="text-[11px] font-bold text-[#6B4A35]">Active Kitchen</div>
                <div className="text-2xl font-extrabold text-orange-600">{stats.active_orders}</div>
              </div>
              <div className="bg-white rounded-2xl border border-orange-100 p-3.5">
                <div className="text-[11px] font-bold text-[#6B4A35]">Today Gross Sales</div>
                <div className="text-2xl font-extrabold text-[#3B1F0E]">
                  {formatINR(stats.gross_sales_paise)}
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-orange-100 p-3.5">
                <div className="text-[11px] font-bold text-[#6B4A35]">Collected Today</div>
                <div className="text-2xl font-extrabold text-green-700">
                  {formatINR(stats.total_collected_paise)}
                </div>
              </div>
            </div>
          )}

          {/* Filters */}
          <div className="bg-white rounded-2xl border border-orange-100 p-3.5 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#8B6B56] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Search order code, customer name, mobile..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-orange-200 text-xs outline-none focus:border-orange-500"
              />
            </div>

            <select
              value={orderFilterStatus}
              onChange={(e) => setOrderFilterStatus(e.target.value)}
              className="px-3 py-2 rounded-xl border border-orange-200 text-xs font-semibold bg-[#FFFBF7]"
            >
              <option value="all">All Statuses</option>
              <option value="received">Received</option>
              <option value="accepted">Accepted</option>
              <option value="preparing">Preparing</option>
              <option value="ready">Ready</option>
              <option value="completed">Completed</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={orderFilterPayment}
              onChange={(e) => setOrderFilterPayment(e.target.value)}
              className="px-3 py-2 rounded-xl border border-orange-200 text-xs font-semibold bg-[#FFFBF7]"
            >
              <option value="all">All Payment States</option>
              <option value="paid_partial">50% Advance Paid</option>
              <option value="paid_full">Fully Paid</option>
              <option value="pending_pickup">WhatsApp / Pay at Pickup</option>
              <option value="pending">Pending Online</option>
              <option value="failed">Payment Failed</option>
            </select>
          </div>

          {/* Orders List */}
          {orders.length === 0 ? (
            <div className="bg-white rounded-3xl border border-orange-100 p-10 text-center text-sm text-[#6B4A35]">
              No orders match your current filters.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {orders.map((order) => (
                <article
                  key={order.id}
                  className="bg-white rounded-3xl border border-orange-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    {/* Header Row */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-lg font-extrabold text-[#3B1F0E]">
                            {order.order_code}
                          </span>
                          {order.order_source === 'qr' && (
                            <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 text-[10px] font-bold">
                              QR {order.table_label ? `• ${order.table_label}` : ''}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[#3B1F0E] text-[10px] font-bold uppercase">
                            {order.payment_method}
                          </span>
                        </div>
                        <div className="text-xs text-[#6B4A35] mt-0.5">
                          {new Date(order.created_at).toLocaleString()}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1">
                        <span
                          className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase ${
                            order.status === 'ready'
                              ? 'bg-green-600 text-white'
                              : order.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : order.status === 'rejected'
                              ? 'bg-red-100 text-red-700'
                              : order.status === 'preparing'
                              ? 'bg-orange-600 text-white'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {order.status}
                        </span>

                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            order.payment_status === 'paid_full'
                              ? 'bg-green-100 text-green-800'
                              : order.payment_status === 'paid_partial'
                              ? 'bg-blue-100 text-blue-800'
                              : order.payment_status === 'failed'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-gray-100 text-gray-800'
                          }`}
                        >
                          {order.payment_status.replace('_', ' ')}
                        </span>
                      </div>
                    </div>

                    {/* Customer Details */}
                    <div className="bg-[#FFFBF7] rounded-2xl p-3 border border-orange-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-extrabold text-[#3B1F0E] text-sm">
                          {order.customer_name}
                        </div>
                        <a
                          href={`tel:+91${order.customer_mobile}`}
                          className="inline-flex items-center gap-1 text-orange-700 font-bold hover:underline mt-0.5"
                        >
                          <Phone className="w-3 h-3" />
                          +91 {order.customer_mobile}
                        </a>
                      </div>

                      <div className="text-right">
                        <div className="font-extrabold text-sm text-[#3B1F0E]">
                          Total: {formatINR(order.total_paise)}
                        </div>
                        <div className="text-[11px] text-[#6B4A35]">
                          50% Adv: {formatINR(order.advance_paise)} • Pickup:{' '}
                          {order.payment_status === 'paid_full'
                            ? '₹0'
                            : order.payment_status === 'paid_partial'
                            ? formatINR(order.remaining_paise)
                            : formatINR(order.total_paise)}
                        </div>
                      </div>
                    </div>

                    {/* Allergy & Special Instructions */}
                    {(order.allergy_notes || order.special_instructions) && (
                      <div className="bg-red-50/80 border border-red-200 rounded-xl p-2.5 text-xs text-red-900 space-y-0.5">
                        {order.allergy_notes && (
                          <div>
                            <span className="font-extrabold">Allergy:</span>{' '}
                            {order.allergy_notes}
                          </div>
                        )}
                        {order.special_instructions && (
                          <div>
                            <span className="font-extrabold">Instructions:</span>{' '}
                            {order.special_instructions}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Items */}
                    <div className="divide-y divide-orange-50 text-xs">
                      {order.items.map((item) => (
                        <div key={item.id} className="py-1.5 flex justify-between">
                          <span className="font-semibold text-[#2A1508]">
                            {item.name_en} × {item.quantity}
                          </span>
                          <span className="font-bold text-[#3B1F0E]">
                            {formatINR(item.line_total_paise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div className="pt-3 border-t border-orange-100 space-y-2.5">
                    {/* Prep time selector */}
                    {order.status !== 'completed' && order.status !== 'rejected' && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-bold text-[#3B1F0E] flex items-center gap-1 mr-1">
                          <Clock className="w-3.5 h-3.5 text-orange-600" />
                          Prep (min):
                        </span>
                        {[10, 15, 20, 30, 45].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              setPrepInputByOrder((prev) => ({ ...prev, [order.id]: m }))
                            }
                            className={`px-2 py-1 rounded-lg font-bold border cursor-pointer ${
                              Number(prepInputByOrder[order.id] ?? order.prep_time_minutes) === m
                                ? 'bg-[#3B1F0E] text-white border-[#3B1F0E]'
                                : 'bg-orange-50 text-[#3B1F0E] border-orange-200'
                            }`}
                          >
                            {m}m
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          max={180}
                          placeholder="Custom"
                          value={prepInputByOrder[order.id] ?? order.prep_time_minutes ?? ''}
                          onChange={(e) =>
                            setPrepInputByOrder((prev) => ({
                              ...prev,
                              [order.id]: e.target.value,
                            }))
                          }
                          className="w-16 px-2 py-1 rounded-lg border border-orange-200 text-xs font-bold"
                        />
                      </div>
                    )}

                    {/* Rejection Reason Box */}
                    {rejectingOrderId === order.id && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Reason for rejecting (e.g. item out of stock)"
                          value={rejectReasonByOrder[order.id] || ''}
                          onChange={(e) =>
                            setRejectReasonByOrder((prev) => ({
                              ...prev,
                              [order.id]: e.target.value,
                            }))
                          }
                          className="flex-1 px-3 py-1.5 rounded-xl border border-red-300 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => handleStatusUpdate(order, 'rejected', null)}
                          className="px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Confirm Reject
                        </button>
                      </div>
                    )}

                    {/* Status Transition Buttons */}
                    <div className="flex flex-wrap gap-1.5">
                      {order.status === 'received' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleStatusUpdate(
                                order,
                                'accepted',
                                Number(prepInputByOrder[order.id] || order.prep_time_minutes || 15)
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" /> Accept
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setRejectingOrderId(
                                rejectingOrderId === order.id ? null : order.id
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-red-100 hover:bg-red-200 text-red-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}

                      {['received', 'accepted'].includes(order.status) && (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusUpdate(
                              order,
                              'preparing',
                              Number(prepInputByOrder[order.id] || order.prep_time_minutes || 15)
                            )
                          }
                          className="px-3 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Start Preparing
                        </button>
                      )}

                      {['accepted', 'preparing'].includes(order.status) && (
                        <button
                          type="button"
                          onClick={() => handleStatusUpdate(order, 'ready', null)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Mark Ready
                        </button>
                      )}

                      {order.status === 'ready' && (
                        <button
                          type="button"
                          onClick={() => handleStatusUpdate(order, 'completed', null)}
                          className="px-3 py-1.5 rounded-xl bg-[#3B1F0E] hover:bg-[#2A1508] text-white text-xs font-bold cursor-pointer"
                        >
                          Mark Completed
                        </button>
                      )}

                      {order.payment_status !== 'paid_full' && order.status !== 'rejected' && (
                        <button
                          type="button"
                          onClick={() => handleCollectRemaining(order.id)}
                          className="ml-auto px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          <span>
                            {order.payment_status === 'paid_partial'
                              ? `Collect Remaining ${formatINR(order.remaining_paise)}`
                              : `Mark Paid Full (${formatINR(order.total_paise)})`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: DAILY SALES & STATS */}
      {tab === 'stats' && (
        <section className="space-y-4">
          <div className="bg-white rounded-2xl border border-orange-100 p-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-extrabold text-[#3B1F0E]">
              Daily Sales & Order Statistics
            </h2>
            <input
              type="date"
              value={statsDate}
              onChange={(e) => setStatsDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-orange-200 text-xs font-bold"
            />
          </div>

          {stats && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Total Orders', value: stats.total_orders },
                  { label: 'Completed', value: stats.completed_orders },
                  { label: 'Active', value: stats.active_orders },
                  { label: 'Rejected', value: stats.rejected_orders },
                  { label: 'Gross Sales', value: formatINR(stats.gross_sales_paise) },
                  { label: '50% Adv. Online', value: formatINR(stats.advance_collected_paise) },
                ].map((card) => (
                  <div
                    key={card.label}
                    className="bg-white rounded-2xl border border-orange-100 p-4 shadow-2xs"
                  >
                    <div className="text-[11px] font-bold text-[#6B4A35]">{card.label}</div>
                    <div className="text-xl font-extrabold text-[#3B1F0E] mt-1">
                      {card.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl border border-orange-100 p-5 space-y-2">
                  <h3 className="text-sm font-extrabold text-[#3B1F0E]">
                    Payment Collection Summary ({stats.date})
                  </h3>
                  <div className="flex justify-between text-sm py-1.5 border-b border-orange-50">
                    <span className="text-[#6B4A35]">Total Collected (Advance + Pickup)</span>
                    <span className="font-extrabold text-green-700">
                      {formatINR(stats.total_collected_paise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm py-1.5">
                    <span className="text-[#6B4A35]">Pending at Pickup / Unpaid</span>
                    <span className="font-extrabold text-orange-600">
                      {formatINR(stats.pending_collection_paise)}
                    </span>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-orange-100 p-5 space-y-2">
                  <h3 className="text-sm font-extrabold text-[#3B1F0E]">
                    Category Sales Breakdown
                  </h3>
                  {stats.category_breakdown.length === 0 ? (
                    <p className="text-xs text-[#6B4A35]">No non-rejected sales on this date.</p>
                  ) : (
                    <div className="divide-y divide-orange-50 text-xs">
                      {stats.category_breakdown.map((row) => (
                        <div key={row.category} className="py-2 flex justify-between">
                          <span className="font-bold text-[#3B1F0E]">
                            {row.category} ({row.units_sold} sold)
                          </span>
                          <span className="font-extrabold text-orange-700">
                            {formatINR(row.revenue_paise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* TAB 3: MENU & PRICES */}
      {tab === 'menu' && (
        <section className="space-y-4">
          <div className="bg-white rounded-2xl border border-orange-100 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-[#3B1F0E]">
                Manage Menu & Prices
              </h2>
              <p className="text-xs text-[#6B4A35]">
                Items without a confirmed price are automatically hidden from customers.
              </p>
            </div>
            <button
              type="button"
              onClick={openNewMenuModal}
              className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Menu Item</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {menuItems.map((item) => (
              <div
                key={item.id}
                className={`bg-white rounded-2xl border p-4 flex items-start justify-between gap-3 ${
                  !item.price_confirmed
                    ? 'border-amber-300 bg-amber-50/40'
                    : 'border-orange-100'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-lg">{item.image_emoji}</span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800">
                      {item.category}
                    </span>
                    {!item.price_confirmed && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-200 text-amber-950">
                        <EyeOff className="w-3 h-3" /> Hidden (Price Unconfirmed)
                      </span>
                    )}
                    {!item.is_available && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                        Unavailable
                      </span>
                    )}
                  </div>

                  <div className="font-extrabold text-sm text-[#3B1F0E]">
                    {item.name_en} <span className="font-medium text-[#6B4A35]">/ {item.name_hi}</span>
                  </div>
                  <div className="text-sm font-extrabold text-orange-700">
                    {item.price_paise ? formatINR(item.price_paise) : 'No price set'}
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-2">
                    <button
                      type="button"
                      onClick={() => handleQuickToggleMenu(item, 'is_available')}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-orange-200 bg-white hover:bg-orange-50 cursor-pointer"
                    >
                      {item.is_available ? 'Mark Unavailable' : 'Mark Available'}
                    </button>
                    {item.price_paise > 0 && (
                      <button
                        type="button"
                        onClick={() => handleQuickToggleMenu(item, 'price_confirmed')}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-orange-200 bg-white hover:bg-orange-50 cursor-pointer"
                      >
                        {item.price_confirmed ? 'Unconfirm Price' : 'Confirm Price'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEditMenuModal(item)}
                    className="p-2 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#3B1F0E] cursor-pointer"
                    title="Edit"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteMenuItem(item.id)}
                    className="p-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 cursor-pointer"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 4: QR GENERATOR */}
      {tab === 'qr' && (
        <section className="bg-white rounded-3xl border border-orange-200 p-6 max-w-xl mx-auto text-center space-y-4">
          <form onSubmit={handleGenerateQr} className="flex gap-2 no-print">
            <input
              type="text"
              value={qrTable}
              onChange={(e) => setQrTable(e.target.value)}
              placeholder="e.g. Counter, Table-1, Takeaway"
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-orange-200 text-sm font-semibold"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-orange-600 text-white text-sm font-bold cursor-pointer"
            >
              Generate
            </button>
          </form>

          {qrResult && (
            <div className="p-6 rounded-3xl bg-[#FFFBF7] border-2 border-dashed border-orange-300 flex flex-col items-center">
              <div className="text-xl font-extrabold text-[#3B1F0E]">Kaanhafoods</div>
              <div className="text-xs font-semibold text-orange-700 mb-3">
                Scan to Order • {qrResult.table}
              </div>
              <img
                src={qrResult.dataUrl}
                alt="QR Poster"
                className="w-60 h-60 rounded-2xl bg-white p-2 border border-orange-200"
              />
              <div className="text-[11px] text-[#6B4A35] mt-3">
                Pickup: Patepur near Sainik Dhaba, India • WhatsApp: 8267935897
              </div>

              <div className="flex gap-2 mt-4 no-print">
                <a
                  href={qrResult.dataUrl}
                  download={`kaanhafoods-${qrResult.table}.png`}
                  className="px-4 py-2 rounded-xl bg-[#3B1F0E] text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> Download PNG
                </a>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" /> Print Poster
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Menu Add/Edit Modal */}
      {menuModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-[#3B1F0E]">
                {editingItemId ? 'Edit Menu Item' : 'Add Menu Item'}
              </h3>
              <button
                type="button"
                onClick={() => setMenuModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-orange-50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMenuItem} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Category</label>
                  <select
                    value={menuForm.category}
                    onChange={(e) => setMenuForm((f) => ({ ...f, category: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-orange-200"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">Emoji Icon</label>
                  <input
                    type="text"
                    value={menuForm.image_emoji}
                    onChange={(e) => setMenuForm((f) => ({ ...f, image_emoji: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-orange-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Name (English) *</label>
                  <input
                    type="text"
                    required
                    value={menuForm.name_en}
                    onChange={(e) => setMenuForm((f) => ({ ...f, name_en: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-orange-200"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Name (Hindi) *</label>
                  <input
                    type="text"
                    required
                    value={menuForm.name_hi}
                    onChange={(e) => setMenuForm((f) => ({ ...f, name_hi: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-orange-200"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1">Description (English)</label>
                <input
                  type="text"
                  value={menuForm.description_en}
                  onChange={(e) => setMenuForm((f) => ({ ...f, description_en: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-orange-200"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">Description (Hindi)</label>
                <input
                  type="text"
                  value={menuForm.description_hi}
                  onChange={(e) => setMenuForm((f) => ({ ...f, description_hi: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-orange-200"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Price (₹ INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Leave blank if unconfirmed"
                    value={menuForm.price_rupees}
                    onChange={(e) => setMenuForm((f) => ({ ...f, price_rupees: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-orange-200"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Sort Order</label>
                  <input
                    type="number"
                    min="0"
                    value={menuForm.sort_order}
                    onChange={(e) => setMenuForm((f) => ({ ...f, sort_order: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-orange-200"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuForm.price_confirmed}
                    onChange={(e) =>
                      setMenuForm((f) => ({ ...f, price_confirmed: e.target.checked }))
                    }
                  />
                  Price Confirmed (Visible to Customers)
                </label>
                <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuForm.is_available}
                    onChange={(e) =>
                      setMenuForm((f) => ({ ...f, is_available: e.target.checked }))
                    }
                  />
                  Available
                </label>
                <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuForm.is_veg}
                    onChange={(e) => setMenuForm((f) => ({ ...f, is_veg: e.target.checked }))}
                  />
                  Pure Veg
                </label>
                <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuForm.is_popular}
                    onChange={(e) =>
                      setMenuForm((f) => ({ ...f, is_popular: e.target.checked }))
                    }
                  />
                  Bestseller
                </label>
              </div>

              {menuError && (
                <div className="p-2.5 rounded-xl bg-red-50 text-red-700 font-semibold">
                  {menuError}
                </div>
              )}

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-extrabold text-sm cursor-pointer"
              >
                {editingItemId ? 'Save Changes' : 'Create Menu Item'}
              </button>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
