import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  MapPin,
  MessageCircle,
  PackageCheck,
  Search,
  Timer,
  XCircle,
} from 'lucide-react';
import { api, createSocketConnection, openRazorpayCheckout } from '../api.js';
import { buildWhatsAppOrderUrl, formatINR } from '../i18n.js';

const STEP_ORDER = ['received', 'accepted', 'preparing', 'ready', 'completed'];

export default function OrderTrackingView({
  lang,
  t,
  orderCodeParam,
  navigate,
  recentOrders,
  config,
}) {
  const [searchCode, setSearchCode] = useState(orderCodeParam || '');
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [retrying, setRetrying] = useState(false);

  // Tick every second for live countdown timer
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Load order whenever orderCodeParam changes
  useEffect(() => {
    if (!orderCodeParam) {
      setOrder(null);
      setError('');
      return;
    }
    setSearchCode(orderCodeParam);
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .getOrder(orderCodeParam)
      .then((res) => {
        if (!cancelled) setOrder(res.order);
      })
      .catch((err) => {
        if (!cancelled) {
          setOrder(null);
          setError(err.message || t.orderNotFound);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderCodeParam, t.orderNotFound]);

  // Subscribe to Socket.IO updates for the active order
  useEffect(() => {
    if (!order?.order_code) return undefined;
    const socket = createSocketConnection();
    const code = order.order_code;

    const joinRoom = () => {
      socket.emit('join:order', code);
    };
    socket.on('connect', joinRoom);
    if (socket.connected) joinRoom();

    socket.on('order:updated', (updated) => {
      if (updated?.order_code === code) {
        setOrder(updated);
      }
    });

    return () => {
      socket.emit('leave:order', code);
      socket.disconnect();
    };
  }, [order?.order_code]);

  function handleSearchSubmit(e) {
    e.preventDefault();
    const clean = searchCode.trim().toUpperCase();
    if (!clean) return;
    navigate(`/track/${encodeURIComponent(clean)}`);
  }

  async function handleRetryPayment() {
    if (!order) return;
    setRetrying(true);
    try {
      const res = await api.retryOrderPayment(order.order_code);
      setOrder(res.order);
      await openRazorpayCheckout({
        razorpayData: res.razorpay,
        order: res.order,
        restaurantName: config?.restaurantName,
        onSuccess: async (rzpResponse) => {
          const verified = await api.verifyRazorpayPayment({
            order_code: res.order.order_code,
            razorpay_order_id: rzpResponse.razorpay_order_id,
            razorpay_payment_id: rzpResponse.razorpay_payment_id,
            razorpay_signature: rzpResponse.razorpay_signature,
          });
          setOrder(verified.order);
        },
        onFailure: async (failErr) => {
          const failed = await api.reportRazorpayFailure({
            order_code: res.order.order_code,
            razorpay_order_id: res.razorpay?.razorpay_order_id,
            reason: failErr?.message,
          });
          setOrder(failed.order);
        },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setRetrying(false);
    }
  }

  // Countdown calculation
  const targetReadyMs = order?.estimated_ready_at
    ? Date.parse(order.estimated_ready_at)
    : null;
  const remainingSec =
    targetReadyMs && !Number.isNaN(targetReadyMs)
      ? Math.max(0, Math.floor((targetReadyMs - nowMs) / 1000))
      : null;

  const mins = remainingSec !== null ? Math.floor(remainingSec / 60) : 0;
  const secs = remainingSec !== null ? remainingSec % 60 : 0;
  const formattedCountdown = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const totalPrepSec = order?.prep_time_minutes ? order.prep_time_minutes * 60 : 0;
  const countdownProgress =
    totalPrepSec > 0 && remainingSec !== null
      ? Math.min(100, Math.max(0, ((totalPrepSec - remainingSec) / totalPrepSec) * 100))
      : 0;

  const currentStepIdx = order ? STEP_ORDER.indexOf(order.status) : -1;

  return (
    <main className="max-w-3xl mx-auto px-3 sm:px-6 py-6 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[#3B1F0E] hover:text-orange-600 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.backToMenu}</span>
        </button>
        <h1 className="text-lg sm:text-xl font-extrabold text-[#3B1F0E]">
          {t.trackTitle}
        </h1>
      </div>

      {/* Order Code Search */}
      <form
        onSubmit={handleSearchSubmit}
        className="bg-white rounded-2xl border border-orange-200 p-3 flex gap-2 shadow-xs"
      >
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#8B6B56] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value)}
            placeholder={t.enterOrderCode}
            className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-[#FFFBF7] border border-orange-100 focus:border-orange-500 outline-none text-sm font-semibold uppercase"
          />
        </div>
        <button
          type="submit"
          className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-sm cursor-pointer"
        >
          {t.findOrder}
        </button>
      </form>

      {/* Recent Orders Pills */}
      {recentOrders.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[#6B4A35]">{t.recentOrders}:</span>
          {recentOrders.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => navigate(`/track/${encodeURIComponent(code)}`)}
              className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer transition ${
                order?.order_code === code
                  ? 'bg-[#3B1F0E] text-white border-[#3B1F0E]'
                  : 'bg-white text-[#3B1F0E] border-orange-200 hover:bg-orange-50'
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      )}

      {loading && (
        <div className="bg-white rounded-3xl p-8 text-center text-sm text-[#6B4A35] border border-orange-100">
          Loading live order status...
        </div>
      )}

      {error && !loading && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-700 font-semibold">
          {error}
        </div>
      )}

      {order && !loading && (
        <div className="space-y-4">
          {/* Top Status & Countdown Card */}
          <section className="bg-white rounded-3xl border border-orange-200 shadow-sm overflow-hidden">
            <div className="bg-gradient-to-r from-[#3B1F0E] to-[#EA580C] text-white p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs text-orange-200 font-semibold uppercase tracking-wider">
                  Order Code
                </div>
                <div className="text-2xl font-extrabold tracking-tight">
                  {order.order_code}
                </div>
              </div>
              <div className="flex flex-col items-end">
                <span className="px-3.5 py-1 rounded-full bg-white text-[#3B1F0E] font-extrabold text-xs uppercase shadow-xs">
                  {t.statuses[order.status] || order.status}
                </span>
                <span className="text-[11px] text-orange-100 mt-1">
                  {order.customer_name} • {order.customer_mobile}
                </span>
              </div>
            </div>

            {/* Rejected Banner */}
            {order.status === 'rejected' ? (
              <div className="p-5 bg-red-50 border-b border-red-100 flex items-start gap-3">
                <XCircle className="w-6 h-6 text-red-600 shrink-0" />
                <div>
                  <div className="font-extrabold text-red-800">{t.rejectedMsg}</div>
                  {order.rejection_reason && (
                    <p className="text-sm text-red-700 mt-0.5">{order.rejection_reason}</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-5 space-y-5">
                {/* Live Preparation Countdown */}
                {order.status === 'ready' ? (
                  <div className="rounded-2xl bg-green-50 border border-green-200 p-4 flex items-center gap-3 text-green-900">
                    <PackageCheck className="w-8 h-8 text-green-600 shrink-0" />
                    <div>
                      <div className="font-extrabold text-base">{t.readyNow}</div>
                      <div className="text-xs text-green-700 flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>{config?.pickupAddress || t.pickupLocation}</span>
                      </div>
                    </div>
                  </div>
                ) : order.status === 'completed' ? (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-center gap-3 text-emerald-900">
                    <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0" />
                    <div className="font-bold text-sm">{t.completedMsg}</div>
                  </div>
                ) : remainingSec !== null && (order.status === 'accepted' || order.status === 'preparing') ? (
                  <div className="rounded-2xl bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-200 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-orange-800">
                        <Timer className="w-4 h-4 text-orange-600 animate-pulse" />
                        <span>{t.countdownTitle}</span>
                      </div>
                      <span className="text-xs font-semibold text-[#6B4A35]">
                        {order.prep_time_minutes} min
                      </span>
                    </div>

                    <div className="mt-2 flex items-baseline justify-between">
                      <div className="text-4xl font-extrabold tabular-nums text-[#3B1F0E]">
                        {formattedCountdown}
                      </div>
                      <div className="text-xs text-[#6B4A35]">
                        {remainingSec === 0
                          ? lang === 'hi'
                            ? 'लगभग तैयार!'
                            : 'Almost ready!'
                          : `${t.readyAtLabel}: ${new Date(targetReadyMs).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`}
                      </div>
                    </div>

                    <div className="mt-3 h-2 w-full rounded-full bg-orange-200/70 overflow-hidden">
                      <div
                        className="h-full bg-orange-600 transition-all duration-1000"
                        style={{ width: `${countdownProgress}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex items-center gap-3 text-amber-900 text-xs sm:text-sm font-semibold">
                    <Clock className="w-5 h-5 text-amber-600 shrink-0" />
                    <span>{t.awaitingPrepTime}</span>
                  </div>
                )}

                {/* Status Stepper */}
                <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                  {STEP_ORDER.map((step, idx) => {
                    const done = currentStepIdx >= idx;
                    const isCurrent = currentStepIdx === idx;
                    return (
                      <div key={step} className="flex flex-col items-center text-center">
                        <div
                          className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-xs font-bold border-2 transition ${
                            done
                              ? 'bg-orange-600 border-orange-600 text-white'
                              : 'bg-white border-orange-200 text-[#9C7A63]'
                          } ${isCurrent ? 'ring-4 ring-orange-200' : ''}`}
                        >
                          {step === 'preparing' ? (
                            <ChefHat className="w-4 h-4" />
                          ) : (
                            idx + 1
                          )}
                        </div>
                        <span
                          className={`mt-1.5 text-[10px] sm:text-xs font-bold leading-tight ${
                            done ? 'text-[#3B1F0E]' : 'text-[#9C7A63]'
                          }`}
                        >
                          {t.statuses[step]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Payment & Pickup Breakdown */}
          <section className="bg-white rounded-3xl border border-orange-100 p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-extrabold text-[#3B1F0E]">
                <CreditCard className="w-4 h-4 text-orange-600" />
                <span>Payment Details</span>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  order.payment_status === 'paid_full' || order.payment_status === 'paid_partial'
                    ? 'bg-green-100 text-green-800'
                    : order.payment_status === 'failed'
                    ? 'bg-red-100 text-red-700'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {t.paymentStatuses[order.payment_status] || order.payment_status}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center bg-[#FFFBF7] rounded-2xl p-3 border border-orange-100">
              <div>
                <div className="text-[11px] text-[#6B4A35]">Total</div>
                <div className="font-extrabold text-sm text-[#3B1F0E]">
                  {formatINR(order.total_paise)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#6B4A35]">50% Advance</div>
                <div className="font-extrabold text-sm text-orange-600">
                  {formatINR(order.advance_paise)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#6B4A35]">At Pickup</div>
                <div className="font-extrabold text-sm text-[#3B1F0E]">
                  {order.payment_status === 'paid_full'
                    ? '₹0'
                    : order.payment_status === 'paid_partial'
                    ? formatINR(order.remaining_paise)
                    : formatINR(order.total_paise)}
                </div>
              </div>
            </div>

            {(order.payment_status === 'failed' ||
              (order.payment_method === 'razorpay' && order.payment_status === 'pending')) &&
              order.status !== 'rejected' &&
              config?.razorpayEnabled && (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={handleRetryPayment}
                  className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-sm cursor-pointer"
                >
                  {retrying ? t.processing : `${t.retryPayment} (${formatINR(order.advance_paise)})`}
                </button>
              )}

            <a
              href={buildWhatsAppOrderUrl({
                order,
                whatsappNumber: config?.whatsappNumber,
                pickupAddress: config?.pickupAddress || t.pickupLocation,
                lang,
              })}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{t.openWhatsappSummary}</span>
            </a>
          </section>

          {/* Items & Instructions */}
          <section className="bg-white rounded-3xl border border-orange-100 p-5 space-y-3 shadow-xs">
            <h3 className="text-sm font-extrabold text-[#3B1F0E]">Ordered Items</h3>
            <div className="divide-y divide-orange-50">
              {order.items.map((item) => (
                <div key={item.id} className="py-2 flex justify-between text-sm">
                  <span className="text-[#2A1508]">
                    {lang === 'hi' ? item.name_hi : item.name_en} ×{' '}
                    <span className="font-bold">{item.quantity}</span>
                  </span>
                  <span className="font-bold text-[#3B1F0E]">
                    {formatINR(item.line_total_paise)}
                  </span>
                </div>
              ))}
            </div>
            {(order.allergy_notes || order.special_instructions) && (
              <div className="bg-orange-50 rounded-xl p-3 text-xs text-[#3B1F0E] space-y-1">
                {order.allergy_notes && (
                  <div>
                    <span className="font-bold">Allergies:</span> {order.allergy_notes}
                  </div>
                )}
                {order.special_instructions && (
                  <div>
                    <span className="font-bold">Instructions:</span>{' '}
                    {order.special_instructions}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
