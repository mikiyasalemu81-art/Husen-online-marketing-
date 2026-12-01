#!/usr/bin/env node
/*
 * Local server for the Husen Admin Portal (no dependencies).
 *  - Serves the static portal from this folder.
 *  - Proxies /api/* to API_TARGET, exactly like vercel.json does in production.
 *
 *   node dev-server.js                               → proxies to the LIVE store API
 *   node dev-server.js --api=http://localhost:3000   → proxies to `npm start` in the repo root
 *   --port=4100 (default)          (env vars API_TARGET / PORT work too)
 *
 * NOTE: the store's own serve.js also reads/writes the production Supabase database, so
 * edits made through either target change the live catalog.
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// CLI flags override env: node dev-server.js --api=http://localhost:3000 --port=4100
const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : undefined;
};

const ROOT = __dirname;
const PORT = parseInt(arg('port') || process.env.PORT, 10) || 4100;
const API_TARGET = new URL(arg('api') || process.env.API_TARGET || 'https://www.husenonlinemarketing.com');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https: http://localhost:*; connect-src 'self' https://api.cloudinary.com; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

function proxyApi(req, res) {
  const client = API_TARGET.protocol === 'https:' ? https : http;
  const headers = Object.assign({}, req.headers, { host: API_TARGET.host });
  delete headers.origin;
  delete headers.referer;
  const upstream = client.request({
    protocol: API_TARGET.protocol,
    hostname: API_TARGET.hostname,
    port: API_TARGET.port || (API_TARGET.protocol === 'https:' ? 443 : 80),
    method: req.method,
    path: req.url,
    headers
  }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'Proxy error: ' + err.message }));
  });
  req.pipe(upstream);
}

function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel === '/privacy-policy' || rel === '/privacy-policy/') rel = '/privacy-policy.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep) || path.basename(file) === 'dev-server.js') {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, SECURITY_HEADERS); return res.end('Not found'); }
    res.writeHead(200, Object.assign({
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    }, SECURITY_HEADERS));
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return proxyApi(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  serveStatic(req, res);
}).listen(PORT, () => {
  console.log(`Husen Admin Portal → http://localhost:${PORT}`);
  console.log(`  /api/* proxied to ${API_TARGET.origin}`);
});
