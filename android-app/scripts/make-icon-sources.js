#!/usr/bin/env node
/*
 * Builds the source images @capacitor/assets needs (resources/*.png) from the store's
 * existing logo (../icon-512.png in the repo root — read only, never modified).
 *
 *   node scripts/make-icon-sources.js && npm run assets
 */
'use strict';
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

const LOGO = path.join(__dirname, '..', '..', 'icon-512.png');
const OUT = path.join(__dirname, '..', 'resources');
const BRAND_RED = '#d92a2a';

// In icon-512.png the round badge spans ~89% of the image width.
const BADGE_RATIO = 0.89;

async function roundBadge(diameter) {
  const scaled = Math.round(diameter / BADGE_RATIO);
  const offset = Math.round((scaled - diameter) / 2);
  const mask = Buffer.from(
    `<svg width="${diameter}" height="${diameter}"><circle cx="${diameter / 2}" cy="${diameter / 2}" r="${diameter / 2}" fill="#fff"/></svg>`
  );
  return sharp(LOGO)
    .resize(scaled, scaled, { kernel: 'lanczos3' })
    .extract({ left: offset, top: offset, width: diameter, height: diameter })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

async function canvas(size, bg, badgeDiameter) {
  const badge = await roundBadge(badgeDiameter);
  const pos = Math.round((size - badgeDiameter) / 2);
  return sharp({ create: { width: size, height: size, channels: 4, background: bg } })
    .composite([{ input: badge, left: pos, top: pos }])
    .png();
}

(async () => {
  if (!fs.existsSync(LOGO)) throw new Error('Logo not found: ' + LOGO);
  fs.mkdirSync(OUT, { recursive: true });

  // Legacy / round launcher icon: badge on brand red.
  await (await canvas(1024, BRAND_RED, 860)).toFile(path.join(OUT, 'icon-only.png'));
  // Adaptive icon foreground (@capacitor/assets insets it to the 72dp visible area): badge at 86%…
  await (await canvas(1024, { r: 0, g: 0, b: 0, alpha: 0 }, 880)).toFile(path.join(OUT, 'icon-foreground.png'));
  // …over a solid brand-red background layer.
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: BRAND_RED } }).png().toFile(path.join(OUT, 'icon-background.png'));
  // No splash bitmaps: the launch theme uses the androidx SplashScreen API (logo on #faf7f5)
  // with res/drawable/splash_icon.xml, which keeps the APK ~3 MB smaller.
  for (const f of ['splash.png', 'splash-dark.png']) fs.rmSync(path.join(OUT, f), { force: true });

  console.log('[icons] wrote resources/icon-only.png, icon-foreground.png, icon-background.png');
})().catch((e) => { console.error(e); process.exit(1); });
