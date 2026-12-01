/*
 * Husen Admin Portal — runtime configuration.
 *
 * apiBase   ''  → call the API on the same origin as the portal (/api/...).
 *                 In production, admin-portal/vercel.json proxies /api/* to the live store,
 *                 and dev-server.js does the same locally. This keeps the portal free of CORS
 *                 and lets it use the exact same backend, database and Cloudinary account.
 *           'https://www.husenonlinemarketing.com' → call the store API directly (cross-origin;
 *                 the store API already sends Access-Control-Allow-Origin: *). Use this only when
 *                 hosting the portal somewhere without rewrite support, and add that origin to the
 *                 portal's CSP connect-src.
 *
 * storeUrl  Public storefront URL. Used for the "View store" links and to display product photos
 *           that are stored as relative paths (e.g. "public/images/vest1.jpg").
 */
window.HUSEN_ADMIN_CONFIG = {
  apiBase: '',
  storeUrl: 'https://www.husenonlinemarketing.com',

  // How often the open portal re-reads the live catalog (ms) so edits made from the
  // website's built-in admin or another device appear here too.
  productPollMs: 5000,
  orderPollMs: 30000,

  // "Keep me signed in" sessions expire after this many days of no visits.
  rememberDays: 14
};
