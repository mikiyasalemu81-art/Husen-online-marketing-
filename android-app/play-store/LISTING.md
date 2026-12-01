# Google Play listing — Husen Online Marketing

Files in this folder: `icon-512.png` (App icon) · `feature-graphic.png` (Feature graphic, 1024×500).
Upload `husen-online-marketing-1.0.aab` (from the `release/` folder at the repo's `android-app/`).

## App details

| Field | Value |
|---|---|
| App name (≤30) | Husen Online Marketing |
| Package name | `com.husenonlinemarketing.app` (permanent — cannot change after first upload) |
| Version | 1.0 (versionCode 1) |
| Category | Shopping |
| Contact phone | +251 92 324 5529 |
| Address | Adama City Center, Franco, Shop #30, Adama, Ethiopia |
| Website | https://www.husenonlinemarketing.com |
| Contact email | *(required — add the business email in Play Console)* |
| Privacy policy URL | `https://<admin-portal-domain>/privacy-policy`, served by the admin portal's Vercel project (`admin-portal/privacy-policy.html`). Open it in a private window before submitting. |

**Short description (≤80 chars)**

> Shop household, kitchen, health & beauty goods with fast delivery in Adama.

**Full description**

> Husen Online Marketing brings quality household goods, kitchenware, health and beauty products
> to your phone, with fast local delivery across Adama, Ethiopia.
>
> • Browse the full Husen catalog with photos, prices and descriptions
> • Shop in English, Amharic (አማርኛ) or Afaan Oromoo
> • Pay your way: Telebirr / CBE via Chapa, manual bank transfer, or cash on delivery
> • Add to cart and check out in a few taps
> • Always up to date — new products and prices appear instantly
> • Order support by phone (0923245529) or Telegram @husenonlinemarket
>
> Husen Online Marketing — Adama, Oromia, Ethiopia.

**Screenshots (required, at least 2 phone screenshots):** ready-made 1080×1920 PNGs are in
`screenshots/`. To regenerate them, run `node scripts/capture-play-screenshots.js` from `android-app/`.
It renders the live store in headless Chrome as a phone and injects the app's own
`husen-native-shell.js`, so the admin button and install prompts are hidden exactly as in the app.
Real phone screenshots also work (power + volume-down).

## Play Console questionnaires

| Section | Answer |
|---|---|
| App access | All functionality is available without special access (no customer login). |
| Ads | No, the app does not contain ads. |
| Content rating | Shopping app; no violence, sexual content, gambling or user-generated content → expected rating *Everyone / 3+*. |
| Target audience | 18 and over (the app sells products and takes payments). |
| News app | No. |
| Government / financial / health app declarations | No. |
| Data safety → Data collected | **Personal info:** Name, Phone number, Address (delivery location typed by the customer). **Financial info:** Purchase history (orders). All used for **App functionality** (processing and delivering orders). Required to place an order. |
| Data safety → Data shared | No (payment processing by Chapa and order SMS by the SMS gateway act as service providers). |
| Data safety → Security | Data is encrypted in transit (HTTPS only). Users can request deletion by phone/Telegram. |
| Payment card data | Entered on Chapa's secure checkout page, not stored by the app. |

## Release steps

1. Play Console → **Create app** → name "Husen Online Marketing", language English, App, Free.
2. Complete **Set up your app** (the questionnaires above, privacy policy URL, contact email).
3. **Main store listing:** short/full description, `icon-512.png`, `feature-graphic.png`, screenshots.
4. **Testing → Internal testing** (or Closed testing) → Create release → upload the `.aab`.
   Accept **Play App Signing** (recommended) — the key in `android/husen-release.jks` becomes the
   *upload key*. *New personal developer accounts must run a closed test with testers for 14 days
   before production access is granted.*
5. **Production** → Create release → upload the same `.aab` → roll out.

For every update: raise `versionCode` (and `versionName`) in `android/app/build.gradle`, run
`npm run aab:release`, upload the new `.aab`. Content changes on the website need **no** app update.
