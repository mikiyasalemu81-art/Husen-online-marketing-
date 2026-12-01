/*
 * Husen Android app — native-only page shell.
 *
 * Injected by MainActivity into the live storefront ONLY inside the Android app
 * (WebViewCompat.addDocumentStartJavaScript, store origins only). It never ships with
 * the website, so the public site is byte-for-byte unchanged.
 *
 *  1. Hides the "🔐 Shop Admin Portal" trigger and the admin modal.
 *  2. Redirects any /admin URL back to the storefront home.
 *  3. Hides the website's own "Install app" (PWA) prompts — the user already has the app.
 *  4. Exposes window.__husenNativeBack() so the hardware back button closes an open
 *     cart / checkout / product sheet before navigating history.
 *
 * Lives in android/app/src/main/assets (outside assets/public, so `cap sync` never touches it).
 */
(function () {
  'use strict';
  if (window.__husenNativeShell) return;
  window.__husenNativeShell = true;

  // ---- 2. Admin routes are not part of the customer app
  var path = (location.pathname || '/').replace(/\/+$/, '').toLowerCase();
  if (path === '/admin' || path === '/admin.html' || path.indexOf('/admin/') === 0) {
    location.replace('/');
    return;
  }

  // ---- 3. Reuse the website's existing "already installed" flag → its install UI stays hidden
  try { localStorage.setItem('hom_app_installed', 'true'); } catch (e) {}

  // ---- 1 + 3. CSS applied before first paint (no flash of the admin button)
  var CSS = [
    '#openAdminBtn',          // footer "🔐 Shop Admin Portal" trigger
    '#adminBackdrop',         // admin login / dashboard modal
    '#productEditorBackdrop', // admin product editor
    '#linkToAdminApp',        // "📱 Admin PWA" link
    '#headerInstallBtn',      // PWA install button
    '#installBanner',         // PWA install banner
    '#iosInstallSheet',       // iOS add-to-home-screen sheet
    '#inAppBrowserModal'      // "open in Chrome to install" sheet
  ].join(',') + '{display:none!important;visibility:hidden!important;pointer-events:none!important}';

  function addStyle() {
    if (document.getElementById('husen-native-shell-css')) return true;
    var root = document.head || document.documentElement;
    if (!root) return false;
    var s = document.createElement('style');
    s.id = 'husen-native-shell-css';
    s.textContent = CSS;
    root.appendChild(s);
    document.documentElement.classList.add('husen-native-app');
    return true;
  }
  if (!addStyle()) {
    var mo = new MutationObserver(function () { if (addStyle()) mo.disconnect(); });
    mo.observe(document, { childList: true, subtree: true });
  }

  // Belt and braces: if anything still tries to open the admin modal, close it again.
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('#openAdminBtn, #linkToAdminApp, a[href^="/admin"]');
    if (t) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // ---- 4. Hardware back button support
  // [overlay id, the site's own close/continue button id] — topmost first.
  var OVERLAYS = [
    ['successBackdrop', 'continueShoppingBtn'],
    ['chapaModalBackdrop', 'closeChapaModalBtn'],
    ['checkoutBackdrop', 'closeCheckoutBtn'],
    ['cartBackdrop', 'closeCartBtn'],
    ['tgProductView', 'closeTgViewBtn']
  ];

  function isOpen(el) {
    return !!el && el.getAttribute('aria-hidden') === 'false' &&
      (el.classList.contains('open') || el.classList.contains('active'));
  }

  window.__husenNativeBack = function () {
    try {
      for (var i = 0; i < OVERLAYS.length; i++) {
        var el = document.getElementById(OVERLAYS[i][0]);
        if (isOpen(el)) {
          var btn = document.getElementById(OVERLAYS[i][1]);
          if (btn) btn.click();
          else { el.classList.remove('open', 'active'); el.setAttribute('aria-hidden', 'true'); }
          return true;
        }
      }
      var lang = document.getElementById('headerLangDropdown');
      if (lang && lang.getAttribute('aria-hidden') === 'false') {
        lang.setAttribute('aria-hidden', 'true');
        lang.classList.remove('open');
        return true;
      }
    } catch (e) {}
    return false;
  };
})();
