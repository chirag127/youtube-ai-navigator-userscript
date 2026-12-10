'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const UI = require('../src/ui.js');
const PG = require('../src/page.js');
const { memoryStore, scriptedTransport } = require('./helpers.cjs');

function makeApp(url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ') {
  const dom = new JSDOM(
    '<!doctype html><html><body><div class="ytp-progress-bar" style="position:relative"></div><ytd-watch-metadata><div id="title"><h1>Title</h1></div></ytd-watch-metadata><video></video><button id="before">focus me</button></body></html>',
    { url, pretendToBeVisual: true },
  );
  const { window } = dom;
  window.scrollTo = () => {};
  Object.defineProperty(window.HTMLMediaElement.prototype, 'duration', { get: () => 120, configurable: true });
  const menu = [];
  const store = memoryStore();
  const app = UI.createApp({
    win: window,
    doc: window.document,
    store,
    transport: scriptedTransport([]),
    getResourceText: () => '',
    registerMenu: (name, fn) => menu.push([name, fn]),
  });
  app.cm.set('externalApis.sponsorBlock.enabled', false);
  app.start();
  return { app, window, document: window.document, menu };
}

const host = doc => doc.getElementById(UI.HOST_ID);

test('no UI is injected until the user opens it', () => {
  const { document, menu, app } = makeApp();
  assert.equal(host(document), null);
  assert.deepEqual(
    menu.map(m => m[0]),
    ['Open YouTube AI Navigator', 'Analyze current video', 'Settings…', 'History'],
  );
  app.stop();
});

test('menu opens a full-page view; Escape restores focus, overflow and removes it', () => {
  const { document, window, menu, app } = makeApp();
  const before = document.getElementById('before');
  before.focus();
  menu[0][1]();
  const el = host(document);
  assert.ok(el);
  const shadow = el.shadowRoot;
  assert.ok(shadow.querySelector('.yan-app[role=dialog]'));
  assert.equal(document.documentElement.style.overflow, 'hidden');
  const tabs = [...shadow.querySelectorAll('[role=tab]')].map(t => t.textContent);
  assert.deepEqual(tabs, ['Summary', 'Segments (0)', 'Transcript', 'Chat', 'Comments', 'History', 'Settings']);
  assert.match(shadow.textContent, /AI sharing consent needed/);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(host(document), null);
  assert.equal(document.documentElement.style.overflow, '');
  assert.equal(document.activeElement, before);
  app.stop();
});

test('keyboard shortcut toggles the view and is ignored in text fields', () => {
  const { document, window, app } = makeApp();
  const press = target =>
    target.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Y', code: 'KeyY', altKey: true, shiftKey: true, bubbles: true }),
    );
  const input = document.createElement('input');
  document.body.appendChild(input);
  press(input);
  assert.equal(host(document), null);
  press(document.body);
  assert.ok(host(document));
  press(document.body);
  assert.equal(host(document), null);
  app.stop();
});

test('settings tab renders providers, consent and category controls; consent toggles', () => {
  const { document, menu, app } = makeApp();
  menu[2][1]();
  const shadow = host(document).shadowRoot;
  const text = shadow.textContent;
  assert.match(text, /Google Gemini \(BYOK\)/);
  assert.match(text, /Pollinations \(Keyless\)/);
  assert.match(text, /Self Promotion/);
  const consent = shadow.querySelector('input[type=checkbox]');
  consent.checked = true;
  consent.dispatchEvent(new document.defaultView.Event('change'));
  assert.equal(app.cm.hasConsent(), true);
  const pw = shadow.querySelector('input[type=password]');
  assert.ok(pw);
  app.close();
  app.stop();
});

test('cached analysis renders summary with seek buttons and applies page markers', () => {
  const { document, app } = makeApp();
  const vid = 'dQw4w9WgXcQ';
  app.cache.set(vid, 'analysis', {
    videoId: vid,
    metadata: { title: 'Cached', duration: 120 },
    summary: '- Point at [00:30]',
    insights: '',
    faq: '',
    segments: [{ start: 30, end: 60, label: 'sponsor', category: 'sponsor' }],
  });
  app.stop();
  app.start();
  assert.ok(document.getElementById(PG.MARKER_CONTAINER_ID));
  assert.match(document.getElementById(PG.LABEL_PILL_ID).textContent, /Sponsor/);
  app.open('summary');
  const btn = host(document).shadowRoot.querySelector('[data-yan-seek="30"]');
  assert.ok(btn);
  btn.click();
  assert.equal(document.querySelector('video').currentTime, 30);
  assert.equal(host(document), null, 'closes after seek by default');
  app.stop();
});

test('navigation to another video resets per-video state', () => {
  const { window, document, app } = makeApp();
  app.state.chatHistory = [{ role: 'user', text: 'x' }];
  window.history.pushState({}, '', '/watch?v=abcdefghijk');
  document.dispatchEvent(new window.Event('yt-navigate-finish'));
  assert.equal(app.state.videoId, 'abcdefghijk');
  assert.deepEqual(app.state.chatHistory, []);
  app.stop();
});
