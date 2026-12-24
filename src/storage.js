/* Per-video cache with TTL and LRU index, and analysis history with search, export, and import. */
(function (root) {
  'use strict';

  const getConfig = () => (typeof module !== 'undefined' && module.exports ? require('./config.js') : root.YanConfig);

  class VideoCache {
    constructor(store, { ttlHours = 24, maxEntries = 50, now = () => Date.now() } = {}) {
      const { STORAGE_KEYS } = getConfig();
      this.store = store;
      this.ttlMs = ttlHours * 3600 * 1000;
      this.maxEntries = maxEntries;
      this.now = now;
      this.prefix = STORAGE_KEYS.CACHE_PREFIX;
      this.indexKey = STORAGE_KEYS.CACHE_INDEX;
    }

    index() {
      const idx = this.store.get(this.indexKey, []);
      return Array.isArray(idx) ? idx.filter(e => e && typeof e.videoId === 'string') : [];
    }

    get(videoId, type) {
      if (!this.index().some(e => e.videoId === videoId)) return null;
      const entry = this.store.get(this.prefix + videoId, null);
      if (!entry || typeof entry !== 'object') return null;
      const item = entry[type];
      if (!item || this.now() - item.at > this.ttlMs) return null;
      return item.data;
    }

    set(videoId, type, data) {
      const key = this.prefix + videoId;
      const previousIndex = this.index();
      const indexed = previousIndex.some(e => e.videoId === videoId);
      const previous = this.store.get(key, null);
      const entry = indexed ? { ...previous } : {};
      const at = this.now();
      entry[type] = { at, data };
      // Never revive an orphan from an earlier failed write, even if this write fails too.
      if (!indexed && previous !== null) this.store.del(key);
      const idx = [{ videoId, at }, ...previousIndex.filter(e => e.videoId !== videoId)];
      // Reserve cleanup tracking before writing data; retain evictions until their deletes succeed.
      this.store.set(this.indexKey, idx);
      this.store.set(key, entry);
      for (const old of idx.slice(this.maxEntries)) this.store.del(this.prefix + old.videoId);
      this.store.set(this.indexKey, idx.slice(0, this.maxEntries));
    }

    clear(videoId) {
      this.store.del(this.prefix + videoId);
      this.store.set(
        this.indexKey,
        this.index().filter(e => e.videoId !== videoId),
      );
    }

    clearAll() {
      for (const e of this.index()) this.store.del(this.prefix + e.videoId);
      this.store.set(this.indexKey, []);
    }

    stats() {
      return { entries: this.index().length, maxEntries: this.maxEntries, ttlHours: this.ttlMs / 3600000 };
    }
  }

  class History {
    constructor(store, { maxEntries = 100, now = () => Date.now() } = {}) {
      this.store = store;
      this.key = getConfig().STORAGE_KEYS.HISTORY;
      this.maxEntries = maxEntries;
      this.now = now;
    }

    all() {
      const list = this.store.get(this.key, []);
      return Array.isArray(list) ? list : [];
    }

    get(videoId) {
      return this.all().find(e => e.videoId === videoId) || null;
    }

    save(videoId, data) {
      const prev = this.get(videoId) || {};
      const entry = {
        ...prev,
        videoId,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        title: data.metadata?.title || prev.title || 'Untitled video',
        author: data.metadata?.author || prev.author || '',
        timestamp: this.now(),
        metadata: data.metadata || prev.metadata || {},
        summary: data.summary ?? prev.summary ?? '',
        insights: data.insights ?? prev.insights ?? '',
        faq: data.faq ?? prev.faq ?? '',
        resources: data.resources ?? prev.resources ?? '',
        takeaways: data.takeaways ?? prev.takeaways ?? '',
        segments: data.segments ?? prev.segments ?? [],
        fullVideoLabel: data.fullVideoLabel ?? prev.fullVideoLabel ?? null,
        commentAnalysis: data.commentAnalysis ?? prev.commentAnalysis ?? '',
        chatHistory: data.chatHistory ?? prev.chatHistory ?? [],
        provider: data.provider || prev.provider || '',
      };
      const list = this.all().filter(e => e.videoId !== videoId);
      list.unshift(entry);
      this.store.set(this.key, list.slice(0, this.maxEntries));
      return entry;
    }

    delete(videoId) {
      this.store.set(
        this.key,
        this.all().filter(e => e.videoId !== videoId),
      );
    }

    clear() {
      this.store.set(this.key, []);
    }

    search(query) {
      const q = String(query || '')
        .toLowerCase()
        .trim();
      if (!q) return this.all();
      return this.all().filter(
        e =>
          String(e.title || '')
            .toLowerCase()
            .includes(q) ||
          String(e.author || '')
            .toLowerCase()
            .includes(q) ||
          String(e.videoId || '')
            .toLowerCase()
            .includes(q),
      );
    }

    exportJSON() {
      return JSON.stringify(this.all(), null, 2);
    }

    importJSON(text) {
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('Invalid format: expected an array of history entries.');
      const valid = data.filter(e => e && /^[A-Za-z0-9_-]{11}$/.test(String(e.videoId || '')));
      const byId = new Map(this.all().map(e => [e.videoId, e]));
      for (const e of valid) byId.set(e.videoId, { ...byId.get(e.videoId), ...e });
      const merged = [...byId.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      this.store.set(this.key, merged.slice(0, this.maxEntries));
      return valid.length;
    }

    stats() {
      const list = this.all();
      return {
        totalVideos: list.length,
        withSummary: list.filter(e => e.summary).length,
        withSegments: list.filter(e => e.segments?.length).length,
        withComments: list.filter(e => e.commentAnalysis).length,
        sizeChars: JSON.stringify(list).length,
      };
    }
  }

  const api = { VideoCache, History };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanStorage = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
