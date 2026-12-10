'use strict';
// Fails when the committed youtube-ai-navigator.user.js differs from a fresh build or misses metadata.
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../build.cjs');

const file = path.join(__dirname, '..', 'youtube-ai-navigator.user.js');
const current = fs.readFileSync(file, 'utf8');
const fresh = build();
if (current !== fresh) {
  console.error('FAIL: youtube-ai-navigator.user.js is out of date. Run npm run build.');
  process.exit(1);
}
const required = ['@name', '@version', '@match', '@license', '@downloadURL', '@updateURL', '@grant', '@resource'];
const block = fresh.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
const missing = required.filter(k => !block || !new RegExp(`//\\s*${k}\\s`).test(block[1]));
if (missing.length) {
  console.error(`FAIL: missing metadata ${missing.join(', ')}`);
  process.exit(1);
}
if (/\binnerHTML\b/.test(fresh)) {
  console.error('FAIL: innerHTML found; YouTube enforces Trusted Types.');
  process.exit(1);
}
console.log('OK: build is current, metadata complete, no innerHTML');
