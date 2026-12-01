#!/usr/bin/env node
/*
 * Proves the public website was not changed by the admin-portal / Android separation.
 *
 *   node docs/verify-website-unchanged.js            # git check only
 *   node docs/verify-website-unchanged.js --live     # + compare the deployed site with the repo
 *   node docs/verify-website-unchanged.js --base=<commit>   (default a1c3a50, the last commit before the separation)
 *
 * 1. Git: no tracked website file differs from the baseline commit (new folders are excluded).
 * 2. --live: SHA-256 of key files served by https://www.husenonlinemarketing.com equals the
 *    baseline versions, and the new folders are NOT served by the website.
 */
'use strict';
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const https = require('https');

const arg = (n) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.split('=')[1] : undefined; };
const BASE = arg('base') || 'a1c3a50';
const LIVE = process.argv.includes('--live');
const SITE = 'https://www.husenonlinemarketing.com';
// .gitignore only gained ignore rules for env files / signing keys. Git reads it; Vercel never serves it.
const NEW_PATHS = ['admin-portal', 'android-app', 'docs', '.vercelignore', '.claude', '.gitignore'];

const git = (...a) => execFileSync('git', a, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
let failed = false;
const ok = (m) => console.log('  ✔ ' + m);
const bad = (m) => { failed = true; console.log('  ✘ ' + m); };

console.log(`\n1) Website files vs baseline ${BASE}`);
const excludes = NEW_PATHS.map((p) => ':(exclude)' + p);
const changed = git('diff', '--name-status', BASE, '--', '.', ...excludes).toString().trim();
if (changed) changed.split('\n').forEach((l) => bad('changed: ' + l));
else ok('no tracked website file was added, modified or deleted');

const untracked = git('ls-files', '--others', '--exclude-standard').toString().trim().split('\n').filter(Boolean)
  .filter((f) => !NEW_PATHS.some((p) => f === p || f.startsWith(p + '/')));
if (untracked.length) untracked.forEach((f) => bad('new file inside the website tree: ' + f));
else ok('no new files inside the website tree (only admin-portal/, android-app/, docs/, .vercelignore)');

const ignoreDiff = git('diff', BASE, '--', '.gitignore').toString().split('\n')
  .filter((l) => l.startsWith('-') && !l.startsWith('---'));
if (ignoreDiff.length) ignoreDiff.forEach((l) => bad('.gitignore rule removed: ' + l.slice(1)));
else ok('.gitignore only gained rules (env files, signing keys); none removed');

function fetchBuf(url) {
  return new Promise((resolve) => {
    https.get(url, { headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'site-verify' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    }).on('error', (e) => resolve({ status: 0, body: Buffer.from(String(e.message)) }));
  });
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

(async () => {
  if (LIVE) {
    console.log(`\n2) Deployed site ${SITE} vs baseline`);
    for (const f of ['index.html', 'app.js', 'style.css', 'sw.js', 'admin.html', 'manifest.webmanifest', 'offline.html']) {
      const local = git('show', `${BASE}:${f}`);
      const live = await fetchBuf(`${SITE}/${f}?verify=${Date.now()}`);
      if (live.status !== 200) bad(`${f}: HTTP ${live.status}`);
      else if (sha(live.body) === sha(local)) ok(`${f} identical (${sha(local)})`);
      else bad(`${f} differs (live ${sha(live.body)} vs repo ${sha(local)})`);
    }
    for (const p of ['/admin-portal/index.html', '/android-app/package.json']) {
      const r = await fetchBuf(SITE + p);
      if (r.status === 404) ok(`${p} is not served by the website (404)`);
      else bad(`${p} returned HTTP ${r.status} — check the root .vercelignore`);
    }
  }
  console.log(failed ? '\nRESULT: differences found ✘\n' : '\nRESULT: public website unchanged ✔\n');
  process.exit(failed ? 1 : 0);
})();
