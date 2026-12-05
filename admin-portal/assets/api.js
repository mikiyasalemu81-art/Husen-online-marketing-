/*
 * Husen Admin Portal — data layer.
 * Talks ONLY to the existing store API (/api/...) with the exact request/response
 * shapes the website's built-in admin already uses. No new endpoints, no schema changes.
 * Every request carries the admin session token (Authorization: Bearer) once signed in.
 */
(function () {
  'use strict';

  var CFG = window.HUSEN_ADMIN_CONFIG || {};
  var BASE = String(CFG.apiBase || '').replace(/\/+$/, '');

  // Signed admin session token from POST /api/admin/login (sent as "Authorization: Bearer …").
  var sessionToken = null;
  var unauthorizedHandler = null;

  function setToken(token) { sessionToken = token ? String(token) : null; }
  function onUnauthorized(fn) { unauthorizedHandler = typeof fn === 'function' ? fn : null; }

  // Expiry (ms since epoch) read from the token's payload; 0 when it cannot be read.
  function tokenExpiry(token) {
    try {
      var part = String(token || '').split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      while (part.length % 4) part += '=';
      var payload = JSON.parse(atob(part));
      return typeof payload.exp === 'number' ? payload.exp * 1000 : 0;
    } catch (e) {
      return 0;
    }
  }

  function url(path) { return BASE + path; }

  async function request(path, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || 'GET',
      cache: 'no-store',
      headers: Object.assign({ 'Accept': 'application/json' }, opts.headers || {})
    };
    var sentToken = sessionToken;
    if (sentToken) init.headers['Authorization'] = 'Bearer ' + sentToken;
    if (opts.json !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.json);
    } else if (opts.body !== undefined) {
      init.body = opts.body;
    }

    var res;
    try {
      res = await fetch(url(path), init);
    } catch (netErr) {
      var e = new Error('Network error — check the connection and try again.');
      e.network = true;
      throw e;
    }

    var data = null;
    var text = await res.text();
    if (text) {
      try { data = JSON.parse(text); } catch (parseErr) { data = { raw: text }; }
    }
    // Missing, expired or rejected session → back to the login screen.
    // (Other 401s, such as a wrong current password, do not carry authRequired.)
    if (res.status === 401 && data && data.authRequired) {
      var authErr = new Error('Your session has expired. Please sign in again.');
      authErr.status = 401;
      authErr.authExpired = true;
      authErr.data = data;
      if (sentToken && sentToken === sessionToken) {
        sessionToken = null;
        if (unauthorizedHandler) {
          try { unauthorizedHandler(authErr); } catch (handlerErr) { /* ignore */ }
        }
      }
      throw authErr;
    }
    // opts.softFail: return {success:false,…} bodies to the caller instead of throwing
    // (e.g. /api/admin/test-sms answers HTTP 200 with the SMS gateway's status).
    if (!res.ok || (data && data.success === false && !opts.softFail)) {
      var err = new Error((data && (data.error || data.message)) || ('Request failed (HTTP ' + res.status + ')'));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data || {};
  }

  // ---------------------------------------------------------------- auth
  function login(username, password) {
    return request('/api/admin/login', { method: 'POST', json: { username: username, password: password } });
  }
  function changePassword(body) {
    return request('/api/admin/change-password', { method: 'POST', json: body });
  }
  function resetStaffPassword(body) {
    return request('/api/admin/reset-staff-password', { method: 'POST', json: body });
  }
  function listUsers() {
    return request('/api/admin/users');
  }

  // ------------------------------------------------------------ catalog
  function getProducts() {
    return request('/api/products?t=' + Date.now(), { headers: { 'Cache-Control': 'no-cache' } });
  }
  function createProduct(product) {
    return request('/api/products', { method: 'POST', json: product });
  }
  function updateProduct(id, patch) {
    return request('/api/products/' + encodeURIComponent(id), { method: 'PUT', json: patch });
  }
  function deleteProduct(id) {
    return request('/api/products/' + encodeURIComponent(id), { method: 'DELETE' });
  }
  function getCategories() {
    return request('/api/categories');
  }

  // ------------------------------------------------- orders / settings
  function getOrders() { return request('/api/orders'); }
  function getActivityLogs() { return request('/api/admin/activity-logs'); }
  function getSettings() { return request('/api/settings'); }
  function saveSettings(s) { return request('/api/settings', { method: 'POST', json: s }); }
  function getConfig() { return request('/api/config'); }
  function testSms() { return request('/api/admin/test-sms', { method: 'POST', softFail: true }); }

  // ---------------------------------------------------- photo uploads
  // Same pipeline as the website admin: compress on device → direct unsigned upload to
  // Cloudinary (same cloud + preset from /api/config) → fall back to the /api/upload proxy.
  var cloudCfg = null;
  async function getCloudConfig() {
    if (cloudCfg) return cloudCfg;
    try {
      var c = await getConfig();
      cloudCfg = {
        cloudName: String(c.cloudName || '').trim(),
        uploadPreset: String(c.uploadPreset || '').trim()
      };
    } catch (e) {
      cloudCfg = { cloudName: '', uploadPreset: '' };
    }
    return cloudCfg;
  }

  async function compressImage(file, maxDim, quality) {
    maxDim = maxDim || 1600;
    quality = quality || 0.8;
    if (!file || !file.type || file.type.indexOf('image/') !== 0) {
      throw new Error('"' + ((file && file.name) || 'File') + '" is not an image (use JPG, PNG or WebP).');
    }
    if (file.size && file.size < 800 * 1024) return file; // small enough already

    function fit(w, h) {
      if (w <= maxDim && h <= maxDim) return [w, h];
      return w >= h ? [maxDim, Math.round(h * maxDim / w)] : [Math.round(w * maxDim / h), maxDim];
    }
    function toBlob(canvas) {
      return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', quality); });
    }

    try {
      if (typeof createImageBitmap === 'function') {
        var bmp = await createImageBitmap(file);
        var d = fit(bmp.width, bmp.height);
        var c = document.createElement('canvas');
        c.width = d[0]; c.height = d[1];
        c.getContext('2d').drawImage(bmp, 0, 0, d[0], d[1]);
        if (bmp.close) bmp.close();
        var b = await toBlob(c);
        if (b && b.size) return b;
      }
    } catch (e) { /* fall through */ }

    try {
      var blob = await new Promise(function (resolve) {
        var u = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          URL.revokeObjectURL(u);
          var d2 = fit(img.naturalWidth, img.naturalHeight);
          var c2 = document.createElement('canvas');
          c2.width = d2[0]; c2.height = d2[1];
          c2.getContext('2d').drawImage(img, 0, 0, d2[0], d2[1]);
          c2.toBlob(resolve, 'image/jpeg', quality);
        };
        img.onerror = function () { URL.revokeObjectURL(u); resolve(null); };
        img.src = u;
      });
      if (blob && blob.size) return blob;
    } catch (e2) { /* fall through */ }

    return file; // upload the original rather than fail
  }

  function uploadDirect(blob, name, cfg, onProgress) {
    return new Promise(function (resolve, reject) {
      if (!cfg.cloudName || !cfg.uploadPreset) return reject(new Error('Cloudinary is not configured'));
      var fd = new FormData();
      fd.append('file', blob, name);
      fd.append('upload_preset', cfg.uploadPreset);
      var xhr = new XMLHttpRequest();
      xhr.open('POST', 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(cfg.cloudName) + '/image/upload');
      xhr.timeout = 25000;
      xhr.upload.onprogress = function (ev) {
        if (ev.lengthComputable && onProgress) onProgress(Math.round(ev.loaded / ev.total * 95));
      };
      xhr.onload = function () {
        var p = null;
        try { p = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300 && p && p.secure_url) {
          resolve({ secure_url: p.secure_url, public_id: p.public_id || '' });
        } else {
          reject(new Error((p && p.error && p.error.message) || ('Cloudinary HTTP ' + xhr.status)));
        }
      };
      xhr.onerror = function () { reject(new Error('Direct upload network error')); };
      xhr.ontimeout = function () { reject(new Error('Direct upload timed out')); };
      xhr.send(fd);
    });
  }

  async function uploadViaProxy(blob, name) {
    try {
      var fd = new FormData();
      fd.append('file', blob, name);
      var r = await request('/api/upload', { method: 'POST', body: fd });
      if (r.secure_url) return { secure_url: r.secure_url, public_id: r.public_id || '' };
    } catch (e) { /* try base64 JSON body next (legacy path the API also accepts) */ }

    var dataUrl = await new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
    var r2 = await request('/api/upload', { method: 'POST', json: { file: dataUrl } });
    if (!r2.secure_url) throw new Error('Upload proxy returned no URL');
    return { secure_url: r2.secure_url, public_id: r2.public_id || '' };
  }

  async function uploadPhoto(file, onProgress) {
    var blob = await compressImage(file);
    var name = String(file.name || 'photo').replace(/\.[^/.]+$/, '') + '.jpg';
    var cfg = await getCloudConfig();
    try {
      var r = await uploadDirect(blob, name, cfg, onProgress);
      if (onProgress) onProgress(100);
      return r;
    } catch (directErr) {
      if (onProgress) onProgress(60);
      try {
        var r2 = await uploadViaProxy(blob, name);
        if (onProgress) onProgress(100);
        return r2;
      } catch (proxyErr) {
        throw new Error(directErr.message || proxyErr.message);
      }
    }
  }

  window.HusenAPI = {
    setToken: setToken,
    onUnauthorized: onUnauthorized,
    tokenExpiry: tokenExpiry,
    login: login,
    changePassword: changePassword,
    resetStaffPassword: resetStaffPassword,
    listUsers: listUsers,
    getProducts: getProducts,
    createProduct: createProduct,
    updateProduct: updateProduct,
    deleteProduct: deleteProduct,
    getCategories: getCategories,
    getOrders: getOrders,
    getActivityLogs: getActivityLogs,
    getSettings: getSettings,
    saveSettings: saveSettings,
    testSms: testSms,
    uploadPhoto: uploadPhoto
  };
})();
