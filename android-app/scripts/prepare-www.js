#!/usr/bin/env node
/*
 * Generates www/ (Capacitor's bundled web dir) from www-src/ templates:
 *   __STORE_URL__      → HUSEN_APP_URL or the live store URL (same rule as capacitor.config.ts)
 *   __LOGO_DATA_URI__  → the launcher logo, inlined
 * The pages must be self-contained: with server.url set, Capacitor serves only the exact
 * errorPath file locally, so offline.html cannot load sibling scripts or images.
 * Runs automatically before `npm run sync` and every build script.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const LIVE_STORE_URL = 'https://www.husenonlinemarketing.com';
const storeUrl = String(process.env.HUSEN_APP_URL || LIVE_STORE_URL).replace(/\/+$/, '');
const root = path.join(__dirname, '..');
const src = path.join(root, 'www-src');
const out = path.join(root, 'www');

const logoFile = path.join(root, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxhdpi', 'ic_launcher_round.png');
const logo = fs.existsSync(logoFile)
  ? 'data:image/png;base64,' + fs.readFileSync(logoFile).toString('base64')
  : 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#d92a2a"/></svg>');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const file of fs.readdirSync(src)) {
  const html = fs.readFileSync(path.join(src, file), 'utf8')
    .split('__STORE_URL__').join(storeUrl.replace(/'/g, '%27'))
    .split('__LOGO_DATA_URI__').join(logo);
  fs.writeFileSync(path.join(out, file), html);
}
console.log('[prepare-www] store URL → ' + storeUrl + ' (' + fs.readdirSync(out).join(', ') + ')');
