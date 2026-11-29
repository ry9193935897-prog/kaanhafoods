import React, { useMemo, useState } from 'react';
import {
  Search,
  ShoppingBag,
  Plus,
  Minus,
  Sparkles,
  QrCode,
  PhoneCall,
  MapPin,
} from 'lucide-react';
import { formatINR } from '../i18n.js';

const CATEGORY_ICONS = {
  All: '🍽️',
  Burgers: '🍔',
  Pizza: '🍕',
  Pasta: '🍝',
  Chinese: '🍜',
  Patties: '🥟',
  Sandwiches: '🥪',
};

export default function MenuView({
  lang,
  t,
  menuItems,
  categories,
  loading,
  cart,
  onAddToCart,
  onUpdateQty,
  onOpenCart,
  qrContext,
  onOpenQrModal,
  config,
}) {
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [search, setSearch] = useState('');

  const cartQtyMap = useMemo(() => {
    const map = new Map();
    for (const item of cart) {
      map.set(item.menu_item_id, item.quantity);
    }
    return map;
  }, [cart]);

  const totalItems = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const totalPaise = useMemo(
    () => cart.reduce((sum, item) => sum + item.price_paise * item.quantity, 0),
    [cart]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategory !== 'All' && item.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_hi.toLowerCase().includes(q) ||
        item.description_en.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [menuItems, selectedCategory, search]);

  const allTabs = ['All', ...categories];

  return (
    <main className="max-w-6xl mx-auto px-3 sm:px-6 pb-28 pt-4">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#3B1F0E] via-[#4D2913] to-[#EA580C] text-white p-5 sm:p-8 shadow-lg">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="max-w-xl">
            <div className="flex flex-wrap items-center gap-2 mb-2.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-500/25 border border-orange-300/30 text-orange-100 text-xs font-semibold">
                <Sparkles className="w-3.5 h-3.5 text-orange-300" />
                {t.noLoginBadge}
              </span>
              {qrContext.isQr && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-[#3B1F0E] text-xs font-extrabold shadow-xs">
                  <QrCode className="w-3.5 h-3.5 text-orange-600" />
                  {t.qrModeBadge}
                  {qrContext.table ? ` • ${qrContext.table}` : ''}
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              {t.brandName}
            </h1>
            <p className="text-sm sm:text-base text-orange-100/90 mt-1.5">
              {t.tagline}
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-4 text-xs sm:text-sm text-orange-100">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-orange-300 shrink-0" />
                {config?.pickupAddress || 'Patepur near Sainik Dhaba, India'}
              </span>
              <a
                href={`https://wa.me/${config?.whatsappNumber || '918267935897'}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-orange-200 hover:text-white underline underline-offset-2"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                WhatsApp: 8267935897
              </a>
            </div>
          </div>

          <div className="flex sm:flex-col items-center sm:items-end gap-2">
            <button
              type="button"
              onClick={onOpenQrModal}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs sm:text-sm font-semibold text-white backdrop-blur-xs transition cursor-pointer"
            >
              <QrCode className="w-4 h-4 text-orange-200" />
              <span>{t.qrMenu}</span>
            </button>
            <div className="text-[11px] sm:text-xs text-orange-100/80 text-right">
              50% Advance Online • 50% at Pickup
            </div>
          </div>
        </div>
      </section>

      {/* Search + Sticky Category Tabs */}
      <div className="sticky top-[61px] z-30 bg-[#FFFBF7]/95 backdrop-blur-md pt-3 pb-2 -mx-3 px-3 sm:mx-0 sm:px-0 border-b border-orange-100/80">
        <div className="relative mb-2.5">
          <Search className="w-4 h-4 text-[#6B4A35] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-white border border-orange-200/80 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 outline-none text-sm text-[#2A1508] placeholder:text-[#9C7A63] shadow-2xs"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {allTabs.map((cat) => {
            const active = selectedCategory === cat;
            const label = cat === 'All' ? t.allCategories : t.categories[cat] || cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs sm:text-sm font-bold transition cursor-pointer border ${
                  active
                    ? 'bg-orange-600 text-white border-orange-600 shadow-sm'
                    : 'bg-white text-[#3B1F0E] border-orange-200/80 hover:border-orange-400 hover:bg-orange-50'
                }`}
              >
                <span>{CATEGORY_ICONS[cat] || '🍽️'}</span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Menu Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-5">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-36 rounded-2xl bg-white border border-orange-100 animate-pulse p-4"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="mt-10 text-center py-12 bg-white rounded-3xl border border-orange-100">
          <div className="text-4xl mb-2">🍽️</div>
          <p className="text-sm font-semibold text-[#3B1F0E]">
            {lang === 'hi'
              ? 'इस श्रेणी में कोई आइटम नहीं मिला।'
              : 'No matching menu items found.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4 mt-4">
          {filteredItems.map((item) => {
            const qty = cartQtyMap.get(item.id) || 0;
            const title = lang === 'hi' ? item.name_hi : item.name_en;
            const subtitle = lang === 'hi' ? item.name_en : item.name_hi;
            const desc = lang === 'hi' ? item.description_hi : item.description_en;

            return (
              <article
                key={item.id}
                className="bg-white rounded-2xl border border-orange-100 hover:border-orange-300 shadow-xs hover:shadow-md transition-all p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span
                        className={`inline-flex items-center justify-center w-4 h-4 rounded-xs border ${
                          item.is_veg
                            ? 'border-green-700'
                            : 'border-red-700'
                        }`}
                        title={item.is_veg ? t.veg : 'Non-Veg'}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            item.is_veg ? 'bg-green-700' : 'bg-red-700'
                          }`}
                        />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-orange-700 bg-orange-50 px-2 py-0.5 rounded-full">
                        {t.categories[item.category] || item.category}
                      </span>
                      {item.is_popular && (
                        <span className="text-[10px] font-bold text-[#3B1F0E] bg-amber-100 px-2 py-0.5 rounded-full">
                          ★ {t.popular}
                        </span>
                      )}
                    </div>

                    <h3 className="font-bold text-base text-[#2A1508] leading-snug">
                      {title}
                    </h3>
                    <p className="text-[11px] text-[#8B6B56] font-medium truncate">
                      {subtitle}
                    </p>
                    {desc && (
                      <p className="text-xs text-[#6B4A35] mt-1.5 line-clamp-2">
                        {desc}
                      </p>
                    )}
                  </div>

                  <div className="w-16 h-16 shrink-0 rounded-2xl bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-100 flex items-center justify-center text-3xl select-none">
                    {item.image_emoji || '🍽️'}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-orange-50">
                  <div>
                    <div className="text-lg font-extrabold text-[#3B1F0E]">
                      {formatINR(item.price_paise)}
                    </div>
                  </div>

                  {qty === 0 ? (
                    <button
                      type="button"
                      onClick={() => onAddToCart(item)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 active:scale-95 text-white text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{t.add}</span>
                    </button>
                  ) : (
                    <div className="inline-flex items-center rounded-xl bg-[#3B1F0E] text-white p-1 gap-2 shadow-xs">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.id, qty - 1)}
                        className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="text-sm font-extrabold min-w-[20px] text-center">
                        {qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.id, qty + 1)}
                        className="w-7 h-7 rounded-lg bg-orange-500 hover:bg-orange-600 flex items-center justify-center cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Floating Mobile & Desktop Cart Bar */}
      {totalItems > 0 && (
        <div className="fixed bottom-4 left-0 right-0 z-40 px-3 sm:px-6 pointer-events-none">
          <div className="max-w-xl mx-auto pointer-events-auto">
            <button
              type="button"
              onClick={onOpenCart}
              className="w-full flex items-center justify-between px-5 py-3.5 rounded-2xl bg-gradient-to-r from-[#3B1F0E] to-[#EA580C] text-white shadow-2xl border border-orange-300/30 hover:brightness-105 active:scale-[0.99] transition cursor-pointer"
            >
              <div className="flex items-center gap-3 text-left">
                <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
                  <ShoppingBag className="w-5 h-5 text-orange-200" />
                </div>
                <div>
                  <div className="text-xs text-orange-100 font-medium">
                    {totalItems} {totalItems === 1 ? t.item : t.items} • {t.advancePayLabel}:{' '}
                    {formatINR(Math.round(totalPaise / 2))}
                  </div>
                  <div className="text-base font-extrabold">
                    {formatINR(totalPaise)}
                  </div>
                </div>
              </div>

              <span className="px-4 py-2 rounded-xl bg-white text-[#3B1F0E] font-extrabold text-xs sm:text-sm shadow-sm">
                {t.viewCart} →
              </span>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
