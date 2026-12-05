# Husen Online Marketing — Website / Admin / Android separation

Baseline (last commit before this work): `a1c3a50`. **No existing website file was modified.**
The only pre-existing file touched is `.gitignore`. It gained rules for `.env*`, `*.jks`,
`*.keystore`, `keystore.properties` and `.vercel`. Git reads that file; it is never deployed or served.
Everything new lives in separate folders that the website's deployment ignores:

```
husen online marketing/
├── index.html, app.js, style.css, sw.js, admin.html, api/, …   ← public website (UNCHANGED)
├── .vercelignore          ← NEW: keeps the folders below out of the website deployment
├── admin-portal/          ← NEW: standalone admin web app (own Vercel project)
├── android-app/           ← NEW: Capacitor 8 Android app wrapping the live store
└── docs/                  ← NEW: this guide + verify-website-unchanged.js
```

---

## Phase 1 — Audit summary

**Stack.** Static vanilla HTML/CSS/JS (no framework, no build step): `index.html` (storefront
markup + admin modal), `app.js` (~4.2k lines: storefront *and* admin logic), `style.css`, `sw.js`
(PWA). `public/` holds identical copies. Hosted on **Vercel**; all `/api/*` requests go to one
serverless function, `api/index.js`. `serve.js` is a local Node server that mirrors the API.

**Admin today.**
* Footer button `#openAdminBtn` ("🔐 Shop Admin Portal") → opens the `#adminBackdrop` modal inside
  `index.html`. `/admin` (`admin.html`) shows the same modal as a page, reusing `app.js`.
* Login: `POST /api/admin/login {username, password}` → server checks PBKDF2 hashes (users stored
  via `api/cloudStorage.js`) with a legacy `ADMIN_PASSWORD` fallback → returns `{user}`. The
  browser keeps the session in `localStorage` (`hom_admin_logged_in`, `hom_admin_user`).
* Dashboard: Products (create / edit / delete, stock toggle, multi-photo Cloudinary upload,
  reorder/cover, CSV/JSON export) · Orders · Activity log · Payment accounts · Change password /
  owner resets staff.

**Data stores.** Supabase REST (`products`, `categories`, `orders`, `settings`, `activity_logs`,
`admins`) via `api/db.js` · Cloudinary (unsigned preset, direct browser upload; `/api/upload`
server proxy fallback) · key-value store `keyvalue.immanuel.co` (admin users) · Chapa (payments) ·
AfroMessage (SMS). Storefront re-reads `/api/products` **every 2 s**.

**Environment variables.** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CLOUD_NAME`,
`UPLOAD_PRESET`, `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` (optional signing),
`ADMIN_PASSWORD`, `CHAPA_SECRET_KEY`, `SMS_API_KEY`, `OWNER_PHONE`, `PORT`, and (since the admin
session update) `ADMIN_SESSION_SECRET`.

**Admin sessions (later update).** `POST /api/admin/login` now also returns `{token, expiresAt}`:
an HMAC-SHA256 token signed with `ADMIN_SESSION_SECRET`, valid about 12 hours, carrying the username
and role (`api/_adminSession.js`). Every `/api/*` route except the storefront ones (GET products,
categories, config and settings; `POST /api/orders/cod|manual`; `/api/chapa/*`; the login itself)
requires `Authorization: Bearer <token>`. The built-in admin stores it as `hom_admin_token` next to
`hom_admin_user`; the portal keeps it in its session entry. `GET /api/settings` returns the payment
account fields plus `hasChapaKey` (never the key itself), and saving settings with a blank Chapa key
keeps the stored one.

**API routes** (all unchanged): `GET/POST /api/products`, `PUT/PATCH/DELETE /api/products/:id`,
`GET/POST /api/settings`, `GET /api/config`, `GET /api/categories`, `GET /api/orders`,
`POST /api/orders/cod`, `POST /api/orders/manual`, `POST /api/chapa/initialize`,
`GET /api/chapa/verify/:ref`, `POST /api/upload`, `POST /api/cloudinary/sign`,
`POST /api/admin/{login,verify,change-password,reset-staff-password,test-sms,migrate-db}`,
`GET /api/admin/{users,activity-logs,export-products}`, `/payment-success`.

---

## Phase 2 — Android app (`android-app/`)

**Approach:** Capacitor 8 with `server.url = https://www.husenonlinemarketing.com`. The app is a
native shell around the live site, so there is zero duplicated website code and website deploys
reach the app instantly. TWA was not used because it cannot hide the admin trigger without
changing the website, and it requires an `assetlinks.json` file on the site.

Admin isolation and native polish are done **inside the app only** (details in
`android-app/README.md`):

* `husen-native-shell.js` is injected at document start on store origins. It hides
  `#openAdminBtn`, the admin modal/editor and the PWA install prompts, and redirects `/admin*`.
* `AdminGuardPlugin` natively cancels any navigation to `/admin*`.
* Back button: closes an open sheet → history back → backgrounds the app.
* Splash, adaptive icon (store logo on brand red), edge-to-edge safe areas, an HTTPS-only network
  policy, an offline page, and in-app navigation for store + Chapa checkout.

Build: `cd android-app; npm install; npm run apk:debug` (JDK 21). Release: see the README
(`npm run aab:release` with `android/keystore.properties`).

**v1.0 for Google Play:** `android-app/release/husen-online-marketing-1.0.aab` (upload to Play) and
`…-1.0.apk` (install directly), both signed with the upload key `android-app/android/husen-release.jks`
(back it up together with `keystore.properties`). The listing text, graphics, Data-safety answers
and privacy policy are in `android-app/play-store/` (see `LISTING.md`).

---

## Phase 3 — Admin portal (`admin-portal/`)

A separate static web app with all admin capabilities, wired to the **same** API, database and
Cloudinary account. It is deployed as its own Vercel project (Root Directory `admin-portal`), and
its `/api/*` requests are proxied to the live store. Save semantics match the built-in admin:
the same payloads, the same multilingual merge rules, and the same photo pipeline. It also
improves on the built-in admin:

* HTML output is escaped.
* Failed saves are reported instead of claiming "saved locally".
* Orders show Supabase's `items_summary` / `payment_method` / `created_at` fields, which the
  built-in admin renders as "undefined".
* Deletes go through a confirm dialog.
* It has a strict CSP and `noindex`.

Before deploying, run `cd admin-portal; npm run build` (static checks; nothing is compiled). The
Vercel project needs **no environment variables**. The portal also serves the public Google Play
privacy policy at `/privacy-policy`.

---

## Verification checklist

### A. The original website is completely unchanged
- [ ] `node docs/verify-website-unchanged.js` → "public website unchanged ✔" (no tracked file
      differs from `a1c3a50`; no new files inside the website tree).
- [ ] `git status` shows only: `.vercelignore`, `admin-portal/`, `android-app/`, `docs/`.
- [ ] After pushing, the website's Vercel deployment lists the same files as before
      (no `admin-portal/` or `android-app/`).
- [ ] `node docs/verify-website-unchanged.js --live` → index.html, app.js, style.css, sw.js,
      admin.html… are byte-identical to the repo, and `/admin-portal/…` returns 404 on the store domain.
- [ ] In a desktop browser the storefront looks and behaves as before, including the footer
      "🔐 Shop Admin Portal" button and `/admin` (the website's own admin keeps working).

### B. The Android app runs smoothly without the admin popup button
- [ ] Install `app-debug.apk` → the splash (logo on cream) shows, then the storefront.
- [ ] Scroll to the footer: **no** "🔐 Shop Admin Portal" button. No "Install app" banner after 10 s.
- [ ] Open a product, then the cart, then checkout → press **Back** repeatedly: checkout closes →
      cart closes → product view closes → previous page → app goes to background (it does not quit
      mid-flow).
- [ ] Typing `/admin` (e.g. from a shared link) never shows the admin page.
- [ ] Telegram / TikTok / phone links open their own apps; store pages and Chapa checkout stay in the app.
- [ ] Airplane mode → the offline page (retry / call / Telegram) appears → turn the network on →
      it returns to the store automatically.
- [ ] Cart contents and language survive closing and reopening the app (localStorage persists).
- [ ] Status bar has dark icons on the cream header. On Android 15/16 nothing sits under the status
      or gesture bar, and the keyboard does not cover checkout fields.

### C. Admin edits reach the website and the app in real time
1. Open the storefront in a browser **and** in the Android app. Sign in to the admin portal.
2. Toggle a product **Out of stock** in the portal → it disappears from both within ~2–3 s.
3. Toggle it back **In stock** → it reappears.
4. **Edit** the price/name/photo → both update within ~2–3 s. **Add** a product → it appears.
   **Delete** it → it disappears.
5. Change a Telebirr/CBE detail in **Payment accounts** → the checkout transfer details update
   (on the next page load / settings sync).
6. Make a change in the website's built-in admin → the portal reflects it within 5 s (both share one database).

Verified during development against a local test double of `/api` (no production data was touched).
Toggle, edit (including Amharic/Oromo preservation), create with photo upload, delete with confirm,
orders, activity, settings, password change, staff reset, test SMS, search and filters all passed,
and the unmodified storefront picked up portal edits through its own polling.

---

## Security review

The backend security review is kept out of this public repository. It is in the git-ignored file
`docs/SECURITY-NOTES.local.md` on the development machine.
