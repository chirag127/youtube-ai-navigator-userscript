/* Analysis pipeline: metadata, transcript strategies, comments, SponsorBlock, AI summary, segments, chat. */
(function (root) {
  'use strict';

  const cjs = typeof module !== 'undefined' && module.exports;
  const mod = (file, name) => (cjs ? require(file) : root[name]);

  const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

  function base64FromArrayBuffer(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    if (typeof btoa === 'function') return btoa(binary);
    return Buffer.from(binary, 'binary').toString('base64');
  }

  function parseAnalysisMarkdown(markdown) {
    const P = mod('./prompts.js', 'YanPrompts');
    const summary = P.extractSection(markdown, 'Summary');
    return {
      summary: summary || String(markdown || '').trim(),
      insights: P.extractSection(markdown, 'Key Insights'),
      faq: P.extractSection(markdown, 'FAQ'),
      resources: P.extractSection(markdown, 'Additional Resources'),
      takeaways: P.extractSection(markdown, 'Actionable Takeaways'),
      timestamps: P.extractTimestamps(summary || markdown),
    };
  }

  function parseTranscriptionJSON(text) {
    const cleaned = String(text || '')
      .replace(/```json/gi, '')
      .replace(/```/g, '')
      .trim();
    const m = cleaned.match(/\[[\s\S]*\]/);
    if (!m) throw new Error('Transcription did not return a JSON array');
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr)) throw new Error('Transcription did not return a JSON array');
    return arr
      .map(x => ({ start: Number(x.start) || 0, duration: Number(x.duration) || 0, text: String(x.text || '').trim() }))
      .filter(x => x.text);
  }

  class Analyzer {
    /**
     * @param {object} deps
     * @param {object} deps.cm ConfigManager
     * @param {object} deps.router ProviderRouter
     * @param {object} deps.cache VideoCache
     * @param {object} deps.history History
     * @param {Function} deps.transport cross-origin transport (GM_xmlhttpRequest wrapper)
     * @param {object} deps.page page adapter: getPlayerResponse, getInitialData, getYtcfg, pageFetch, doc, win
     */
    constructor({ cm, router, cache, history, transport, page }) {
      this.cm = cm;
      this.router = router;
      this.cache = cache;
      this.history = history;
      this.transport = transport;
      this.page = page;
    }

    cacheOn(type) {
      const c = this.cm.get('cache') || {};
      return c.enabled !== false && c[type] !== false;
    }

    async getMetadata(videoId, { signal } = {}) {
      const Y = mod('./youtube.js', 'YanYouTube');
      const X = mod('./external.js', 'YanExternal');
      if (this.cacheOn('metadata')) {
        const hit = this.cache.get(videoId, 'metadata');
        if (hit) return hit;
      }
      const pr = this.page.getPlayerResponse(videoId);
      const fromPr = pr ? Y.extractMetadataFromPlayerResponse(pr, videoId) : { videoId };
      const fromDom = Y.extractMetadataFromDom(this.page.doc);
      const md = Y.mergeMetadata(fromPr, fromDom);
      md.videoId = videoId;
      if (!md.duration) {
        const v = this.page.doc?.querySelector('video');
        if (v && Number.isFinite(v.duration)) md.duration = Math.floor(v.duration);
      }
      const da = this.cm.get('externalApis.deArrow') || {};
      if (da.enabled) {
        try {
          const b = await X.fetchDeArrow(videoId, {
            transport: this.transport,
            usePrivateAPI: da.usePrivateAPI !== false,
            timeoutMs: da.timeoutMs || 5000,
            signal,
          });
          if (b?.title) md.deArrowTitle = b.title;
        } catch (_err) {
          // DeArrow is optional context.
        }
      }
      if (this.cacheOn('metadata')) this.cache.set(videoId, 'metadata', md);
      return md;
    }

    async transcriptFromCaptionTracks(videoId) {
      const Y = mod('./youtube.js', 'YanYouTube');
      const pr = this.page.getPlayerResponse(videoId);
      const track = Y.pickCaptionTrack(Y.getCaptionTracks(pr), this.cm.get('transcript.language') || 'en');
      if (!track) throw new Error('No caption tracks');
      const text = await this.page.pageFetch(Y.buildCaptionUrl(track.baseUrl));
      const cues = Y.parseCaptionResponse(text);
      if (!cues.length) throw new Error('Caption track was empty');
      return cues;
    }

    async transcriptFromPanel() {
      const Y = mod('./youtube.js', 'YanYouTube');
      const t = this.cm.get('transcript') || {};
      return Y.readTranscriptPanel(this.page.doc, this.page.win, {
        restoreScroll: t.restoreScrollAfterExtract !== false,
        closeAfter: t.autoClosePanel !== false,
      });
    }

    async transcriptFromLyrics(metadata, signal) {
      const X = mod('./external.js', 'YanExternal');
      if (this.cm.get('externalApis.geniusLyrics.enabled') === false) throw new Error('Genius disabled');
      if (!X.looksLikeMusic(metadata)) throw new Error('Not a music video');
      const ly = await X.fetchGeniusLyrics(metadata.title, metadata.author, { transport: this.transport, signal });
      if (!ly?.lyrics) throw new Error('No lyrics found');
      return [{ start: 0, duration: Number(metadata.duration) || 0, text: ly.lyrics }];
    }

    async transcriptFromSpeech(videoId, signal) {
      const Y = mod('./youtube.js', 'YanYouTube');
      if (!this.cm.get('transcript.allowSpeechToText')) throw new Error('Speech to text is off');
      this.requireConsent();
      const audio = Y.findAudioUrl(this.page.getPlayerResponse(videoId));
      if (!audio) throw new Error('No direct audio stream');
      if (audio.size && audio.size > MAX_AUDIO_BYTES) throw new Error('Audio is too large for inline transcription');
      const res = await this.transport({
        url: audio.url,
        method: 'GET',
        headers: {},
        timeoutMs: 60000,
        responseType: 'arraybuffer',
        signal,
      });
      if (!res.ok || !res.response) throw new Error('Audio download failed');
      if (res.response.byteLength > MAX_AUDIO_BYTES) throw new Error('Audio is too large for inline transcription');
      const lang = this.cm.get('transcript.language') || 'en';
      const parts = [
        { inlineData: { mimeType: audio.mimeType || 'audio/mp4', data: base64FromArrayBuffer(res.response) } },
        {
          text: `Transcribe this audio. Language: ${lang}. Return ONLY a JSON array: [{"start": seconds, "duration": seconds, "text": "..."}]. Return [] for music without speech.`,
        },
      ];
      const out = await this.router.generate(parts, {
        signal,
        preferMultimodal: true,
        validate: parseTranscriptionJSON,
      });
      if (!out.value.length) throw new Error('No speech found');
      return out.value;
    }

    async getTranscript(videoId, metadata, { signal, onStatus = () => {} } = {}) {
      if (this.cacheOn('transcript')) {
        const hit = this.cache.get(videoId, 'transcript');
        if (hit?.cues?.length) return hit;
      }
      const order = this.cm.get('transcript.strategies') || [];
      const runners = {
        'caption-tracks': () => this.transcriptFromCaptionTracks(videoId),
        'dom-automation': () => this.transcriptFromPanel(),
        genius: () => this.transcriptFromLyrics(metadata, signal),
        'speech-to-text': () => this.transcriptFromSpeech(videoId, signal),
      };
      const errors = [];
      for (const name of order) {
        if (signal?.aborted) throw new Error('Cancelled');
        const run = runners[name];
        if (!run) continue;
        onStatus(`Reading transcript (${name})...`);
        try {
          const cues = await run();
          if (cues?.length) {
            const out = { cues, method: name };
            if (this.cacheOn('transcript')) this.cache.set(videoId, 'transcript', out);
            return out;
          }
        } catch (err) {
          if (signal?.aborted) throw new Error('Cancelled');
          errors.push(`${name}: ${err.message}`);
        }
      }
      return { cues: [], method: null, errors };
    }

    commentsContinuation(initialData) {
      const Y = mod('./youtube.js', 'YanYouTube');
      for (const sec of Y.collectByKey(initialData, 'itemSectionRenderer')) {
        const id = sec?.sectionIdentifier || sec?.targetId || '';
        if (!/comment/i.test(id)) continue;
        const tokens = Y.collectByKey(sec, 'continuationCommand')
          .map(c => c?.token)
          .filter(Boolean);
        if (tokens.length) return tokens[0];
      }
      return null;
    }

    // Reads comments through the same InnerTube "next" request the watch page makes, then the DOM.
    async getComments(videoId, { signal } = {}) {
      const Y = mod('./youtube.js', 'YanYouTube');
      const cfg = this.cm.get('comments') || {};
      if (cfg.enabled === false) return [];
      const limit = Number(cfg.limit) || 20;
      if (this.cacheOn('comments')) {
        const hit = this.cache.get(videoId, 'comments');
        if (Array.isArray(hit) && hit.length) return hit;
      }
      let comments = [];
      try {
        const token = this.commentsContinuation(this.page.getInitialData(videoId));
        const apiKey = this.page.getYtcfg('INNERTUBE_API_KEY');
        const context = this.page.getYtcfg('INNERTUBE_CONTEXT');
        if (token && context) {
          const url = `/youtubei/v1/next?prettyPrint=false${apiKey ? `&key=${encodeURIComponent(apiKey)}` : ''}`;
          const text = await this.page.pageFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ context, continuation: token }),
            signal,
          });
          comments = Y.extractCommentsFromData(JSON.parse(text), limit);
        }
      } catch (_err) {
        // fall back to the DOM
      }
      if (!comments.length && !Y.commentsDisabled(this.page.doc)) {
        comments = Y.scrapeCommentsFromDom(this.page.doc, limit);
        if (!comments.length && cfg.scrollToLoad !== false && typeof this.page.loadComments === 'function') {
          await this.page.loadComments({ restore: cfg.scrollBackAfterComments !== false });
          comments = Y.scrapeCommentsFromDom(this.page.doc, limit);
        }
      }
      if (comments.length && this.cacheOn('comments')) this.cache.set(videoId, 'comments', comments);
      return comments;
    }

    async getSponsorBlock(videoId, signal) {
      const X = mod('./external.js', 'YanExternal');
      const sb = this.cm.get('externalApis.sponsorBlock') || {};
      if (sb.enabled === false) return [];
      try {
        return await X.fetchSponsorBlock(videoId, {
          transport: this.transport,
          timeoutMs: sb.timeoutMs || 5000,
          signal,
        });
      } catch (_err) {
        return [];
      }
    }

    externalKeys() {
      return {
        tmdb: this.cm.getSecret('ext:tmdb'),
        igdbClientId: this.cm.getSecret('ext:igdbClientId'),
        igdbToken: this.cm.getSecret('ext:igdbToken'),
        newsData: this.cm.getSecret('ext:newsData'),
        googleFactCheck: this.cm.getSecret('ext:googleFactCheck'),
      };
    }

    requireConsent() {
      if (!this.cm.hasConsent()) {
        const err = new Error('AI sharing consent is required before sending video data to a provider.');
        err.code = 'CONSENT_REQUIRED';
        throw err;
      }
    }

    getCachedAnalysis(videoId) {
      return this.cacheOn('summary') ? this.cache.get(videoId, 'analysis') : null;
    }

    async analyze(videoId, { signal, onStatus = () => {}, force = false } = {}) {
      const S = mod('./segments.js', 'YanSegments');
      const P = mod('./prompts.js', 'YanPrompts');
      const X = mod('./external.js', 'YanExternal');
      if (!force) {
        const hit = this.getCachedAnalysis(videoId);
        if (hit) return { ...hit, fromCache: true };
      }
      this.requireConsent();
      const config = this.cm.get();

      onStatus('Reading video details...');
      const metadata = await this.getMetadata(videoId, { signal });
      const transcript = await this.getTranscript(videoId, metadata, { signal, onStatus });

      let lyrics = null;
      if (
        config.externalApis?.geniusLyrics?.enabled !== false &&
        (X.looksLikeMusic(metadata) || !transcript.cues.length)
      ) {
        onStatus('Looking up lyrics...');
        try {
          lyrics = await X.fetchGeniusLyrics(metadata.title, metadata.author, { transport: this.transport, signal });
        } catch (_err) {
          lyrics = null;
        }
      }

      onStatus('Reading SponsorBlock and comments...');
      const [sponsorBlockSegments, comments] = await Promise.all([
        this.getSponsorBlock(videoId, signal),
        this.getComments(videoId, { signal }).catch(() => []),
      ]);

      onStatus('Collecting reference context...');
      let externalContext = {};
      try {
        externalContext = await X.fetchExternalContext(metadata, {
          settings: config.externalApis,
          keys: this.externalKeys(),
          transport: this.transport,
          timeoutMs: 10000,
          signal,
        });
      } catch (_err) {
        externalContext = {};
      }

      if (!transcript.cues.length && !lyrics && !comments.length) {
        throw new Error(
          `No transcript, lyrics or comments were found for this video. ${(transcript.errors || []).join('; ')}`.trim(),
        );
      }

      const context = {
        transcript: transcript.cues,
        metadata,
        lyrics,
        comments,
        sponsorBlockSegments,
        externalContext,
      };

      onStatus('Writing the summary with AI...');
      const main = await this.router.generate(P.buildComprehensivePrompt(context, config), { signal });
      const parsed = parseAnalysisMarkdown(main.value);

      let segments = [];
      let fullVideoLabel = null;
      if (config.segments?.enabled !== false) {
        onStatus('Detecting segments...');
        let aiSegs = [];
        if (transcript.cues.length) {
          try {
            const seg = await this.router.generate(P.buildSegmentsPrompt(context, config), {
              signal,
              validate: text => {
                const obj = S.parseSegmentsJSON(text);
                if (!obj) throw new Error('Segments JSON was invalid');
                return obj;
              },
            });
            const t = S.transformSegments(seg.value, metadata.duration);
            aiSegs = t.segments;
            fullVideoLabel = t.fullVideoLabel;
          } catch (err) {
            if (signal?.aborted || err.message === 'Cancelled') throw err;
            aiSegs = [];
          }
        }
        const merged = S.mergeWithSponsorBlock(aiSegs, sponsorBlockSegments, metadata.duration);
        segments = S.fillContentGaps(merged, transcript.cues, metadata.duration);
      }

      const result = {
        videoId,
        metadata,
        transcriptMethod: transcript.method,
        provider: main.provider,
        ...parsed,
        segments,
        fullVideoLabel,
        sponsorBlockCount: sponsorBlockSegments.length,
        lyricsSource: lyrics?.source || null,
        externalSources: Object.keys(externalContext),
        commentCount: comments.length,
        analyzedAt: Date.now(),
      };
      if (this.cacheOn('summary')) this.cache.set(videoId, 'analysis', result);
      if (this.cacheOn('segments')) this.cache.set(videoId, 'segments', { segments, fullVideoLabel });
      if (config.history?.enabled !== false) this.history.save(videoId, result);
      return { ...result, fromCache: false };
    }

    async analyzeComments(videoId, { signal } = {}) {
      const P = mod('./prompts.js', 'YanPrompts');
      this.requireConsent();
      const comments = await this.getComments(videoId, { signal });
      if (!comments.length) return { comments, analysis: '' };
      const out = await this.router.generate(P.buildCommentsPrompt(comments, this.cm.get()), { signal });
      if (this.cm.get('history.enabled') !== false) this.history.save(videoId, { commentAnalysis: out.value });
      return { comments, analysis: out.value, provider: out.provider };
    }

    async chat(videoId, question, chatHistory = [], { signal } = {}) {
      const P = mod('./prompts.js', 'YanPrompts');
      const q = String(question || '').trim();
      if (!q) throw new Error('Type a question first.');
      this.requireConsent();
      const metadata = await this.getMetadata(videoId, { signal });
      const transcript = await this.getTranscript(videoId, metadata, { signal });
      const sponsorBlockSegments = await this.getSponsorBlock(videoId, signal);
      const prompt = P.buildChatPrompt(
        q,
        { transcript: transcript.cues, metadata, sponsorBlockSegments, chatHistory },
        this.cm.get(),
      );
      const out = await this.router.generate(prompt, { signal });
      const next = [...chatHistory, { role: 'user', text: q }, { role: 'assistant', text: out.value }];
      if (this.cm.get('history.enabled') !== false) this.history.save(videoId, { metadata, chatHistory: next });
      return { answer: out.value, chatHistory: next, provider: out.provider };
    }
  }

  const api = { Analyzer, parseAnalysisMarkdown, parseTranscriptionJSON, base64FromArrayBuffer, MAX_AUDIO_BYTES };
  if (cjs) module.exports = api;
  else root.YanAnalyzer = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
