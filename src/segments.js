/* Segment label mapping, JSON parsing, gap filling, timeline helpers, and auto-skip controller. */
(function (root) {
  'use strict';

  const LABEL_MAPPING = {
    sponsor: 'Sponsor',
    selfpromo: 'Self Promotion',
    interaction: 'Interaction Reminder',
    intro: 'Intro',
    outro: 'Outro',
    preview: 'Preview',
    hook: 'Hook',
    music_offtopic: 'Music: Off-Topic',
    poi_highlight: 'Highlight',
    filler: 'Filler',
    exclusive_access: 'Exclusive Access',
    chapter: 'Chapter',
    content: 'Content',
  };

  const COLOR_MAPPING = {
    sponsor: '#16a34a',
    selfpromo: '#ca8a04',
    interaction: '#9333ea',
    intro: '#0891b2',
    outro: '#2563eb',
    preview: '#0284c7',
    hook: '#4f46e5',
    music_offtopic: '#ea580c',
    poi_highlight: '#e11d48',
    filler: '#7c3aed',
    exclusive_access: '#15803d',
    chapter: '#1d4ed8',
    content: '#64748b',
  };

  const DISPLAY_TO_KEY = {
    sponsor: 'sponsor',
    'self promotion': 'selfpromo',
    'self promotion/unpaid promotion': 'selfpromo',
    'unpaid/self promotion': 'selfpromo',
    selfpromo: 'selfpromo',
    'interaction reminder': 'interaction',
    interaction: 'interaction',
    'intermission/intro animation': 'intro',
    'intermission/intro': 'intro',
    intro: 'intro',
    'endcards/credits': 'outro',
    outro: 'outro',
    'preview/recap': 'preview',
    preview: 'preview',
    'tangents/jokes': 'filler',
    'filler/tangent': 'filler',
    filler: 'filler',
    highlight: 'poi_highlight',
    poi_highlight: 'poi_highlight',
    'exclusive access': 'exclusive_access',
    exclusive_access: 'exclusive_access',
    'off-topic': 'music_offtopic',
    'music: non-music section': 'music_offtopic',
    'music: off-topic': 'music_offtopic',
    music_offtopic: 'music_offtopic',
    'hook/greetings': 'hook',
    hook: 'hook',
    chapter: 'chapter',
    content: 'content',
    'main content': 'content',
    'content (main video)': 'content',
  };

  const ALL_CATEGORIES = Object.keys(LABEL_MAPPING);

  function getLabelKey(label) {
    if (!label || typeof label !== 'string') return 'content';
    const raw = label.trim();
    if (LABEL_MAPPING[raw]) return raw;
    const low = raw.toLowerCase();
    if (DISPLAY_TO_KEY[low]) return DISPLAY_TO_KEY[low];
    const norm = low.replace(/[^a-z0-9]/g, '_');
    return LABEL_MAPPING[norm] ? norm : norm || 'content';
  }

  function getLabelName(key) {
    const k = getLabelKey(key);
    return LABEL_MAPPING[k] || String(key || 'Content');
  }

  function getLabelColor(key) {
    const k = getLabelKey(key);
    return COLOR_MAPPING[k] || '#64748b';
  }

  function formatTime(seconds) {
    const num = Number(seconds);
    if (!Number.isFinite(num) || num < 0) return '0:00';
    const total = Math.floor(num);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function parseTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    const raw = String(value || '')
      .trim()
      .replace(',', '.');
    if (!/^\d+(?::\d{2}){1,2}(?:\.\d+)?$/.test(raw)) return null;
    const parts = raw.split(':').map(Number);
    if (parts.some(n => !Number.isFinite(n)) || parts.slice(1).some(n => n >= 60)) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  function parseSegmentsJSON(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    let cleaned = rawText.trim();
    cleaned = cleaned
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/g, '')
      .trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      const parsed = JSON.parse(match[0]);
      if (!parsed || !Array.isArray(parsed.segments)) return null;
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  function validateSegments(segments, maxDuration) {
    if (!Array.isArray(segments)) return [];
    const out = [];
    for (const seg of segments) {
      if (!seg || typeof seg !== 'object') continue;
      let start = Number(seg.start ?? seg.s);
      let end = Number(seg.end ?? seg.e);
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end < start) {
        const dur = Number(seg.duration || 0);
        end = dur > 0 ? start + dur : start;
      }
      if (Number.isFinite(maxDuration) && maxDuration > 0) {
        start = Math.min(start, maxDuration);
        end = Math.min(end, maxDuration);
      }
      const key = getLabelKey(seg.category || seg.label || seg.l || 'content');
      const isHighlight = key === 'poi_highlight';
      if (!isHighlight && end <= start) continue;
      out.push({
        start,
        end: isHighlight ? start : end,
        label: key,
        category: key,
        labelFull: getLabelName(key),
        title: String(seg.title ?? seg.t ?? '').trim(),
        description: String(seg.description ?? seg.d ?? seg.text ?? '').trim(),
        text: String(seg.description ?? seg.d ?? seg.text ?? seg.title ?? seg.t ?? '').trim(),
        source: seg.source || 'ai',
        uuid: seg.uuid || null,
        hasEndTimestamp: !isHighlight,
        timestamps: isHighlight
          ? [{ type: 'start', time: start }]
          : [
              { type: 'start', time: start },
              { type: 'end', time: end },
            ],
      });
    }
    return out.sort((a, b) => a.start - b.start);
  }

  function transformSegments(parsed, maxDuration) {
    if (!parsed || !Array.isArray(parsed.segments)) {
      return { segments: [], fullVideoLabel: null };
    }
    const segments = validateSegments(parsed.segments, maxDuration);
    const rawFull = parsed.fullVideoLabel;
    const fullVideoLabel = rawFull && rawFull !== 'null' && rawFull !== 'none' ? getLabelKey(String(rawFull)) : null;
    return { segments, fullVideoLabel };
  }

  function fillContentGaps(segments, transcript, videoDuration) {
    const sorted = validateSegments(segments || [], videoDuration);
    let end = Number(videoDuration || 0);
    if (!end && Array.isArray(transcript) && transcript.length > 0) {
      const last = transcript[transcript.length - 1];
      if (last && Number.isFinite(Number(last.start))) {
        end = Number(last.start) + Number(last.duration || 0);
      }
    }
    if (!end && sorted.length > 0) {
      end = sorted[sorted.length - 1].end;
    }
    if (!end) return sorted;

    const filled = [];
    let cursor = 0;
    for (const seg of sorted) {
      if (seg.start > cursor + 1) {
        filled.push({
          start: cursor,
          end: seg.start,
          label: 'content',
          category: 'content',
          labelFull: 'Content',
          title: 'Main Content',
          description: 'Main video content',
          text: 'Main Content',
          source: 'gap-fill',
          hasEndTimestamp: true,
          timestamps: [
            { type: 'start', time: cursor },
            { type: 'end', time: seg.start },
          ],
        });
      }
      filled.push(seg);
      cursor = Math.max(cursor, seg.end);
    }
    if (cursor < end - 1) {
      filled.push({
        start: cursor,
        end,
        label: 'content',
        category: 'content',
        labelFull: 'Content',
        title: 'Main Content',
        description: 'Main video content',
        text: 'Main Content',
        source: 'gap-fill',
        hasEndTimestamp: true,
        timestamps: [
          { type: 'start', time: cursor },
          { type: 'end', time: end },
        ],
      });
    }
    return filled;
  }

  function mergeWithSponsorBlock(aiSegments, sbSegments, videoDuration) {
    const sb = validateSegments(
      (sbSegments || []).map(s => ({
        start: s.start,
        end: s.end,
        label: s.category,
        title: getLabelName(s.category),
        description: 'Community SponsorBlock segment',
        source: 'sponsorblock',
        uuid: s.uuid,
      })),
      videoDuration,
    );
    const ai = validateSegments(aiSegments || [], videoDuration).filter(seg => {
      // Avoid duplicating an overlapping SponsorBlock interval of the same category.
      return !sb.some(b => b.label === seg.label && Math.min(b.end, seg.end) - Math.max(b.start, seg.start) > 1);
    });
    return [...sb, ...ai].sort((a, b) => a.start - b.start);
  }

  function filterSegments(segments, filters) {
    if (!Array.isArray(segments)) return [];
    const f = filters || {};
    return segments.filter(seg => {
      const key = getLabelKey(seg.category || seg.label);
      return f[key] !== false;
    });
  }

  class AutoSkipController {
    constructor(options = {}) {
      this.getVideo =
        options.getVideo || (() => (typeof document !== 'undefined' ? document.querySelector('video') : null));
      this.onNotice = options.onNotice || (() => {});
      this.activeSegments = [];
      this.enabled = false;
      this.video = null;
      this.originalRate = 1;
      this.isSpeeding = false;
      this.lastSkippedId = '';
      this.lastSkipAt = 0;
      this._boundHandle = this.handleTimeUpdate.bind(this);
    }

    configure(segments, segConfig) {
      this.disable();
      if (!segConfig || !segConfig.enabled || !segConfig.autoSkip || !Array.isArray(segments) || !segments.length) {
        return 0;
      }
      const cats = segConfig.categories || {};
      const tol = Number(segConfig.skipTolerance ?? 0.5);
      const minDur = Number(segConfig.minSegmentDuration ?? 1);

      const actionable = [];
      for (const seg of segments) {
        const key = getLabelKey(seg.category || seg.label);
        const catCfg = cats[key] || { action: 'ignore', speed: 2 };
        const dur = Number(seg.end) - Number(seg.start);
        if (catCfg.action && catCfg.action !== 'ignore' && dur >= minDur) {
          actionable.push({
            ...seg,
            key,
            action: catCfg.action,
            speed: Number(catCfg.speed || 2),
            tolerance: tol,
            displayLabel: seg.labelFull || getLabelName(key),
          });
        }
      }

      if (!actionable.length) return 0;

      const video = this.getVideo();
      this.activeSegments = actionable;
      this.enabled = true;
      if (video) {
        this.video = video;
        this.originalRate = video.playbackRate || 1;
        video.removeEventListener('timeupdate', this._boundHandle);
        video.addEventListener('timeupdate', this._boundHandle);
      }
      return actionable.length;
    }

    disable() {
      this.enabled = false;
      this.activeSegments = [];
      if (this.video) {
        this.video.removeEventListener('timeupdate', this._boundHandle);
        if (this.isSpeeding) {
          this.video.playbackRate = this.originalRate || 1;
          this.isSpeeding = false;
        }
      }
      this.video = null;
    }

    handleTimeUpdate() {
      if (!this.enabled || !this.activeSegments.length) return;
      const video = this.video || this.getVideo();
      if (!video) return;
      const t = video.currentTime;
      let inSpeedSegment = false;

      for (const seg of this.activeSegments) {
        const tol = seg.tolerance ?? 0.5;
        if (t >= seg.start - tol && t < seg.end - 0.05) {
          if (seg.action === 'skip') {
            const target = seg.end + 0.1;
            const segId = `${seg.key}:${seg.start.toFixed(1)}:${seg.end.toFixed(1)}`;
            const now = Date.now();
            if (
              Math.abs(video.currentTime - target) > 0.3 &&
              (this.lastSkippedId !== segId || now - this.lastSkipAt > 2000)
            ) {
              this.lastSkippedId = segId;
              this.lastSkipAt = now;
              video.currentTime = target;
              this.onNotice(`Skipped ${seg.displayLabel} (${formatTime(seg.start)}-${formatTime(seg.end)})`);
            }
            return;
          }
          if (seg.action === 'speed') {
            inSpeedSegment = true;
            if (!this.isSpeeding) {
              this.originalRate = video.playbackRate || 1;
              this.isSpeeding = true;
              this.onNotice(`Speeding ${seg.displayLabel} at ${seg.speed}x`);
            }
            if (video.playbackRate !== seg.speed) {
              video.playbackRate = seg.speed;
            }
          }
        }
      }

      if (this.isSpeeding && !inSpeedSegment) {
        video.playbackRate = this.originalRate || 1;
        this.isSpeeding = false;
      }
    }
  }

  const api = {
    LABEL_MAPPING,
    COLOR_MAPPING,
    ALL_CATEGORIES,
    getLabelKey,
    getLabelName,
    getLabelColor,
    formatTime,
    parseTimestamp,
    parseSegmentsJSON,
    validateSegments,
    transformSegments,
    fillContentGaps,
    mergeWithSponsorBlock,
    filterSegments,
    AutoSkipController,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanSegments = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
