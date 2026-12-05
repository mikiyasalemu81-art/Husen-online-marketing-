#!/usr/bin/env node
/* Cross-platform Gradle wrapper runner: `node scripts/gradle.js assembleDebug` */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const androidDir = path.join(__dirname, '..', 'android');
const isWin = process.platform === 'win32';
const wrapper = isWin ? 'gradlew.bat' : './gradlew';
const args = process.argv.slice(2);

const result = spawnSync(wrapper, args.length ? args : ['assembleDebug'], {
  cwd: androidDir,
  stdio: 'inherit',
  shell: isWin
});
process.exit(result.status === null ? 1 : result.status);
