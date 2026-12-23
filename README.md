# YakaFast

Mobile-first Next.js (App Router, TypeScript, Tailwind CSS) Progressive Web App for buying prepaid UEDCL / Yaka electricity tokens in Uganda via Mobile Money (MTN MoMo & Airtel Money).

## Features

- **Buy Yaka**: Meter details right at the top with saved meter chips (`localStorage`), nickname saver, `11/11` digit counter, quick presets (`5k`, `10k`, `20k`, `50k`), fee/kWh breakdown, and automatic MTN/Airtel detection.
- **0 MB Mode**: Cache-first Service Worker (`public/sw.js`), Firestore IndexedDB offline persistence, and automatic pre-filled native SMS fallback (`YAKA <meter> <amount> [payerPhone]`) plus quick `*165#` / `*185#` USSD links when offline.
- **Token Vault**: Real-time Firestore list of 20-digit tokens with 1-tap copy, WhatsApp share, delete confirmation, and a compact `+ Save SMS Token` modal.
- **Estimator**: UGX-to-kWh calculator (~UGX 805/kWh) that pre-fills the Buy Yaka tab.
- **Server-Side API Routes**:
  - `POST /api/pay` — validates input & initiates Ssentezo `/deposit` USSD PIN prompt.
  - `POST /api/status` — polls Ssentezo `/get_status/{externalReference}` and issues a sandbox 20-digit token (`// TODO: Plug in live Yaka biller API here`).
  - `POST /api/webhook/ssentezo` — verifies `SSENTEZO_WEBHOOK_SECRET` (if set) and acknowledges HTTP 200.
  - `POST /api/sms-order` — parses `YAKA <meterNumber> <powerAmount> [optionalPayerPhone]` from SMS gateway webhooks.

## Setup

1. Copy `.env.example` to `.env.local` and fill in your Firebase and Ssentezo credentials.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run locally:
   ```bash
   npm run dev
   ```
4. Deploy on Vercel and add the same environment variables in Project Settings.
