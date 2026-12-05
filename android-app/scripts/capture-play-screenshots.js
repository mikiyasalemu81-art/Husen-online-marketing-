#!/usr/bin/env node
/*
 * Google Play phone screenshots of the live store, exactly as the Android app shows it.
 *
 *   node scripts/capture-play-screenshots.js [--url=https://www.husenonlinemarketing.com] [--out=play-store/screenshots]
 *
 * Uses the Chrome or Edge already installed on this computer, driven over the Chrome
 * DevTools Protocol with Node's built-in WebSocket (Node 22+). Nothing is installed or downloaded.
 *
 *  • Phone viewport 360×640 CSS px at 3× density → 1080×1920 PNG (9:16, accepted by Play).
 *  • Android user agent + the app's own "HusenAndroidApp/1.0" suffix.
 *  • The app's real android/app/src/main/assets/husen-native-shell.js is injected before any
 *    page script runs, so the admin button and install prompts are hidden exactly as in the app.
 *  • Read-only for the store: it only loads pages, opens a product and adds it to the cart
 *    (the cart lives in the browser's localStorage). It never opens checkout.
 *  • Runs in a throw-away browser profile that is deleted afterwards.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const APP_DIR = path.resolve(__dirname, '..');
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const STORE_URL = arg('url', 'https://www.husenonlinemarketing.com').replace(/\/+$/, '') + '/';
const OUT_DIR = path.resolve(APP_DIR, arg('out', 'play-store/screenshots'));
const SHELL_JS = path.join(APP_DIR, 'android/app/src/main/assets/husen-native-shell.js');
const VIEWPORT = { width: 360, height: 640, deviceScaleFactor: 3, mobile: true };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chromium builds that Playwright already downloaded (lightweight, made for headless use).
function playwrightBuilds() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
      : process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Caches/ms-playwright')
        : path.join(os.homedir(), '.cache/ms-playwright'));
  if (!fs.existsSync(root)) return [];
  const dirs = fs.readdirSync(root).sort().reverse();
  const exe = process.platform === 'win32' ? '.exe' : '';
  return [
    ...dirs.filter((d) => d.startsWith('chromium_headless_shell-')).map((d) =>
      path.join(root, d, `chrome-headless-shell-${process.platform === 'win32' ? 'win64' : process.platform === 'darwin' ? 'mac-arm64' : 'linux64'}`, `chrome-headless-shell${exe}`)),
    ...dirs.filter((d) => /^chromium-\d/.test(d)).map((d) =>
      path.join(root, d, process.platform === 'win32' ? 'chrome-win64/chrome.exe' : 'chrome-linux/chrome')),
  ];
}

function findBrowser() {
  const env = process.env.CHROME_PATH;
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    env,
    ...playwrightBuilds(),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google/Chrome/Application/chrome.exe'),
    path.join(local, 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge not found. Set CHROME_PATH to the browser executable.');
  return found;
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
}

class Cdp {
  constructor(url) {
    this.id = 0;
    this.pending = new Map();
    this.lastNavigation = Date.now();
    this.ws = new WebSocket(url);
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      // The store reloads itself on a first visit (cache-buster redirect, service-worker
      // takeover). Remember when the top frame last navigated so steps can wait it out.
      if (msg.method === 'Page.frameNavigated' && !msg.params.frame.parentId) {
        this.lastNavigation = Date.now();
        console.log(`[shots] page     ${msg.params.frame.url.slice(0, 90)}`);
      }
      if (!msg.id || !this.pending.has(msg.id)) return;
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
      else p.resolve(msg.result);
    };
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('DevTools connection failed'));
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async waitFor(expression, label, timeoutMs = 60000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      try { if (await this.eval(expression)) return; } catch (e) { /* page still loading */ }
      if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
      await sleep(400);
    }
  }
  // `expression` is true AND the page has not navigated for `quietMs`.
  async settle(expression, label, timeoutMs = 180000, quietMs = 6000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      await this.waitFor(expression, label, Math.max(1000, end - Date.now()));
      if (Date.now() - this.lastNavigation >= quietMs) {
        try { if (await this.eval(expression)) return; } catch (e) { /* reloaded meanwhile */ }
      }
      if (Date.now() > end) throw new Error(`Timed out waiting for ${label} (page kept reloading)`);
      await sleep(500);
    }
  }
}

const NAV_ERROR = /navigated or closed|context was destroyed|Cannot find context|Execution context/i;

// True once every image visible inside `root` has finished loading.
const imagesReady = (root) => `(() => {
  const r = ${root};
  if (!r) return false;
  const vis = [...r.querySelectorAll('img')].filter((i) => {
    const b = i.getBoundingClientRect();
    return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight && getComputedStyle(i).visibility !== 'hidden';
  });
  return vis.every((i) => i.complete);
})()`;

async function main() {
  const shell = fs.readFileSync(SHELL_JS, 'utf8');
  const exe = findBrowser();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'husen-shots-'));
  console.log(`[shots] browser  ${exe}`);
  console.log(`[shots] store    ${STORE_URL}`);

  const headlessShell = /headless-shell/i.test(path.basename(exe));
  const browser = spawn(exe, [
    headlessShell ? '--headless' : '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars',
    '--mute-audio', '--disable-background-networking', '--disable-sync', '--lang=en-US',
    // Keep the memory footprint small (one renderer, no extra site-isolation processes).
    '--renderer-process-limit=1', '--disable-site-isolation-trials', '--disable-component-update',
    '--disable-features=site-per-process,Translate,OptimizationHints,MediaRouter',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  browser.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  let exited = null;
  browser.on('exit', (code) => { exited = code; });

  let cdp;
  try {
    // DevTools prints "DevTools listening on ws://…" and writes <profile>/DevToolsActivePort.
    const portFile = path.join(profile, 'DevToolsActivePort');
    const startupMs = Number(arg('startup-timeout', '600')) * 1000; // slow, low-memory machines can take minutes
    const end = Date.now() + startupMs;
    let port = null;
    while (!port) {
      const m = stderr.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
      if (m) port = m[1];
      else if (fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n').length >= 2) {
        port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
      } else if (exited !== null) {
        throw new Error(`Browser exited (code ${exited}) before DevTools started.\n${stderr.trim()}`);
      } else if (Date.now() > end) {
        throw new Error(`Browser did not start DevTools within ${startupMs / 1000}s (try closing other apps, or --startup-timeout=900).\n${stderr.trim()}`);
      } else await sleep(250);
    }
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page');
    if (!page) throw new Error('No page target');
    const major = String(version.Browser || '').split('/')[1]?.split('.')[0] || '131';

    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', VIEWPORT);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await cdp.send('Network.enable');
    await cdp.send('Network.setUserAgentOverride', {
      userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36 HusenAndroidApp/1.0`,
      platform: 'Android',
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: shell });

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const shots = [];
    const capture = async (name) => {
      await cdp.eval('document.fonts ? document.fonts.ready.then(() => true) : true');
      await sleep(1200); // let open/close transitions finish
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const file = path.join(OUT_DIR, name);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      const s = pngSize(file);
      if (s.width !== 1080 || s.height !== 1920) throw new Error(`${name} is ${s.width}×${s.height}, expected 1080×1920`);
      shots.push(`${path.relative(APP_DIR, file)}  ${s.width}×${s.height}  ${(s.bytes / 1024).toFixed(0)} KB`);
      console.log(`[shots] saved    ${shots[shots.length - 1]}`);
    };

    const GRID_READY = `document.querySelectorAll('#productGrid .product-card').length > 0`;
    const GATE_OPEN = `(() => { const g = document.getElementById('languageGate'); return !!g && getComputedStyle(g).display !== 'none' && !g.classList.contains('hidden'); })()`;
    const VIEW_OPEN = `document.getElementById('tgProductView').classList.contains('open')`;
    const CART_COUNT = `(() => { try { return JSON.parse(localStorage.getItem('hom_cart') || '[]').length; } catch (e) { return 0; } })()`;
    const warn = (e) => console.log('[shots] warning: ' + e.message + ' (capturing anyway)');

    // First launch shows the store's language picker: choose English, as a new user would.
    const chooseEnglish = async () => {
      if (!(await cdp.eval(GATE_OPEN))) return;
      await cdp.eval(`document.querySelector('#languageGate .gate-lang-btn[data-lang="en"]').click(), true`);
      await cdp.waitFor(`!${GATE_OPEN}`, 'the language picker to close', 30000);
      console.log('[shots] language English');
    };
    // Runs a step. If the store reloads itself during the step (even if the step "succeeded"),
    // waits for the page to settle and redoes the step, so no shot shows a half-loaded page.
    const step = async (label, fn) => {
      for (let attempt = 1; ; attempt++) {
        const navBefore = cdp.lastNavigation;
        let error = null;
        try { await chooseEnglish(); await fn(); } catch (e) { error = e; }
        const reloaded = cdp.lastNavigation !== navBefore || (error && NAV_ERROR.test(error.message));
        if (!reloaded) { if (error) throw error; return; }
        if (attempt >= 4) throw error || new Error(`The page kept reloading during "${label}"`);
        console.log(`[shots] page reloaded during "${label}", retrying`);
        await cdp.settle(GRID_READY, 'the product grid');
      }
    };
    const openProduct = async () => {
      const id = await cdp.eval(`(() => {
        const cards = [...document.querySelectorAll('#productGrid .product-card')];
        const good = cards.find((c) => { const i = c.querySelector('img.product-img'); return i && i.naturalWidth > 0 && !/storage1\\.jpg/.test(i.src); }) || cards[0];
        return good.getAttribute('data-id');
      })()`);
      await cdp.eval(`document.querySelector('#productGrid .product-card[data-id="${id}"]').click(), true`);
      await cdp.waitFor(VIEW_OPEN, 'the product view');
      await cdp.waitFor(imagesReady(`document.getElementById('tgProductView')`), 'product photos', 120000).catch(warn);
    };

    // Warm-up visit: the store's first-visit cache-buster redirect and the service worker's
    // takeover reload happen here, not in the middle of a screenshot.
    await cdp.send('Page.navigate', { url: STORE_URL });
    await cdp.settle(GRID_READY, 'the product grid', 240000);
    await cdp.waitFor(`!('serviceWorker' in navigator) || !!navigator.serviceWorker.controller`, 'the service worker', 90000)
      .catch(() => console.log('[shots] note: service worker did not take control (continuing)'));
    await cdp.settle(GRID_READY, 'the product grid', 180000, 8000);
    await step('language', async () => {});

    // Second, normal visit: what a returning app user sees.
    await cdp.send('Page.navigate', { url: STORE_URL });
    await cdp.settle(GRID_READY, 'the product grid', 240000, 8000);

    // 1 — Home: header, search, categories and the first products
    await step('home', async () => {
      if (await cdp.eval(GATE_OPEN)) throw new Error('The language picker still covers the page');
      const admin = await cdp.eval(`(() => { const b = document.getElementById('openAdminBtn'); return !!b && getComputedStyle(b).display !== 'none'; })()`);
      if (admin) throw new Error('Admin button is visible: the native shell script was not applied');
      await cdp.eval('window.scrollTo(0, 0), true');
      await cdp.waitFor(imagesReady('document.body'), 'home images', 120000).catch(warn);
      await capture('01-home.png');
    });

    // 2 — Product view: the first product whose photo loaded (not the placeholder)
    await step('product', async () => {
      if (!(await cdp.eval(VIEW_OPEN))) await openProduct();
      await capture('02-product.png');
    });

    // 3 — Cart: add the product (the cart lives in localStorage only) and open the cart drawer
    await step('cart', async () => {
      if (!(await cdp.eval(VIEW_OPEN)) && !(await cdp.eval(CART_COUNT))) await openProduct();
      if (await cdp.eval(VIEW_OPEN)) {
        await cdp.eval(`document.getElementById('tgAddToCartBtn').click(), true`);
        await cdp.waitFor(`!${VIEW_OPEN}`, 'the product view to close');
        await sleep(600);
      }
      await cdp.eval(`document.getElementById('openCartBtn').click(), true`);
      await cdp.waitFor(`document.getElementById('cartBackdrop').classList.contains('open')`, 'the cart');
      await cdp.waitFor(imagesReady(`document.getElementById('cartBackdrop')`), 'cart images', 120000).catch(warn);
      // Let the "Added to your cart!" toast disappear so it doesn't cover the shot.
      await cdp.waitFor(`document.querySelectorAll('.toast').length === 0`, 'the toast to fade', 15000).catch(warn);
      await capture('03-cart.png');
    });

    console.log(`\n[shots] done: ${shots.length} screenshots in ${path.relative(APP_DIR, OUT_DIR)}`);
  } catch (e) {
    // Leave evidence of what the page looked like when it failed.
    if (cdp) {
      try {
        const state = await cdp.eval(`({ url: location.href, readyState: document.readyState,
          cards: document.querySelectorAll('#productGrid .product-card').length,
          grid: !!document.getElementById('productGrid'), text: (document.body ? document.body.innerText : '').slice(0, 300) })`);
        console.log('[shots] page state at failure:', JSON.stringify(state, null, 1));
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const dbg = path.join(os.tmpdir(), 'husen-shots-failure.png');
        fs.writeFileSync(dbg, Buffer.from(data, 'base64'));
        console.log(`[shots] failure screenshot: ${dbg}`);
      } catch (e2) { console.log('[shots] (could not read page state: ' + e2.message + ')'); }
    }
    throw e;
  } finally {
    try {
      if (cdp) { cdp.send('Browser.close').catch(() => {}); await sleep(800); cdp.ws.close(); }
    } catch (e) { /* ignore */ }
    try { browser.kill(); } catch (e) { /* ignore */ }
    await sleep(800);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { /* temp dir */ }
  }
}

main().then(() => process.exit(0), (e) => { console.error('[shots] failed:', e.message); process.exit(1); });
