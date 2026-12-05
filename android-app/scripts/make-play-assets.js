#!/usr/bin/env node
/*
 * Google Play listing graphics, generated from the store's own logo (repo-root icon-512.png):
 *   play-store/icon-512.png        512×512 PNG  (Play "App icon")
 *   play-store/feature-graphic.png 1024×500 PNG, no alpha (Play "Feature graphic")
 *   node scripts/make-play-assets.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const LOGO = path.join(ROOT, '..', 'icon-512.png');
const ICON_SRC = path.join(ROOT, 'resources', 'icon-only.png');
const OUT = path.join(ROOT, 'play-store');
const RED = '#d92a2a';
const BADGE_RATIO = 0.89; // the round badge spans ~89% of icon-512.png

async function badge(d) {
  const scaled = Math.round(d / BADGE_RATIO);
  const off = Math.round((scaled - d) / 2);
  const mask = Buffer.from(`<svg width="${d}" height="${d}"><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}" fill="#fff"/></svg>`);
  return sharp(LOGO).resize(scaled, scaled).extract({ left: off, top: off, width: d, height: d })
    .composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });

  await sharp(ICON_SRC).resize(512, 512).png().toFile(path.join(OUT, 'icon-512.png'));

  const text = Buffer.from(`
    <svg width="1024" height="500" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#e23b3b"/><stop offset="1" stop-color="#a81616"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="500" fill="url(#g)"/>
      <circle cx="250" cy="250" r="190" fill="#ffffff" opacity="0.10"/>
      <text x="470" y="215" font-family="Segoe UI, Arial, sans-serif" font-size="58" font-weight="800" fill="#ffffff">HUSEN</text>
      <text x="470" y="270" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="700" fill="#ffffff">ONLINE MARKETING</text>
      <text x="472" y="330" font-family="Segoe UI, Arial, sans-serif" font-size="25" fill="#ffe4e4">Household • Kitchen • Health • Beauty</text>
      <text x="472" y="368" font-family="Segoe UI, Arial, sans-serif" font-size="25" fill="#ffe4e4">Fast delivery across Adama</text>
    </svg>`);
  await sharp(text)
    .composite([{ input: await badge(330), left: 85, top: 85 }])
    .flatten({ background: RED })
    .removeAlpha()
    .png()
    .toFile(path.join(OUT, 'feature-graphic.png'));

  console.log('[play-assets] wrote play-store/icon-512.png and play-store/feature-graphic.png');
})().catch((e) => { console.error(e); process.exit(1); });
