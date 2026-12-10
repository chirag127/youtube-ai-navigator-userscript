/* Free data sources: SponsorBlock, DeArrow, Genius lyrics, and reference APIs used as extra AI context. */
(function (root) {
  'use strict';

  const getHttp = () => (typeof module !== 'undefined' && module.exports ? require('./http.js') : root.YanHttp);

  const SB_BASE = 'https://sponsor.ajay.app/api';
  const SB_CATEGORIES = [
    'sponsor',
    'selfpromo',
    'interaction',
    'intro',
    'outro',
    'preview',
    'hook',
    'music_offtopic',
    'poi_highlight',
    'filler',
    'exclusive_access',
    'chapter',
  ];

  async function getJson(transport, url, { timeoutMs = 8000, headers = {}, method = 'GET', body, signal } = {}) {
    const res = await transport({
      url,
      method,
      headers: { Accept: 'application/json', ...headers },
      body,
      timeoutMs,
      signal,
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text ? JSON.parse(res.text) : null;
  }

  // Privacy-preserving SponsorBlock read: only the first 4 hex chars of SHA-256(videoId) leave the browser.
  async function fetchSponsorBlock(videoId, { transport, timeoutMs = 5000, signal } = {}) {
    const http = getHttp();
    const t = transport || http.gmRequest;
    const prefix = await http.sha256HexPrefix(videoId, 4);
    const cats = SB_CATEGORIES.map(c => `category=${encodeURIComponent(c)}`).join('&');
    const url = `${SB_BASE}/skipSegments/${prefix}?service=YouTube&${cats}&actionType=skip&actionType=mute&actionType=full&actionType=poi&actionType=chapter`;
    const res = await t({ url, method: 'GET', headers: { Accept: 'application/json' }, timeoutMs, signal });
    if (res.status === 404) return [];
    if (res.status === 429) throw new Error('SponsorBlock rate limited');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = JSON.parse(res.text || '[]');
    const entry = Array.isArray(list) ? list.find(v => v.videoID === videoId) : null;
    if (!entry || !Array.isArray(entry.segments)) return [];
    return entry.segments
      .filter(s => Array.isArray(s.segment) && s.segment.length === 2)
      .map(s => ({
        start: Number(s.segment[0]),
        end: Number(s.segment[1]),
        category: s.category,
        actionType: s.actionType,
        uuid: s.UUID,
        votes: s.votes,
        locked: Boolean(s.locked),
      }))
      .filter(s => Number.isFinite(s.start) && Number.isFinite(s.end));
  }

  function cleanDeArrowTitle(title) {
    return String(title || '')
      .replace(/(^|\s)>(\S)/g, '$1$2')
      .trim();
  }

  function pickDeArrowTitle(branding) {
    const titles = Array.isArray(branding?.titles) ? branding.titles : [];
    const best = titles.find(t => !t.original && (t.locked || t.votes >= 0)) || null;
    return best ? cleanDeArrowTitle(best.title) : null;
  }

  async function fetchDeArrow(videoId, { transport, usePrivateAPI = true, timeoutMs = 5000, signal } = {}) {
    const http = getHttp();
    const t = transport || http.gmRequest;
    if (usePrivateAPI) {
      const prefix = await http.sha256HexPrefix(videoId, 4);
      const data = await getJson(t, `${SB_BASE}/branding/${prefix}`, { timeoutMs, signal });
      const branding = data && data[videoId];
      return branding ? { title: pickDeArrowTitle(branding), raw: branding } : null;
    }
    const data = await getJson(t, `${SB_BASE}/branding?videoID=${encodeURIComponent(videoId)}`, { timeoutMs, signal });
    return data ? { title: pickDeArrowTitle(data), raw: data } : null;
  }

  function cleanSongTitle(title) {
    return String(title || '')
      .replace(/[([](?:official|video|audio|lyric|lyrics|hq|hd|4k|mv|music video)[^)\]]*[)\]]/gi, '')
      .replace(/\b(?:ft\.|feat\.|featuring)\s.*$/i, '')
      .replace(/[([].*?[)\]]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractGeniusLyrics(html) {
    const blocks = String(html || '').match(/<div[^>]*data-lyrics-container="true"[^>]*>[\s\S]*?<\/div>/g);
    if (!blocks) return null;
    const youtube =
      root.YanYouTube || (typeof module !== 'undefined' && module.exports ? require('./youtube.js') : null);
    const decode = youtube ? youtube.decodeEntities : s => s;
    const text = blocks
      .map(b => decode(b.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')))
      .join('\n\n')
      .trim();
    return text || null;
  }

  function looksLikeMusic(metadata) {
    const title = String(metadata?.title || '').toLowerCase();
    return metadata?.category === 'Music' || /official (music )?video|lyrics?|official audio/.test(title);
  }

  async function fetchGeniusLyrics(title, artist, { transport, signal } = {}) {
    const t = transport || getHttp().gmRequest;
    const clean = cleanSongTitle(title);
    const query = artist && !clean.toLowerCase().includes(String(artist).toLowerCase()) ? `${clean} ${artist}` : clean;
    const data = await getJson(t, `https://genius.com/api/search/multi?per_page=1&q=${encodeURIComponent(query)}`, {
      signal,
    });
    const sections = data?.response?.sections || [];
    const song = sections.find(s => s.type === 'song' && s.hits?.length)?.hits?.[0]?.result;
    if (!song?.url || !/^https:\/\/genius\.com\//.test(song.url)) return null;
    const page = await t({ url: song.url, method: 'GET', headers: {}, timeoutMs: 10000, signal });
    if (!page.ok) return null;
    const lyrics = extractGeniusLyrics(page.text);
    return lyrics
      ? { lyrics, source: 'Genius', url: song.url, title: song.title, artist: song.primary_artist?.name || '' }
      : null;
  }

  // Reference APIs selected by video category, exactly as in the extension's ContextManager.
  function planContextRequests(metadata, settings = {}, keys = {}) {
    const on = name => settings[name]?.enabled !== false;
    const title = String(metadata?.title || '');
    const category = String(metadata?.category || '');
    const enc = encodeURIComponent;
    const plan = [];
    if (!title) return plan;
    if (on('wikidata')) {
      plan.push({
        name: 'wikidata',
        url: `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${enc(title.slice(0, 120))}&language=en&format=json&origin=*`,
        pick: d => d?.search?.[0] || null,
      });
    }
    const longest = title.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '');
    if (on('datamuse') && longest.length > 4) {
      plan.push({
        name: 'datamuse',
        url: `https://api.datamuse.com/words?ml=${enc(longest)}&max=5`,
        pick: d => (d?.length ? d : null),
      });
    }
    if (on('musicBrainz') && looksLikeMusic(metadata)) {
      const ua = {
        'User-Agent': 'YouTubeAINavigatorUserscript/1.0 (https://github.com/chirag127/youtube-ai-navigator-userscript)',
      };
      plan.push({
        name: 'musicbrainz_artist',
        url: `https://musicbrainz.org/ws/2/artist?query=${enc(metadata.author || title)}&fmt=json&limit=1`,
        headers: ua,
        pick: d => d?.artists?.[0] || null,
      });
      plan.push({
        name: 'musicbrainz_release',
        url: `https://musicbrainz.org/ws/2/release?query=${enc(cleanSongTitle(title))}&fmt=json&limit=1`,
        headers: ua,
        pick: d => d?.releases?.[0] || null,
      });
    }
    if (on('tmdb') && keys.tmdb && /^(Film & Animation|Entertainment)$/.test(category)) {
      plan.push({
        name: 'tmdb_movie',
        url: `https://api.themoviedb.org/3/search/movie?query=${enc(title)}`,
        headers: { Authorization: `Bearer ${keys.tmdb}` },
        pick: d => d?.results?.[0] || null,
      });
      plan.push({
        name: 'tmdb_tv',
        url: `https://api.themoviedb.org/3/search/tv?query=${enc(title)}`,
        headers: { Authorization: `Bearer ${keys.tmdb}` },
        pick: d => d?.results?.[0] || null,
      });
    }
    if (on('igdb') && keys.igdbClientId && keys.igdbToken && category === 'Gaming') {
      plan.push({
        name: 'igdb',
        url: 'https://api.igdb.com/v4/games',
        method: 'POST',
        headers: {
          'Client-ID': keys.igdbClientId,
          Authorization: `Bearer ${keys.igdbToken}`,
          'Content-Type': 'text/plain',
        },
        body: `search "${title.replace(/"/g, '')}"; fields name,summary,first_release_date; limit 1;`,
        pick: d => d?.[0] || null,
      });
    }
    if (category === 'News & Politics') {
      if (on('newsData') && keys.newsData) {
        plan.push({
          name: 'newsdata',
          url: `https://newsdata.io/api/1/news?q=${enc(title.slice(0, 100))}&language=en`,
          headers: { 'X-ACCESS-KEY': keys.newsData },
          pick: d => (d?.results?.length ? d.results.slice(0, 3) : null),
        });
      }
      if (on('googleFactCheck') && keys.googleFactCheck) {
        plan.push({
          name: 'factcheck',
          url: `https://factchecktools.googleapis.com/v1alpha1/claims:search?query=${enc(title.slice(0, 100))}`,
          headers: { 'x-goog-api-key': keys.googleFactCheck },
          pick: d => (d?.claims?.length ? d.claims.slice(0, 3) : null),
        });
      }
    }
    if (/^(Science & Technology|Education)$/.test(category)) {
      if (on('semanticScholar')) {
        plan.push({
          name: 'semanticscholar',
          url: `https://api.semanticscholar.org/graph/v1/paper/search?query=${enc(title)}&limit=1&fields=title,authors,year,abstract`,
          pick: d => d?.data?.[0] || null,
        });
      }
      if (on('openLibrary')) {
        plan.push({
          name: 'openlibrary',
          url: `https://openlibrary.org/search.json?q=${enc(title)}&limit=1`,
          pick: d => d?.docs?.[0] || null,
        });
      }
    }
    if (on('openMeteo') && /^(Travel & Events|News & Politics)$/.test(category)) {
      plan.push({
        name: 'openmeteo',
        url: `https://geocoding-api.open-meteo.com/v1/search?name=${enc(longest)}&count=1&language=en&format=json`,
        pick: d => d?.results?.[0] || null,
        then: geo =>
          geo && Number.isFinite(geo.latitude) && Number.isFinite(geo.longitude)
            ? {
                url: `https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}&current_weather=true`,
                pick: d =>
                  d?.current_weather ? { location: geo.name, country: geo.country, weather: d.current_weather } : null,
              }
            : null,
      });
    }
    return plan;
  }

  async function fetchExternalContext(metadata, { settings, keys, transport, timeoutMs = 10000, signal } = {}) {
    const t = transport || getHttp().gmRequest;
    const plan = planContextRequests(metadata, settings, keys);
    const ctx = {};
    const run = async item => {
      const data = await getJson(t, item.url, {
        headers: item.headers,
        method: item.method,
        body: item.body,
        timeoutMs: 6000,
        signal,
      });
      let value = item.pick(data);
      if (value && item.then) {
        const next = item.then(value);
        value = next ? next.pick(await getJson(t, next.url, { timeoutMs: 6000, signal })) : null;
      }
      if (value) ctx[item.name] = value;
    };
    const all = Promise.allSettled(plan.map(run));
    const timeout = new Promise(resolve => setTimeout(resolve, timeoutMs));
    await Promise.race([all, timeout]);
    return ctx;
  }

  const api = {
    SB_CATEGORIES,
    fetchSponsorBlock,
    fetchDeArrow,
    pickDeArrowTitle,
    cleanDeArrowTitle,
    cleanSongTitle,
    extractGeniusLyrics,
    looksLikeMusic,
    fetchGeniusLyrics,
    planContextRequests,
    fetchExternalContext,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanExternal = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
