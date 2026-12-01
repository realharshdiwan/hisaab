# Hisaab

**Mobile-first, offline-capable bill splitter & UPI ledger** built for Indian flats, trips, friend circles, and group outings.

## Key Features

- **Integer-Paise Arithmetic**: Stores and splits all money in integer paise (`₹100.50` = `10050`), distributing remainders deterministically so net balances always sum to `0`.
- **Flexible Splits**: Quick Split (`Equal`, `Exact ₹`, or `Shares` weights), decoupled `Paid by` vs consumers, and itemized grocery/delivery bills with proportional or equal tax/delivery allocation.
- **Greedy Debt Simplification**: Computes net positions across the room and outputs the minimum set of UPI transfers (`simplifyDebts`).
- **4-Digit Seat PIN Security**: Each member claims their seat with a 4-digit PIN (hashed server-side with `scrypt` + per-seat session tokens), preventing accidental edits or settling on someone else's behalf.
- **Two-Step UPI Settlement & App Redirects**: Opens GPay, PhonePe, Paytm, BHIM, generic `upi://pay`, or scannable UPI QR codes, marks transfers pending when paid, and clears balances only once the receiver confirms receipt (with WhatsApp nudges and summaries).
- **Real-Time & Offline-Ready**: Live WebSocket sync across room links (`/?room=...`), `localStorage` fallback when offline, installable PWA (`vite-plugin-pwa`), and on-device compressed profile photo uploads.

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, `qrcode`, `vite-plugin-pwa`
- **Backend**: Express, Node.js, WebSockets (`ws`), JSON atomic file store (`.data/hisaab-store.json`)

## Getting Started

**Prerequisites:** Node.js 20+ (or Bun)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server (Express + Vite + WebSocket):
   ```bash
   npm run dev
   ```
3. Open `http://localhost:3000`.

### Scripts

- `npm run dev` — Run full-stack dev server on `http://localhost:3000`
- `npm test` — Run unit tests (`tsx --test src/lib/ledger.test.ts`)
- `npm run lint` — TypeScript check (`tsc --noEmit`)
- `npm run build` — Build production client bundle into `dist/`
- `npm start` — Serve production build with `NODE_ENV=production`
