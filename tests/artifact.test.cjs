'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { build, RAW } = require('../build.cjs');

test('built userscript has collection metadata and runs in a page without leaking globals', () => {
  const src = build();
  const meta = src.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/)[1];
  for (const key of [
    '@name',
    '@version',
    '@match',
    '@license',
    '@downloadURL',
    '@updateURL',
    '@resource',
    '@noframes',
  ]) {
    assert.match(meta, new RegExp(`//\\s*${key}\\b`), key);
  }
  assert.ok(meta.includes(`@downloadURL  ${RAW}`));
  assert.ok(!/\binnerHTML\b/.test(src));

  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    runScripts: 'outside-only',
  });
  const menu = [];
  const store = new Map();
  Object.assign(dom.window, {
    GM_getValue: (k, d) => (store.has(k) ? store.get(k) : d),
    GM_setValue: (k, v) => store.set(k, v),
    GM_deleteValue: k => store.delete(k),
    GM_registerMenuCommand: name => menu.push(name),
    GM_getResourceText: () => '',
    GM_xmlhttpRequest: () => ({ abort() {} }),
  });
  const before = new Set(Object.keys(dom.window));
  vm.runInContext(src, dom.getInternalVMContext());
  const added = Object.keys(dom.window).filter(k => !before.has(k));
  assert.deepEqual(added, []);
  assert.equal(menu.length, 4);
  assert.equal(dom.window.document.getElementById('yan-userscript-host'), null);
});
