/* Configuration, GM storage adapter, and provider defaults for YouTube AI Navigator. */
(function (root) {
  'use strict';

  const STORAGE_KEYS = {
    CONFIG: 'yan_config_v1',
    KEYS: 'yan_provider_keys_v1',
    CONSENT: 'yan_ai_consent_v1',
    HISTORY: 'yan_history_v1',
    CACHE_PREFIX: 'yan_cache_v1_',
    CACHE_INDEX: 'yan_cache_index_v1',
  };

  const DEFAULT_PROVIDERS = [
    {
      id: 'gemini',
      name: 'Google Gemini (BYOK)',
      type: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.8-flash',
      enabled: true,
      keyless: false,
    },
    {
      id: 'yt-core',
      name: 'Shared yt-core AI',
      type: 'yt-core',
      endpoint: 'https://api.openai.com/v1',
      model: '',
      enabled: false,
      keyless: false,
    },
    {
      id: 'pollinations',
      name: 'Pollinations (Keyless)',
      type: 'openai',
      endpoint: 'https://text.pollinations.ai/openai',
      model: 'openai',
      enabled: true,
      keyless: true,
    },
    {
      id: 'g4f-local',
      name: 'Local g4f Server (Keyless)',
      type: 'g4f',
      endpoint: 'http://localhost:1337/v1',
      model: 'auto',
      enabled: false,
      keyless: true,
    },
  ];

  const DEFAULT_CONFIG = {
    version: '1.0.0',
    ui: {
      theme: 'auto', // auto | light | dark
      shortcut: 'Alt+Shift+Y',
      // Opt-in: analyze each new video in the background (no UI opens) and apply segments.
      autoAnalyzeOnNavigate: false,
      autoAnalyzeOnOpen: false,
      closeOnSeek: true,
      compactMode: false,
      defaultTab: 'summary',
      visibleTabs: {
        summary: true,
        segments: true,
        transcript: true,
        chat: true,
        comments: true,
        history: true,
      },
      showNotifications: true,
    },
    ai: {
      providers: DEFAULT_PROVIDERS,
      summaryLength: 'medium', // short | medium | long
      outputLanguage: 'en',
      maxInsights: 8,
      maxFAQ: 5,
      maxResources: 10,
      maxTakeaways: 5,
      includeTimestamps: true,
      includeResourcesSection: true,
      includeActionableTakeaways: true,
      customPrompt: '',
      temperature: 0.4,
      maxTokens: 8192,
      timeoutMs: 45000,
      maxRequestsPerMinute: 15,
      maxTranscriptChars: 180000,
    },
    prompts: {
      segments: {
        roleDescription: 'Video Segmentation Specialist analyzing YouTube content structure and SponsorBlock taxonomy',
        timingAccuracyTarget: 2,
        sponsorDurationRange: [30, 90],
        introDurationRange: [5, 15],
        outroDurationRange: [10, 30],
        minSegmentsShort: 3,
        minSegmentsLong: 8,
        videoLengthThreshold: 600,
        enablePatternHints: true,
      },
      comprehensive: {
        roleDescription: 'AI Video Analyst producing accurate, structured, timestamp-anchored breakdowns',
      },
      comments: {
        roleDescription: 'Community Sentiment Analyst identifying themes, questions, and audience feedback',
        minLikesForHighEngagement: 0,
        maxThemes: 7,
        maxQuestions: 5,
        includeCreatorOpportunities: true,
      },
      chat: {
        enablePatternHints: true,
      },
    },
    segments: {
      enabled: true,
      autoSkip: false,
      showMarkers: true,
      showVideoLabel: true,
      showSkipNotice: true,
      skipTolerance: 0.5,
      minSegmentDuration: 1,
      categories: {
        sponsor: { action: 'skip', speed: 2 },
        selfpromo: { action: 'skip', speed: 2 },
        interaction: { action: 'ignore', speed: 2 },
        intro: { action: 'ignore', speed: 2 },
        outro: { action: 'ignore', speed: 2 },
        preview: { action: 'ignore', speed: 2 },
        hook: { action: 'ignore', speed: 2 },
        filler: { action: 'ignore', speed: 2 },
        music_offtopic: { action: 'ignore', speed: 2 },
        poi_highlight: { action: 'ignore', speed: 2 },
        exclusive_access: { action: 'ignore', speed: 2 },
        chapter: { action: 'ignore', speed: 2 },
        content: { action: 'ignore', speed: 2 },
      },
      filters: {
        sponsor: true,
        selfpromo: true,
        interaction: true,
        intro: true,
        outro: true,
        preview: true,
        hook: true,
        filler: true,
        music_offtopic: true,
        poi_highlight: true,
        exclusive_access: true,
        chapter: true,
        content: true,
      },
    },
    transcript: {
      language: 'en',
      strategies: ['caption-tracks', 'dom-automation', 'genius', 'speech-to-text'],
      // Speech to text downloads the audio stream and sends it to Gemini; off until the user turns it on.
      allowSpeechToText: false,
      includeTimestamps: true,
      restoreScrollAfterExtract: true,
      autoClosePanel: true,
    },
    comments: {
      enabled: true,
      limit: 20,
      retries: 5,
      filterSpam: true,
      analyzeSentiment: true,
      scrollToLoad: true,
      scrollBackAfterComments: true,
    },
    externalApis: {
      sponsorBlock: { enabled: true, timeoutMs: 5000 },
      deArrow: { enabled: true, usePrivateAPI: true, timeoutMs: 5000 },
      geniusLyrics: { enabled: true },
      wikidata: { enabled: true },
      datamuse: { enabled: true },
      musicBrainz: { enabled: true },
      openLibrary: { enabled: true },
      openMeteo: { enabled: true },
      semanticScholar: { enabled: true },
      tmdb: { enabled: true },
      igdb: { enabled: true },
      newsData: { enabled: true },
      googleFactCheck: { enabled: true },
    },
    autoLiker: {
      enabled: false,
      thresholdPercent: 50,
      autoLikeLive: false,
      likeIfNotSubscribed: false,
    },
    cache: {
      enabled: true,
      ttlHours: 24,
      maxEntries: 50,
      transcript: true,
      comments: true,
      metadata: true,
      segments: true,
      summary: true,
    },
    history: {
      enabled: true,
      maxEntries: 100,
    },
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function deepMerge(base, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return patch === undefined ? clone(base) : clone(patch);
    }
    const out = clone(base);
    for (const key of Object.keys(patch)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const val = patch[key];
      if (
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        out[key] &&
        typeof out[key] === 'object' &&
        !Array.isArray(out[key])
      ) {
        out[key] = deepMerge(out[key], val);
      } else if (val !== undefined) {
        out[key] = clone(val);
      }
    }
    return out;
  }

  function normalizeEndpoint(value) {
    const u = new URL(String(value || '').trim());
    if (u.username || u.password || u.search || u.hash) {
      throw new Error('Endpoint must not contain credentials, query parameters, or fragments.');
    }
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback)) {
      throw new Error('Endpoint must use HTTPS, or HTTP on localhost/127.0.0.1 only.');
    }
    return u.href.replace(/\/+$/, '');
  }

  function normalizeProviders(list) {
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error('At least one AI provider must be configured.');
    }
    const seen = new Set();
    return list.map(item => {
      if (!item || typeof item !== 'object') throw new Error('Invalid provider entry.');
      const id = String(item.id || '').trim();
      if (!id || seen.has(id)) throw new Error('Provider IDs must be unique and non-empty.');
      seen.add(id);
      const type = String(item.type || 'openai').trim();
      if (!['gemini', 'openai', 'g4f', 'yt-core'].includes(type)) {
        throw new Error(`Unsupported provider type: ${type}`);
      }
      const endpoint =
        type === 'yt-core'
          ? String(item.endpoint || 'https://api.openai.com/v1').replace(/\/+$/, '')
          : normalizeEndpoint(item.endpoint);
      const model = String(
        item.model || (type === 'g4f' ? 'auto' : type === 'gemini' ? 'gemini-3.8-flash' : ''),
      ).trim();
      return {
        id,
        name: String(item.name || id).trim(),
        type,
        endpoint,
        model,
        enabled: item.enabled !== false,
        keyless: Boolean(item.keyless),
        custom: Boolean(item.custom),
      };
    });
  }

  // GM storage adapter with in-memory fallback (never writes secrets to page localStorage).
  function createStore(gm = {}) {
    const memory = new Map();
    const gmGet =
      typeof gm.getValue === 'function' ? gm.getValue : typeof GM_getValue === 'function' ? GM_getValue : null;
    const gmSet =
      typeof gm.setValue === 'function' ? gm.setValue : typeof GM_setValue === 'function' ? GM_setValue : null;
    const gmDel =
      typeof gm.deleteValue === 'function'
        ? gm.deleteValue
        : typeof GM_deleteValue === 'function'
          ? GM_deleteValue
          : null;

    function get(key, fallback) {
      if (gmGet) {
        try {
          const val = gmGet(key, undefined);
          if (val !== undefined && val !== null) return val;
        } catch (_err) {
          // fall through to memory
        }
      }
      return memory.has(key) ? memory.get(key) : fallback;
    }

    function set(key, value) {
      memory.set(key, value);
      if (gmSet) {
        try {
          gmSet(key, value);
        } catch (_err) {
          // ignore
        }
      }
    }

    function del(key) {
      memory.delete(key);
      if (gmDel) {
        try {
          gmDel(key);
        } catch (_err) {
          // ignore
        }
      }
    }

    return { get, set, del, hasGM: Boolean(gmGet && gmSet) };
  }

  class ConfigManager {
    constructor(store) {
      this.store = store || createStore();
      this.config = this.load();
      this.listeners = [];
    }

    load() {
      const raw = this.store.get(STORAGE_KEYS.CONFIG, null);
      if (!raw) {
        this.config = clone(DEFAULT_CONFIG);
        return this.config;
      }
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      this.config = deepMerge(DEFAULT_CONFIG, parsed);
      return this.config;
    }

    save(nextConfig) {
      if (nextConfig) {
        this.config = deepMerge(DEFAULT_CONFIG, nextConfig);
      }
      this.store.set(STORAGE_KEYS.CONFIG, this.config);
      for (const fn of this.listeners) {
        try {
          fn(this.config);
        } catch (_err) {
          // ignore listener errors
        }
      }
      return this.config;
    }

    get(path) {
      if (!path) return this.config;
      return String(path)
        .split('.')
        .reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), this.config);
    }

    set(path, value) {
      const parts = String(path).split('.');
      const last = parts.pop();
      let cur = this.config;
      for (const part of parts) {
        if (part === '__proto__' || part === 'constructor' || part === 'prototype') return this.config;
        if (!cur[part] || typeof cur[part] !== 'object') cur[part] = {};
        cur = cur[part];
      }
      cur[last] = value;
      return this.save();
    }

    reset() {
      this.config = clone(DEFAULT_CONFIG);
      return this.save();
    }

    subscribe(fn) {
      this.listeners.push(fn);
      return () => {
        this.listeners = this.listeners.filter(x => x !== fn);
      };
    }

    // Secrets are stored separately in GM storage, never exported in plain config backups.
    getSecret(name) {
      const map = this.store.get(STORAGE_KEYS.KEYS, {}) || {};
      return typeof map[name] === 'string' ? map[name] : '';
    }

    setSecret(name, value) {
      const map = clone(this.store.get(STORAGE_KEYS.KEYS, {}) || {});
      const cleaned = String(value || '').trim();
      if (cleaned) map[name] = cleaned;
      else delete map[name];
      this.store.set(STORAGE_KEYS.KEYS, map);
    }

    getAllSecretNames() {
      const map = this.store.get(STORAGE_KEYS.KEYS, {}) || {};
      return Object.keys(map).filter(k => Boolean(map[k]));
    }

    hasConsent() {
      return Boolean(this.store.get(STORAGE_KEYS.CONSENT, false));
    }

    setConsent(granted) {
      this.store.set(STORAGE_KEYS.CONSENT, Boolean(granted));
    }

    exportJSON() {
      return JSON.stringify(this.config, null, 2);
    }

    importJSON(text) {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Configuration must be a JSON object.');
      }
      if (parsed.ai && parsed.ai.providers) {
        parsed.ai.providers = normalizeProviders(parsed.ai.providers);
      }
      this.config = deepMerge(DEFAULT_CONFIG, parsed);
      return this.save();
    }

    // Read shared yt-core-lib AI configuration when available.
    getYtCoreSettings() {
      try {
        // eslint-disable-next-line no-undef
        const ytk = typeof Ytk !== 'undefined' ? Ytk : root.Ytk;
        if (ytk && typeof ytk.settings === 'function') {
          const s = ytk.settings();
          if (s && s.aiKey && s.aiBaseUrl && s.aiModel) {
            return {
              endpoint: normalizeEndpoint(s.aiBaseUrl),
              apiKey: String(s.aiKey),
              model: String(s.aiModel),
            };
          }
        }
      } catch (_err) {
        // ignore invalid yt-core settings
      }
      return null;
    }
  }

  // Matches a keydown event against a combo such as "Alt+Shift+Y". Uses e.code so macOS Option keys work.
  function matchesShortcut(e, combo) {
    const parts = String(combo || '')
      .split('+')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    if (!parts.length || !e) return false;
    const key = parts[parts.length - 1];
    const mods = new Set(parts.slice(0, -1));
    if (Boolean(e.altKey) !== (mods.has('alt') || mods.has('option'))) return false;
    if (Boolean(e.ctrlKey) !== (mods.has('ctrl') || mods.has('control'))) return false;
    if (Boolean(e.shiftKey) !== mods.has('shift')) return false;
    if (Boolean(e.metaKey) !== (mods.has('meta') || mods.has('cmd'))) return false;
    const k = String(e.key || '').toLowerCase();
    const code = String(e.code || '').toLowerCase();
    return k === key || code === `key${key}` || code === `digit${key}`;
  }

  const api = {
    matchesShortcut,
    STORAGE_KEYS,
    DEFAULT_PROVIDERS,
    DEFAULT_CONFIG,
    clone,
    deepMerge,
    normalizeEndpoint,
    normalizeProviders,
    createStore,
    ConfigManager,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanConfig = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
