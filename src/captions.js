/* Caption file import helpers (VTT, SRT, JSON) for videos without accessible captions. */
(function (root) {
  'use strict';

  const cjs = typeof module !== 'undefined' && module.exports;
  const mod = (file, name) => (cjs ? require(file) : root[name]);

  function parseCaptionTime(raw) {
    const cleaned = String(raw || '')
      .trim()
      .replace(',', '.');
    const parts = cleaned.split(':').map(Number);
    if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isFinite(n))) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  function parseVttOrSrt(text) {
    const blocks = String(text || '')
      .replace(/^﻿/, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split(/\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);
      if (!lines.length || /^WEBVTT\b/i.test(lines[0]) || /^NOTE\b/i.test(lines[0])) continue;
      const timeIdx = lines.findIndex(l => l.includes('-->'));
      if (timeIdx === -1) continue;
      const m = lines[timeIdx].match(
        /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d+|\d{1,2}:\d{2})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d+|\d{1,2}:\d{2})/,
      );
      if (!m) continue;
      const start = parseCaptionTime(m[1]);
      const end = parseCaptionTime(m[2]);
      if (start === null || end === null || end < start) continue;
      const body = lines
        .slice(timeIdx + 1)
        .join(' ')
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (body) cues.push({ start, duration: Math.max(0, end - start), text: body });
    }
    return cues.sort((a, b) => a.start - b.start);
  }

  function parseImportedCaptions(text) {
    const raw = String(text || '').trim();
    if (!raw) throw new Error('Caption file is empty.');
    const Y = mod('./youtube.js', 'YanYouTube');
    if (raw[0] === '{' || raw[0] === '[') {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cues = parsed
          .map(x => ({
            start: Math.max(0, Number(x.start) || 0),
            duration: Math.max(
              0,
              Number(x.duration ?? (x.end !== undefined ? Number(x.end) - Number(x.start) : 0)) || 0,
            ),
            text: String(x.text || '')
              .replace(/\s+/g, ' ')
              .trim(),
          }))
          .filter(c => c.text)
          .sort((a, b) => a.start - b.start);
        if (!cues.length) throw new Error('JSON contained no transcript cues.');
        return cues;
      }
      const cues = Y.parseJson3(parsed);
      if (!cues.length) throw new Error('JSON contained no json3 events.');
      return cues;
    }
    const cues = parseVttOrSrt(raw);
    if (!cues.length) throw new Error('No valid VTT or SRT cues found.');
    return cues;
  }

  function formatTranscriptTxt(cues, includeTimestamps = true) {
    const S = mod('./segments.js', 'YanSegments');
    return (cues || []).map(c => (includeTimestamps ? `[${S.formatTime(c.start)}] ${c.text}` : c.text)).join('\n');
  }

  const api = { parseCaptionTime, parseVttOrSrt, parseImportedCaptions, formatTranscriptTxt };
  if (cjs) module.exports = api;
  else root.YanCaptions = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
