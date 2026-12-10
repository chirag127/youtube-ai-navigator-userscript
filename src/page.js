/* YouTube page integration: player/DOM access, timeline markers, video label pill, auto-liker, and toast notices. */
(function (root) {
  'use strict';

  const cjs = typeof module !== 'undefined' && module.exports;
  const mod = (file, name) => (cjs ? require(file) : root[name]);

  const MARKER_CONTAINER_ID = 'yan-timeline-markers';
  const LABEL_PILL_ID = 'yan-video-label';
  const TOAST_ID = 'yan-page-toast';

  function getUnsafeWindow(win) {
    try {
      // eslint-disable-next-line no-undef
      if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
    } catch (_err) {
      // ignore
    }
    return win || (typeof window !== 'undefined' ? window : null);
  }

  function createPageAdapter(win, doc) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    const d = doc || (typeof document !== 'undefined' ? document : null);
    const pageWin = getUnsafeWindow(w);

    function getPlayerResponse(videoId) {
      const candidates = [];
      if (pageWin?.ytInitialPlayerResponse) candidates.push(pageWin.ytInitialPlayerResponse);
      try {
        const player = d?.getElementById('movie_player');
        if (player && typeof player.getPlayerResponse === 'function') {
          candidates.push(player.getPlayerResponse());
        }
      } catch (_err) {
        // ignore
      }
      try {
        const app = d?.querySelector('ytd-app');
        const pr = app?.data?.playerResponse || app?.__data?.playerResponse;
        if (pr) candidates.push(pr);
      } catch (_err) {
        // ignore
      }
      if (videoId) {
        const match = candidates.find(c => c?.videoDetails?.videoId === videoId);
        if (match) return match;
      }
      return candidates[0] || null;
    }

    function getInitialData(videoId) {
      const candidates = [];
      try {
        const app = d?.querySelector('ytd-app');
        const id = app?.data?.response || app?.__data?.data?.response;
        if (id) candidates.push(id);
      } catch (_err) {
        // ignore
      }
      if (pageWin?.ytInitialData) candidates.push(pageWin.ytInitialData);
      if (videoId) {
        const match = candidates.find(c => c?.currentVideoEndpoint?.watchEndpoint?.videoId === videoId);
        if (match) return match;
      }
      return candidates[0] || null;
    }

    function getYtcfg(key) {
      try {
        if (pageWin?.ytcfg && typeof pageWin.ytcfg.get === 'function') {
          return pageWin.ytcfg.get(key);
        }
        return pageWin?.ytcfg?.data_?.[key];
      } catch (_err) {
        return undefined;
      }
    }

    async function pageFetch(url, options = {}) {
      const res = await fetch(url, { credentials: 'include', ...options });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    }

    async function loadComments({ restore = true } = {}) {
      if (!d || !w) return;
      const Y = mod('./youtube.js', 'YanYouTube');
      const prevY = w.scrollY;
      const section = d.querySelector('ytd-comments#comments');
      try {
        if (section && typeof section.scrollIntoView === 'function') {
          section.scrollIntoView({ behavior: 'auto', block: 'start' });
        } else {
          w.scrollTo(0, Math.min(d.documentElement.scrollHeight, 1200));
        }
        await Y.waitFor(() => Y.commentsDisabled(d) || Y.scrapeCommentsFromDom(d, 1).length > 0, 5000, 300);
      } finally {
        if (restore && typeof w.scrollTo === 'function') {
          w.scrollTo({ top: prevY });
        }
      }
    }

    function getVideo() {
      return d ? d.querySelector('video') : null;
    }

    function seekTo(seconds) {
      const video = getVideo();
      const target = Number(seconds);
      if (!video || !Number.isFinite(target) || target < 0) return false;
      video.currentTime = target;
      return true;
    }

    return {
      win: w,
      doc: d,
      getPlayerResponse,
      getInitialData,
      getYtcfg,
      pageFetch,
      loadComments,
      getVideo,
      seekTo,
    };
  }

  function renderTimelineMarkers(doc, segments, duration, onSeek) {
    if (!doc) return;
    clearTimelineMarkers(doc);
    if (!Array.isArray(segments) || !segments.length) return;
    const S = mod('./segments.js', 'YanSegments');
    const bar = doc.querySelector('.ytp-progress-bar');
    const dur = Number(duration) || Number(doc.querySelector('video')?.duration) || 0;
    if (!bar || !dur) return;

    const container = doc.createElement('div');
    container.id = MARKER_CONTAINER_ID;
    container.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:35;';

    for (const seg of segments) {
      const key = S.getLabelKey(seg.category || seg.label);
      if (key === 'content') continue;
      const left = Math.max(0, Math.min(100, (seg.start / dur) * 100));
      const width =
        key === 'poi_highlight' ? 0.6 : Math.max(0.4, Math.min(100 - left, ((seg.end - seg.start) / dur) * 100));
      const mark = doc.createElement('div');
      mark.style.cssText = `position:absolute;left:${left}%;width:${width}%;height:100%;background:${S.getLabelColor(key)};opacity:0.75;pointer-events:auto;cursor:pointer;`;
      mark.title = `${S.getLabelName(key)} (${S.formatTime(seg.start)}-${S.formatTime(seg.end)})${seg.title ? `: ${seg.title}` : ''}`;
      mark.addEventListener('click', ev => {
        ev.stopPropagation();
        if (typeof onSeek === 'function') onSeek(seg.start);
      });
      container.appendChild(mark);
    }

    if (container.childNodes.length > 0) bar.appendChild(container);
  }

  function clearTimelineMarkers(doc) {
    doc?.getElementById(MARKER_CONTAINER_ID)?.remove();
  }

  function renderVideoLabel(doc, segments, fullVideoLabel) {
    if (!doc) return;
    clearVideoLabel(doc);
    const S = mod('./segments.js', 'YanSegments');
    const priority = ['sponsor', 'selfpromo', 'exclusive_access', 'interaction'];
    let target = fullVideoLabel ? S.getLabelKey(fullVideoLabel) : null;
    if (!target && Array.isArray(segments)) {
      for (const p of priority) {
        if (segments.some(s => S.getLabelKey(s.category || s.label) === p)) {
          target = p;
          break;
        }
      }
    }
    if (!target || target === 'content') return;

    const titleEl = doc.querySelector('ytd-watch-metadata #title h1') || doc.querySelector('#above-the-fold #title h1');
    if (!titleEl) return;

    const pill = doc.createElement('span');
    pill.id = LABEL_PILL_ID;
    pill.textContent = S.getLabelName(target);
    pill.style.cssText = `display:inline-flex;align-items:center;margin-right:8px;padding:2px 8px;border-radius:4px;font-size:12px;font-weight:600;line-height:18px;color:#fff;background:${S.getLabelColor(target)};vertical-align:middle;`;
    titleEl.insertBefore(pill, titleEl.firstChild);
  }

  function clearVideoLabel(doc) {
    doc?.getElementById(LABEL_PILL_ID)?.remove();
  }

  function showPageToast(doc, message) {
    if (!doc || !doc.body || !message) return;
    doc.getElementById(TOAST_ID)?.remove();
    const el = doc.createElement('div');
    el.id = TOAST_ID;
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.textContent = String(message);
    el.style.cssText =
      'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#171717;color:#fafafa;padding:8px 16px;border-radius:8px;font-family:system-ui,sans-serif;font-size:14px;z-index:2147483640;pointer-events:none;border:1px solid #333;';
    doc.body.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, 2200);
  }

  // Opt-in auto-liker (off by default). Respects live-stream and subscribed-only rules.
  class AutoLiker {
    constructor({ doc, getVideoId, getConfig, onNotice }) {
      this.doc = doc;
      this.getVideoId = getVideoId;
      this.getConfig = getConfig;
      this.onNotice = onNotice || (() => {});
      this.handled = new Set();
      this.video = null;
      this._bound = this.onTimeUpdate.bind(this);
    }

    attach(video) {
      if (this.video === video) return;
      this.detach();
      if (!video) return;
      this.video = video;
      this.video.addEventListener('timeupdate', this._bound);
    }

    detach() {
      if (this.video) {
        this.video.removeEventListener('timeupdate', this._bound);
        this.video = null;
      }
    }

    isSubscribed() {
      const sub =
        this.doc?.querySelector('#subscribe-button ytd-subscribe-button-renderer') ||
        this.doc?.querySelector('ytd-watch-metadata #subscribe-button');
      if (!sub) return false;
      if (sub.hasAttribute('subscribed')) return true;
      const btn = sub.querySelector('button');
      const label = String(btn?.getAttribute('aria-label') || btn?.textContent || '').toLowerCase();
      return label.includes('unsubscribe') || label.includes('subscribed');
    }

    findLikeButton() {
      const selectors = [
        'ytd-watch-metadata like-button-view-model button',
        '#actions like-button-view-model button',
        '#top-level-buttons-computed like-button-view-model button',
        'ytd-watch-metadata #segmented-like-button button',
        'ytd-watch-metadata button[aria-label*="like this video" i]',
      ];
      for (const sel of selectors) {
        const btn = this.doc?.querySelector(sel);
        if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') return btn;
      }
      return null;
    }

    onTimeUpdate() {
      const cfg = this.getConfig() || {};
      if (!cfg.enabled || !this.video) return;
      const vid = this.getVideoId();
      if (!vid || this.handled.has(vid)) return;
      const Y = mod('./youtube.js', 'YanYouTube');
      if (Y.isLiveStream(this.doc, this.video) && !cfg.autoLikeLive) {
        this.handled.add(vid);
        return;
      }
      const dur = this.video.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const pct = (this.video.currentTime / dur) * 100;
      const threshold = Math.max(1, Math.min(100, Number(cfg.thresholdPercent) || 50));
      if (pct < threshold) return;

      this.handled.add(vid);
      if (!cfg.likeIfNotSubscribed && !this.isSubscribed()) return;
      const btn = this.findLikeButton();
      if (!btn) return;
      if (btn.getAttribute('aria-pressed') === 'true') return;
      btn.click();
      this.onNotice('Liked video automatically');
    }
  }

  const api = {
    MARKER_CONTAINER_ID,
    LABEL_PILL_ID,
    TOAST_ID,
    createPageAdapter,
    renderTimelineMarkers,
    clearTimelineMarkers,
    renderVideoLabel,
    clearVideoLabel,
    showPageToast,
    AutoLiker,
  };

  if (cjs) module.exports = api;
  else root.YanPage = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
