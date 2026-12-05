/**
 * HUSEN ONLINE MARKETING — Admin session tokens and API access rules.
 *
 * Shared by api/index.js (Vercel) and serve.js (local mirror) so both enforce the same rules.
 * The leading underscore keeps Vercel from deploying this file as its own serverless function.
 *
 * Token format:  base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload, ADMIN_SESSION_SECRET))
 * Payload:       { v: 1, sub: <username>, role: "owner" | "staff", iat, exp }   (seconds since epoch)
 *
 * Changing ADMIN_SESSION_SECRET signs every admin out at once.
 */

const crypto = require('crypto');

const TOKEN_VERSION = 1;
const TOKEN_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const MIN_SECRET_LENGTH = 32;

// Fields of the store settings that the storefront may read. Everything else stays on the server.
const PUBLIC_SETTING_KEYS = ['cbeAccount', 'cbeAccountName', 'telebirrPhone', 'telebirrAccountName'];

function getSecret() {
  const secret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function isConfigured() {
  return getSecret() !== null;
}

const NOT_CONFIGURED_MESSAGE =
  `Admin sign-in is not configured on the server: set ADMIN_SESSION_SECRET (at least ${MIN_SECRET_LENGTH} characters).`;

function hmac(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

/**
 * Issue a signed session token for an authenticated admin user.
 * Returns { token, expiresAt } (expiresAt in milliseconds) or throws when no secret is configured.
 */
function issueToken(user) {
  const secret = getSecret();
  if (!secret) throw new Error(NOT_CONFIGURED_MESSAGE);
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    v: TOKEN_VERSION,
    sub: String((user && user.username) || '').toLowerCase(),
    role: user && user.role === 'owner' ? 'owner' : 'staff',
    iat: now,
    exp: now + TOKEN_TTL_SECONDS
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return { token: `${body}.${hmac(body, secret)}`, expiresAt: payload.exp * 1000 };
}

/**
 * Verify a token. Returns { username, role, exp } for a valid, unexpired token, otherwise null.
 */
function verifyToken(token) {
  const secret = getSecret();
  if (!secret || typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  const given = Buffer.from(parts[1]);
  const expected = Buffer.from(hmac(parts[0], secret));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!payload || payload.v !== TOKEN_VERSION || typeof payload.sub !== 'string' || !payload.sub) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
  if (payload.role !== 'owner' && payload.role !== 'staff') return null;
  return { username: payload.sub, role: payload.role, exp: payload.exp };
}

function getBearerToken(req) {
  const header = (req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const match = /^Bearer\s+(\S+)\s*$/i.exec(String(header));
  return match ? match[1] : null;
}

/**
 * Routes that stay open to the public storefront. Every other /api/* route needs an admin token.
 */
function isPublicApiRoute(method, pathname) {
  const m = String(method || 'GET').toUpperCase();
  const read = m === 'GET' || m === 'HEAD';

  if (read && (pathname === '/api/products' || pathname.startsWith('/api/products/'))) return true;
  if (read && (pathname === '/api/categories' || pathname === '/api/config' || pathname === '/api/settings')) return true;
  if (m === 'POST' && (pathname === '/api/orders/cod' || pathname === '/api/orders/manual')) return true;
  if (pathname === '/api/chapa' || pathname.startsWith('/api/chapa/')) return true;
  if (m === 'POST' && pathname === '/api/admin/login') return true;
  return false;
}

function requiresAdmin(method, pathname) {
  if (String(method || '').toUpperCase() === 'OPTIONS') return false;
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return false;
  return !isPublicApiRoute(method, pathname);
}

/**
 * Check the request's admin token.
 * Returns { ok: true, session } or { ok: false, status, body, headers } ready to send.
 */
function authorize(req) {
  if (!isConfigured()) {
    return {
      ok: false,
      status: 503,
      headers: {},
      body: { success: false, error: NOT_CONFIGURED_MESSAGE }
    };
  }
  const session = verifyToken(getBearerToken(req));
  if (!session) {
    return {
      ok: false,
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer realm="husen-admin"' },
      body: { success: false, authRequired: true, error: 'Admin sign-in required. Please log in again.' }
    };
  }
  return { ok: true, session };
}

/**
 * Settings as the public may see them: the payment account fields, plus whether a Chapa key is stored.
 */
function toPublicSettings(settings) {
  const s = settings || {};
  const out = {};
  for (const key of PUBLIC_SETTING_KEYS) {
    if (s[key] !== undefined) out[key] = s[key];
  }
  out.hasChapaKey = Boolean(s.chapaSecretKey && String(s.chapaSecretKey).trim());
  return out;
}

/**
 * Settings fields accepted from an admin save. A blank or missing Chapa key is left out,
 * so the stored key is kept (the admin screens never receive the stored key back).
 */
function settingsUpdateFromBody(body) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  for (const key of PUBLIC_SETTING_KEYS) {
    if (b[key] !== undefined && b[key] !== null) out[key] = String(b[key]).trim();
  }
  const chapaKey = typeof b.chapaSecretKey === 'string' ? b.chapaSecretKey.trim() : '';
  if (chapaKey) out.chapaSecretKey = chapaKey;
  return out;
}

module.exports = {
  TOKEN_TTL_SECONDS,
  NOT_CONFIGURED_MESSAGE,
  isConfigured,
  issueToken,
  verifyToken,
  getBearerToken,
  isPublicApiRoute,
  requiresAdmin,
  authorize,
  toPublicSettings,
  settingsUpdateFromBody
};
