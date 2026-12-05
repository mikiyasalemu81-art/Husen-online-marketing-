import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Husen Online Marketing — Android customer app.
 *
 * The app is a native container around the LIVE storefront (server.url). The website's source,
 * design and routing are not copied or modified: every web deploy shows up in the app instantly,
 * and catalog edits made in the admin portal appear within the storefront's normal 2s polling.
 *
 * Native-only behaviour (admin trigger hidden, PWA install prompts hidden, back button, splash)
 * lives in android/app/src/main/java/.../MainActivity.java and assets/husen-native-shell.js.
 *
 * Point a dev build at another server (e.g. the local serve.js through the emulator):
 *   HUSEN_APP_URL=http://10.0.2.2:3000 npx cap sync android
 */
const LIVE_STORE_URL = 'https://www.husenonlinemarketing.com';
const serverUrl = (process.env.HUSEN_APP_URL || LIVE_STORE_URL).replace(/\/+$/, '');
const isCleartextDevServer = serverUrl.startsWith('http://');

const config: CapacitorConfig = {
  appId: 'com.husenonlinemarketing.app',
  appName: 'Husen Online Marketing',
  webDir: 'www',

  server: {
    url: serverUrl,
    // HTTPS only in production. Cleartext is enabled solely for an explicit http:// dev URL.
    cleartext: isCleartextDevServer,
    // Bundled page shown (from www/) when the store cannot be reached.
    errorPath: 'offline.html',
    // Hosts that stay INSIDE the app. Everything else (Telegram, TikTok, tel:, maps…) opens in
    // its own Android app/browser, which is the expected native behaviour.
    allowNavigation: [
      'husenonlinemarketing.com',
      'www.husenonlinemarketing.com',
      'checkout.chapa.co',
      '*.chapa.co',
    ],
  },

  android: {
    // Lets the server/analytics tell app traffic apart. The website does not depend on it.
    appendUserAgent: 'HusenAndroidApp/1.0',
    allowMixedContent: false,
    // Remote debugging (chrome://inspect) only for dev builds pointed at a local server.
    webContentsDebuggingEnabled: isCleartextDevServer,
  },

  plugins: {
    // Capacitor 8 core plugin: draws content below the status bar / above the gesture bar
    // (Android 15+ edge-to-edge) without needing viewport-fit=cover on the website.
    SystemBars: {
      insetsHandling: 'css',
      style: 'LIGHT', // dark icons on the store's light (#faf7f5) header
    },
  },
};

export default config;
