import React from 'react';
import { MapPin, QrCode, Clock, ShieldCheck, Globe } from 'lucide-react';

export default function Header({
  lang,
  setLang,
  t,
  route,
  navigate,
  onOpenQrModal,
  recentOrderCount,
}) {
  return (
    <header className="sticky top-0 z-40 bg-[#3B1F0E] text-white shadow-md border-b border-orange-500/30 no-print">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2 overflow-hidden">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-2 sm:gap-2.5 text-left group cursor-pointer min-w-0 flex-1"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center text-lg sm:text-xl shadow-inner ring-2 ring-orange-300/30 group-hover:scale-105 transition-transform">
            🍔
          </div>
          <div className="min-w-0">
            <div className="font-extrabold text-base sm:text-xl tracking-tight leading-none text-white truncate">
              Kaanhafoods
            </div>
            <div className="text-[11px] sm:text-xs text-orange-200/90 flex items-center gap-1 mt-0.5 min-w-0">
              <MapPin className="w-3 h-3 shrink-0 text-orange-400" />
              <span className="truncate">
                {t.pickupLocation}
              </span>
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Language Switcher */}
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-orange-100 border border-white/15 transition cursor-pointer shrink-0"
            title="Switch Language / भाषा बदलें"
          >
            <Globe className="w-3.5 h-3.5 text-orange-300" />
            <span>{lang === 'en' ? 'हिं' : 'EN'}</span>
          </button>

          {/* QR Menu Button */}
          <button
            type="button"
            onClick={onOpenQrModal}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white border border-white/15 transition cursor-pointer shrink-0"
          >
            <QrCode className="w-3.5 h-3.5 text-orange-300" />
            <span>{t.qrMenu}</span>
          </button>

          {/* Track Order Button */}
          <button
            type="button"
            onClick={() => navigate('/track')}
            className={`relative flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer shrink-0 ${
              route.startsWith('/track')
                ? 'bg-orange-500 text-white shadow'
                : 'bg-orange-600/90 hover:bg-orange-500 text-white'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.trackOrder}</span>
            {recentOrderCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-white text-[#3B1F0E] text-[10px] font-bold">
                {recentOrderCount}
              </span>
            )}
          </button>

          {/* Admin Button */}
          <button
            type="button"
            onClick={() => navigate('/admin')}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer shrink-0 ${
              route.startsWith('/admin')
                ? 'bg-white text-[#3B1F0E]'
                : 'bg-white/10 hover:bg-white/20 text-orange-100 border border-white/15'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{t.adminPanel}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
