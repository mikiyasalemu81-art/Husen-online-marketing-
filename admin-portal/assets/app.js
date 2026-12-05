/*
 * Husen Admin Portal — UI.
 * Standalone replacement for the website's built-in admin modal. Same backend, same data,
 * same save semantics (see app.js in the store: handleSaveProduct / stock toggle / delete).
 */
(function () {
  'use strict';

  var CFG = window.HUSEN_ADMIN_CONFIG || {};
  var API = window.HusenAPI;
  var STORE_URL = String(CFG.storeUrl || '').replace(/\/+$/, '');
  var SESSION_KEY = 'husen_admin_portal_session';
  var DEFAULT_PHOTO = 'public/images/storage1.jpg'; // same default the store admin uses
  var FALLBACK_IMG = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#f1ece8"/>' +
    '<path d="M28 30h24v22H28z M33 30a7 7 0 0 1 14 0" fill="none" stroke="#d92a2a" stroke-width="2.5" stroke-linejoin="round"/></svg>');

  var S = {
    user: null,
    products: [],
    productsJson: '',
    orders: [],
    categories: [],
    filter: 'all',
    q: '',
    orderQ: '',
    tab: 'products',
    pendingStock: {},       // id -> true while a stock PUT is in flight
    saving: false,
    lastSync: 0,
    syncError: false,
    timers: [],
    ed: { photos: [], uploads: [], nextUploadId: 1 }
  };

  // ------------------------------------------------------------------ helpers
  var $ = function (id) { return document.getElementById(id); };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function loc(obj, lang) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    return obj[lang] || obj.en || obj.am || obj.om || '';
  }

  var nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  function etb(n) { return nf.format(Number(n) || 0) + ' ETB'; }

  function photoUrl(p) {
    if (p && typeof p === 'object') return p.secure_url || p.url || '';
    return typeof p === 'string' ? p.trim() : '';
  }

  function imgSrc(p) {
    var u = photoUrl(p);
    if (!u || u === '[object Object]' || u.indexOf('blob:') === 0) return FALLBACK_IMG;
    if (/^(https?:|data:)/i.test(u)) return u;
    return STORE_URL + '/' + u.replace(/^\/+/, '');
  }

  function timeAgo(ts) {
    var s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 5) return 'just now';
    if (s < 60) return s + 's ago';
    var m = Math.round(s / 60);
    return m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago';
  }

  function toast(msg, kind) {
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || 'ok');
    el.textContent = msg;
    $('toasts').appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, kind === 'err' ? 5200 : 3200);
    setTimeout(function () { el.remove(); }, kind === 'err' ? 5600 : 3600);
  }

  function setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.dataset.label || btn.textContent;
      btn.textContent = label || 'Working…';
      btn.disabled = true;
    } else {
      btn.textContent = btn.dataset.label || btn.textContent;
      delete btn.dataset.label;
      btn.disabled = false;
    }
  }

  // Broken product photos fall back to a neutral placeholder (no inline handlers → strict CSP).
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.dataset.fb !== '1' && t.src !== FALLBACK_IMG) {
      t.dataset.fb = '1';
      t.src = FALLBACK_IMG;
    }
  }, true);

  // Show/hide password buttons
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-toggle-pw]');
    if (!b) return;
    var input = $(b.getAttribute('data-toggle-pw'));
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.textContent = show ? 'Hide' : 'Show';
    b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  // ------------------------------------------------------------------ session
  // The session keeps the signed token from /api/admin/login. The server decides how long it is
  // valid (about 12 hours); after that the portal asks for the password again.
  function saveSession(user, remember, token) {
    var payload = JSON.stringify({ user: user, token: token || null, at: Date.now(), remember: !!remember });
    try {
      sessionStorage.setItem(SESSION_KEY, payload);
      if (remember) localStorage.setItem(SESSION_KEY, payload);
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
    API.setToken(token || null);
  }

  function loadSession() {
    var maxAge = (Number(CFG.rememberDays) || 14) * 86400000;
    var stores = [];
    try { stores.push(sessionStorage); } catch (e) {}
    try { stores.push(localStorage); } catch (e) {}
    for (var i = 0; i < stores.length; i++) {
      try {
        var raw = stores[i].getItem(SESSION_KEY);
        if (!raw) continue;
        var s = JSON.parse(raw);
        if (!s || !s.user || !s.user.username) continue;
        if (s.remember && Date.now() - (s.at || 0) > maxAge) { stores[i].removeItem(SESSION_KEY); continue; }
        // No token (saved before sign-in tokens existed) or an expired one → sign in again.
        if (!s.token || API.tokenExpiry(s.token) <= Date.now() + 60000) { stores[i].removeItem(SESSION_KEY); continue; }
        saveSession(s.user, s.remember, s.token); // slide the expiry window
        return s.user;
      } catch (e) {}
    }
    return null;
  }

  function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    API.setToken(null);
  }

  // ------------------------------------------------------------------ auth UI
  // Use the real account list once signed in (the login screen falls back to owner/staff in the markup).
  function loadAccounts() {
    API.listUsers().then(function (d) {
      if (!d || !Array.isArray(d.users) || !d.users.length) return;
      var users = d.users.slice().sort(function (a, b) { return (a.role === 'owner' ? 0 : 1) - (b.role === 'owner' ? 0 : 1); });
      $('loginAccount').innerHTML = users.map(function (u) {
        var label = u.role === 'owner' ? 'Store Owner (ሁሴን)' : (u.name || u.username);
        return '<option value="' + esc(u.username) + '">' + esc(label) + (u.role === 'owner' ? '' : ' — ' + esc(u.username)) + '</option>';
      }).join('');
      var staff = users.filter(function (u) { return u.role !== 'owner'; });
      if (staff.length) {
        $('staffSelect').innerHTML = staff.map(function (u) {
          return '<option value="' + esc(u.username) + '">' + esc(u.username) + ' (' + esc(u.name || 'Staff') + ')</option>';
        }).join('');
      }
    }).catch(function () {});
  }

  function initAuthScreen() {
    $('authStoreLink').href = STORE_URL || '#';
    $('topStoreLink').href = STORE_URL || '#';

    // Session expired or rejected by the server → back to the login screen.
    API.onUnauthorized(function () {
      if (S.user) logout('Your session has expired. Please sign in again.');
    });

    $('loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var username = $('loginAccount').value;
      var password = $('loginPassword').value.trim();
      var errEl = $('loginError');
      errEl.hidden = true;
      if (!password) {
        errEl.textContent = 'Enter your password.';
        errEl.hidden = false;
        $('loginPassword').focus();
        return;
      }
      setBusy($('loginSubmit'), true, 'Signing in…');
      try {
        var d = await API.login(username, password);
        if (!d.user) throw new Error('Unexpected server response');
        $('loginPassword').value = '';
        saveSession(d.user, $('loginRemember').checked, d.token);
        enterApp(d.user, true);
      } catch (err) {
        errEl.textContent = err.status === 401 ? 'Incorrect account or password.' : err.message;
        errEl.hidden = false;
        $('loginPassword').select();
      } finally {
        setBusy($('loginSubmit'), false);
      }
    });
  }

  function enterApp(user, fresh) {
    S.user = user;
    $('authScreen').hidden = true;
    $('appShell').hidden = false;
    var isOwner = user.role === 'owner';
    $('userChip').textContent = (isOwner ? 'Owner' : 'Staff') + ' · ' + user.username;
    $('acctUsername').textContent = user.username;
    $('acctRole').textContent = isOwner ? 'Owner (ሁሴን)' : 'Staff member';
    $('staffResetForm').hidden = !isOwner;
    if (fresh) toast('Welcome, ' + (user.name || user.username) + '.');

    var fromHash = (location.hash || '').replace('#', '');
    switchTab(['products', 'orders', 'activity', 'payments', 'account'].indexOf(fromHash) >= 0 ? fromHash : 'products');

    refreshProducts(true);
    refreshOrders();
    loadSettings();
    loadCategories();
    loadAccounts();
    startPolling();
  }

  function logout(msg) {
    clearSession();
    stopPolling();
    S.user = null;
    if ($('editorDialog').open) $('editorDialog').close();
    $('appShell').hidden = true;
    $('authScreen').hidden = false;
    if (msg) toast(msg, 'info');
    setTimeout(function () { $('loginPassword').focus(); }, 50);
  }

  // ------------------------------------------------------------------ polling
  function startPolling() {
    stopPolling();
    S.timers.push(setInterval(function () {
      if (document.visibilityState === 'visible') refreshProducts(false);
    }, Number(CFG.productPollMs) || 5000));
    S.timers.push(setInterval(function () {
      if (document.visibilityState === 'visible') refreshOrders(true);
    }, Number(CFG.orderPollMs) || 30000));
    S.timers.push(setInterval(renderLiveStatus, 5000));
  }

  function stopPolling() {
    S.timers.forEach(clearInterval);
    S.timers = [];
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && S.user) refreshProducts(false);
  });

  function renderLiveStatus() {
    var el = $('liveStatus');
    if (S.syncError) {
      el.className = 'live err';
      $('liveStatusText').textContent = 'Offline — retrying';
    } else if (S.lastSync) {
      el.className = 'live ok';
      $('liveStatusText').textContent = 'Live · synced ' + timeAgo(S.lastSync);
    }
  }

  // ------------------------------------------------------------------ products
  function setProducts(list) {
    if (!Array.isArray(list)) return;
    var json = JSON.stringify(list);
    S.lastSync = Date.now();
    S.syncError = false;
    renderLiveStatus();
    if (json === S.productsJson) return;
    S.products = list;
    S.productsJson = json;
    renderProducts();
    renderMetrics();
    refreshCategoryOptions();
  }

  async function refreshProducts(showErrors) {
    // Do not overwrite optimistic UI while a write is in flight.
    if (S.saving || Object.keys(S.pendingStock).length) return;
    try {
      var d = await API.getProducts();
      if (S.saving || Object.keys(S.pendingStock).length) return;
      setProducts(d.products);
    } catch (err) {
      S.syncError = true;
      renderLiveStatus();
      if (showErrors) {
        toast('Could not load products: ' + err.message, 'err');
        if (!S.products.length) $('productList').innerHTML = '<div class="empty">Could not load the catalog. <button type="button" class="link" data-action="retry-products">Try again</button></div>';
      }
    }
  }

  function filteredProducts() {
    var q = S.q.trim().toLowerCase();
    return S.products.filter(function (p) {
      var inStock = p.inStock !== false;
      if (S.filter === 'in' && !inStock) return false;
      if (S.filter === 'out' && inStock) return false;
      if (!q) return true;
      var hay = [loc(p.name, 'en'), loc(p.name, 'am'), loc(p.name, 'om'), p.category || ''].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function renderProducts() {
    var list = filteredProducts();
    $('tabProductsCount').textContent = S.products.length;
    var root = $('productList');
    if (!list.length) {
      root.innerHTML = '<div class="empty">' + (S.products.length ? 'No products match this search or filter.' : 'No products yet. Use “+ Add product” to create one.') + '</div>';
      return;
    }
    root.innerHTML = list.map(function (p) {
      var name = loc(p.name, 'en') || '(untitled)';
      var inStock = p.inStock !== false;
      var photos = Array.isArray(p.images) ? p.images.length : 0;
      var pending = !!S.pendingStock[p.id];
      return '' +
        '<article class="prod' + (inStock ? '' : ' is-out') + '" data-id="' + esc(p.id) + '">' +
          '<img class="prod-thumb" src="' + esc(imgSrc(p.images && p.images[0])) + '" alt="" loading="lazy" width="64" height="64">' +
          '<div class="prod-main">' +
            '<h3 class="prod-name"><button type="button" class="link-plain" data-action="edit" data-id="' + esc(p.id) + '">' + esc(name) + '</button></h3>' +
            '<p class="prod-meta"><span class="price">' + etb(p.price) + '</span><span>' + esc(p.category || 'general') + '</span><span>' + photos + ' photo' + (photos === 1 ? '' : 's') + '</span></p>' +
          '</div>' +
          '<div class="prod-actions">' +
            '<label class="stock" title="Show on store">' +
              '<span class="switch"><input type="checkbox" class="stock-toggle" data-id="' + esc(p.id) + '"' + (inStock ? ' checked' : '') + (pending ? ' disabled' : '') + ' aria-label="In stock: ' + esc(name) + '"><i></i></span>' +
              '<span class="stock-label">' + (inStock ? 'In stock' : 'Out of stock') + '</span>' +
            '</label>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="' + esc(p.id) + '">Edit</button>' +
            '<button type="button" class="btn btn-ghost btn-sm btn-danger-ghost" data-action="delete" data-id="' + esc(p.id) + '" aria-label="Delete ' + esc(name) + '">Delete</button>' +
          '</div>' +
        '</article>';
    }).join('');
  }

  function renderMetrics() {
    var inStock = S.products.filter(function (p) { return p.inStock !== false; }).length;
    $('mProducts').textContent = S.products.length;
    $('mInStock').textContent = inStock;
    $('mOutStock').textContent = S.products.length - inStock;
    $('mOrders').textContent = S.orders.length;
    $('mRevenue').textContent = etb(S.orders.reduce(function (s, o) { return s + (Number(o.total) || 0); }, 0));
    $('tabOrdersCount').textContent = S.orders.length;
  }

  function findProduct(id) {
    for (var i = 0; i < S.products.length; i++) if (String(S.products[i].id) === String(id)) return S.products[i];
    return null;
  }

  async function toggleStock(id, inStock) {
    var p = findProduct(id);
    if (!p) return;
    var name = loc(p.name, 'en');
    S.pendingStock[id] = true;
    p.inStock = inStock;          // optimistic
    renderProducts();
    renderMetrics();
    try {
      var d = await API.updateProduct(id, { inStock: inStock });
      delete S.pendingStock[id];
      if (Array.isArray(d.products)) { S.productsJson = ''; setProducts(d.products); }
      else renderProducts();
      toast(name + ' is now ' + (inStock ? 'in stock' : 'out of stock') + '.');
    } catch (err) {
      delete S.pendingStock[id];
      p.inStock = !inStock;       // revert
      renderProducts();
      renderMetrics();
      toast('Stock update failed: ' + err.message, 'err');
    }
  }

  // Resolves from the button click / Esc directly (the dialog 'close' event is dispatched
  // asynchronously and can lag in throttled or background tabs).
  function confirmDialog(title, text, okLabel) {
    return new Promise(function (resolve) {
      var dlg = $('confirmDialog');
      var settled = false;
      $('confirmTitle').textContent = title;
      $('confirmText').textContent = text;
      $('confirmOk').textContent = okLabel || 'Delete';

      function finish(ok) {
        if (settled) return;
        settled = true;
        dlg.removeEventListener('click', onClick);
        dlg.removeEventListener('cancel', onCancel);
        if (dlg.open) dlg.close(ok ? 'ok' : 'cancel');
        resolve(ok);
      }
      function onClick(e) {
        var b = e.target.closest('button[value]');
        if (!b) return;
        e.preventDefault();
        finish(b.value === 'ok');
      }
      function onCancel(e) { e.preventDefault(); finish(false); }

      dlg.addEventListener('click', onClick);
      dlg.addEventListener('cancel', onCancel);
      dlg.showModal();
    });
  }

  async function removeProduct(id) {
    var p = findProduct(id);
    if (!p) return;
    var name = loc(p.name, 'en');
    var ok = await confirmDialog('Delete product?', '“' + name + '” will be permanently removed from the website and the Android app. This cannot be undone.', 'Delete');
    if (!ok) return;
    S.saving = true;
    try {
      var d = await API.deleteProduct(id);
      S.saving = false;
      if (Array.isArray(d.products)) { S.productsJson = ''; setProducts(d.products); }
      else { S.products = S.products.filter(function (x) { return String(x.id) !== String(id); }); S.productsJson = ''; setProducts(S.products.slice()); }
      toast('“' + name + '” deleted.');
    } catch (err) {
      S.saving = false;
      toast('Delete failed: ' + err.message, 'err');
    }
  }

  // ------------------------------------------------------------------ editor
  function refreshCategoryOptions() {
    var set = {};
    S.products.forEach(function (p) { var c = (p.category || '').trim(); if (c) set[c.toLowerCase()] = c; });
    S.categories.forEach(function (c) {
      var n = typeof c === 'string' ? c : (c && (c.name || c.id || c.slug));
      if (n) set[String(n).toLowerCase()] = set[String(n).toLowerCase()] || String(n);
    });
    ['Kitchen', 'Home', 'Beauty', 'Health'].forEach(function (c) { set[c.toLowerCase()] = set[c.toLowerCase()] || c; });
    $('categoryOptions').innerHTML = Object.keys(set).sort().map(function (k) { return '<option value="' + esc(set[k]) + '">'; }).join('');
  }

  async function loadCategories() {
    try {
      var d = await API.getCategories();
      if (Array.isArray(d.categories)) { S.categories = d.categories; refreshCategoryOptions(); }
    } catch (e) {}
  }

  function openEditor(p) {
    var ed = S.ed;
    ed.photos = p && Array.isArray(p.images) ? p.images.slice() : [];
    ed.uploads = [];
    $('edId').value = p ? p.id : '';
    $('editorTitle').textContent = p ? 'Edit product' : 'Add product';
    $('edName').value = p ? loc(p.name, 'en') : '';
    $('edCategory').value = p ? (p.category || '') : '';
    $('edPrice').value = p ? p.price : '';
    $('edDesc').value = p ? loc(p.fullDesc || p.spec, 'en') : '';
    $('edInStock').checked = p ? p.inStock !== false : true;
    var ct = p && p.categoryTranslations;
    $('edCatAm').value = ct ? (ct.am || '') : '';
    $('edCatOm').value = ct ? (ct.om || '') : '';
    $('edCatEn').value = ct ? (ct.en || '') : '';
    $('edTransBox').open = !!ct;
    renderThumbs();
    renderUploads();
    $('editorDialog').showModal();
    $('editorDialog').querySelector('.sheet-body').scrollTop = 0;
    setTimeout(function () { $('edName').focus(); }, 60);
  }

  function editorUploading() { return S.ed.uploads.some(function (u) { return u.status === 'uploading'; }); }
  function editorFailed() { return S.ed.uploads.some(function (u) { return u.status === 'failed'; }); }

  function updateSaveButton() {
    var btn = $('editorSave');
    var isEdit = !!$('edId').value;
    if (S.saving) return;
    if (editorUploading()) { btn.disabled = true; btn.textContent = 'Uploading photos…'; }
    else if (editorFailed()) { btn.disabled = true; btn.textContent = 'Retry or remove failed photos'; }
    else { btn.disabled = false; btn.textContent = isEdit ? 'Save changes' : 'Publish product'; }
  }

  function renderThumbs() {
    var ph = S.ed.photos;
    var root = $('edThumbs');
    if (!ph.length) {
      root.innerHTML = '<p class="hint thumbs-empty">No photos yet. Upload at least one — otherwise the default store photo is used.</p>';
    } else {
      root.innerHTML = ph.map(function (p, i) {
        return '' +
          '<figure class="thumb' + (i === 0 ? ' is-cover' : '') + '">' +
            (i === 0 ? '<span class="cover-tag">Cover</span>' : '') +
            '<img src="' + esc(imgSrc(p)) + '" alt="Photo ' + (i + 1) + '">' +
            '<figcaption>' +
              '<button type="button" data-ph="left" data-i="' + i + '" aria-label="Move left"' + (i === 0 ? ' disabled' : '') + '>◀</button>' +
              (i === 0 ? '' : '<button type="button" data-ph="cover" data-i="' + i + '">Cover</button>') +
              '<button type="button" data-ph="right" data-i="' + i + '" aria-label="Move right"' + (i === ph.length - 1 ? ' disabled' : '') + '>▶</button>' +
              '<button type="button" data-ph="remove" data-i="' + i + '" class="rm" aria-label="Remove photo">✕</button>' +
            '</figcaption>' +
          '</figure>';
      }).join('');
    }
    updateSaveButton();
  }

  function renderUploads() {
    var root = $('edUploads');
    root.innerHTML = S.ed.uploads.map(function (u) {
      if (u.status === 'failed') {
        return '<div class="up failed"><span class="up-name">' + esc(u.name) + '</span><span class="up-err">' + esc(u.error) + '</span>' +
          '<button type="button" class="link" data-up="retry" data-uid="' + u.id + '">Retry</button>' +
          '<button type="button" class="link" data-up="dismiss" data-uid="' + u.id + '">Remove</button></div>';
      }
      return '<div class="up"><span class="up-name">' + esc(u.name) + '</span><progress class="bar" max="100" value="' + u.pct + '"></progress><span class="up-pct">' + u.pct + '%</span></div>';
    }).join('');
    updateSaveButton();
  }

  function startUpload(entry) {
    entry.status = 'uploading';
    entry.pct = 0;
    entry.error = '';
    renderUploads();
    API.uploadPhoto(entry.file, function (pct) {
      entry.pct = pct;
      renderUploads();
    }).then(function (res) {
      S.ed.uploads = S.ed.uploads.filter(function (u) { return u !== entry; });
      S.ed.photos.push({ secure_url: res.secure_url, public_id: res.public_id });
      renderUploads();
      renderThumbs();
      if (!editorUploading() && !editorFailed()) toast('Photos uploaded.');
    }).catch(function (err) {
      entry.status = 'failed';
      entry.error = err.message || 'Upload failed';
      renderUploads();
      toast('Upload failed for ' + entry.name + '. Retry or remove it.', 'err');
    });
  }

  async function saveEditor(e) {
    e.preventDefault();
    if (editorUploading()) return toast('Wait for photos to finish uploading.', 'info');
    if (editorFailed()) return toast('Retry or remove the failed photo uploads first.', 'info');

    var id = $('edId').value;
    var name = $('edName').value.trim();
    var category = $('edCategory').value.trim();
    var price = parseFloat($('edPrice').value);
    var desc = $('edDesc').value.trim();
    var inStock = $('edInStock').checked;

    if (!name) { toast('Product name is required.', 'err'); return $('edName').focus(); }
    if (!category) { toast('Category is required.', 'err'); return $('edCategory').focus(); }
    if (isNaN(price) || price <= 0) { toast('Enter a valid price in ETB.', 'err'); return $('edPrice').focus(); }

    var catAm = $('edCatAm').value.trim();
    var catOm = $('edCatOm').value.trim();
    var catEn = $('edCatEn').value.trim();
    var categoryTranslations = (catAm || catOm || catEn) ? { en: catEn || category, am: catAm || category, om: catOm || category } : null;

    var urls = S.ed.photos.map(photoUrl).filter(function (u) { return u && u.indexOf('blob:') !== 0 && u.indexOf('data:') !== 0; });
    var images = urls.length ? urls : [DEFAULT_PHOTO];
    var imagePublicIds = S.ed.photos.map(function (p) { return (p && typeof p === 'object') ? (p.public_id || '') : ''; }).filter(Boolean);

    var payload;
    if (id) {
      var existing = findProduct(id);
      if (!existing) { toast('This product no longer exists (deleted elsewhere?). Refreshing…', 'err'); $('editorDialog').close(); return refreshProducts(true); }
      // Same multilingual merge rules as the store's built-in admin: keep a distinct
      // Amharic / Oromo translation, otherwise mirror the English value.
      var keep = function (prev, val) {
        prev = (prev && typeof prev === 'object') ? prev : {};
        return Object.assign({}, prev, {
          en: val,
          am: (prev.am && prev.am !== prev.en) ? prev.am : val,
          om: (prev.om && prev.om !== prev.en) ? prev.om : val
        });
      };
      payload = Object.assign({}, existing, {
        category: category,
        categoryTranslations: categoryTranslations,
        price: price,
        inStock: inStock,
        images: images,
        imagePublicIds: imagePublicIds,
        name: keep(existing.name, name),
        spec: keep(existing.spec, desc),
        fullDesc: keep(existing.fullDesc, desc)
      });
    } else {
      payload = {
        id: 'prod-' + Date.now(),
        category: category,
        categoryTranslations: categoryTranslations,
        price: price,
        inStock: inStock,
        images: images,
        imagePublicIds: imagePublicIds,
        name: { en: name, am: name, om: name },
        spec: { en: desc, am: desc, om: desc },
        fullDesc: { en: desc, am: desc, om: desc },
        badge: { en: 'New', am: 'አዲስ', om: 'Haaraa' }
      };
    }

    S.saving = true;
    setBusy($('editorSave'), true, id ? 'Saving…' : 'Publishing…');
    try {
      var d = id ? await API.updateProduct(id, payload) : await API.createProduct(payload);
      S.saving = false;
      setBusy($('editorSave'), false);
      $('editorDialog').close();
      if (Array.isArray(d.products)) { S.productsJson = ''; setProducts(d.products); }
      else refreshProducts(true);
      toast(id ? 'Changes saved — live on the website and app.' : 'Product published — live on the website and app.');
    } catch (err) {
      S.saving = false;
      setBusy($('editorSave'), false);
      updateSaveButton();
      toast('Save failed: ' + err.message + ' — nothing was lost, try again.', 'err');
    }
  }

  function initEditor() {
    var dlg = $('editorDialog');
    $('addProductBtn').addEventListener('click', function () { openEditor(null); });
    $('editorClose').addEventListener('click', function () { tryCloseEditor(); });
    $('editorCancel').addEventListener('click', function () { tryCloseEditor(); });
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); tryCloseEditor(); });
    $('editorForm').addEventListener('submit', saveEditor);

    $('edUploadBtn').addEventListener('click', function () { $('edFiles').click(); });
    $('edFiles').addEventListener('change', function (e) {
      Array.prototype.forEach.call(e.target.files || [], function (file) {
        if (!file.type || file.type.indexOf('image/') !== 0) {
          toast('“' + file.name + '” is not an image (JPG, PNG or WebP).', 'err');
          return;
        }
        var entry = { id: S.ed.nextUploadId++, name: file.name, file: file, pct: 0, status: 'uploading' };
        S.ed.uploads.push(entry);
        startUpload(entry);
      });
      e.target.value = '';
    });

    $('edUploads').addEventListener('click', function (e) {
      var b = e.target.closest('[data-up]');
      if (!b) return;
      var uid = Number(b.getAttribute('data-uid'));
      var entry = S.ed.uploads.filter(function (u) { return u.id === uid; })[0];
      if (!entry) return;
      if (b.getAttribute('data-up') === 'retry') startUpload(entry);
      else { S.ed.uploads = S.ed.uploads.filter(function (u) { return u !== entry; }); renderUploads(); }
    });

    $('edThumbs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ph]');
      if (!b) return;
      var i = Number(b.getAttribute('data-i'));
      var ph = S.ed.photos;
      var act = b.getAttribute('data-ph');
      if (act === 'left' && i > 0) { var t = ph[i]; ph[i] = ph[i - 1]; ph[i - 1] = t; }
      else if (act === 'right' && i < ph.length - 1) { var t2 = ph[i]; ph[i] = ph[i + 1]; ph[i + 1] = t2; }
      else if (act === 'cover' && i > 0) { ph.unshift(ph.splice(i, 1)[0]); }
      else if (act === 'remove') { ph.splice(i, 1); }
      renderThumbs();
    });

    document.querySelectorAll('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () {
        S.ed.photos.push(b.getAttribute('data-preset'));
        renderThumbs();
      });
    });
  }

  function tryCloseEditor() {
    if (S.saving) return;
    if (editorUploading()) { toast('Photos are still uploading — wait a moment or remove them.', 'info'); return; }
    $('editorDialog').close();
  }

  // ------------------------------------------------------------------ orders
  function normOrder(o) {
    var items = o.itemsSummary || o.items_summary;
    if (!items && Array.isArray(o.items)) {
      items = o.items.map(function (it) {
        var q = it.qty || it.quantity || 1;
        return q + '× ' + (loc(it.name, 'en') || it.title || it.id || 'item');
      }).join(', ');
    }
    return {
      id: o.id || '—',
      status: o.status || 'Pending',
      customer: o.customer || '—',
      phone: o.phone || '',
      location: o.location || o.address || '—',
      method: o.method || o.payment_method || '—',
      total: Number(o.total) || 0,
      items: items || '—',
      date: o.created_at || o.createdAt || o.date || null
    };
  }

  async function refreshOrders(silent) {
    try {
      var d = await API.getOrders();
      S.orders = Array.isArray(d.orders) ? d.orders : [];
      renderOrders();
      renderMetrics();
    } catch (err) {
      if (!silent) {
        $('orderList').innerHTML = '<div class="empty">Could not load orders: ' + esc(err.message) + '</div>';
      }
    }
  }

  function renderOrders() {
    var q = S.orderQ.trim().toLowerCase();
    var list = S.orders.map(normOrder).filter(function (o) {
      if (!q) return true;
      return [o.id, o.customer, o.phone, o.location, o.method, o.status, o.items].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) {
      $('orderList').innerHTML = '<div class="empty">' + (S.orders.length ? 'No orders match this search.' : 'No orders recorded yet.') + '</div>';
      return;
    }
    $('orderList').innerHTML = list.map(function (o) {
      var st = String(o.status).toLowerCase();
      var cls = /paid|success|complete|deliver/.test(st) ? 'ok' : (/cancel|fail/.test(st) ? 'bad' : 'warn');
      return '' +
        '<article class="order">' +
          '<header><strong>' + esc(o.id) + '</strong><span class="pill ' + cls + '">' + esc(o.status) + '</span></header>' +
          '<dl>' +
            '<div><dt>Customer</dt><dd>' + esc(o.customer) + '</dd></div>' +
            '<div><dt>Phone</dt><dd>' + (o.phone ? '<a href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a>' : '—') + '</dd></div>' +
            '<div><dt>Location</dt><dd>' + esc(o.location) + '</dd></div>' +
            '<div><dt>Payment</dt><dd>' + esc(o.method) + '</dd></div>' +
            '<div><dt>Total</dt><dd><strong>' + etb(o.total) + '</strong></dd></div>' +
            (o.date ? '<div><dt>Date</dt><dd>' + esc(new Date(o.date).toLocaleString()) + '</dd></div>' : '') +
            '<div class="wide"><dt>Items</dt><dd>' + esc(o.items) + '</dd></div>' +
          '</dl>' +
        '</article>';
    }).join('');
  }

  // ------------------------------------------------------------------ activity
  var ACTIONS = {
    STOCK_OUT: ['Marked out of stock', 'bad'],
    STOCK_IN: ['Marked in stock', 'ok'],
    CREATE_PRODUCT: ['Created product', 'info'],
    UPDATE_PRODUCT: ['Updated product', 'warn'],
    DELETE_PRODUCT: ['Deleted product', 'bad'],
    CHANGE_PASSWORD: ['Changed password', 'violet'],
    UPDATE_ORDER_STATUS: ['Updated order status', 'info'],
    UPDATE_SETTINGS: ['Updated payment settings', 'info']
  };

  async function loadActivity() {
    var root = $('activityList');
    root.innerHTML = '<div class="empty">Loading activity…</div>';
    try {
      var d = await API.getActivityLogs();
      var logs = d.logs || [];
      if (!logs.length) { root.innerHTML = '<div class="empty">No activity recorded yet.</div>'; return; }
      root.innerHTML = logs.map(function (l) {
        var a = ACTIONS[l.action] || [String(l.action || 'Change').replace(/_/g, ' ').toLowerCase(), 'info'];
        var who = l.actor === 'owner' ? 'Owner' : (l.actor === 'staff' ? 'Staff' : (l.actor ? String(l.actor) : 'System'));
        return '' +
          '<div class="act">' +
            '<span class="act-dot ' + a[1] + '"></span>' +
            '<div class="act-main"><strong>' + esc(a[0]) + '</strong><span>' + esc(l.target || 'Catalog') + '</span></div>' +
            '<div class="act-side"><span>' + esc(who) + '</span><time>' + esc(l.created_at ? new Date(l.created_at).toLocaleString() : '') + '</time></div>' +
          '</div>';
      }).join('');
    } catch (err) {
      root.innerHTML = '<div class="empty">Could not load the activity log: ' + esc(err.message) + '</div>';
    }
  }

  // ------------------------------------------------------------------ settings
  async function loadSettings() {
    try {
      var d = await API.getSettings();
      var s = d.settings || {};
      $('setCbeAccount').value = s.cbeAccount || '';
      $('setCbeName').value = s.cbeAccountName || '';
      $('setTelebirrPhone').value = s.telebirrPhone || '';
      $('setTelebirrName').value = s.telebirrAccountName || '';
      // The server never sends the stored Chapa key back; a blank field keeps it.
      $('setChapaKey').value = '';
      $('setChapaKey').placeholder = s.hasChapaKey ? 'Key saved. Leave blank to keep it.' : 'CHASECK_TEST-…';
    } catch (err) {
      toast('Could not load payment settings: ' + err.message, 'err');
    }
  }

  function initSettings() {
    $('settingsForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var body = {
        cbeAccount: $('setCbeAccount').value.trim(),
        cbeAccountName: $('setCbeName').value.trim(),
        telebirrPhone: $('setTelebirrPhone').value.trim(),
        telebirrAccountName: $('setTelebirrName').value.trim(),
        chapaSecretKey: $('setChapaKey').value.trim()
      };
      if (!body.cbeAccount || !body.cbeAccountName || !body.telebirrPhone || !body.telebirrAccountName) {
        return toast('Fill in all CBE and Telebirr fields.', 'err');
      }
      setBusy($('saveSettingsBtn'), true, 'Saving…');
      try {
        var saved = await API.saveSettings(body);
        $('setChapaKey').value = '';
        if (saved && saved.settings) {
          $('setChapaKey').placeholder = saved.settings.hasChapaKey ? 'Key saved. Leave blank to keep it.' : 'CHASECK_TEST-…';
        }
        toast('Payment accounts saved — customers see them at checkout now.');
      } catch (err) {
        toast('Could not save payment accounts: ' + err.message, 'err');
      } finally {
        setBusy($('saveSettingsBtn'), false);
      }
    });
  }

  // ------------------------------------------------------------------ account
  function initAccount() {
    $('changePwForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var cur = $('pwCurrent').value.trim();
      var nw = $('pwNew').value.trim();
      var cf = $('pwConfirm').value.trim();
      if (!cur) return toast('Enter your current password.', 'err');
      if (nw.length < 8) return toast('New password must be at least 8 characters.', 'err');
      if (nw !== cf) return toast('New password and confirmation do not match.', 'err');
      if (nw === cur) return toast('New password must differ from the current one.', 'err');
      setBusy($('changePwBtn'), true, 'Updating…');
      try {
        await API.changePassword({ username: S.user.username, currentPassword: cur, newPassword: nw, confirmPassword: cf });
        $('changePwForm').reset();
        toast('Password changed. Sign in again with the new password.');
        setTimeout(function () { logout('Please sign in with your new password.'); }, 1200);
      } catch (err) {
        toast(err.message || 'Could not change password.', 'err');
      } finally {
        setBusy($('changePwBtn'), false);
      }
    });

    $('staffResetForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var staff = $('staffSelect').value;
      var ownerPw = $('staffOwnerPw').value.trim();
      var nw = $('staffNewPw').value.trim();
      var cf = $('staffConfirmPw').value.trim();
      if (!ownerPw) return toast('Enter your owner password to authorize the reset.', 'err');
      if (nw.length < 8) return toast('New staff password must be at least 8 characters.', 'err');
      if (nw !== cf) return toast('Password confirmation does not match.', 'err');
      setBusy($('staffResetBtn'), true, 'Resetting…');
      try {
        var d = await API.resetStaffPassword({ ownerUsername: S.user.username, ownerPassword: ownerPw, staffUsername: staff, newPassword: nw, confirmPassword: cf });
        $('staffResetForm').reset();
        toast(d.message || ('Password for ' + staff + ' was reset.'));
      } catch (err) {
        toast(err.message || 'Could not reset the staff password.', 'err');
      } finally {
        setBusy($('staffResetBtn'), false);
      }
    });

    $('testSmsBtn').addEventListener('click', async function () {
      var b = $('testSmsBtn');
      setBusy(b, true, 'Sending…');
      try {
        var d = await API.testSms();
        toast(d.success
          ? 'Test SMS sent to ' + (d.recipient || 'the owner phone') + '.'
          : ('SMS gateway responded with status ' + (d.statusCode || '?') + ' — check the SMS API key / server logs.'), d.success ? 'ok' : 'info');
      } catch (err) {
        toast('Test SMS failed: ' + err.message, 'err');
      } finally {
        setBusy(b, false);
      }
    });
  }

  // ------------------------------------------------------------------ export
  function download(filename, mime, text) {
    var blob = new Blob([text], { type: mime });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function exportCsv() {
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var rows = [['ID', 'Category', 'Price (ETB)', 'In Stock', 'Name (EN)', 'Name (AM)', 'Name (OM)', 'Images'].join(',')];
    S.products.forEach(function (p) {
      var imgs = Array.isArray(p.images) ? p.images.map(photoUrl).join(' | ') : '';
      rows.push([q(p.id), q(p.category), Number(p.price) || 0, q(p.inStock !== false ? 'Yes' : 'No'),
        q(loc(p.name, 'en')), q(loc(p.name, 'am')), q(loc(p.name, 'om')), q(imgs)].join(','));
    });
    download('husen_products_' + Date.now() + '.csv', 'text/csv;charset=utf-8', '﻿' + rows.join('\r\n'));
    toast('Exported catalog (CSV).');
  }

  function exportJson() {
    download('husen_products_' + Date.now() + '.json', 'application/json', JSON.stringify(S.products, null, 2));
    toast('Exported catalog backup (JSON).');
  }

  // ------------------------------------------------------------------ tabs
  function switchTab(name) {
    S.tab = name;
    document.querySelectorAll('.tab').forEach(function (t) {
      var on = t.getAttribute('data-tab') === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.pane').forEach(function (p) { p.hidden = p.id !== 'pane-' + name; });
    if (history.replaceState) history.replaceState(null, '', '#' + name);
    if (name === 'activity') loadActivity();
    if (name === 'orders') refreshOrders(false);
  }

  // ------------------------------------------------------------------ wiring
  function initDashboard() {
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { switchTab(t.getAttribute('data-tab')); });
    });

    $('prodSearch').addEventListener('input', function (e) { S.q = e.target.value; renderProducts(); });
    $('orderSearch').addEventListener('input', function (e) { S.orderQ = e.target.value; renderOrders(); });
    document.querySelectorAll('.seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        S.filter = b.getAttribute('data-filter');
        renderProducts();
      });
    });

    $('productList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-action]');
      if (!b) return;
      var act = b.getAttribute('data-action');
      if (act === 'retry-products') return refreshProducts(true);
      var p = findProduct(b.getAttribute('data-id'));
      if (!p) return;
      if (act === 'edit') openEditor(p);
      if (act === 'delete') removeProduct(p.id);
    });
    $('productList').addEventListener('change', function (e) {
      var chk = e.target.closest('.stock-toggle');
      if (chk) toggleStock(chk.getAttribute('data-id'), chk.checked);
    });

    $('exportCsvBtn').addEventListener('click', exportCsv);
    $('exportJsonBtn').addEventListener('click', exportJson);
    $('reloadOrdersBtn').addEventListener('click', function () { refreshOrders(false); });
    $('reloadActivityBtn').addEventListener('click', loadActivity);

    $('refreshBtn').addEventListener('click', async function () {
      var b = $('refreshBtn');
      b.disabled = true;
      S.productsJson = '';
      await Promise.all([refreshProducts(true), refreshOrders(false), loadSettings()]);
      if (S.tab === 'activity') loadActivity();
      b.disabled = false;
      toast('All data refreshed from the store.');
    });

    $('logoutBtn').addEventListener('click', function () { logout('Signed out.'); });
  }

  function boot() {
    if (!API) { document.body.textContent = 'Admin portal failed to load (api.js missing).'; return; }
    initAuthScreen();
    initDashboard();
    initEditor();
    initSettings();
    initAccount();
    var user = loadSession();
    if (user) enterApp(user, false);
    else $('loginPassword').focus();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
