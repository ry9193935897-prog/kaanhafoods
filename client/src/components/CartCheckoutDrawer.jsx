import React, { useMemo, useState } from 'react';
import {
  X,
  Plus,
  Minus,
  Trash2,
  CreditCard,
  MessageCircle,
  AlertTriangle,
  MapPin,
  CheckCircle2,
} from 'lucide-react';
import { api, openRazorpayCheckout } from '../api.js';
import { buildWhatsAppOrderUrl, formatINR } from '../i18n.js';

export default function CartCheckoutDrawer({
  open,
  onClose,
  lang,
  t,
  cart,
  onUpdateQty,
  onClearCart,
  qrContext,
  config,
  onOrderCreated,
}) {
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [allergyNotes, setAllergyNotes] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [submitting, setSubmitting] = useState(null); // 'razorpay' | 'whatsapp' | null
  const [errorMsg, setErrorMsg] = useState('');

  const totalPaise = useMemo(
    () => cart.reduce((sum, item) => sum + item.price_paise * item.quantity, 0),
    [cart]
  );
  const advancePaise = Math.round(totalPaise / 2);
  const remainingPaise = totalPaise - advancePaise;

  if (!open) return null;

  function toggleAllergyChip(chip) {
    const parts = allergyNotes
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.includes(chip)) {
      setAllergyNotes(parts.filter((p) => p !== chip).join(', '));
    } else {
      setAllergyNotes([...parts, chip].join(', '));
    }
  }

  function validateForm() {
    if (cart.length === 0) {
      setErrorMsg(t.emptyCart);
      return null;
    }
    const cleanName = customerName.trim();
    if (cleanName.length < 2) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया अपना पूरा नाम दर्ज करें (कम से कम 2 अक्षर)।'
          : 'Please enter your name (at least 2 characters).'
      );
      return null;
    }
    let digits = customerMobile.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया सही 10-अंकीय मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit Indian mobile number.'
      );
      return null;
    }

    setErrorMsg('');
    return {
      customer_name: cleanName,
      customer_mobile: digits,
      allergy_notes: allergyNotes.trim(),
      special_instructions: specialInstructions.trim(),
      order_source: qrContext.isQr ? 'qr' : 'web',
      table_label: qrContext.table || '',
      language: lang,
      items: cart.map((item) => ({
        menu_item_id: item.menu_item_id,
        quantity: item.quantity,
      })),
    };
  }

  async function handleWhatsAppOrder() {
    const basePayload = validateForm();
    if (!basePayload) return;

    setSubmitting('whatsapp');
    try {
      const res = await api.createOrder({
        ...basePayload,
        payment_method: 'whatsapp',
      });
      const waUrl = buildWhatsAppOrderUrl({
        order: res.order,
        whatsappNumber: config?.whatsappNumber,
        pickupAddress: config?.pickupAddress || t.pickupLocation,
        lang,
      });
      window.open(waUrl, '_blank', 'noopener,noreferrer');
      onClearCart();
      onClose();
      onOrderCreated(res.order);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(null);
    }
  }

  async function handleRazorpayOrder() {
    const basePayload = validateForm();
    if (!basePayload) return;

    setSubmitting('razorpay');
    try {
      const res = await api.createOrder({
        ...basePayload,
        payment_method: 'razorpay',
      });
      const createdOrder = res.order;

      await openRazorpayCheckout({
        razorpayData: res.razorpay,
        order: createdOrder,
        restaurantName: config?.restaurantName,
        onSuccess: async (rzpResponse) => {
          try {
            const verified = await api.verifyRazorpayPayment({
              order_code: createdOrder.order_code,
              razorpay_order_id: rzpResponse.razorpay_order_id,
              razorpay_payment_id: rzpResponse.razorpay_payment_id,
              razorpay_signature: rzpResponse.razorpay_signature,
            });
            onClearCart();
            onClose();
            onOrderCreated(verified.order);
          } catch (verifyErr) {
            setErrorMsg(verifyErr.message);
            onOrderCreated(createdOrder);
          }
        },
        onFailure: async (failErr) => {
          try {
            const failed = await api.reportRazorpayFailure({
              order_code: createdOrder.order_code,
              razorpay_order_id: res.razorpay?.razorpay_order_id,
              reason: failErr?.message || 'Payment not completed',
            });
            onClearCart();
            onClose();
            onOrderCreated(failed.order);
          } catch {
            onOrderCreated(createdOrder);
          }
        },
      });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-md bg-[#FFFBF7] h-full flex flex-col shadow-2xl border-l border-orange-200">
        {/* Drawer Header */}
        <div className="px-5 py-4 bg-[#3B1F0E] text-white flex items-center justify-between">
          <div>
            <h2 className="text-lg font-extrabold">{t.cartTitle}</h2>
            <p className="text-xs text-orange-200 flex items-center gap-1 mt-0.5">
              <MapPin className="w-3 h-3 text-orange-400" />
              <span>{config?.pickupAddress || t.pickupLocation}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
            aria-label="Close cart"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {cart.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-2xl border border-orange-100 p-6">
              <div className="text-4xl mb-2">🛒</div>
              <h3 className="font-bold text-[#3B1F0E]">{t.emptyCart}</h3>
              <p className="text-xs text-[#6B4A35] mt-1">{t.emptyCartSub}</p>
            </div>
          ) : (
            <>
              {/* Cart Items */}
              <div className="bg-white rounded-2xl border border-orange-100 divide-y divide-orange-50 shadow-2xs">
                {cart.map((item) => (
                  <div
                    key={item.menu_item_id}
                    className="p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm text-[#2A1508] truncate">
                        {lang === 'hi' ? item.name_hi : item.name_en}
                      </div>
                      <div className="text-xs text-[#6B4A35]">
                        {formatINR(item.price_paise)} × {item.quantity} ={' '}
                        <span className="font-bold text-[#3B1F0E]">
                          {formatINR(item.price_paise * item.quantity)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex items-center rounded-xl bg-orange-50 border border-orange-200 p-0.5">
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.menu_item_id, item.quantity - 1)}
                          className="w-7 h-7 rounded-lg hover:bg-orange-200/70 flex items-center justify-center text-[#3B1F0E] cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-6 text-center text-xs font-extrabold text-[#3B1F0E]">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.menu_item_id, item.quantity + 1)}
                          className="w-7 h-7 rounded-lg hover:bg-orange-200/70 flex items-center justify-center text-[#3B1F0E] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.menu_item_id, 0)}
                        className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg cursor-pointer"
                        title="Remove"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Price Summary */}
              <div className="bg-gradient-to-br from-orange-50 to-amber-50/70 rounded-2xl border border-orange-200 p-4 space-y-2">
                <div className="flex justify-between text-sm text-[#3B1F0E]">
                  <span className="font-semibold">{t.subtotal}</span>
                  <span className="font-extrabold text-base">{formatINR(totalPaise)}</span>
                </div>
                <div className="flex justify-between text-xs text-orange-800 pt-2 border-t border-orange-200/70">
                  <span className="font-semibold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-orange-600" />
                    {t.advancePayLabel}
                  </span>
                  <span className="font-extrabold">{formatINR(advancePaise)}</span>
                </div>
                <div className="flex justify-between text-xs text-[#6B4A35]">
                  <span>{t.pickupPayLabel}</span>
                  <span className="font-bold">{formatINR(remainingPaise)}</span>
                </div>
              </div>

              {/* Customer Details Form */}
              <div className="bg-white rounded-2xl border border-orange-100 p-4 space-y-3.5 shadow-2xs">
                <h3 className="text-sm font-extrabold text-[#3B1F0E]">
                  {t.customerDetails}
                </h3>

                <div>
                  <label className="block text-xs font-semibold text-[#3B1F0E] mb-1">
                    {t.nameLabel}
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder={t.namePlaceholder}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-orange-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-100 outline-none text-sm"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#3B1F0E] mb-1">
                    {t.mobileLabel}
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-3 rounded-l-xl border border-r-0 border-orange-200 bg-orange-50 text-xs font-bold text-[#3B1F0E]">
                      +91
                    </span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={13}
                      value={customerMobile}
                      onChange={(e) => setCustomerMobile(e.target.value)}
                      placeholder={t.mobilePlaceholder}
                      className="w-full px-3.5 py-2.5 rounded-r-xl border border-orange-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-100 outline-none text-sm"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#3B1F0E] mb-1.5">
                    {t.allergyLabel}
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {t.allergyChips.map((chip) => {
                      const active = allergyNotes.includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => toggleAllergyChip(chip)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                            active
                              ? 'bg-orange-600 text-white border-orange-600'
                              : 'bg-orange-50 text-[#3B1F0E] border-orange-200 hover:bg-orange-100'
                          }`}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={allergyNotes}
                    onChange={(e) => setAllergyNotes(e.target.value)}
                    placeholder={t.allergyPlaceholder}
                    className="w-full px-3.5 py-2 rounded-xl border border-orange-200 focus:border-orange-500 outline-none text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#3B1F0E] mb-1">
                    {t.instructionsLabel}
                  </label>
                  <textarea
                    rows={2}
                    value={specialInstructions}
                    onChange={(e) => setSpecialInstructions(e.target.value)}
                    placeholder={t.instructionsPlaceholder}
                    className="w-full px-3.5 py-2 rounded-xl border border-orange-200 focus:border-orange-500 outline-none text-xs resize-none"
                  />
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Checkout Actions */}
        {cart.length > 0 && (
          <div className="p-4 bg-white border-t border-orange-100 space-y-2.5">
            {config?.razorpayEnabled ? (
              <p className="text-[11px] text-[#6B4A35] text-center">{t.razorpayNote}</p>
            ) : (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 text-center">
                {t.razorpayUnavailable}
              </p>
            )}

            <button
              type="button"
              disabled={submitting !== null || !config?.razorpayEnabled}
              onClick={handleRazorpayOrder}
              className="w-full py-3 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
              <span>
                {submitting === 'razorpay'
                  ? t.processing
                  : `${t.payAdvanceBtn} (${formatINR(advancePaise)})`}
              </span>
            </button>

            <button
              type="button"
              disabled={submitting !== null}
              onClick={handleWhatsAppOrder}
              className="w-full py-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              <span>
                {submitting === 'whatsapp' ? t.processing : t.whatsappOrderBtn}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
