import React, { useCallback, useEffect, useState } from 'react';
import { api, createSocketConnection } from './api.js';
import { TRANSLATIONS } from './i18n.js';
import Header from './components/Header.jsx';
import MenuView from './components/MenuView.jsx';
import CartCheckoutDrawer from './components/CartCheckoutDrawer.jsx';
import OrderTrackingView from './components/OrderTrackingView.jsx';
import AdminDashboard from './components/AdminDashboard.jsx';
import QrShareModal from './components/QrShareModal.jsx';

function readQrContext() {
  const params = new URLSearchParams(window.location.search);
  const source = params.get('source');
  const table = params.get('table') || '';
  return {
    isQr: source === 'qr' || Boolean(table),
    table,
  };
}

export default function App() {
  const [lang, setLang] = useState(() => localStorage.getItem('kf_lang') || 'en');
  const [route, setRoute] = useState(() => window.location.pathname || '/');
  const [config, setConfig] = useState(null);
  const [menuItems, setMenuItems] = useState([]);
  const [categories, setCategories] = useState([
    'Burgers',
    'Pizza',
    'Pasta',
    'Chinese',
    'Patties',
    'Sandwiches',
  ]);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [cart, setCart] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('kf_cart') || '[]');
    } catch {
      return [];
    }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [recentOrders, setRecentOrders] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('kf_recent_orders') || '[]');
    } catch {
      return [];
    }
  });
  const [qrContext] = useState(readQrContext);

  const t = TRANSLATIONS[lang] || TRANSLATIONS.en;

  useEffect(() => {
    localStorage.setItem('kf_lang', lang);
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('kf_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    const onPopState = () => setRoute(window.location.pathname || '/');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path) => {
    if (path !== window.location.pathname) {
      window.history.pushState({}, '', path);
      setRoute(path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const fetchMenu = useCallback(async () => {
    try {
      const res = await api.getMenu();
      setMenuItems(res.items);
      if (res.categories?.length) setCategories(res.categories);
    } finally {
      setLoadingMenu(false);
    }
  }, []);

  useEffect(() => {
    api.getConfig().then(setConfig).catch(() => {});
    fetchMenu().catch(() => {});

    // Live menu refresh if admin updates prices or availability
    const socket = createSocketConnection();
    socket.on('menu:updated', () => {
      fetchMenu().catch(() => {});
    });
    return () => socket.disconnect();
  }, [fetchMenu]);

  function handleAddToCart(item) {
    setCart((prev) => {
      const existing = prev.find((c) => c.menu_item_id === item.id);
      if (existing) {
        return prev.map((c) =>
          c.menu_item_id === item.id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [
        ...prev,
        {
          menu_item_id: item.id,
          name_en: item.name_en,
          name_hi: item.name_hi,
          price_paise: item.price_paise,
          quantity: 1,
        },
      ];
    });
  }

  function handleUpdateQty(menuItemId, nextQty) {
    setCart((prev) => {
      if (nextQty <= 0) {
        return prev.filter((c) => c.menu_item_id !== menuItemId);
      }
      return prev.map((c) =>
        c.menu_item_id === menuItemId ? { ...c, quantity: nextQty } : c
      );
    });
  }

  function handleOrderCreated(order) {
    if (!order?.order_code) return;
    setRecentOrders((prev) => {
      const next = [
        order.order_code,
        ...prev.filter((c) => c !== order.order_code),
      ].slice(0, 6);
      localStorage.setItem('kf_recent_orders', JSON.stringify(next));
      return next;
    });
    navigate(`/track/${encodeURIComponent(order.order_code)}`);
  }

  const isAdminRoute = route.startsWith('/admin');
  const isTrackRoute = route.startsWith('/track');
  const trackOrderCode = isTrackRoute
    ? decodeURIComponent(route.replace(/^\/track\/?/, '').split('/')[0] || '')
    : '';

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFBF7]">
      <Header
        lang={lang}
        setLang={setLang}
        t={t}
        route={route}
        navigate={navigate}
        onOpenQrModal={() => setQrModalOpen(true)}
        recentOrderCount={recentOrders.length}
      />

      <div className="flex-1">
        {isAdminRoute ? (
          <AdminDashboard onMenuUpdated={fetchMenu} />
        ) : isTrackRoute ? (
          <OrderTrackingView
            lang={lang}
            t={t}
            orderCodeParam={trackOrderCode}
            navigate={navigate}
            recentOrders={recentOrders}
            config={config}
          />
        ) : (
          <MenuView
            lang={lang}
            t={t}
            menuItems={menuItems}
            categories={categories}
            loading={loadingMenu}
            cart={cart}
            onAddToCart={handleAddToCart}
            onUpdateQty={handleUpdateQty}
            onOpenCart={() => setCartOpen(true)}
            qrContext={qrContext}
            onOpenQrModal={() => setQrModalOpen(true)}
            config={config}
          />
        )}
      </div>

      <CartCheckoutDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        lang={lang}
        t={t}
        cart={cart}
        onUpdateQty={handleUpdateQty}
        onClearCart={() => setCart([])}
        qrContext={qrContext}
        config={config}
        onOrderCreated={handleOrderCreated}
      />

      <QrShareModal
        open={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        t={t}
        initialTable={qrContext.table || 'Takeaway'}
      />
    </div>
  );
}
