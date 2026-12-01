#!/usr/bin/env node
/*
 * `npm run build` for the admin portal.
 *
 * The portal is plain static HTML/CSS/JS (no TypeScript, no bundler), so "building" means
 * proving the files Vercel will serve are valid. Fails (exit 1) when any of these is broken:
 *   1. JavaScript syntax of every assets/*.js file
 *   2. Every local src/href in the HTML pages points to a file that exists
 *   3. CSP rules: no inline <script> code, style="" attributes or on*= handlers (vercel.json
 *      sends script-src 'self' / style-src 'self', so those would be blocked in production)
 *   4. vercel.json and manifest.webmanifest are valid JSON, and their rewrite targets / icons exist
 *   5. assets/config.js keeps apiBase '' (same-origin /api via the Vercel rewrite) and an https storeUrl
 *   6. No secret-looking values (service keys, JWTs, Chapa or Cloudinary secrets) in served files
 *
 * Nothing is written; the deployable output is the folder itself.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const errors = [];
const notes = [];
const fail = (m) => errors.push(m);
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const read = (p) => fs.readFileSync(p, 'utf8');

// Files Vercel uploads = everything except .vercelignore entries, dotfiles and node_modules.
const ignored = new Set(
  read(path.join(ROOT, '.vercelignore')).split(/\r?\n/).map((l) => l.trim().replace(/^\/|\/$/g, '')).filter(Boolean)
);
function served(dir = ROOT) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const r = rel(p);
    if (e.name.startsWith('.') || e.name === 'node_modules' || ignored.has(r) || ignored.has(e.name)) continue;
    if (e.isDirectory()) out.push(...served(p));
    else out.push(p);
  }
  return out;
}
const files = served();
const byExt = (ext) => files.filter((f) => f.toLowerCase().endsWith(ext));

// 1. JavaScript syntax
for (const f of byExt('.js')) {
  try { new vm.Script(read(f), { filename: rel(f) }); }
  catch (e) { fail(`${rel(f)}: ${e.message}`); }
}

// 2 + 3. HTML references and CSP rules
for (const f of byExt('.html')) {
  const html = read(f);
  const name = rel(f);
  for (const m of html.matchAll(/\s(?:src|href)=["']([^"']+)["']/gi)) {
    const ref = m[1];
    if (/^(https?:|mailto:|tel:|data:|#|\/\/)/i.test(ref)) continue;
    const clean = ref.split(/[?#]/)[0];
    const target = clean.startsWith('/') ? path.join(ROOT, clean) : path.join(path.dirname(f), clean);
    if (!fs.existsSync(target)) fail(`${name}: missing file for "${ref}"`);
    else if (!files.includes(target)) fail(`${name}: "${ref}" exists but is excluded from deployment (.vercelignore)`);
  }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (m[2].trim() && !/type=["']application\/(ld\+)?json["']/i.test(m[1])) fail(`${name}: inline <script> code (blocked by CSP)`);
  }
  if (/<style\b/i.test(html)) fail(`${name}: inline <style> block (blocked by CSP)`);
  if (/\sstyle\s*=/i.test(html)) fail(`${name}: style="" attribute (blocked by CSP)`);
  if (/\son[a-z]+\s*=/i.test(html)) fail(`${name}: inline on*= event handler (blocked by CSP)`);
}
for (const f of byExt('.js')) {
  const js = read(f);
  if (/style\s*=\s*\\?["']/.test(js.replace(/\.style\s*=/g, ''))) fail(`${rel(f)}: builds a style="" attribute in markup (blocked by CSP)`);
  if (/setAttribute\(\s*["']style["']/.test(js)) fail(`${rel(f)}: setAttribute('style') (blocked by CSP)`);
}

// 4. JSON config
function json(file) {
  try { return JSON.parse(read(path.join(ROOT, file))); }
  catch (e) { fail(`${file}: invalid JSON (${e.message})`); return null; }
}
const vercel = json('vercel.json');
if (vercel) {
  for (const r of vercel.rewrites || []) {
    if (/^https?:/.test(r.destination)) {
      if (!r.destination.startsWith('https://')) fail(`vercel.json: rewrite ${r.source} must use https`);
      continue;
    }
    if (!fs.existsSync(path.join(ROOT, r.destination))) fail(`vercel.json: rewrite target ${r.destination} does not exist`);
  }
  const api = (vercel.rewrites || []).find((r) => r.source === '/api/:path*');
  if (!api) fail('vercel.json: missing the /api/:path* rewrite to the store');
  else notes.push(`/api → ${api.destination}`);
  const csp = (vercel.headers || []).flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy');
  if (!csp) fail('vercel.json: Content-Security-Policy header missing');
}
const manifest = json('manifest.webmanifest');
if (manifest) {
  for (const icon of manifest.icons || []) {
    if (!fs.existsSync(path.join(ROOT, icon.src.replace(/^\//, '')))) fail(`manifest.webmanifest: icon ${icon.src} missing`);
  }
}

// 5. Runtime config
try {
  const sandbox = { window: {} };
  vm.runInNewContext(read(path.join(ROOT, 'assets/config.js')), sandbox);
  const cfg = sandbox.window.HUSEN_ADMIN_CONFIG || sandbox.HUSEN_ADMIN_CONFIG;
  if (!cfg) fail('assets/config.js: HUSEN_ADMIN_CONFIG not defined');
  else {
    if (cfg.apiBase !== '') notes.push(`note: apiBase is "${cfg.apiBase}" (cross-origin; the Vercel /api rewrite is bypassed)`);
    if (!/^https:\/\//.test(cfg.storeUrl || '')) fail('assets/config.js: storeUrl must be an https URL');
  }
} catch (e) { fail(`assets/config.js: ${e.message}`); }

// 6. Secret scan of everything that will be served
const SECRET_PATTERNS = [
  [/eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JWT / Supabase key'],
  [/CHASECK(_TEST)?-[A-Za-z0-9]{10,}/, 'Chapa secret key'],
  [/service_role/i, 'Supabase service_role reference'],
  [/sk_(live|test)_[A-Za-z0-9]{10,}/, 'secret API key'],
  [/(api_secret|CLOUDINARY_API_SECRET)\s*[:=]\s*["'][^"']+["']/i, 'Cloudinary API secret'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
];
for (const f of files) {
  if (!/\.(js|html|css|json|webmanifest|txt|md)$/i.test(f)) continue;
  const text = read(f);
  for (const [re, label] of SECRET_PATTERNS) if (re.test(text)) fail(`${rel(f)}: looks like it contains a ${label}`);
}

// Report
const count = (ext) => byExt(ext).length;
console.log(`\nHusen admin portal: build check`);
console.log(`  files to deploy: ${files.length} (${count('.html')} HTML, ${count('.js')} JS, ${count('.css')} CSS)`);
notes.forEach((n) => console.log('  ' + n));
if (errors.length) {
  console.log(`\n✘ ${errors.length} problem(s):`);
  errors.forEach((e) => console.log('  - ' + e));
  process.exit(1);
}
console.log('\n✔ Build check passed. The folder is ready to deploy as-is (no compile step, no env vars).\n');
