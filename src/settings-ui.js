/* Settings view rendered with Basecoat classes and DOM helpers (no HTML string parsing). */
(function (root) {
  'use strict';

  const cjs = typeof module !== 'undefined' && module.exports;
  const mod = (file, name) => (cjs ? require(file) : root[name]);

  function h(doc, tag, attrs, ...children) {
    const el = doc.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'checked') el.checked = Boolean(v);
        else if (k === 'value') el.value = String(v);
        else if (k === 'disabled') el.disabled = Boolean(v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, String(v));
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === 'object' && c.nodeType ? c : doc.createTextNode(String(c)));
    }
    return el;
  }

  function card(doc, title, description, bodyNodes) {
    const header = h(
      doc,
      'header',
      null,
      h(doc, 'h2', { text: title }),
      description ? h(doc, 'p', { class: 'yan-muted', text: description }) : null,
    );
    const section = h(doc, 'section', null, ...bodyNodes);
    return h(doc, 'article', { class: 'card', 'data-size': 'sm' }, header, section);
  }

  function checkboxField(doc, label, checked, onChange, hint) {
    const input = h(doc, 'input', {
      type: 'checkbox',
      class: 'input',
      checked,
      onchange: () => onChange(input.checked),
    });
    const wrap = h(doc, 'label', { class: 'label' }, input, h(doc, 'span', { text: label }));
    return h(doc, 'div', { class: 'field' }, wrap, hint ? h(doc, 'p', { class: 'yan-muted', text: hint }) : null);
  }

  function textField(doc, label, value, onChange, { type = 'text', placeholder = '', min, max, step, cls = '' } = {}) {
    const input = h(doc, 'input', {
      type,
      class: `input ${cls}`.trim(),
      value: value ?? '',
      placeholder,
      min,
      max,
      step,
      onchange: () => onChange(type === 'number' ? Number(input.value) : input.value),
    });
    return h(doc, 'div', { class: 'field' }, h(doc, 'label', { class: 'label', text: label }), input);
  }

  function selectField(doc, label, value, options, onChange) {
    const sel = h(
      doc,
      'select',
      { class: 'select', onchange: () => onChange(sel.value) },
      options.map(([val, text]) => {
        const opt = h(doc, 'option', { value: val, text });
        if (String(val) === String(value)) opt.selected = true;
        return opt;
      }),
    );
    return h(doc, 'div', { class: 'field' }, h(doc, 'label', { class: 'label', text: label }), sel);
  }

  function renderSettingsView({
    doc,
    cm,
    router,
    cache,
    history,
    onStatus,
    onRedraw,
    onApplyTheme,
    onSegmentsChanged,
  }) {
    const C = mod('./config.js', 'YanConfig');
    const S = mod('./segments.js', 'YanSegments');
    const cfg = cm.get();
    const wrap = h(doc, 'div', { class: 'yan-container' });

    const notify = msg => {
      if (typeof onStatus === 'function') onStatus(msg);
    };

    // 1. AI Providers & Sharing Consent
    const providerNodes = [];
    providerNodes.push(
      checkboxField(
        doc,
        'Allow sending video metadata, transcript, and questions to enabled AI providers',
        cm.hasConsent(),
        v => {
          cm.setConsent(v);
          notify(v ? 'AI sharing consent saved.' : 'AI sharing consent revoked.');
        },
        'Nothing is sent until this box is checked and you start an AI action. Keys stay in manager storage only.',
      ),
    );

    const providers = C.clone(cfg.ai.providers || []);
    const saveProviders = next => {
      try {
        const clean = C.normalizeProviders(next);
        cm.set('ai.providers', clean);
        onRedraw();
      } catch (err) {
        notify(`Provider error: ${err.message}`);
      }
    };

    providers.forEach((p, idx) => {
      const secretName = `provider:${p.id}`;
      const hasKey = Boolean(cm.getSecret(secretName));
      const row = h(doc, 'div', { class: 'yan-msg yan-stack' });
      const titleRow = h(
        doc,
        'div',
        { class: 'yan-row' },
        h(doc, 'strong', { text: p.name || p.id }),
        h(doc, 'span', { class: 'badge', 'data-variant': 'outline', text: p.type }),
        p.keyless ? h(doc, 'span', { class: 'badge', 'data-variant': 'secondary', text: 'Keyless' }) : null,
        hasKey ? h(doc, 'span', { class: 'badge', 'data-variant': 'secondary', text: 'Key saved' }) : null,
      );

      const controls = h(doc, 'div', { class: 'yan-row' });
      const enChk = h(doc, 'input', {
        type: 'checkbox',
        class: 'input',
        checked: p.enabled !== false,
        onchange: () => {
          providers[idx].enabled = enChk.checked;
          saveProviders(providers);
        },
      });
      controls.appendChild(h(doc, 'label', { class: 'label' }, enChk, 'Enabled'));

      if (idx > 0) {
        controls.appendChild(
          h(doc, 'button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'outline',
            'data-size': 'sm',
            text: 'Move up',
            onclick: () => {
              [providers[idx - 1], providers[idx]] = [providers[idx], providers[idx - 1]];
              saveProviders(providers);
            },
          }),
        );
      }
      if (idx < providers.length - 1) {
        controls.appendChild(
          h(doc, 'button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'outline',
            'data-size': 'sm',
            text: 'Move down',
            onclick: () => {
              [providers[idx + 1], providers[idx]] = [providers[idx], providers[idx + 1]];
              saveProviders(providers);
            },
          }),
        );
      }
      if (p.custom) {
        controls.appendChild(
          h(doc, 'button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'destructive',
            'data-size': 'sm',
            text: 'Remove',
            onclick: () => {
              cm.setSecret(secretName, '');
              providers.splice(idx, 1);
              saveProviders(providers);
            },
          }),
        );
      }
      row.appendChild(titleRow);
      row.appendChild(controls);

      if (p.type === 'yt-core') {
        const shared = cm.getYtCoreSettings();
        row.appendChild(
          h(doc, 'p', {
            class: 'yan-muted',
            text: shared
              ? `Using shared yt-core endpoint ${shared.endpoint} (${shared.model}).`
              : 'No shared yt-core AI key found yet. Configure it once in any yt-core script Settings popup.',
          }),
        );
      } else {
        const fields = h(doc, 'div', { class: 'yan-grid' });
        fields.appendChild(
          textField(doc, 'Endpoint URL', p.endpoint, val => {
            providers[idx].endpoint = val;
            saveProviders(providers);
          }),
        );
        fields.appendChild(
          textField(doc, 'Model', p.model, val => {
            providers[idx].model = val;
            saveProviders(providers);
          }),
        );
        const keyInput = h(doc, 'input', {
          type: 'password',
          class: 'input',
          autocomplete: 'off',
          placeholder: hasKey ? 'Saved (enter new value to replace)' : p.keyless ? 'Optional API key' : 'Enter API key',
        });
        const keyButtons = h(
          doc,
          'div',
          { class: 'yan-row' },
          h(doc, 'button', {
            type: 'button',
            class: 'btn',
            'data-variant': 'secondary',
            'data-size': 'sm',
            text: 'Save key',
            onclick: () => {
              cm.setSecret(secretName, keyInput.value);
              keyInput.value = '';
              notify(`Saved key for ${p.name || p.id}.`);
              onRedraw();
            },
          }),
          hasKey
            ? h(doc, 'button', {
                type: 'button',
                class: 'btn',
                'data-variant': 'outline',
                'data-size': 'sm',
                text: 'Clear key',
                onclick: () => {
                  cm.setSecret(secretName, '');
                  notify(`Cleared key for ${p.name || p.id}.`);
                  onRedraw();
                },
              })
            : null,
        );
        if (p.type === 'gemini' && hasKey) {
          keyButtons.appendChild(
            h(doc, 'button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'outline',
              'data-size': 'sm',
              text: 'List Gemini models',
              onclick: async () => {
                notify('Loading Gemini models...');
                try {
                  const list = await router.listGeminiModels(p.id);
                  notify(
                    list.length ? `Available: ${list.slice(0, 8).join(', ')}` : 'No generateContent models found.',
                  );
                } catch (err) {
                  notify(`Model list failed: ${err.message}`);
                }
              },
            }),
          );
        }
        fields.appendChild(
          h(
            doc,
            'div',
            { class: 'field' },
            h(doc, 'label', { class: 'label', text: 'API Key (GM storage)' }),
            keyInput,
            keyButtons,
          ),
        );
        row.appendChild(fields);
      }
      providerNodes.push(row);
    });

    providerNodes.push(
      h(
        doc,
        'div',
        { class: 'yan-row' },
        h(doc, 'button', {
          type: 'button',
          class: 'btn',
          'data-variant': 'outline',
          'data-size': 'sm',
          text: 'Add OpenAI-compatible provider',
          onclick: () => {
            providers.push({
              id: `custom-${Date.now().toString(36)}`,
              name: `Custom Provider ${providers.length + 1}`,
              type: 'openai',
              endpoint: 'https://api.openai.com/v1',
              model: 'gpt-4o-mini',
              enabled: false,
              keyless: false,
              custom: true,
            });
            saveProviders(providers);
          },
        }),
      ),
    );

    wrap.appendChild(
      card(
        doc,
        'AI Providers & Fallback Order',
        'Enabled providers are tried top to bottom. Add your own Gemini or OpenAI-compatible key, or keep a keyless provider enabled.',
        providerNodes,
      ),
    );

    // 2. Analysis & Prompt Settings
    const customPromptArea = h(doc, 'textarea', {
      class: 'textarea',
      placeholder: 'Optional instructions appended to summary prompts...',
      onchange: () => cm.set('ai.customPrompt', customPromptArea.value),
    });
    customPromptArea.value = cfg.ai.customPrompt || '';

    wrap.appendChild(
      card(doc, 'Summary & Prompt Options', 'Controls depth, language, and extra sections.', [
        h(
          doc,
          'div',
          { class: 'yan-grid' },
          selectField(
            doc,
            'Summary length',
            cfg.ai.summaryLength,
            [
              ['short', 'Short (3-5 points)'],
              ['medium', 'Medium (8-12 points)'],
              ['long', 'Long (15-25 points)'],
            ],
            v => cm.set('ai.summaryLength', v),
          ),
          textField(doc, 'Output language', cfg.ai.outputLanguage, v => cm.set('ai.outputLanguage', v || 'en')),
          textField(doc, 'Max key insights', cfg.ai.maxInsights, v => cm.set('ai.maxInsights', Math.max(1, v || 8)), {
            type: 'number',
            min: 1,
            max: 30,
          }),
          textField(doc, 'Max FAQ items', cfg.ai.maxFAQ, v => cm.set('ai.maxFAQ', Math.max(1, v || 5)), {
            type: 'number',
            min: 1,
            max: 20,
          }),
          textField(
            doc,
            'Temperature',
            cfg.ai.temperature,
            v => cm.set('ai.temperature', Math.max(0, Math.min(2, v))),
            {
              type: 'number',
              min: 0,
              max: 2,
              step: 0.1,
            },
          ),
          textField(
            doc,
            'Max transcript chars',
            cfg.ai.maxTranscriptChars,
            v => cm.set('ai.maxTranscriptChars', Math.max(10000, v || 180000)),
            {
              type: 'number',
              min: 10000,
              max: 500000,
            },
          ),
        ),
        checkboxField(doc, 'Include clickable [MM:SS] timestamps', cfg.ai.includeTimestamps !== false, v =>
          cm.set('ai.includeTimestamps', v),
        ),
        checkboxField(doc, 'Include Additional Resources section', cfg.ai.includeResourcesSection !== false, v =>
          cm.set('ai.includeResourcesSection', v),
        ),
        checkboxField(doc, 'Include Actionable Takeaways section', cfg.ai.includeActionableTakeaways !== false, v =>
          cm.set('ai.includeActionableTakeaways', v),
        ),
        checkboxField(
          doc,
          'Enable regex pattern hints in segment/chat prompts',
          cfg.prompts?.segments?.enablePatternHints !== false,
          v => {
            cm.set('prompts.segments.enablePatternHints', v);
            cm.set('prompts.chat.enablePatternHints', v);
          },
        ),
        h(
          doc,
          'div',
          { class: 'field' },
          h(doc, 'label', { class: 'label', text: 'Custom instructions' }),
          customPromptArea,
        ),
      ]),
    );

    // 3. Segments & Auto-Skip
    const catTable = h(
      doc,
      'table',
      { class: 'table' },
      h(
        doc,
        'thead',
        null,
        h(
          doc,
          'tr',
          null,
          h(doc, 'th', { text: 'Category' }),
          h(doc, 'th', { text: 'Action' }),
          h(doc, 'th', { text: 'Speed' }),
          h(doc, 'th', { text: 'Show' }),
        ),
      ),
    );
    const tbody = h(doc, 'tbody');
    for (const key of S.ALL_CATEGORIES) {
      const cat = cfg.segments.categories?.[key] || { action: 'ignore', speed: 2 };
      const actSel = h(
        doc,
        'select',
        {
          class: 'select',
          onchange: () => {
            cm.set(`segments.categories.${key}.action`, actSel.value);
            if (onSegmentsChanged) onSegmentsChanged();
          },
        },
        [
          ['ignore', 'Ignore'],
          ['skip', 'Skip'],
          ['speed', 'Speed up'],
        ].map(([v, t]) => {
          const o = h(doc, 'option', { value: v, text: t });
          if (cat.action === v) o.selected = true;
          return o;
        }),
      );
      const spdIn = h(doc, 'input', {
        type: 'number',
        class: 'input yan-num',
        value: cat.speed ?? 2,
        min: 1.25,
        max: 4,
        step: 0.25,
        onchange: () => {
          cm.set(`segments.categories.${key}.speed`, Math.max(1.25, Math.min(4, Number(spdIn.value) || 2)));
          if (onSegmentsChanged) onSegmentsChanged();
        },
      });
      const showChk = h(doc, 'input', {
        type: 'checkbox',
        class: 'input',
        checked: cfg.segments.filters?.[key] !== false,
        onchange: () => {
          cm.set(`segments.filters.${key}`, showChk.checked);
          if (onSegmentsChanged) onSegmentsChanged();
        },
      });
      tbody.appendChild(
        h(
          doc,
          'tr',
          null,
          h(
            doc,
            'td',
            null,
            h(doc, 'span', { class: 'yan-dot', style: `background:${S.getLabelColor(key)}` }),
            S.getLabelName(key),
          ),
          h(doc, 'td', null, actSel),
          h(doc, 'td', null, spdIn),
          h(doc, 'td', null, showChk),
        ),
      );
    }
    catTable.appendChild(tbody);

    wrap.appendChild(
      card(
        doc,
        'Segments, Timeline Markers & Auto-Skip',
        'Auto-skip is off by default so it does not clash with SponsorBlock.',
        [
          checkboxField(doc, 'Enable segment detection', cfg.segments.enabled !== false, v => {
            cm.set('segments.enabled', v);
            if (onSegmentsChanged) onSegmentsChanged();
          }),
          checkboxField(doc, 'Enable automatic segment skip / speed-up', Boolean(cfg.segments.autoSkip), v => {
            cm.set('segments.autoSkip', v);
            if (onSegmentsChanged) onSegmentsChanged();
          }),
          checkboxField(
            doc,
            'Show colored markers on YouTube player progress bar',
            cfg.segments.showMarkers !== false,
            v => {
              cm.set('segments.showMarkers', v);
              if (onSegmentsChanged) onSegmentsChanged();
            },
          ),
          checkboxField(doc, 'Show category pill beside video title', cfg.segments.showVideoLabel !== false, v => {
            cm.set('segments.showVideoLabel', v);
            if (onSegmentsChanged) onSegmentsChanged();
          }),
          checkboxField(doc, 'Show skip toast notice', cfg.segments.showSkipNotice !== false, v =>
            cm.set('segments.showSkipNotice', v),
          ),
          h(
            doc,
            'div',
            { class: 'yan-grid' },
            textField(
              doc,
              'Skip tolerance (s)',
              cfg.segments.skipTolerance,
              v => cm.set('segments.skipTolerance', Math.max(0, v || 0)),
              {
                type: 'number',
                min: 0,
                max: 5,
                step: 0.1,
              },
            ),
            textField(
              doc,
              'Min segment duration (s)',
              cfg.segments.minSegmentDuration,
              v => cm.set('segments.minSegmentDuration', Math.max(0, v || 1)),
              {
                type: 'number',
                min: 0,
                max: 30,
                step: 0.5,
              },
            ),
          ),
          h(doc, 'div', { class: 'table-container' }, catTable),
        ],
      ),
    );

    // 4. Transcript, Comments & Auto-Liker
    wrap.appendChild(
      card(
        doc,
        'Transcript, Comments & Page Behavior',
        'No floating buttons are injected; open via menu or shortcut.',
        [
          h(
            doc,
            'div',
            { class: 'yan-grid' },
            selectField(
              doc,
              'Theme',
              cfg.ui.theme,
              [
                ['auto', 'Match YouTube / OS'],
                ['light', 'Light'],
                ['dark', 'Dark'],
              ],
              v => {
                cm.set('ui.theme', v);
                if (onApplyTheme) onApplyTheme();
              },
            ),
            textField(doc, 'Open shortcut', cfg.ui.shortcut, v => cm.set('ui.shortcut', v.trim() || 'Alt+Shift+Y')),
            textField(doc, 'Preferred caption language', cfg.transcript.language, v =>
              cm.set('transcript.language', v.trim() || 'en'),
            ),
            textField(
              doc,
              'Comment limit',
              cfg.comments.limit,
              v => cm.set('comments.limit', Math.max(1, Math.min(100, v || 20))),
              {
                type: 'number',
                min: 1,
                max: 100,
              },
            ),
          ),
          checkboxField(doc, 'Close overlay after clicking a timestamp', cfg.ui.closeOnSeek !== false, v =>
            cm.set('ui.closeOnSeek', v),
          ),
          checkboxField(doc, 'Auto-analyze when opening the overlay', Boolean(cfg.ui.autoAnalyzeOnOpen), v =>
            cm.set('ui.autoAnalyzeOnOpen', v),
          ),
          checkboxField(
            doc,
            'Allow Gemini audio speech-to-text fallback (<= 15 MB)',
            Boolean(cfg.transcript.allowSpeechToText),
            v => cm.set('transcript.allowSpeechToText', v),
          ),
          checkboxField(doc, 'Filter spam in comment analysis', cfg.comments.filterSpam !== false, v =>
            cm.set('comments.filterSpam', v),
          ),
          checkboxField(doc, 'Label sentiment in comment analysis', cfg.comments.analyzeSentiment !== false, v =>
            cm.set('comments.analyzeSentiment', v),
          ),
          checkboxField(doc, 'Enable opt-in Auto-Liker (off by default)', Boolean(cfg.autoLiker.enabled), v =>
            cm.set('autoLiker.enabled', v),
          ),
          h(
            doc,
            'div',
            { class: 'yan-grid' },
            textField(
              doc,
              'Auto-like watch threshold (%)',
              cfg.autoLiker.thresholdPercent,
              v => cm.set('autoLiker.thresholdPercent', Math.max(1, Math.min(100, v || 50))),
              { type: 'number', min: 1, max: 100 },
            ),
          ),
          checkboxField(doc, 'Auto-like unsubscribed channels too', Boolean(cfg.autoLiker.likeIfNotSubscribed), v =>
            cm.set('autoLiker.likeIfNotSubscribed', v),
          ),
          checkboxField(doc, 'Auto-like live streams', Boolean(cfg.autoLiker.autoLikeLive), v =>
            cm.set('autoLiker.autoLikeLive', v),
          ),
        ],
      ),
    );

    // 5. External Reference APIs
    const extToggles = [
      ['sponsorBlock', 'SponsorBlock community segments (hash-prefix read)'],
      ['deArrow', 'DeArrow community titles (hash-prefix read)'],
      ['geniusLyrics', 'Genius lyrics for music videos'],
      ['wikidata', 'Wikidata entities (keyless)'],
      ['datamuse', 'Datamuse related terms (keyless)'],
      ['musicBrainz', 'MusicBrainz artist/release lookup (keyless)'],
      ['openLibrary', 'OpenLibrary books (keyless)'],
      ['openMeteo', 'Open-Meteo weather for travel/news (keyless)'],
      ['semanticScholar', 'Semantic Scholar papers for science/education (keyless)'],
      ['tmdb', 'TMDB movies & TV (optional key)'],
      ['igdb', 'IGDB games (optional Twitch Client ID + Token)'],
      ['newsData', 'NewsData.io news (optional key)'],
      ['googleFactCheck', 'Google Fact Check claims (optional key)'],
    ];
    const extKeyFields = [
      ['ext:tmdb', 'TMDB Bearer Token'],
      ['ext:igdbClientId', 'IGDB / Twitch Client ID'],
      ['ext:igdbToken', 'IGDB / Twitch Access Token'],
      ['ext:newsData', 'NewsData.io API Key'],
      ['ext:googleFactCheck', 'Google Fact Check API Key'],
    ];

    wrap.appendChild(
      card(
        doc,
        'External Data & Reference APIs',
        'Used as extra context during analysis. Paid or keyed APIs are skipped unless you save a key.',
        [
          h(
            doc,
            'div',
            { class: 'yan-grid' },
            extToggles.map(([id, label]) =>
              checkboxField(doc, label, cfg.externalApis?.[id]?.enabled !== false, v =>
                cm.set(`externalApis.${id}.enabled`, v),
              ),
            ),
          ),
          h(
            doc,
            'div',
            { class: 'yan-grid' },
            extKeyFields.map(([secretKey, label]) => {
              const has = Boolean(cm.getSecret(secretKey));
              const input = h(doc, 'input', {
                type: 'password',
                class: 'input',
                autocomplete: 'off',
                placeholder: has ? 'Saved (enter to replace)' : 'Optional key',
              });
              return h(
                doc,
                'div',
                { class: 'field' },
                h(doc, 'label', { class: 'label', text: label }),
                input,
                h(
                  doc,
                  'div',
                  { class: 'yan-row' },
                  h(doc, 'button', {
                    type: 'button',
                    class: 'btn',
                    'data-variant': 'secondary',
                    'data-size': 'sm',
                    text: 'Save',
                    onclick: () => {
                      cm.setSecret(secretKey, input.value);
                      input.value = '';
                      notify(`Updated ${label}.`);
                      onRedraw();
                    },
                  }),
                  has
                    ? h(doc, 'button', {
                        type: 'button',
                        class: 'btn',
                        'data-variant': 'outline',
                        'data-size': 'sm',
                        text: 'Clear',
                        onclick: () => {
                          cm.setSecret(secretKey, '');
                          notify(`Cleared ${label}.`);
                          onRedraw();
                        },
                      })
                    : null,
                ),
              );
            }),
          ),
        ],
      ),
    );

    // 6. Cache, Backup & Reset
    const cacheStats = cache.stats();
    const histStats = history.stats();
    const importInput = h(doc, 'input', {
      type: 'file',
      accept: 'application/json,.json',
      style: 'display:none',
      onchange: async () => {
        const file = importInput.files?.[0];
        if (!file) return;
        try {
          cm.importJSON(await file.text());
          notify('Configuration imported (API keys are never included in JSON backups).');
          onRedraw();
        } catch (err) {
          notify(`Import failed: ${err.message}`);
        }
        importInput.value = '';
      },
    });

    wrap.appendChild(
      card(
        doc,
        'Cache & Configuration Backup',
        `Cache: ${cacheStats.entries}/${cacheStats.maxEntries} videos (${cacheStats.ttlHours}h TTL). History: ${histStats.totalVideos} videos.`,
        [
          checkboxField(doc, 'Enable per-video cache', cfg.cache.enabled !== false, v => cm.set('cache.enabled', v)),
          checkboxField(doc, 'Save analysis history', cfg.history.enabled !== false, v => cm.set('history.enabled', v)),
          h(
            doc,
            'div',
            { class: 'yan-row' },
            h(doc, 'button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'outline',
              'data-size': 'sm',
              text: 'Clear cache',
              onclick: () => {
                cache.clearAll();
                notify('Video cache cleared.');
                onRedraw();
              },
            }),
            h(doc, 'button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'outline',
              'data-size': 'sm',
              text: 'Export settings JSON',
              onclick: () => {
                const blob = new Blob([cm.exportJSON()], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = h(doc, 'a', { href: url, download: 'youtube-ai-navigator-settings.json' });
                a.click();
                URL.revokeObjectURL(url);
                notify('Settings exported (without API keys).');
              },
            }),
            h(doc, 'button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'outline',
              'data-size': 'sm',
              text: 'Import settings JSON',
              onclick: () => importInput.click(),
            }),
            h(doc, 'button', {
              type: 'button',
              class: 'btn',
              'data-variant': 'destructive',
              'data-size': 'sm',
              text: 'Reset settings',
              onclick: () => {
                cm.reset();
                notify('Settings reset to defaults (saved keys kept).');
                onRedraw();
              },
            }),
            importInput,
          ),
        ],
      ),
    );

    return wrap;
  }

  const api = { h, card, renderSettingsView };
  if (cjs) module.exports = api;
  else root.YanSettingsUI = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
