# Husen Admin Portal

A standalone owner/staff dashboard for Husen Online Marketing. It is a separate static web app
(plain HTML/CSS/JS, no build step) that uses the **existing store API** — the same Supabase
database, Cloudinary account and password accounts as the website's built-in admin. Nothing in
the public website was changed to make it work.

| Capability | Endpoint used (unchanged) |
|---|---|
| Sign in (owner / staff, PBKDF2 on server) | `POST /api/admin/login`, `GET /api/admin/users` |
| List products (live, re-read every 5 s) | `GET /api/products` |
| Add product | `POST /api/products` |
| Edit product (name, category + translations, price, description, photos, stock) | `PUT /api/products/:id` |
| Toggle stock | `PUT /api/products/:id` `{ inStock }` |
| Delete product | `DELETE /api/products/:id` |
| Photo upload (compress → Cloudinary direct → `/api/upload` fallback) | `GET /api/config`, `POST /api/upload` |
| Orders | `GET /api/orders` |
| Activity log | `GET /api/admin/activity-logs` |
| Payment accounts (CBE, Telebirr, Chapa key) | `GET/POST /api/settings` |
| Change password / owner resets staff password | `POST /api/admin/change-password`, `POST /api/admin/reset-staff-password` |
| Test SMS alert | `POST /api/admin/test-sms` |
| Export catalog CSV / JSON | client-side from the live product list |

Edits are written straight to the store database. The website and the Android app poll
`/api/products` every 2 seconds, so changes appear there within ~2–3 seconds.

## Run locally

```powershell
cd admin-portal
node dev-server.js                              # proxies /api to the LIVE store (real data!)
node dev-server.js --api=http://localhost:3000  # proxies to `npm start` in the repo root
```

Open <http://localhost:4100>. The repo's `serve.js` also talks to the production Supabase
database, so **both targets edit live data**.

## Check before deploying

```powershell
cd admin-portal
npm run build
```

There is no TypeScript and no bundler, so nothing is compiled. `npm run build` runs
`scripts/check.js`, which fails if any of the following is true:
* a JS file has a syntax error;
* an HTML page links to a missing file;
* a page has inline scripts, styles or `on*=` handlers (the CSP would block them);
* `vercel.json` or the manifest is broken;
* a secret-looking value is about to be served.

`package.json`, `scripts/`, `dev-server.js` and `README.md` are listed in `.vercelignore`. Vercel
does not receive them, so it deploys the folder as plain static files and runs no build.

## Deploy (separate Vercel project — does not redeploy the website)

1. Vercel → **Add New… → Project** → import this same Git repository.
2. **Root Directory:** `admin-portal`. Framework preset: **Other**. Leave Build Command, Output
   Directory and Install Command empty or at their defaults.
3. **Environment Variables: none.** The portal holds no secrets. Every `/api/*` call is
   proxied to the live store, which keeps using its own Supabase, Cloudinary, Chapa and SMS
   variables in the website's Vercel project. The Cloudinary cloud name and upload preset are read
   at runtime from the store's `/api/config`.
4. Deploy. Optionally add a domain such as `admin.husenonlinemarketing.com`.

Or from a terminal: `cd admin-portal; npx vercel deploy --prod` (creates/links its own project).

`vercel.json` in this folder:
* rewrites `/api/*` → `https://www.husenonlinemarketing.com/api/*` (same-origin, no CORS);
* rewrites `/privacy-policy` → `privacy-policy.html` (the public privacy policy for Google Play);
* sends `noindex`, `X-Frame-Options: DENY`, HSTS and a strict CSP (no inline scripts).

## Public privacy policy

`https://<portal-domain>/privacy-policy` is a standalone public page: no sign-in, no admin code,
and its own stylesheet (`assets/legal.css`). Paste this URL into Play Console → App content →
Privacy policy. Keep it in sync with `android-app/play-store/PRIVACY-POLICY.md`.

The website's own Vercel project ignores this folder (root `.vercelignore`), so deploying the
portal never touches, rebuilds or changes the live storefront.

## Configuration — `assets/config.js`

| Key | Default | Meaning |
|---|---|---|
| `apiBase` | `''` | `''` = same origin (`/api` proxied). Set to `https://www.husenonlinemarketing.com` only if hosting without rewrites (then add it to the CSP `connect-src`). |
| `storeUrl` | live store | "View store" links and resolving relative photo paths like `public/images/vest1.jpg`. |
| `productPollMs` | `5000` | How often the open portal re-reads the catalog. |
| `orderPollMs` | `30000` | How often orders refresh. |
| `rememberDays` | `14` | Expiry of "Keep me signed in" sessions. |

## Security note

The sign-in screen uses the server's existing password check, exactly like the built-in admin.
`POST /api/admin/login` also returns a signed session token (valid about 12 hours). The portal keeps it
in the session entry and sends it as `Authorization: Bearer <token>` on every `/api/*` call; when the
server answers `401` with `authRequired`, the portal returns to the sign-in screen. The token is
signed with the store's `ADMIN_SESSION_SECRET` env var, so the portal itself still needs no secrets.
