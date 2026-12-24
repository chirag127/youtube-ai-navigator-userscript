'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/config.js');
const P = require('../src/patterns.js');
const S = require('../src/segments.js');
const PR = require('../src/prompts.js');
const CP = require('../src/captions.js');
const K = require('../src/kit.js');
const ST = require('../src/storage.js');
const { configManager, memoryStore } = require('./helpers.cjs');

test('config defaults keep AI and auto actions opt-in', () => {
  const cm = configManager();
  assert.equal(cm.hasConsent(), false);
  assert.equal(cm.get('segments.autoSkip'), false);
  assert.equal(cm.get('autoLiker.enabled'), false);
  assert.equal(cm.get('transcript.allowSpeechToText'), false);
  const ids = cm.get('ai.providers').map(p => p.id);
  assert.deepEqual(ids, ['gemini', 'yt-core', 'pollinations', 'g4f-local']);
});

test('config set/get, secrets stay out of exported JSON', () => {
  const cm = configManager();
  cm.set('ai.summaryLength', 'long');
  cm.setSecret('provider:gemini', '  abc123  ');
  assert.equal(cm.get('ai.summaryLength'), 'long');
  assert.equal(cm.getSecret('provider:gemini'), 'abc123');
  assert.ok(!cm.exportJSON().includes('abc123'));
  cm.set('__proto__.polluted', 1);
  assert.equal({}.polluted, undefined);
});

test('GM storage failures are reported without changing fallback state', () => {
  let fail = false;
  const store = C.createStore({
    setValue() { if (fail) throw new Error('storage full'); },
    deleteValue() { if (fail) throw new Error('storage full'); },
  });
  store.set('saved', 'before');
  fail = true;
  assert.throws(() => store.set('saved', 'after'), /storage full/);
  assert.equal(store.get('saved'), 'before');
  assert.throws(() => store.del('saved'), /storage full/);
  assert.equal(store.get('saved'), 'before');
});

test('failed configuration writes preserve active settings and do not notify listeners', () => {
  const store = memoryStore();
  const cm = new C.ConfigManager(store);
  cm.set('ai.summaryLength', 'long');
  const before = cm.exportJSON();
  let notifications = 0;
  cm.subscribe(() => notifications++);
  store.set = () => { throw new Error('storage full'); };
  const changes = [
    () => cm.set('ai.summaryLength', 'short'),
    () => cm.save({ ai: { summaryLength: 'short' } }),
    () => cm.importJSON('{"ai":{"summaryLength":"short"}}'),
    () => cm.reset(),
  ];
  for (const change of changes) {
    assert.throws(change, /storage full/);
    assert.equal(cm.exportJSON(), before);
    assert.equal(notifications, 0);
    assert.equal(store.get(C.STORAGE_KEYS.CONFIG).ai.summaryLength, 'long');
  }
});

test('config import validates providers and reset restores defaults', () => {
  const cm = configManager();
  assert.throws(() => cm.importJSON('[]'), /JSON object/);
  assert.throws(
    () =>
      cm.importJSON(
        JSON.stringify({ ai: { providers: [{ id: 'x', type: 'openai', endpoint: 'http://evil.example/v1' }] } }),
      ),
    /HTTPS/,
  );
  cm.importJSON(JSON.stringify({ ai: { maxFAQ: 9 } }));
  assert.equal(cm.get('ai.maxFAQ'), 9);
  cm.reset();
  assert.equal(cm.get('ai.maxFAQ'), 5);
});

test('normalizeEndpoint rejects credentials and plain http off loopback', () => {
  assert.equal(C.normalizeEndpoint('https://api.example.com/v1/'), 'https://api.example.com/v1');
  assert.equal(C.normalizeEndpoint('http://localhost:1337/v1'), 'http://localhost:1337/v1');
  assert.throws(() => C.normalizeEndpoint('https://u:p@x.com'), /credentials/);
  assert.throws(() => C.normalizeEndpoint('http://x.com'), /HTTPS/);
});

test('matchesShortcut handles modifiers and e.code', () => {
  const ev = { key: 'Y', code: 'KeyY', altKey: true, shiftKey: true, ctrlKey: false, metaKey: false };
  assert.ok(C.matchesShortcut(ev, 'Alt+Shift+Y'));
  assert.ok(C.matchesShortcut({ ...ev, key: '¥' }, 'Alt+Shift+Y'));
  assert.ok(!C.matchesShortcut({ ...ev, shiftKey: false }, 'Alt+Shift+Y'));
});

test('patterns detect sponsor, interaction and comment sentiment', () => {
  const r = P.analyzeTranscript('This video is sponsored by Acme, use code SAVE. Like and subscribe!');
  assert.ok(r.sponsor.length >= 1);
  assert.ok(r.interaction.length >= 1);
  assert.match(P.buildPatternHints(r), /\[SPONSOR\]/);
  assert.equal(P.analyzeSentiment('This is amazing, thanks!'), 'positive');
  assert.equal(P.analyzeSentiment('worst video, boring'), 'negative');
  assert.ok(P.detectSpam('click here to win money'));
  assert.ok(P.isQuestion('How did you do that?'));
  // Global regexes must not leak lastIndex between calls.
  assert.equal(P.analyzeSentiment('great'), 'positive');
  assert.equal(P.analyzeSentiment('great'), 'positive');
  const ann = P.annotateTranscript([{ start: 3, duration: 5, text: 'Hey guys welcome back' }], { duration: 600 });
  assert.match(ann, /\[3\.0\] Hey guys welcome back \[Hint: Possible intro\]/);
});

test('segments: labels, parsing, validation, gap fill and SponsorBlock merge', () => {
  assert.equal(S.getLabelKey('Self Promotion'), 'selfpromo');
  assert.equal(S.getLabelKey('Highlight'), 'poi_highlight');
  assert.equal(S.getLabelName('sponsor'), 'Sponsor');
  assert.equal(S.formatTime(3725), '1:02:05');
  assert.equal(S.parseTimestamp('1:02:05'), 3725);
  assert.equal(S.parseTimestamp('1:75'), null);
  const parsed = S.parseSegmentsJSON(
    '```json\n{"segments":[{"s":10,"e":40,"l":"sponsor","t":"Ad","d":"Read"}],"fullVideoLabel":"null"}\n```',
  );
  const t = S.transformSegments(parsed, 100);
  assert.equal(t.segments.length, 1);
  assert.equal(t.fullVideoLabel, null);
  assert.equal(S.parseSegmentsJSON('not json'), null);
  assert.equal(S.validateSegments([{ start: 50, end: 20, label: 'sponsor' }]).length, 0);
  const filled = S.fillContentGaps(t.segments, [], 100);
  assert.deepEqual(
    filled.map(s => [s.label, s.start, s.end]),
    [
      ['content', 0, 10],
      ['sponsor', 10, 40],
      ['content', 40, 100],
    ],
  );
  const merged = S.mergeWithSponsorBlock(
    [
      { start: 11, end: 39, label: 'sponsor' },
      { start: 60, end: 70, label: 'outro' },
    ],
    [{ start: 10, end: 40, category: 'sponsor', uuid: 'u1' }],
    100,
  );
  assert.deepEqual(
    merged.map(s => s.source),
    ['sponsorblock', 'ai'],
  );
  assert.equal(S.filterSegments(merged, { outro: false }).length, 1);
});

test('auto-skip skips and speeds only when enabled', () => {
  const video = {
    currentTime: 12,
    playbackRate: 1,
    listeners: {},
    addEventListener(t, f) {
      this.listeners[t] = f;
    },
    removeEventListener(t) {
      delete this.listeners[t];
    },
  };
  const notices = [];
  const ctl = new S.AutoSkipController({ getVideo: () => video, onNotice: m => notices.push(m) });
  const segs = [
    { start: 10, end: 40, label: 'sponsor' },
    { start: 50, end: 60, label: 'filler' },
  ];
  const cfg = {
    enabled: true,
    autoSkip: false,
    categories: { sponsor: { action: 'skip' }, filler: { action: 'speed', speed: 2 } },
  };
  assert.equal(ctl.configure(segs, cfg), 0);
  assert.equal(ctl.configure(segs, { ...cfg, autoSkip: true }), 2);
  video.listeners.timeupdate();
  assert.ok(video.currentTime > 40);
  video.currentTime = 52;
  video.listeners.timeupdate();
  assert.equal(video.playbackRate, 2);
  video.currentTime = 65;
  video.listeners.timeupdate();
  assert.equal(video.playbackRate, 1);
  assert.equal(notices.length, 2);
  ctl.disable();
  assert.equal(video.listeners.timeupdate, undefined);
});

test('prompts build grounded prompts and refuse oversized transcripts', () => {
  const cm = configManager();
  const ctx = {
    transcript: [
      { start: 0, text: 'hello world' },
      { start: 65, text: 'sponsored by Acme' },
    ],
    metadata: { title: 'T', author: 'A', duration: 120, deArrowTitle: 'Better T' },
    sponsorBlockSegments: [{ start: 60, end: 90, category: 'sponsor' }],
    comments: [{ author: 'u', text: 'nice', likes: 3 }],
  };
  const p = PR.buildComprehensivePrompt(ctx, cm.get());
  assert.match(p, /## Summary/);
  assert.match(p, /\[1:05\] sponsored by Acme/);
  assert.match(p, /Community Title \(DeArrow\): Better T/);
  assert.match(p, /VERIFIED GROUND TRUTH/);
  assert.match(PR.buildSegmentsPrompt(ctx, cm.get()), /"fullVideoLabel"/);
  assert.match(
    PR.buildChatPrompt('why?', { ...ctx, chatHistory: [{ role: 'user', text: 'prev' }] }, cm.get()),
    /User: prev/,
  );
  assert.match(PR.buildCommentsPrompt(ctx.comments, cm.get()), /## Sentiment Overview/);
  assert.throws(() => PR.formatTranscriptForPrompt('x'.repeat(20), 10), /exceeds/);
});

test('markdown: sections, timestamps and escaped rendering', () => {
  const md = '## Summary\n- **[01:05]** Point\n\n## Key Insights\n- x\n\n## FAQ\n**Q: a?**';
  assert.equal(PR.extractSection(md, 'Summary'), '- **[01:05]** Point');
  assert.equal(PR.extractSection(md, 'FAQ'), '**Q: a?**');
  assert.deepEqual(PR.extractTimestamps('[01:05] and 1:02:03'), [65, 3723]);
  const html = PR.renderMarkdown('- <img src=x onerror=alert(1)> at [1:05]\n[link](javascript:alert(1))');
  assert.ok(!html.includes('<img'));
  assert.match(html, /data-yan-seek="65"/);
  assert.ok(!html.includes('href="javascript'));
});

test('captions import VTT, SRT and JSON', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<c>Hello</c> there\n\n00:00:04.500 --> 00:00:06.000\nSecond';
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\n00:00:03,000 --> 00:00:04,000\nTwo';
  assert.deepEqual(
    CP.parseImportedCaptions(vtt).map(c => c.text),
    ['Hello there', 'Second'],
  );
  assert.equal(CP.parseImportedCaptions(srt)[1].start, 3);
  assert.equal(CP.parseImportedCaptions(JSON.stringify([{ start: 2, end: 4, text: 'j' }]))[0].duration, 2);
  assert.equal(
    CP.parseImportedCaptions(
      JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 500, segs: [{ utf8: 'x' }] }] }),
    )[0].start,
    1,
  );
  assert.throws(() => CP.parseImportedCaptions('garbage'), /No valid/);
  assert.equal(CP.formatTranscriptTxt([{ start: 61, text: 'a' }]), '[1:01] a');
});

test('kit adapter converts rem, hoists @property and scopes tokens to the shadow host', () => {
  const css =
    ':root{--a:1rem}@property --tw-x{syntax:"*";inherits:false;initial-value:0px;}.x:is(html.dark *){color:red}';
  const out = K.adaptKitCss(css);
  assert.match(out, /:root,:host\{--a:16px\}/);
  assert.match(out, /@layer properties\{[^}]*--tw-x:0px/);
  assert.ok(!out.includes('@property'));
  assert.match(out, /\.x:is\(\.dark \*\)/);
});

test('cache never exposes unindexed data, including after clearAll and a later write', () => {
  const store = memoryStore();
  const cache = new ST.VideoCache(store);
  store.set(C.STORAGE_KEYS.CACHE_PREFIX + 'orphan', { metadata: { at: Date.now(), data: 'old' } });
  assert.equal(cache.get('orphan', 'metadata'), null);
  cache.clearAll();
  assert.equal(cache.get('orphan', 'metadata'), null);
  cache.set('orphan', 'summary', 'new');
  assert.equal(cache.get('orphan', 'metadata'), null);
  assert.equal(cache.get('orphan', 'summary'), 'new');
});

test('cache does not revive an orphan when its replacement write fails', () => {
  const store = memoryStore();
  const cache = new ST.VideoCache(store);
  const key = C.STORAGE_KEYS.CACHE_PREFIX + 'orphan';
  store.set(key, { metadata: { at: Date.now(), data: 'old' } });
  const set = store.set;
  const fault = new Error('entry write');
  store.set = (k, value) => {
    if (k === key) throw fault;
    return set(k, value);
  };
  assert.throws(() => cache.set('orphan', 'summary', 'new'), error => error === fault);
  assert.equal(cache.get('orphan', 'metadata'), null);
  assert.equal(cache.get('orphan', 'summary'), null);
  store.set = set;
  new ST.VideoCache(store).clearAll();
  assert.equal(store.map.has(key), false);
});

for (const failure of ['index reservation', 'entry write', 'eviction delete', 'final index']) {
  test(`cache retains cleanup tracking after failed ${failure}`, () => {
    const store = memoryStore();
    const cache = new ST.VideoCache(store, { maxEntries: 1 });
    cache.set('old', 'metadata', 'old');
    const set = store.set;
    const del = store.del;
    let indexWrites = 0;
    const fault = new Error(failure);
    store.set = (key, value) => {
      if (key === C.STORAGE_KEYS.CACHE_INDEX) {
        indexWrites++;
        if ((failure === 'index reservation' && indexWrites === 1) ||
            (failure === 'final index' && indexWrites === 2)) throw fault;
      }
      if (failure === 'entry write' && key === C.STORAGE_KEYS.CACHE_PREFIX + 'new') throw fault;
      return set(key, value);
    };
    store.del = key => {
      if (failure === 'eviction delete' && key === C.STORAGE_KEYS.CACHE_PREFIX + 'old') throw fault;
      return del(key);
    };
    assert.throws(() => cache.set('new', 'metadata', 'new'), error => error === fault);
    if (failure === 'index reservation' || failure === 'entry write') {
      assert.equal(cache.get('new', 'metadata'), null);
      assert.equal(cache.get('old', 'metadata'), 'old');
    }
    store.set = set;
    store.del = del;
    const reopened = new ST.VideoCache(store);
    reopened.clearAll();
    assert.equal(reopened.get('old', 'metadata'), null);
    assert.equal(reopened.get('new', 'metadata'), null);
    assert.equal(store.map.has(C.STORAGE_KEYS.CACHE_PREFIX + 'old'), false);
    assert.equal(store.map.has(C.STORAGE_KEYS.CACHE_PREFIX + 'new'), false);
    assert.deepEqual(reopened.index(), []);
  });
}

for (const failure of ['delete', 'index']) {
  test(`cache clearAll propagates ${failure} failure and can be retried`, () => {
    const store = memoryStore();
    const cache = new ST.VideoCache(store);
    cache.set('first', 'metadata', 'first');
    cache.set('second', 'metadata', 'second');
    const set = store.set;
    const del = store.del;
    const fault = new Error(failure);
    store.del = key => {
      if (failure === 'delete' && key === C.STORAGE_KEYS.CACHE_PREFIX + 'first') throw fault;
      return del(key);
    };
    store.set = (key, value) => {
      if (failure === 'index' && key === C.STORAGE_KEYS.CACHE_INDEX) throw fault;
      return set(key, value);
    };
    assert.throws(() => cache.clearAll(), error => error === fault);
    store.set = set;
    store.del = del;
    const reopened = new ST.VideoCache(store);
    reopened.clearAll();
    assert.equal(reopened.get('first', 'metadata'), null);
    assert.equal(reopened.get('second', 'metadata'), null);
    assert.equal(store.map.has(C.STORAGE_KEYS.CACHE_PREFIX + 'first'), false);
    assert.equal(store.map.has(C.STORAGE_KEYS.CACHE_PREFIX + 'second'), false);
    assert.deepEqual(reopened.index(), []);
  });
}

test('cache TTL/LRU and history search, import and export', () => {
  let now = 1000;
  const store = memoryStore();
  const cache = new ST.VideoCache(store, { ttlHours: 1, maxEntries: 2, now: () => now });
  cache.set('aaaaaaaaaaa', 'metadata', { t: 1 });
  cache.set('bbbbbbbbbbb', 'metadata', { t: 2 });
  cache.set('ccccccccccc', 'metadata', { t: 3 });
  assert.equal(cache.get('aaaaaaaaaaa', 'metadata'), null);
  assert.deepEqual(cache.get('ccccccccccc', 'metadata'), { t: 3 });
  now += 2 * 3600 * 1000;
  assert.equal(cache.get('ccccccccccc', 'metadata'), null);

  const hist = new ST.History(store, { maxEntries: 5, now: () => now });
  hist.save('dQw4w9WgXcQ', { metadata: { title: 'Never Gonna', author: 'Rick' }, summary: 's' });
  hist.save('dQw4w9WgXcQ', { chatHistory: [{ role: 'user', text: 'q' }] });
  assert.equal(hist.all().length, 1);
  assert.equal(hist.get('dQw4w9WgXcQ').summary, 's');
  assert.equal(hist.search('rick').length, 1);
  const exported = hist.exportJSON();
  hist.clear();
  assert.equal(hist.importJSON(exported), 1);
  assert.throws(() => hist.importJSON('{}'), /array/);
});
