/* Full-page Shadow DOM UI, menu/shortcut entry points, and YouTube watch-page lifecycle. */
(function (root) {
  'use strict';

  const cjs = typeof module !== 'undefined' && module.exports;
  const mod = (file, name) => (cjs ? require(file) : root[name]);

  const HOST_ID = 'yan-userscript-host';

  function renderInlineNodes(doc, tokens, onSeek) {
    const frag = doc.createDocumentFragment();
    for (const tok of tokens || []) {
      if (tok.t === 'code') {
        const el = doc.createElement('code');
        el.textContent = tok.v;
        frag.appendChild(el);
      } else if (tok.t === 'mark') {
        const el = doc.createElement('mark');
        el.appendChild(renderInlineNodes(doc, tok.c, onSeek));
        frag.appendChild(el);
      } else if (tok.t === 'strong') {
        const el = doc.createElement('strong');
        el.appendChild(renderInlineNodes(doc, tok.c, onSeek));
        frag.appendChild(el);
      } else if (tok.t === 'em') {
        const el = doc.createElement('em');
        el.appendChild(renderInlineNodes(doc, tok.c, onSeek));
        frag.appendChild(el);
      } else if (tok.t === 'link') {
        const el = doc.createElement('a');
        el.href = tok.href;
        el.target = '_blank';
        el.rel = 'noopener noreferrer';
        el.textContent = tok.v;
        frag.appendChild(el);
      } else if (tok.t === 'ts') {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'badge yan-ts';
        btn.setAttribute('data-variant', 'secondary');
        btn.setAttribute('data-yan-seek', String(tok.sec));
        btn.title = `Jump to ${tok.v}`;
        btn.textContent = tok.v;
        btn.addEventListener('click', () => onSeek(tok.sec));
        frag.appendChild(btn);
      } else {
        frag.appendChild(doc.createTextNode(tok.v));
      }
    }
    return frag;
  }

  function renderMarkdownDom(doc, markdown, onSeek) {
    const P = mod('./prompts.js', 'YanPrompts');
    const wrap = doc.createElement('div');
    wrap.className = 'yan-prose';
    for (const block of P.parseBlocks(markdown)) {
      if (block.type === 'h') {
        const el = doc.createElement(`h${Math.min(block.level + 2, 6)}`);
        el.appendChild(renderInlineNodes(doc, block.inline, onSeek));
        wrap.appendChild(el);
      } else if (block.type === 'p') {
        const el = doc.createElement('p');
        el.appendChild(renderInlineNodes(doc, block.inline, onSeek));
        wrap.appendChild(el);
      } else {
        const list = doc.createElement(block.type);
        for (const item of block.items) {
          const li = doc.createElement('li');
          li.appendChild(renderInlineNodes(doc, item, onSeek));
          list.appendChild(li);
        }
        wrap.appendChild(list);
      }
    }
    return wrap;
  }

  function isDarkTheme(doc, win, pref) {
    if (pref === 'dark') return true;
    if (pref === 'light') return false;
    if (doc?.documentElement?.hasAttribute('dark')) return true;
    try {
      return Boolean(win?.matchMedia?.('(prefers-color-scheme: dark)').matches);
    } catch (_err) {
      return false;
    }
  }

  function createApp({ win, doc, store, transport, getResourceText, registerMenu } = {}) {
    const C = mod('./config.js', 'YanConfig');
    const S = mod('./segments.js', 'YanSegments');
    const Y = mod('./youtube.js', 'YanYouTube');
    const H = mod('./http.js', 'YanHttp');
    const PR = mod('./providers.js', 'YanProviders');
    const ST = mod('./storage.js', 'YanStorage');
    const AN = mod('./analyzer.js', 'YanAnalyzer');
    const PG = mod('./page.js', 'YanPage');
    const CP = mod('./captions.js', 'YanCaptions');
    const K = mod('./kit.js', 'YanKit');
    const SU = mod('./settings-ui.js', 'YanSettingsUI');
    const h = (tag, attrs, ...kids) => SU.h(doc, tag, attrs, ...kids);

    const cm = new C.ConfigManager(store || C.createStore());
    const cfg0 = cm.get();
    const cache = new ST.VideoCache(cm.store, { ttlHours: cfg0.cache.ttlHours, maxEntries: cfg0.cache.maxEntries });
    const history = new ST.History(cm.store, { maxEntries: cfg0.history.maxEntries });
    const httpTransport = transport || H.gmRequest;
    const rateLimiter = new H.RateLimiter({ maxRequests: cfg0.ai.maxRequestsPerMinute || 15, windowMs: 60000 });
    const router = new PR.ProviderRouter({ configManager: cm, transport: httpTransport, rateLimiter });
    const page = PG.createPageAdapter(win, doc);
    const analyzer = new AN.Analyzer({ cm, router, cache, history, transport: httpTransport, page });

    const autoSkip = new S.AutoSkipController({
      getVideo: page.getVideo,
      onNotice: msg => {
        if (cm.get('segments.showSkipNotice') !== false) PG.showPageToast(doc, msg);
      },
    });
    const autoLiker = new PG.AutoLiker({
      doc,
      getVideoId: () => state.videoId,
      getConfig: () => cm.get('autoLiker'),
      onNotice: msg => {
        if (cm.get('ui.showNotifications') !== false) PG.showPageToast(doc, msg);
      },
    });

    const state = {
      videoId: null,
      open: false,
      tab: cm.get('ui.defaultTab') || 'summary',
      busy: false,
      status: '',
      error: '',
      analysis: null,
      transcript: [],
      transcriptMethod: null,
      comments: [],
      commentAnalysis: '',
      chatHistory: [],
      historyQuery: '',
      selectedHistoryId: null,
      transcriptQuery: '',
      abort: null,
      savedFocus: null,
      savedScrollX: 0,
      savedScrollY: 0,
      savedOverflow: '',
    };

    let host = null;
    let shadow = null;
    let shell = null;
    let titleEl = null;
    let subtitleEl = null;
    let statusEl = null;
    let tablistEl = null;
    let mainEl = null;
    let analyzeBtn = null;
    let cancelBtn = null;
    let lastHref = win?.location?.href || '';

    function readBasecoatCss() {
      try {
        const fn =
          typeof getResourceText === 'function'
            ? getResourceText
            : // eslint-disable-next-line no-undef
              typeof GM_getResourceText === 'function'
              ? GM_getResourceText
              : null;
        const raw = fn ? fn('basecoat') : '';
        if (raw && raw.length > 500) return K.adaptKitCss(raw);
      } catch (_err) {
        // use fallback below
      }
      return K.FALLBACK_CSS;
    }

    function applyTheme() {
      const dark = isDarkTheme(doc, win, cm.get('ui.theme'));
      if (host) host.classList.toggle('dark', dark);
      if (shell) shell.classList.toggle('dark', dark);
    }

    function setStatus(text, isError = false) {
      state.status = isError ? '' : String(text || '');
      state.error = isError ? String(text || '') : '';
      if (!statusEl) return;
      statusEl.textContent = state.error || state.status;
      statusEl.className = state.error ? 'yan-status alert' : 'yan-status yan-muted';
      if (state.error) statusEl.setAttribute('data-variant', 'destructive');
      else statusEl.removeAttribute('data-variant');
    }

    function setBusy(flag) {
      state.busy = Boolean(flag);
      if (analyzeBtn) analyzeBtn.disabled = state.busy || !state.videoId;
      if (cancelBtn) cancelBtn.hidden = !state.busy;
    }

    function cancelActive() {
      if (state.abort) {
        state.abort.abort();
        state.abort = null;
      }
      setBusy(false);
    }

    function seek(seconds) {
      if (!page.seekTo(seconds)) {
        setStatus('Could not find a video element to seek.', true);
        return;
      }
      if (cm.get('ui.closeOnSeek') !== false && state.open) close();
    }

    function applySegmentsToPage() {
      const segs = state.analysis?.segments || [];
      const fullLabel = state.analysis?.fullVideoLabel || null;
      const segCfg = cm.get('segments') || {};
      const visible = S.filterSegments(segs, segCfg.filters);
      if (segCfg.enabled && segCfg.showMarkers && visible.length) {
        PG.renderTimelineMarkers(doc, visible, state.analysis?.metadata?.duration, s => page.seekTo(s));
      } else {
        PG.clearTimelineMarkers(doc);
      }
      if (segCfg.enabled && segCfg.showVideoLabel && (visible.length || fullLabel)) {
        PG.renderVideoLabel(doc, visible, fullLabel);
      } else {
        PG.clearVideoLabel(doc);
      }
      autoSkip.configure(segs, segCfg);
    }

    function loadVideoContext(videoId) {
      cancelActive();
      state.videoId = videoId;
      state.analysis = null;
      state.transcript = [];
      state.transcriptMethod = null;
      state.comments = [];
      state.commentAnalysis = '';
      state.chatHistory = [];
      state.status = '';
      state.error = '';
      PG.clearTimelineMarkers(doc);
      PG.clearVideoLabel(doc);
      autoSkip.disable();

      if (!videoId) return;
      autoLiker.attach(page.getVideo());

      const cached = analyzer.getCachedAnalysis(videoId) || history.get(videoId);
      if (cached) {
        state.analysis = cached;
        state.commentAnalysis = cached.commentAnalysis || '';
        state.chatHistory = Array.isArray(cached.chatHistory) ? cached.chatHistory : [];
        applySegmentsToPage();
      } else if (cm.get('externalApis.sponsorBlock.enabled') !== false && cm.get('segments.enabled') !== false) {
        // Apply community SponsorBlock segments on cached/new videos without sending anything to AI.
        analyzer
          .getSponsorBlock(videoId)
          .then(sb => {
            if (state.videoId !== videoId || !sb.length || state.analysis?.segments?.length) return;
            const segs = S.mergeWithSponsorBlock([], sb, page.getVideo()?.duration);
            state.analysis = { ...(state.analysis || { videoId }), segments: segs, sponsorBlockCount: sb.length };
            applySegmentsToPage();
            if (state.open) render();
          })
          .catch(() => {});
      }

      const cachedTr = cache.get(videoId, 'transcript');
      if (cachedTr?.cues?.length) {
        state.transcript = cachedTr.cues;
        state.transcriptMethod = cachedTr.method;
      }
    }

    function buildShell() {
      if (host && doc.contains(host)) return;
      host = doc.createElement('div');
      host.id = HOST_ID;
      host.style.cssText = 'position:fixed;inset:0;z-index:2147483645;';
      shadow = host.attachShadow({ mode: 'open' });

      const style = doc.createElement('style');
      style.textContent = `${readBasecoatCss()}\n${K.APP_CSS}`;
      shadow.appendChild(style);

      titleEl = h('h1', { text: 'YouTube AI Navigator' });
      subtitleEl = h('p', { class: 'yan-muted', text: '' });
      statusEl = h('p', { class: 'yan-status yan-muted', role: 'status', 'aria-live': 'polite' });

      analyzeBtn = h('button', {
        type: 'button',
        class: 'btn',
        'data-variant': 'primary',
        'data-size': 'sm',
        text: 'Analyze video',
        onclick: () => runAnalysis({ force: Boolean(state.analysis?.summary) }),
      });
      cancelBtn = h('button', {
        type: 'button',
        class: 'btn',
        'data-variant': 'outline',
        'data-size': 'sm',
        text: 'Cancel',
        onclick: () => {
          cancelActive();
          setStatus('Cancelled.');
        },
      });
      cancelBtn.hidden = true;
      const closeBtn = h('button', {
        type: 'button',
        class: 'btn',
        'data-variant': 'outline',
        'data-size': 'sm',
        text: 'Close (Esc)',
        onclick: () => close(),
      });

      const header = h(
        'header',
        { class: 'yan-header' },
        h('div', { class: 'yan-heading' }, titleEl, subtitleEl),
        h('div', { class: 'yan-actions' }, analyzeBtn, cancelBtn, closeBtn),
        statusEl,
      );

      tablistEl = h('div', { role: 'tablist', 'aria-label': 'Navigator views' });
      mainEl = h('main', { class: 'yan-main', role: 'tabpanel', tabindex: '-1' });
      const body = h('div', { class: 'tabs yan-body' }, tablistEl, mainEl);

      shell = h(
        'div',
        { class: 'yan-app', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'YouTube AI Navigator' },
        header,
        body,
      );
      shadow.appendChild(shell);
      applyTheme();
    }

    function open(initialTab) {
      const currentVid = Y.getVideoIdFromUrl(win.location.href);
      if (currentVid !== state.videoId) loadVideoContext(currentVid);
      if (initialTab) state.tab = initialTab;
      if (!state.open) {
        state.savedFocus = doc.activeElement;
        state.savedScrollX = win.scrollX || 0;
        state.savedScrollY = win.scrollY || 0;
        state.savedOverflow = doc.documentElement.style.overflow;
        buildShell();
        doc.body.appendChild(host);
        doc.documentElement.style.overflow = 'hidden';
        state.open = true;
      }
      render();
      mainEl?.focus();
      if (
        cm.get('ui.autoAnalyzeOnOpen') &&
        state.videoId &&
        !state.analysis?.summary &&
        cm.hasConsent() &&
        !state.busy
      ) {
        runAnalysis({ force: false });
      }
    }

    function close() {
      if (!state.open) return;
      cancelActive();
      host?.remove();
      doc.documentElement.style.overflow = state.savedOverflow;
      if (typeof win.scrollTo === 'function') win.scrollTo(state.savedScrollX, state.savedScrollY);
      if (state.savedFocus && typeof state.savedFocus.focus === 'function' && doc.contains(state.savedFocus)) {
        try {
          state.savedFocus.focus();
        } catch (_err) {
          // ignore unfocusable node
        }
      }
      state.open = false;
    }

    function consentBanner() {
      if (cm.hasConsent()) return null;
      return h(
        'div',
        { class: 'alert yan-stack' },
        h('strong', { text: 'AI sharing consent needed' }),
        h('p', {
          text: 'Before any AI call, confirm that this script may send the current video metadata, transcript, comments, and questions to your enabled AI providers.',
        }),
        h(
          'div',
          { class: 'yan-row' },
          h('button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'primary',
            'data-size': 'sm',
            text: 'Allow AI requests',
            onclick: () => {
              cm.setConsent(true);
              setStatus('Consent saved.');
              render();
            },
          }),
          h('button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'outline',
            'data-size': 'sm',
            text: 'Configure providers',
            onclick: () => {
              state.tab = 'settings';
              render();
            },
          }),
        ),
      );
    }

    async function runAnalysis({ force = false } = {}) {
      if (!state.videoId || state.busy) return;
      if (!cm.hasConsent()) {
        setStatus('Approve AI sharing consent first.', true);
        render();
        return;
      }
      cancelActive();
      state.abort = new AbortController();
      setBusy(true);
      setStatus('Starting analysis...');
      try {
        const result = await analyzer.analyze(state.videoId, {
          signal: state.abort.signal,
          force,
          onStatus: msg => setStatus(msg),
        });
        state.analysis = result;
        const tr = cache.get(state.videoId, 'transcript');
        if (tr?.cues?.length) {
          state.transcript = tr.cues;
          state.transcriptMethod = tr.method;
        }
        applySegmentsToPage();
        setStatus(
          result.fromCache
            ? 'Loaded cached analysis.'
            : `Analysis complete via ${result.provider}${result.sponsorBlockCount ? ` (${result.sponsorBlockCount} SponsorBlock segments)` : ''}.`,
        );
      } catch (err) {
        if (err?.message !== 'Cancelled') setStatus(err.message || 'Analysis failed.', true);
      } finally {
        state.abort = null;
        setBusy(false);
        if (state.open) render();
      }
    }

    async function loadTranscriptOnly() {
      if (!state.videoId || state.busy) return;
      cancelActive();
      state.abort = new AbortController();
      setBusy(true);
      try {
        const md = await analyzer.getMetadata(state.videoId, { signal: state.abort.signal });
        const tr = await analyzer.getTranscript(state.videoId, md, {
          signal: state.abort.signal,
          onStatus: msg => setStatus(msg),
        });
        state.transcript = tr.cues;
        state.transcriptMethod = tr.method;
        setStatus(
          tr.cues.length
            ? `Loaded ${tr.cues.length} transcript cues (${tr.method}).`
            : 'No transcript found; you can import a VTT, SRT, or JSON file.',
          !tr.cues.length,
        );
      } catch (err) {
        if (err?.message !== 'Cancelled') setStatus(err.message, true);
      } finally {
        state.abort = null;
        setBusy(false);
        if (state.open) render();
      }
    }

    async function runCommentAnalysis() {
      if (!state.videoId || state.busy) return;
      if (!cm.hasConsent()) {
        setStatus('Approve AI sharing consent first.', true);
        render();
        return;
      }
      cancelActive();
      state.abort = new AbortController();
      setBusy(true);
      setStatus('Loading and analyzing comments...');
      try {
        const out = await analyzer.analyzeComments(state.videoId, { signal: state.abort.signal });
        state.comments = out.comments;
        state.commentAnalysis = out.analysis;
        setStatus(
          out.comments.length
            ? `Analyzed ${out.comments.length} comments via ${out.provider}.`
            : 'No comments found for this video.',
        );
      } catch (err) {
        if (err?.message !== 'Cancelled') setStatus(err.message, true);
      } finally {
        state.abort = null;
        setBusy(false);
        if (state.open) render();
      }
    }

    async function sendChat(question) {
      if (!state.videoId || state.busy) return;
      if (!cm.hasConsent()) {
        setStatus('Approve AI sharing consent first.', true);
        render();
        return;
      }
      cancelActive();
      state.abort = new AbortController();
      setBusy(true);
      setStatus('Asking AI...');
      try {
        const out = await analyzer.chat(state.videoId, question, state.chatHistory, { signal: state.abort.signal });
        state.chatHistory = out.chatHistory;
        setStatus(`Answered via ${out.provider}.`);
      } catch (err) {
        if (err?.message !== 'Cancelled') setStatus(err.message, true);
      } finally {
        state.abort = null;
        setBusy(false);
        if (state.open) render();
      }
    }

    function renderSummaryTab() {
      const box = h('div', { class: 'yan-container' });
      const banner = consentBanner();
      if (banner) box.appendChild(banner);
      if (!state.videoId) {
        box.appendChild(
          SU.card(
            doc,
            'Open a YouTube video',
            'Navigate to a /watch, /shorts, or /live video and press Analyze video.',
            [],
          ),
        );
        return box;
      }
      const a = state.analysis;
      if (!a || !a.summary) {
        box.appendChild(
          SU.card(
            doc,
            'Ready to analyze',
            'Extracts video details, transcript, SponsorBlock segments, comments, and reference context, then generates a timestamped summary, insights, and FAQ.',
            [
              h(
                'div',
                { class: 'yan-row' },
                h('button', {
                  type: 'button',
                  class: 'btn',
                  'data-variant': 'primary',
                  text: 'Analyze video',
                  disabled: state.busy,
                  onclick: () => runAnalysis({ force: false }),
                }),
              ),
            ],
          ),
        );
        return box;
      }
      const meta = [];
      if (a.provider) meta.push(`Provider: ${a.provider}`);
      if (a.transcriptMethod) meta.push(`Transcript: ${a.transcriptMethod}`);
      if (a.metadata?.deArrowTitle) meta.push(`DeArrow title: ${a.metadata.deArrowTitle}`);
      if (a.externalSources?.length) meta.push(`Context: ${a.externalSources.join(', ')}`);
      if (meta.length) {
        box.appendChild(h('p', { class: 'yan-muted', text: meta.join(' | ') }));
      }
      box.appendChild(SU.card(doc, 'Summary', null, [renderMarkdownDom(doc, a.summary, seek)]));
      if (a.insights) box.appendChild(SU.card(doc, 'Key Insights', null, [renderMarkdownDom(doc, a.insights, seek)]));
      if (a.faq) box.appendChild(SU.card(doc, 'FAQ', null, [renderMarkdownDom(doc, a.faq, seek)]));
      if (a.resources)
        box.appendChild(SU.card(doc, 'Additional Resources', null, [renderMarkdownDom(doc, a.resources, seek)]));
      if (a.takeaways)
        box.appendChild(SU.card(doc, 'Actionable Takeaways', null, [renderMarkdownDom(doc, a.takeaways, seek)]));
      return box;
    }

    function renderSegmentsTab() {
      const box = h('div', { class: 'yan-container' });
      const segs = state.analysis?.segments || [];
      const filters = cm.get('segments.filters') || {};
      const visible = S.filterSegments(segs, filters);
      const headerRow = h(
        'div',
        { class: 'yan-row' },
        state.analysis?.fullVideoLabel
          ? h('span', { class: 'badge', text: `Full video: ${S.getLabelName(state.analysis.fullVideoLabel)}` })
          : null,
        h('button', {
          type: 'button',
          class: 'btn',
          'data-variant': 'outline',
          'data-size': 'sm',
          text: cm.get('segments.autoSkip') ? 'Disable auto-skip' : 'Enable auto-skip',
          onclick: () => {
            cm.set('segments.autoSkip', !cm.get('segments.autoSkip'));
            applySegmentsToPage();
            render();
          },
        }),
      );
      box.appendChild(headerRow);
      if (!visible.length) {
        box.appendChild(
          SU.card(doc, 'No segments yet', 'Run Analyze video or check your category filters in Settings.', []),
        );
        return box;
      }
      for (const seg of visible) {
        const key = S.getLabelKey(seg.category || seg.label);
        const startBtn = h('button', {
          type: 'button',
          class: 'badge yan-ts',
          'data-variant': 'secondary',
          text: `${S.formatTime(seg.start)}${seg.hasEndTimestamp === false ? '' : ` - ${S.formatTime(seg.end)}`}`,
          onclick: () => seek(seg.start),
        });
        box.appendChild(
          SU.card(doc, seg.title || S.getLabelName(key), null, [
            h(
              'div',
              { class: 'yan-row' },
              h('span', { class: 'yan-dot', style: `background:${S.getLabelColor(key)}` }),
              h('span', { class: 'badge', 'data-variant': 'outline', text: S.getLabelName(key) }),
              h('span', { class: 'badge', 'data-variant': 'secondary', text: seg.source || 'ai' }),
              startBtn,
            ),
            seg.description ? h('p', { text: seg.description }) : null,
          ]),
        );
      }
      return box;
    }

    function renderTranscriptTab() {
      const box = h('div', { class: 'yan-container' });
      const fileIn = h('input', {
        type: 'file',
        accept: '.vtt,.srt,.json,text/vtt,application/json',
        style: 'display:none',
        onchange: async () => {
          const f = fileIn.files?.[0];
          if (!f || !state.videoId) return;
          try {
            const cues = CP.parseImportedCaptions(await f.text());
            state.transcript = cues;
            state.transcriptMethod = 'imported';
            cache.set(state.videoId, 'transcript', { cues, method: 'imported' });
            setStatus(`Imported ${cues.length} cues from ${f.name}.`);
            render();
          } catch (err) {
            setStatus(`Caption import failed: ${err.message}`, true);
          }
          fileIn.value = '';
        },
      });
      const searchIn = h('input', {
        type: 'search',
        class: 'input',
        placeholder: 'Filter transcript...',
        value: state.transcriptQuery,
        oninput: () => {
          state.transcriptQuery = searchIn.value;
          render();
        },
      });
      const actions = h(
        'div',
        { class: 'yan-row' },
        h('button', {
          type: 'button',
          class: 'btn',
          'data-variant': 'outline',
          'data-size': 'sm',
          text: 'Load transcript',
          disabled: state.busy || !state.videoId,
          onclick: loadTranscriptOnly,
        }),
        h('button', {
          type: 'button',
          class: 'btn',
          'data-variant': 'outline',
          'data-size': 'sm',
          text: 'Import VTT / SRT / JSON',
          disabled: !state.videoId,
          onclick: () => fileIn.click(),
        }),
        h('button', {
          type: 'button',
          class: 'btn',
          'data-variant': 'outline',
          'data-size': 'sm',
          text: 'Copy text',
          disabled: !state.transcript.length,
          onclick: async () => {
            const txt = CP.formatTranscriptTxt(state.transcript, cm.get('transcript.includeTimestamps') !== false);
            try {
              await win.navigator.clipboard.writeText(txt);
              setStatus('Transcript copied.');
            } catch (_err) {
              setStatus('Clipboard access denied.', true);
            }
          },
        }),
        h('button', {
          type: 'button',
          class: 'btn',
          'data-variant': 'outline',
          'data-size': 'sm',
          text: 'Download .txt',
          disabled: !state.transcript.length,
          onclick: () => {
            const txt = CP.formatTranscriptTxt(state.transcript, cm.get('transcript.includeTimestamps') !== false);
            const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            h('a', { href: url, download: `${state.videoId || 'transcript'}.txt` }).click();
            URL.revokeObjectURL(url);
          },
        }),
        fileIn,
      );
      box.appendChild(actions);
      box.appendChild(searchIn);

      const q = state.transcriptQuery.trim().toLowerCase();
      const filtered = q ? state.transcript.filter(c => c.text.toLowerCase().includes(q)) : state.transcript;
      if (!filtered.length) {
        box.appendChild(
          SU.card(doc, 'No transcript cues loaded', 'Click Load transcript or import a caption file.', []),
        );
        return box;
      }
      const list = h(
        'ul',
        { class: 'yan-transcript' },
        filtered.map(cue =>
          h(
            'li',
            null,
            h('button', {
              type: 'button',
              class: 'badge yan-ts',
              'data-variant': 'secondary',
              text: S.formatTime(cue.start),
              onclick: () => seek(cue.start),
            }),
            h('span', { text: cue.text }),
          ),
        ),
      );
      box.appendChild(
        SU.card(
          doc,
          `Transcript (${filtered.length} cues)`,
          state.transcriptMethod ? `Source: ${state.transcriptMethod}` : null,
          [list],
        ),
      );
      return box;
    }

    function renderChatTab() {
      const box = h('div', { class: 'yan-container' });
      const banner = consentBanner();
      if (banner) box.appendChild(banner);
      const messages = h(
        'div',
        { class: 'yan-chat' },
        state.chatHistory.length
          ? state.chatHistory.map(turn =>
              h(
                'div',
                { class: `yan-msg ${turn.role === 'user' ? 'yan-msg-user' : ''}`.trim() },
                h('strong', { text: turn.role === 'user' ? 'You' : 'AI' }),
                turn.role === 'user' ? h('p', { text: turn.text }) : renderMarkdownDom(doc, turn.text, seek),
              ),
            )
          : [h('p', { class: 'yan-muted', text: 'Ask a question grounded in the current video transcript.' })],
      );
      const input = h('textarea', { class: 'textarea', placeholder: 'Ask about this video...' });
      const sendBtn = h('button', {
        type: 'button',
        class: 'btn',
        'data-variant': 'primary',
        'data-size': 'sm',
        text: 'Send',
        disabled: state.busy || !state.videoId,
        onclick: () => {
          const q = input.value.trim();
          if (!q) return;
          input.value = '';
          sendChat(q);
        },
      });
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          sendBtn.click();
        }
      });
      box.appendChild(
        SU.card(doc, 'Chat with Video', 'Follow-up questions include prior turns for this video.', [
          messages,
          input,
          h(
            'div',
            { class: 'yan-row' },
            sendBtn,
            state.chatHistory.length
              ? h('button', {
                  type: 'button',
                  class: 'btn',
                  'data-variant': 'outline',
                  'data-size': 'sm',
                  text: 'Clear chat',
                  onclick: () => {
                    state.chatHistory = [];
                    if (state.videoId) history.save(state.videoId, { chatHistory: [] });
                    render();
                  },
                })
              : null,
          ),
        ]),
      );
      return box;
    }

    function renderCommentsTab() {
      const box = h('div', { class: 'yan-container' });
      const banner = consentBanner();
      if (banner) box.appendChild(banner);
      box.appendChild(
        h(
          'div',
          { class: 'yan-row' },
          h('button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'primary',
            'data-size': 'sm',
            text: state.commentAnalysis ? 'Re-analyze comments' : 'Analyze comments',
            disabled: state.busy || !state.videoId,
            onclick: runCommentAnalysis,
          }),
        ),
      );
      if (state.commentAnalysis) {
        box.appendChild(
          SU.card(doc, 'Comment Sentiment & Themes', null, [renderMarkdownDom(doc, state.commentAnalysis, seek)]),
        );
      }
      if (state.comments.length) {
        box.appendChild(
          SU.card(
            doc,
            `Sampled Comments (${state.comments.length})`,
            null,
            state.comments
              .slice(0, 10)
              .map(c =>
                h(
                  'div',
                  { class: 'yan-msg' },
                  h(
                    'div',
                    { class: 'yan-row' },
                    h('strong', { text: c.author }),
                    h('span', { class: 'yan-muted', text: `${c.likes || 0} likes` }),
                  ),
                  h('p', { text: c.text }),
                ),
              ),
          ),
        );
      } else if (!state.commentAnalysis) {
        box.appendChild(
          SU.card(doc, 'Comment Analysis', 'Click Analyze comments to read and summarize viewer feedback.', []),
        );
      }
      return box;
    }

    function renderHistoryTab() {
      const box = h('div', { class: 'yan-container' });
      const fileIn = h('input', {
        type: 'file',
        accept: 'application/json,.json',
        style: 'display:none',
        onchange: async () => {
          const f = fileIn.files?.[0];
          if (!f) return;
          try {
            const count = history.importJSON(await f.text());
            setStatus(`Imported ${count} history entries.`);
            render();
          } catch (err) {
            setStatus(`History import failed: ${err.message}`, true);
          }
          fileIn.value = '';
        },
      });
      const searchIn = h('input', {
        type: 'search',
        class: 'input',
        placeholder: 'Search saved videos by title, channel, or ID...',
        value: state.historyQuery,
        oninput: () => {
          state.historyQuery = searchIn.value;
          render();
        },
      });
      box.appendChild(
        h(
          'div',
          { class: 'yan-row' },
          h('button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'outline',
            'data-size': 'sm',
            text: 'Export history JSON',
            onclick: () => {
              const blob = new Blob([history.exportJSON()], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              h('a', { href: url, download: 'youtube-ai-navigator-history.json' }).click();
              URL.revokeObjectURL(url);
            },
          }),
          h('button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'outline',
            'data-size': 'sm',
            text: 'Import history JSON',
            onclick: () => fileIn.click(),
          }),
          fileIn,
        ),
      );
      box.appendChild(searchIn);

      const items = history.search(state.historyQuery);
      if (!items.length) {
        box.appendChild(SU.card(doc, 'No saved history', 'Analyzed videos appear here automatically.', []));
        return box;
      }
      for (const item of items) {
        const expanded = state.selectedHistoryId === item.videoId;
        const nodes = [
          h(
            'div',
            { class: 'yan-row' },
            h('button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'secondary',
              'data-size': 'sm',
              text: expanded ? 'Hide summary' : 'View summary',
              onclick: () => {
                state.selectedHistoryId = expanded ? null : item.videoId;
                render();
              },
            }),
            h('a', {
              class: 'btn',
              'data-variant': 'outline',
              'data-size': 'sm',
              href: item.url,
              target: '_blank',
              rel: 'noopener noreferrer',
              text: 'Open video',
            }),
            h('button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'destructive',
              'data-size': 'sm',
              text: 'Delete',
              onclick: () => {
                history.delete(item.videoId);
                if (state.selectedHistoryId === item.videoId) state.selectedHistoryId = null;
                render();
              },
            }),
          ),
        ];
        if (expanded && item.summary) nodes.push(renderMarkdownDom(doc, item.summary, seek));
        box.appendChild(
          SU.card(
            doc,
            item.title || item.videoId,
            `${item.author || 'Unknown channel'} | ${new Date(item.timestamp || 0).toLocaleDateString()}`,
            nodes,
          ),
        );
      }
      return box;
    }

    function render() {
      if (!state.open || !mainEl) return;
      applyTheme();
      const md = state.analysis?.metadata || Y.extractMetadataFromDom(doc);
      subtitleEl.textContent = state.videoId
        ? `${md.title || state.videoId}${md.author ? ` — ${md.author}` : ''}`
        : 'Not on a YouTube video page';
      analyzeBtn.textContent = state.analysis?.summary ? 'Re-analyze' : 'Analyze video';
      analyzeBtn.disabled = state.busy || !state.videoId;
      cancelBtn.hidden = !state.busy;

      const tabs = [
        ['summary', 'Summary'],
        ['segments', `Segments (${state.analysis?.segments?.length || 0})`],
        ['transcript', 'Transcript'],
        ['chat', 'Chat'],
        ['comments', 'Comments'],
        ['history', 'History'],
        ['settings', 'Settings'],
      ];
      const vis = cm.get('ui.visibleTabs') || {};
      tablistEl.replaceChildren();
      for (const [id, label] of tabs) {
        if (id !== 'settings' && id !== 'summary' && vis[id] === false) continue;
        tablistEl.appendChild(
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': state.tab === id ? 'true' : 'false',
            text: label,
            onclick: () => {
              state.tab = id;
              render();
            },
          }),
        );
      }

      let content;
      switch (state.tab) {
        case 'segments':
          content = renderSegmentsTab();
          break;
        case 'transcript':
          content = renderTranscriptTab();
          break;
        case 'chat':
          content = renderChatTab();
          break;
        case 'comments':
          content = renderCommentsTab();
          break;
        case 'history':
          content = renderHistoryTab();
          break;
        case 'settings':
          content = SU.renderSettingsView({
            doc,
            cm,
            router,
            cache,
            history,
            onStatus: msg => setStatus(msg),
            onRedraw: () => render(),
            onApplyTheme: applyTheme,
            onSegmentsChanged: applySegmentsToPage,
          });
          break;
        default:
          content = renderSummaryTab();
      }
      mainEl.replaceChildren(content);
    }

    function onNavigate() {
      const href = win.location.href;
      const vid = Y.getVideoIdFromUrl(href);
      if (href === lastHref && vid === state.videoId) return;
      lastHref = href;
      if (vid !== state.videoId) {
        loadVideoContext(vid);
        if (state.open) render();
      }
    }

    function onKeyDown(ev) {
      if (state.open && ev.key === 'Escape') {
        ev.preventDefault();
        close();
        return;
      }
      const tag = String(ev.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || ev.target?.isContentEditable) return;
      if (C.matchesShortcut(ev, cm.get('ui.shortcut') || 'Alt+Shift+Y')) {
        ev.preventDefault();
        if (state.open) close();
        else open();
      }
    }

    function start() {
      const reg =
        typeof registerMenu === 'function'
          ? registerMenu
          : // eslint-disable-next-line no-undef
            typeof GM_registerMenuCommand === 'function'
            ? GM_registerMenuCommand
            : null;
      if (reg) {
        reg('Open YouTube AI Navigator', () => open());
        reg('Analyze current video', () => {
          open('summary');
          runAnalysis({ force: false });
        });
        reg('Settings…', () => open('settings'));
        reg('History', () => open('history'));
      }
      doc.addEventListener('yt-navigate-finish', onNavigate);
      win.addEventListener('popstate', onNavigate);
      doc.addEventListener('keydown', onKeyDown, true);
      loadVideoContext(Y.getVideoIdFromUrl(win.location.href));
    }

    function stop() {
      close();
      autoSkip.disable();
      autoLiker.detach();
      doc.removeEventListener('yt-navigate-finish', onNavigate);
      win.removeEventListener('popstate', onNavigate);
      doc.removeEventListener('keydown', onKeyDown, true);
    }

    return {
      start,
      stop,
      open,
      close,
      render,
      runAnalysis,
      state,
      cm,
      cache,
      history,
      router,
      analyzer,
      autoSkip,
      autoLiker,
    };
  }

  const api = { HOST_ID, renderMarkdownDom, createApp };
  if (cjs) module.exports = api;
  else root.YanUI = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
