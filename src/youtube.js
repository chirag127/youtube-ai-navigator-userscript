/* YouTube page readers: video ID, metadata, caption tracks, transcript panel, comments, audio URL. */
(function (root) {
  'use strict';

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  function isValidVideoId(id) {
    return VIDEO_ID_RE.test(String(id || ''));
  }

  function getVideoIdFromUrl(href) {
    try {
      const u = new URL(href, 'https://www.youtube.com');
      if (u.pathname === '/watch') {
        const v = u.searchParams.get('v');
        return isValidVideoId(v) ? v : null;
      }
      const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
      return m ? m[1] : null;
    } catch (_err) {
      return null;
    }
  }

  function textOf(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (typeof node.simpleText === 'string') return node.simpleText;
    if (Array.isArray(node.runs)) return node.runs.map(r => r.text || '').join('');
    if (typeof node.content === 'string') return node.content;
    return '';
  }

  function decodeEntities(text) {
    const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
    return String(text || '').replace(/&(#x[\da-f]+|#\d+|[a-z]+|#39);/gi, (m, ent) => {
      const low = ent.toLowerCase();
      if (map[low] !== undefined) return map[low];
      if (low[0] === '#') {
        const code = low[1] === 'x' ? parseInt(low.slice(2), 16) : parseInt(low.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return m;
    });
  }

  function parseCount(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const raw = String(value || '')
      .trim()
      .replace(/,/g, '')
      .toUpperCase();
    const m = raw.match(/(\d+(?:\.\d+)?)\s*([KMB])?/);
    if (!m) return 0;
    const mult = { K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1;
    return Math.round(Number(m[1]) * mult);
  }

  function parseTimestampLabel(label) {
    const parts = String(label || '')
      .trim()
      .split(':')
      .map(Number);
    if (!parts.length || parts.some(n => !Number.isFinite(n))) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  function extractMetadataFromPlayerResponse(pr, videoId) {
    const d = (pr && pr.videoDetails) || {};
    const mf = (pr && pr.microformat && pr.microformat.playerMicroformatRenderer) || {};
    const title = d.title || textOf(mf.title) || '';
    return {
      videoId: d.videoId || videoId || '',
      title,
      originalTitle: title,
      description: d.shortDescription || textOf(mf.description) || '',
      author: d.author || mf.ownerChannelName || '',
      channelId: d.channelId || mf.externalChannelId || '',
      viewCount: parseCount(d.viewCount || mf.viewCount || 0),
      duration: Number(d.lengthSeconds || mf.lengthSeconds || 0) || 0,
      keywords: Array.isArray(d.keywords) ? d.keywords.slice(0, 30) : [],
      category: mf.category || '',
      publishDate: mf.publishDate || mf.uploadDate || '',
      isLive: Boolean(d.isLiveContent || d.isLive),
    };
  }

  function extractMetadataFromDom(doc) {
    if (!doc) return {};
    const q = sel => doc.querySelector(sel);
    const title =
      q('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() ||
      q('h1.ytd-watch-metadata')?.textContent?.trim() ||
      q('meta[name="title"]')?.getAttribute('content') ||
      String(doc.title || '')
        .replace(/ - YouTube$/, '')
        .trim();
    const author =
      q('ytd-watch-metadata ytd-channel-name a')?.textContent?.trim() ||
      q('#owner #channel-name a')?.textContent?.trim() ||
      q('link[itemprop="name"]')?.getAttribute('content') ||
      '';
    const description =
      q('ytd-text-inline-expander#description-inline-expander yt-attributed-string')?.textContent?.trim() ||
      q('meta[name="description"]')?.getAttribute('content') ||
      '';
    const category = q('meta[itemprop="genre"]')?.getAttribute('content') || '';
    return { title, originalTitle: title, author, description, category };
  }

  function mergeMetadata(primary, fallback) {
    const out = { ...(fallback || {}) };
    for (const [k, v] of Object.entries(primary || {})) {
      const empty = v === undefined || v === null || v === '' || v === 0 || (Array.isArray(v) && !v.length);
      if (!empty || out[k] === undefined) out[k] = v;
    }
    return out;
  }

  function getCaptionTracks(pr) {
    const list = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    return Array.isArray(list) ? list.filter(t => t && typeof t.baseUrl === 'string') : [];
  }

  function pickCaptionTrack(tracks, lang = 'en') {
    if (!Array.isArray(tracks) || !tracks.length) return null;
    const want = String(lang || 'en').toLowerCase();
    const code = t => String(t.languageCode || '').toLowerCase();
    const manual = t => t.kind !== 'asr';
    return (
      tracks.find(t => code(t) === want && manual(t)) ||
      tracks.find(t => code(t) === want) ||
      tracks.find(t => code(t).split('-')[0] === want.split('-')[0] && manual(t)) ||
      tracks.find(t => code(t).split('-')[0] === want.split('-')[0]) ||
      tracks.find(t => code(t).startsWith('en') && manual(t)) ||
      tracks.find(manual) ||
      tracks[0]
    );
  }

  function buildCaptionUrl(baseUrl) {
    const u = new URL(baseUrl, 'https://www.youtube.com');
    if (!/(^|\.)youtube\.com$/.test(u.hostname)) throw new Error('Caption URL is not on youtube.com');
    u.searchParams.set('fmt', 'json3');
    return u.href;
  }

  function normalizeCues(cues) {
    return cues
      .map(c => ({
        start: Math.max(0, Number(c.start) || 0),
        duration: Math.max(0, Number(c.duration) || 0),
        text: String(c.text || '')
          .replace(/\s+/g, ' ')
          .trim(),
      }))
      .filter(c => c.text)
      .sort((a, b) => a.start - b.start);
  }

  function parseJson3(text) {
    const data = typeof text === 'string' ? JSON.parse(text) : text;
    if (!data || !Array.isArray(data.events)) return [];
    return normalizeCues(
      data.events
        .filter(e => Array.isArray(e.segs))
        .map(e => ({
          start: (e.tStartMs || 0) / 1000,
          duration: (e.dDurationMs || 0) / 1000,
          text: e.segs.map(s => s.utf8 || '').join(''),
        })),
    );
  }

  function parseXmlCaptions(xml) {
    const out = [];
    const re = /<text\b[^>]*\bstart="([\d.]+)"(?:[^>]*\bdur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      out.push({
        start: Number(m[1]),
        duration: m[2] ? Number(m[2]) : 0,
        text: decodeEntities(m[3].replace(/<[^>]*>/g, '')),
      });
    }
    return normalizeCues(out);
  }

  function parseCaptionResponse(text) {
    const body = String(text || '').trim();
    if (!body) return [];
    if (body[0] === '{') return parseJson3(body);
    return parseXmlCaptions(body);
  }

  const TRANSCRIPT_SEGMENT_SELECTORS = ['ytd-transcript-segment-renderer', 'transcript-segment-view-model'];

  function scrapeTranscriptPanel(doc) {
    if (!doc) return [];
    let nodes = [];
    for (const sel of TRANSCRIPT_SEGMENT_SELECTORS) {
      nodes = Array.from(doc.querySelectorAll(sel));
      if (nodes.length) break;
    }
    const cues = [];
    for (const el of nodes) {
      const ts =
        el.querySelector('.segment-timestamp')?.textContent ||
        el.querySelector('[class*="timestamp"]')?.textContent ||
        '';
      const text =
        el.querySelector('.segment-text')?.textContent ||
        el.querySelector('[class*="text"]:not([class*="timestamp"])')?.textContent ||
        '';
      const start = parseTimestampLabel(ts);
      if (start !== null && text.trim()) cues.push({ start, duration: 0, text });
    }
    for (let i = 0; i < cues.length; i++) {
      cues[i].duration = i < cues.length - 1 ? Math.max(0, cues[i + 1].start - cues[i].start) : 5;
    }
    return normalizeCues(cues);
  }

  function wait(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  async function waitFor(fn, timeoutMs = 6000, stepMs = 250) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const v = fn();
      if (v) return v;
      await wait(stepMs);
    }
    return null;
  }

  // Opens YouTube's own "Show transcript" panel (a normal user action), reads it, and closes it again.
  async function readTranscriptPanel(doc, win, { restoreScroll = true, closeAfter = true } = {}) {
    const scrollY = win ? win.scrollY : 0;
    const panelSel = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]';
    const panel = doc.querySelector(panelSel);
    const wasOpen = Boolean(panel && panel.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
    try {
      if (!wasOpen) {
        let button =
          doc.querySelector('ytd-video-description-transcript-section-renderer button') ||
          doc.querySelector('button[aria-label="Show transcript"]');
        if (!button) {
          button = Array.from(doc.querySelectorAll('button, ytd-button-renderer')).find(b =>
            /show transcript/i.test(b.textContent || ''),
          );
        }
        if (!button) throw new Error('Show transcript button not found');
        button.click();
      }
      const ok = await waitFor(() => scrapeTranscriptPanel(doc).length > 0, 8000);
      if (!ok) throw new Error('Transcript panel did not load');
      return scrapeTranscriptPanel(doc);
    } finally {
      if (!wasOpen && closeAfter) {
        const close =
          doc.querySelector(`${panelSel} #visibility-button button`) ||
          doc.querySelector('button[aria-label="Close transcript"]');
        if (close) close.click();
      }
      if (restoreScroll && win && typeof win.scrollTo === 'function') win.scrollTo({ top: scrollY });
    }
  }

  function collectByKey(obj, key, out = [], depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 40) return out;
    if (Array.isArray(obj)) {
      for (const item of obj) collectByKey(item, key, out, depth + 1);
      return out;
    }
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (k === key) out.push(v);
      if (v && typeof v === 'object') collectByKey(v, key, out, depth + 1);
    }
    return out;
  }

  function extractCommentsFromData(data, limit = 20) {
    const out = [];
    const seen = new Set();
    const push = c => {
      if (!c.text || seen.has(c.id || c.text)) return;
      seen.add(c.id || c.text);
      out.push(c);
    };
    for (const r of collectByKey(data, 'commentRenderer')) {
      push({
        id: r.commentId || '',
        author: textOf(r.authorText) || 'Unknown',
        text: textOf(r.contentText),
        likes: parseCount(textOf(r.voteCount)),
        publishedTime: textOf(r.publishedTimeText),
      });
    }
    for (const p of collectByKey(data, 'commentEntityPayload')) {
      push({
        id: p?.properties?.commentId || '',
        author: p?.author?.displayName || 'Unknown',
        text: textOf(p?.properties?.content),
        likes: parseCount(p?.toolbar?.likeCountNotliked || p?.toolbar?.likeCountA11y || 0),
        publishedTime: p?.properties?.publishedTime || '',
      });
    }
    return out.slice(0, limit);
  }

  function scrapeCommentsFromDom(doc, limit = 20) {
    if (!doc) return [];
    const nodes = Array.from(doc.querySelectorAll('ytd-comment-thread-renderer, ytd-comment-view-model'));
    const out = [];
    const pick = (el, sels) => {
      for (const s of sels) {
        const t = el.querySelector(s)?.textContent?.trim();
        if (t) return t;
      }
      return '';
    };
    for (const el of nodes) {
      if (out.length >= limit) break;
      const author = pick(el, ['#author-text', '#author-text span', '.ytd-channel-name']);
      const text = pick(el, ['#content-text', 'yt-attributed-string#content-text', '.yt-core-attributed-string']);
      if (!author || !text) continue;
      if (out.some(c => c.author === author && c.text === text)) continue;
      out.push({
        id: el.id || `dom_${out.length}`,
        author,
        text,
        likes: parseCount(pick(el, ['#vote-count-middle', '#vote-count-left'])),
        publishedTime: pick(el, ['#published-time-text', '#published-time']),
      });
    }
    return out;
  }

  function commentsDisabled(doc) {
    const msg = doc?.querySelector('ytd-comments-header-renderer #message, ytd-message-renderer #message');
    return Boolean(msg && /turned off|disabled|restricted/i.test(msg.textContent || ''));
  }

  function findAudioUrl(pr) {
    const formats = pr?.streamingData?.adaptiveFormats;
    if (!Array.isArray(formats)) return null;
    const audio = formats.filter(f => /^audio\//.test(String(f.mimeType || '')) && typeof f.url === 'string');
    audio.sort((a, b) => (Number(a.contentLength) || Infinity) - (Number(b.contentLength) || Infinity));
    const mp4 = audio.find(f => /audio\/mp4/.test(f.mimeType));
    const pickF = mp4 || audio[0];
    return pickF
      ? { url: pickF.url, mimeType: String(pickF.mimeType).split(';')[0], size: Number(pickF.contentLength) || 0 }
      : null;
  }

  function isLiveStream(doc, video) {
    const badge = doc?.querySelector('.ytp-live-badge');
    if (badge && badge.offsetParent !== null && !badge.hasAttribute('disabled')) return true;
    return Boolean(video && video.duration === Infinity);
  }

  const api = {
    isValidVideoId,
    getVideoIdFromUrl,
    textOf,
    decodeEntities,
    parseCount,
    parseTimestampLabel,
    extractMetadataFromPlayerResponse,
    extractMetadataFromDom,
    mergeMetadata,
    getCaptionTracks,
    pickCaptionTrack,
    buildCaptionUrl,
    parseJson3,
    parseXmlCaptions,
    parseCaptionResponse,
    scrapeTranscriptPanel,
    readTranscriptPanel,
    waitFor,
    collectByKey,
    extractCommentsFromData,
    scrapeCommentsFromDom,
    commentsDisabled,
    findAudioUrl,
    isLiveStream,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanYouTube = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
