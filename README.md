# Kaanhafoods — Full-Stack Restaurant Ordering Platform

A complete, production-ready restaurant ordering web application for **Kaanhafoods** (*Patepur near Sainik Dhaba, India*), featuring a mobile-first bilingual (English & Hindi) customer ordering experience, QR code menu ordering, direct WhatsApp ordering (`8267935897`), Razorpay 50% advance online payments with webhook verification, live Socket.IO order tracking with a preparation countdown timer, and a real-time Restaurant Admin Dashboard.

---

## Features Implemented

### Customer Website (No Login Required)
- **Mobile-first responsive design** in an appetizing **Orange (`#EA580C`), White (`#FFFBF7`), and Dark Brown (`#3B1F0E`)** theme.
- **Bilingual (English & Hindi)** UI switcher + bilingual item names and descriptions.
- **QR Code Menu Ordering**: Opening `/?source=qr&table=Table-1` (or Counter/Takeaway) tags orders with the scanned QR source/table. Includes an in-app QR viewer & PNG download.
- **6 Food Categories**: `Burgers`, `Pizza`, `Pasta`, `Chinese`, `Patties`, `Sandwiches`.
- **Automatic Price Safety**: Menu items without a confirmed price (`price_confirmed = 0` or no price) are strictly hidden from customers and rejected if submitted to the order API.
- **Cart & Checkout**: Quantity controls, automatic INR (`₹`) total, 50% advance / 50% pickup split, customer name & 10-digit Indian mobile validation, allergy quick-chips, and special instructions.
- **Direct WhatsApp Order**: Saves the order in the database for live tracking and opens `wa.me/918267935897` with a pre-formatted bilingual summary.
- **Live Order Tracking (`/track/:orderCode`)**: Real-time Socket.IO status updates (`Received` → `Accepted` → `Preparing` → `Ready` → `Completed` / `Rejected`) + live `MM:SS` preparation countdown timer.

### Restaurant Admin Dashboard (`/admin`)
- **Secure Admin Login** backed by `bcryptjs` password hashing, `HttpOnly` JWT cookies, and rate limiting.
- **Live Incoming Orders via Socket.IO** with optional audio notification chime.
- **Accept / Reject / Update Status** (`Received`, `Accepted`, `Preparing`, `Ready`, `Completed`, `Rejected`) and set custom preparation times (minutes) that drive the customer's live countdown timer.
- **Payment Status & Pickup Settlement**: View 50% advance payments, payment failures, WhatsApp orders, and mark the remaining 50% collected at takeaway pickup.
- **Daily Sales & Order Statistics**: Date-filtered gross sales, advance collected online, pending pickup balance, and category breakdown.
- **Menu & Price Manager**: Create, edit, delete items, toggle availability, and confirm/unconfirm prices.
- **QR Code Generator**: Generate & print/download table or counter QR posters.

---

## Tech Stack
- **Backend**: Node.js (v24+), Express, Socket.IO, Zod, Helmet, JWT (`jsonwebtoken`), `bcryptjs`, Razorpay Node SDK.
- **Database**: SQLite via Node.js built-in `node:sqlite` (WAL mode, foreign keys enabled, integer paise currency arithmetic).
- **Frontend**: React 19, Vite 6, Tailwind CSS v4, Lucide Icons, `socket.io-client`.

---

## Local Setup Instructions

1. **Install dependencies**:
   ```bash
   npm install
   ```
   *(On Windows PowerShell if `npm.ps1` is blocked by execution policy, use `npm.cmd install`.)*

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and update the values:
   ```bash
   cp .env.example .env
   ```
   Key variables:
   - `PORT=5000`
   - `NODE_ENV=development`
   - `ADMIN_USERNAME=admin`
   - `ADMIN_PASSWORD=your-strong-admin-password`
   - `JWT_SECRET=your-long-random-jwt-secret`
   - `RAZORPAY_KEY_ID=rzp_test_...`
   - `RAZORPAY_KEY_SECRET=...`
   - `RAZORPAY_WEBHOOK_SECRET=...`
   - `WHATSAPP_NUMBER=918267935897`
   - `PICKUP_ADDRESS=Patepur near Sainik Dhaba, India`

3. **Seed the database** *(optional — server also auto-seeds on first boot if empty)*:
   ```bash
   npm run seed
   ```

4. **Run in development mode** (Express API + Vite HMR):
   ```bash
   npm run dev
   ```
   - Customer website: `http://localhost:5173`
   - Admin dashboard: `http://localhost:5173/admin`
   - Backend API: `http://localhost:5000`

5. **Run automated integration tests**:
   ```bash
   npm test
   ```

---

## Production Build & Deployment Instructions

1. **Build the frontend bundle**:
   ```bash
   npm run build
   ```
   This outputs `client/dist/`, which Express automatically serves in production on a single port.

2. **Configure production `.env`**:
   - Set `NODE_ENV=production`
   - Set `CLIENT_URL=https://your-domain.com`
   - Set a strong `ADMIN_PASSWORD` and `JWT_SECRET` (32+ random characters)
   - Add **live** Razorpay keys: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`
   - Ensure `DB_PATH` points to a persistent volume (e.g., `/var/data/kaanhafoods.sqlite`)

3. **Start the production server**:
   ```bash
   npm start
   ```
   *(Recommended: run behind Nginx/Caddy with HTTPS/TLS termination and WebSocket upgrade headers for `/socket.io`, or deploy to Render / Railway / Fly.io / VPS with PM2.)*

4. **Configure Razorpay Webhook (Production)**:
   In your Razorpay Dashboard → **Settings → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://your-domain.com/api/payments/razorpay/webhook`
   - **Secret**: Same value as `RAZORPAY_WEBHOOK_SECRET` in `.env`
   - **Active Events**: `payment.captured`, `order.paid`, `payment.failed`

---

## Security Notes
- `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` are never sent to the frontend.
- All order totals and 50% advance amounts are computed strictly on the server from verified database prices (`price_confirmed = 1`).
- Payment signatures (`razorpay_signature`) and webhook signatures (`X-Razorpay-Signature`) are verified using HMAC-SHA256 with constant-time comparison (`crypto.timingSafeEqual`).
