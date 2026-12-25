# YakaFast

100% standalone, offline-ready Next.js (App Router, TypeScript, Tailwind CSS) Progressive Web App for buying prepaid UEDCL / Yaka electricity tokens in Uganda directly through MTN MoMo & Airtel Money—with zero third-party payment gateways and zero API keys required.

## Features

- **Up to 5 Saved Meters**: Horizontal scrollable meter chips (`Home · 4989`, `Shop · 3737`, etc.) stored in `localStorage` (`yakafast_meters`). Saving a new meter adds it to the front (keeping up to 5 unique meters) and tapping `×` removes only that meter.
- **Direct Carrier Checkout**: Enter an 11-digit meter number and UGX amount, tap **Buy Token**, and launch **Pay with MTN MoMo** or **Pay with Airtel Money** directly—with meter number auto-copied as backup and zero raw USSD codes shown in the UI.
- **1-Tap Smart SMS Paste & Offline Vault**: Tap **+ Paste Yaka SMS** to read the clipboard (or paste manually) and automatically extract the 20-digit token, meter number, UGX amount, and kWh units into both `localStorage` (`yakafast_saved_tokens`) and optional Cloud Firestore (via silent Firebase Anonymous Auth).
- **Auto-Detect Clipboard Token (`visibilitychange`)**: Returning to YakaFast with a new 20-digit Yaka token on the clipboard triggers a floating emerald toast with 1-tap **Save Now**.
- **Android PWA Share Target**: Share a Yaka SMS directly from Android Messages to YakaFast (`/?sms=...`) to extract and save the token automatically.
- **Clean Monetization Slots**: Ad-free checkout on `Buy Yaka`, with labeled Adsterra-ready **Sponsored** container slots on `Saved Tokens` and `Units`.

## Setup

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

Optional: copy `.env.example` to `.env.local` and add your Firebase public config to enable Cloud Firestore sync alongside offline `localStorage`.
