'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const PRV = require('../src/providers.js');
const X = require('../src/external.js');
const Y = require('../src/youtube.js');
const H = require('../src/http.js');
const { configManager, scriptedTransport, json } = require('./helpers.cjs');

const openaiOk = text => json(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const geminiOk = text => json(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });

test('router skips keyed providers without a key and falls back to keyless', async () => {
  const cm = configManager();
  const t = scriptedTransport([['text.pollinations.ai/openai/chat/completions', openaiOk('hi')]]);
  const router = new PRV.ProviderRouter({ configManager: cm, transport: t });
  const out = await router.generate('prompt');
  assert.equal(out.provider, 'pollinations');
  assert.equal(out.value, 'hi');
  assert.deepEqual(out.failures, [{ provider: 'gemini', error: 'Missing API key' }]);
  assert.equal(t.calls[0].headers.Authorization, undefined);
});

test('Gemini key goes in a header, never in the URL', async () => {
  const cm = configManager();
  cm.setSecret('provider:gemini', 'SECRET');
  const t = scriptedTransport([[':generateContent', geminiOk('ok')]]);
  const router = new PRV.ProviderRouter({ configManager: cm, transport: t });
  const out = await router.generate('p');
  assert.equal(out.provider, 'gemini');
  assert.ok(!t.calls[0].url.includes('SECRET'));
  assert.equal(t.calls[0].headers['x-goog-api-key'], 'SECRET');
});

test('router does not leak provider error bodies and validates output', async () => {
  const cm = configManager();
  cm.set(
    'ai.providers',
    cm.get('ai.providers').map(p => ({ ...p, enabled: p.id === 'pollinations' })),
  );
  const t = scriptedTransport([['pollinations', json(400, { error: 'secret detail' })]]);
  const router = new PRV.ProviderRouter({ configManager: cm, transport: t });
  await assert.rejects(
    router.generate('p'),
    err => /pollinations: HTTP 400/.test(err.message) && !/secret detail/.test(err.message),
  );
  const t2 = scriptedTransport([['pollinations', openaiOk('not json')]]);
  const r2 = new PRV.ProviderRouter({ configManager: cm, transport: t2 });
  await assert.rejects(
    r2.generate('p', {
      validate: () => {
        throw new Error('bad');
      },
    }),
    /validation failed/,
  );
});

test('truncated responses are rejected', () => {
  assert.throws(
    () =>
      PRV.parseOpenAIResponse(JSON.stringify({ choices: [{ message: { content: 'x' }, finish_reason: 'length' }] })),
    /truncated/,
  );
  assert.throws(
    () =>
      PRV.parseGeminiResponse(
        JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'x' }] } }] }),
      ),
    /truncated/,
  );
});

test('cancellation stops generation', async () => {
  const cm = configManager();
  const ac = new AbortController();
  ac.abort();
  const router = new PRV.ProviderRouter({ configManager: cm, transport: scriptedTransport([]) });
  await assert.rejects(router.generate('p', { signal: ac.signal }), /Cancelled/);
});

test('yt-core provider reads the shared Ytk settings', async () => {
  global.Ytk = { settings: () => ({ aiKey: 'K', aiBaseUrl: 'https://shared.example/v1', aiModel: 'm' }) };
  try {
    const cm = configManager();
    cm.set(
      'ai.providers',
      cm.get('ai.providers').map(p => ({ ...p, enabled: p.id === 'yt-core' })),
    );
    const t = scriptedTransport([['shared.example/v1/chat/completions', openaiOk('shared')]]);
    const out = await new PRV.ProviderRouter({ configManager: cm, transport: t }).generate('p');
    assert.equal(out.value, 'shared');
    assert.equal(t.calls[0].headers.Authorization, 'Bearer K');
  } finally {
    delete global.Ytk;
  }
});

test('SponsorBlock uses a 4-char hash prefix and filters the matching video', async () => {
  const vid = 'dQw4w9WgXcQ';
  const prefix = await H.sha256HexPrefix(vid, 4);
  const t = scriptedTransport([
    [
      `/skipSegments/${prefix}?`,
      json(200, [
        { videoID: 'otherVideo1', segments: [{ segment: [1, 2], category: 'sponsor' }] },
        {
          videoID: vid,
          segments: [{ segment: [10, 40], category: 'sponsor', UUID: 'u', actionType: 'skip', votes: 3 }],
        },
      ]),
    ],
  ]);
  const segs = await X.fetchSponsorBlock(vid, { transport: t });
  assert.deepEqual(
    segs.map(s => [s.start, s.end, s.category]),
    [[10, 40, 'sponsor']],
  );
  assert.ok(!t.calls[0].url.includes(vid));
});

test('DeArrow private lookup picks a non-original voted title', async () => {
  const vid = 'dQw4w9WgXcQ';
  const t = scriptedTransport([
    [
      '/branding/',
      json(200, {
        [vid]: {
          titles: [
            { title: 'Orig', original: true, votes: 5 },
            { title: '>Clear title', votes: 1 },
          ],
        },
      }),
    ],
  ]);
  const b = await X.fetchDeArrow(vid, { transport: t });
  assert.equal(b.title, 'Clear title');
});

test('Genius lyrics are found for music videos only', async () => {
  assert.ok(X.looksLikeMusic({ title: 'Song (Official Music Video)' }));
  assert.ok(!X.looksLikeMusic({ title: 'How to cook', category: 'Howto & Style' }));
  const t = scriptedTransport([
    [
      'api/search/multi',
      json(200, {
        response: {
          sections: [
            {
              type: 'song',
              hits: [{ result: { url: 'https://genius.com/x-lyrics', title: 'X', primary_artist: { name: 'A' } } }],
            },
          ],
        },
      }),
    ],
    [
      'genius.com/x-lyrics',
      { status: 200, text: '<div data-lyrics-container="true">Line one<br/>Line &amp; two</div>' },
    ],
  ]);
  const ly = await X.fetchGeniusLyrics('X (Official Video)', 'A', { transport: t });
  assert.equal(ly.lyrics, 'Line one\nLine & two');
});

test('reference context plan follows the video category and needs keys for keyed APIs', () => {
  const names = (md, keys) => X.planContextRequests(md, {}, keys).map(p => p.name);
  assert.deepEqual(names({ title: 'Quantum computing explained', category: 'Education' }, {}), [
    'wikidata',
    'datamuse',
    'semanticscholar',
    'openlibrary',
  ]);
  assert.ok(!names({ title: 'Movie trailer', category: 'Entertainment' }, {}).includes('tmdb_movie'));
  assert.ok(names({ title: 'Movie trailer', category: 'Entertainment' }, { tmdb: 'k' }).includes('tmdb_movie'));
  assert.deepEqual(
    X.planContextRequests({ title: 'x', category: 'Gaming' }, { wikidata: { enabled: false } }, {}).map(p => p.name),
    [],
  );
});

test('YouTube readers: ids, captions, metadata and comments', () => {
  assert.equal(Y.getVideoIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1'), 'dQw4w9WgXcQ');
  assert.equal(Y.getVideoIdFromUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Y.getVideoIdFromUrl('https://www.youtube.com/feed'), null);
  const tracks = [
    { languageCode: 'de', baseUrl: '/a' },
    { languageCode: 'en', kind: 'asr', baseUrl: '/b' },
    { languageCode: 'en', baseUrl: '/c' },
  ];
  assert.equal(Y.pickCaptionTrack(tracks, 'en').baseUrl, '/c');
  assert.match(Y.buildCaptionUrl('/api/timedtext?v=x&lang=en'), /fmt=json3/);
  assert.throws(() => Y.buildCaptionUrl('https://evil.example/x'), /youtube\.com/);
  assert.equal(Y.parseXmlCaptions('<text start="1.5" dur="2">a &amp;#39;b&amp;#39;</text>').length, 1);
  const md = Y.extractMetadataFromPlayerResponse(
    {
      videoDetails: { videoId: 'v', title: 'T', lengthSeconds: '90', viewCount: '1,234' },
      microformat: { playerMicroformatRenderer: { category: 'Music' } },
    },
    'v',
  );
  assert.deepEqual([md.title, md.duration, md.viewCount, md.category], ['T', 90, 1234, 'Music']);
  assert.equal(Y.parseCount('1.2K'), 1200);
  const data = {
    a: [
      {
        commentRenderer: {
          commentId: '1',
          authorText: { simpleText: '@u' },
          contentText: { runs: [{ text: 'hi' }] },
          voteCount: { simpleText: '5' },
        },
      },
    ],
    b: {
      commentEntityPayload: {
        properties: { commentId: '2', content: { content: 'yo' } },
        author: { displayName: '@v' },
        toolbar: { likeCountNotliked: '2K' },
      },
    },
  };
  assert.deepEqual(
    Y.extractCommentsFromData(data).map(c => [c.author, c.text, c.likes]),
    [
      ['@u', 'hi', 5],
      ['@v', 'yo', 2000],
    ],
  );
  assert.equal(
    Y.findAudioUrl({
      streamingData: {
        adaptiveFormats: [
          { mimeType: 'video/mp4', url: 'v' },
          { mimeType: 'audio/mp4; codecs=x', url: 'a', contentLength: '10' },
        ],
      },
    }).url,
    'a',
  );
});

test('rate limiter blocks over the limit until the window moves', async () => {
  const rl = new H.RateLimiter({ maxRequests: 2, windowMs: 80 });
  const start = Date.now();
  await rl.acquire();
  await rl.acquire();
  await rl.acquire();
  assert.ok(Date.now() - start >= 50);
});
