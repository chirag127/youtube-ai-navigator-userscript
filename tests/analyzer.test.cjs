'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/http.js');
const AN = require('../src/analyzer.js');
const PRV = require('../src/providers.js');
const ST = require('../src/storage.js');
const { configManager, scriptedTransport, json } = require('./helpers.cjs');

const VID = 'dQw4w9WgXcQ';

function setup({ consent = true, captions = true } = {}) {
  const cm = configManager();
  cm.setConsent(consent);
  // Only the keyless provider, and no network context lookups for this unit test.
  cm.set(
    'ai.providers',
    cm.get('ai.providers').map(p => ({ ...p, enabled: p.id === 'pollinations' })),
  );
  for (const k of Object.keys(cm.get('externalApis'))) cm.set(`externalApis.${k}.enabled`, k === 'sponsorBlock');
  const prompts = [];
  const transport = scriptedTransport([
    [
      '/skipSegments/',
      async () => json(200, [{ videoID: VID, segments: [{ segment: [30, 60], category: 'sponsor', UUID: 'u1' }] }]),
    ],
    [
      'pollinations',
      req => {
        const content = JSON.parse(req.body).messages[0].content;
        prompts.push(content);
        const text = content.includes('Return ONLY valid JSON')
          ? '{"segments":[{"s":0,"e":10,"l":"intro","t":"Intro","d":"Hi"}],"fullVideoLabel":null}'
          : content.includes('Analyze comment sentiment')
            ? '## Sentiment Overview\nMostly positive'
            : content.includes('User Question')
              ? 'It is at [0:05].'
              : '## Summary\n- **[00:05]** Start\n\n## Key Insights\n- Insight\n\n## FAQ\n**Q: x?**\nA: y';
        return json(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }] });
      },
    ],
  ]);
  const page = {
    doc: null,
    win: null,
    getPlayerResponse: () => ({
      videoDetails: { videoId: VID, title: 'Test video', author: 'Chan', lengthSeconds: '120' },
      microformat: { playerMicroformatRenderer: { category: 'Education' } },
      captions: captions
        ? {
            playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'en', baseUrl: '/api/timedtext?v=x' }] },
          }
        : undefined,
    }),
    getInitialData: () => null,
    getYtcfg: () => undefined,
    pageFetch: async () =>
      JSON.stringify({
        events: [
          { tStartMs: 0, dDurationMs: 5000, segs: [{ utf8: 'Hello and welcome' }] },
          { tStartMs: 5000, dDurationMs: 5000, segs: [{ utf8: 'Main topic' }] },
        ],
      }),
  };
  const router = new PRV.ProviderRouter({
    configManager: cm,
    transport,
    rateLimiter: new H.RateLimiter({ maxRequests: 100 }),
  });
  const cache = new ST.VideoCache(cm.store);
  const history = new ST.History(cm.store);
  const analyzer = new AN.Analyzer({ cm, router, cache, history, transport, page });
  return { cm, analyzer, transport, prompts, history, cache };
}

test('analysis requires consent before any AI request', async () => {
  const { analyzer, transport } = setup({ consent: false });
  await assert.rejects(analyzer.analyze(VID), err => err.code === 'CONSENT_REQUIRED');
  assert.equal(transport.calls.length, 0);
});

test('full analysis: transcript, SponsorBlock, summary, segments, cache and history', async () => {
  const { analyzer, prompts, history, transport } = setup();
  const statuses = [];
  const r = await analyzer.analyze(VID, { onStatus: s => statuses.push(s) });
  assert.equal(r.transcriptMethod, 'caption-tracks');
  assert.equal(r.provider, 'pollinations');
  assert.match(r.summary, /\[00:05\]/);
  assert.equal(r.insights, '- Insight');
  assert.deepEqual(r.timestamps, [5]);
  assert.equal(r.sponsorBlockCount, 1);
  assert.deepEqual(
    r.segments.map(s => [s.label, s.start, s.end, s.source]),
    [
      ['intro', 0, 10, 'ai'],
      ['content', 10, 30, 'gap-fill'],
      ['sponsor', 30, 60, 'sponsorblock'],
      ['content', 60, 120, 'gap-fill'],
    ],
  );
  assert.match(prompts[0], /\[0:05\] Main topic/);
  assert.ok(history.get(VID).summary);
  const before = transport.calls.length;
  const again = await analyzer.analyze(VID);
  assert.equal(again.fromCache, true);
  assert.equal(transport.calls.length, before);
  assert.ok(statuses.length >= 4);
});

test('chat keeps history per video and comment analysis uses comments', async () => {
  const { analyzer, prompts } = setup();
  const c1 = await analyzer.chat(VID, 'Where is the start?');
  assert.equal(c1.chatHistory.length, 2);
  await analyzer.chat(VID, 'And then?', c1.chatHistory);
  assert.match(prompts.at(-1), /User: Where is the start\?/);
  analyzer.page.getInitialData = () => null;
  const out = await analyzer.analyzeComments(VID);
  assert.deepEqual(out.comments, []);
});

test('missing transcript and comments gives a clear error', async () => {
  const { analyzer, cm } = setup({ captions: false });
  cm.set('transcript.strategies', ['caption-tracks']);
  await assert.rejects(analyzer.analyze(VID), /No transcript, lyrics or comments/);
});

test('speech to text is off by default', async () => {
  const { analyzer } = setup();
  await assert.rejects(analyzer.transcriptFromSpeech(VID), /off/);
});

test('helpers parse analysis markdown and transcription JSON', () => {
  const p = AN.parseAnalysisMarkdown('plain text only');
  assert.equal(p.summary, 'plain text only');
  assert.deepEqual(AN.parseTranscriptionJSON('```json\n[{"start":1,"text":"a"}]\n```'), [
    { start: 1, duration: 0, text: 'a' },
  ]);
  assert.equal(AN.base64FromArrayBuffer(new Uint8Array([104, 105]).buffer), 'aGk=');
});
