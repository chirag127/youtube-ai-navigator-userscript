/* Prompt builders, response section/timestamp parsers, and safe Markdown renderer. */
(function (root) {
  'use strict';

  const getPatterns = () =>
    typeof module !== 'undefined' && module.exports ? require('./patterns.js') : root.YanPatterns;
  const getSegments = () =>
    typeof module !== 'undefined' && module.exports ? require('./segments.js') : root.YanSegments;

  function formatTranscriptForPrompt(transcript, maxChars = 180000) {
    if (!transcript) return '';
    let text = '';
    if (typeof transcript === 'string') {
      text = transcript;
    } else if (Array.isArray(transcript) && transcript.length > 0) {
      const { formatTime } = getSegments();
      text = transcript.map(cue => `[${formatTime(cue.start)}] ${String(cue.text || '').trim()}`).join('\n');
    }
    if (maxChars > 0 && text.length > maxChars) {
      throw new Error(`Transcript length (${text.length} chars) exceeds the configured limit (${maxChars} chars).`);
    }
    return text;
  }

  function buildContextString({ metadata, lyrics, comments, sponsorBlockSegments, externalContext } = {}) {
    const { formatTime } = getSegments();
    let title = `Original Title: ${metadata?.originalTitle || metadata?.title || 'Unknown'}`;
    if (metadata?.deArrowTitle) {
      title += `\nCommunity Title (DeArrow): ${metadata.deArrowTitle}`;
    }

    let commentsCtx = '';
    if (Array.isArray(comments) && comments.length > 0) {
      commentsCtx =
        '\nTop Comments:\n' +
        comments
          .slice(0, 10)
          .map(c => `- ${c.author || 'Unknown'}: ${c.text || ''} (Likes: ${c.likes || 0})`)
          .join('\n');
    }

    let sponsorBlockCtx = '';
    if (Array.isArray(sponsorBlockSegments) && sponsorBlockSegments.length > 0) {
      sponsorBlockCtx =
        '\nCommunity Segments (SponsorBlock - VERIFIED GROUND TRUTH):\n' +
        sponsorBlockSegments
          .map(seg => `- [${seg.category}] ${formatTime(seg.start)} - ${formatTime(seg.end)}`)
          .join('\n');
    }

    let externalCtx = '';
    if (externalContext && Object.keys(externalContext).length > 0) {
      externalCtx = '\nExternal Context (Reference APIs):\n';
      for (const [source, data] of Object.entries(externalContext)) {
        const snippet = JSON.stringify(data).slice(0, 800);
        externalCtx += `- ${source.toUpperCase()}: ${snippet}\n`;
      }
    }

    const desc = metadata?.description ? String(metadata.description).slice(0, 1000) : 'N/A';
    const lyricsBlock = lyrics?.lyrics ? `\nLyrics (${lyrics.source || 'Genius'}):\n${lyrics.lyrics}\n` : '';

    return [
      'Video Context:',
      title,
      `Channel: ${metadata?.author || 'Unknown'}`,
      `Category: ${metadata?.category || 'Unknown'}`,
      `Duration: ${metadata?.duration ? formatTime(metadata.duration) : 'Unknown'}`,
      `Description: ${desc}`,
      lyricsBlock,
      commentsCtx,
      sponsorBlockCtx,
      externalCtx,
    ]
      .filter(Boolean)
      .join('\n');
  }

  function buildComprehensivePrompt(context, config = {}) {
    const ai = config.ai || {};
    const pCfg = config.prompts?.comprehensive || {};
    const summaryLength = ai.summaryLength || 'medium';
    const maxInsights = ai.maxInsights || 8;
    const maxFAQ = ai.maxFAQ || 5;
    const includeTimestamps = ai.includeTimestamps !== false;
    const language = ai.outputLanguage || 'en';
    const includeResources = ai.includeResourcesSection !== false;
    const includeTakeaways = ai.includeActionableTakeaways !== false;
    const maxResources = ai.maxResources || 10;
    const maxTakeaways = ai.maxTakeaways || 5;
    const customPrompt = ai.customPrompt ? `\nAdditional User Instructions:\n${ai.customPrompt}\n` : '';

    const lengthMap = {
      short: '3-5 concise bullet points',
      medium: '8-12 detailed bullet points',
      long: '15-25 exhaustive bullet points',
    };

    const transcriptText =
      formatTranscriptForPrompt(context.transcript, ai.maxTranscriptChars || 180000) ||
      'No transcript available. Analyze using metadata, lyrics, and comments.';

    const role =
      pCfg.roleDescription || 'AI Video Analyst producing accurate, structured, timestamp-anchored breakdowns';

    return [
      `Role: ${role}`,
      'Task: Produce a grounded, high-signal video analysis using ONLY the provided video context and transcript.',
      '',
      buildContextString(context),
      '',
      'CONFIGURATION:',
      `- Summary Depth: ${lengthMap[summaryLength] || lengthMap.medium}`,
      `- Key Insights: up to ${maxInsights} concrete insights`,
      `- FAQ: up to ${maxFAQ} question-and-answer pairs`,
      `- Timestamps: ${includeTimestamps ? 'Include [MM:SS] timestamps on every major bullet' : 'Optional'}`,
      `- Language: ${language}`,
      customPrompt,
      'OUTPUT FORMAT (Strict Markdown with these exact H2 headings):',
      '',
      '## Summary',
      '(Bullet points with [MM:SS] timestamps and bold key terms)',
      '',
      '## Key Insights',
      '(Bullet points with [MM:SS] timestamps and concrete takeaways)',
      '',
      '## FAQ',
      '(**Q: ...** followed by **A:** [MM:SS] ...)',
      includeResources
        ? `\n## Additional Resources\n(Up to ${maxResources} tools, books, links, or frameworks mentioned in the video; omit if none)\n`
        : '',
      includeTakeaways ? `\n## Actionable Takeaways\n(Up to ${maxTakeaways} numbered steps)\n` : '',
      'Transcript:',
      transcriptText,
    ]
      .filter(line => line !== '')
      .join('\n');
  }

  function buildSegmentsPrompt(context, config = {}) {
    const { analyzeTranscript, buildPatternHints, annotateTranscript } = getPatterns();
    const pCfg = config.prompts?.segments || {};
    const role =
      pCfg.roleDescription ||
      'Video Segmentation Specialist analyzing YouTube content structure and SponsorBlock taxonomy';
    const timingTarget = pCfg.timingAccuracyTarget || 2;
    const sponsorRange = pCfg.sponsorDurationRange || [30, 90];
    const introRange = pCfg.introDurationRange || [5, 15];
    const outroRange = pCfg.outroDurationRange || [10, 30];
    const threshold = pCfg.videoLengthThreshold || 600;
    const videoDuration = Number(context.metadata?.duration || context.metadata?.lengthSeconds || 0);
    const minSegs = videoDuration > threshold ? pCfg.minSegmentsLong || 8 : pCfg.minSegmentsShort || 3;
    const hintsEnabled = pCfg.enablePatternHints !== false;

    const annotated = Array.isArray(context.transcript)
      ? annotateTranscript(context.transcript, context.metadata)
      : String(context.transcript || '');

    const hints = hintsEnabled ? buildPatternHints(analyzeTranscript(annotated)) : '';

    return [
      `Role: ${role}`,
      'Task: Segment this YouTube video using SponsorBlock taxonomy. Return ONLY valid JSON with no prose.',
      '',
      buildContextString(context),
      hintsEnabled ? `\nPATTERN HINTS (Pre-Analyzed):\n${hints || 'None detected'}\n` : '',
      `TIMING: Estimate transitions within ±${timingTarget}s. Typical durations: sponsor ${sponsorRange[0]}-${sponsorRange[1]}s, intro ${introRange[0]}-${introRange[1]}s, outro ${outroRange[0]}-${outroRange[1]}s.`,
      'CATEGORIES: sponsor, selfpromo, interaction, intro, outro, preview, hook, filler, music_offtopic, poi_highlight, exclusive_access, chapter, content.',
      `RULES: Keep verified SponsorBlock timings intact. Split main content into at least ${minSegs} topic segments when duration permits. If one promotion category exceeds 50% of the video, set fullVideoLabel.`,
      'JSON SCHEMA: {"segments":[{"s":number,"e":number,"l":"category","t":"Short title","d":"1-2 sentence summary"}],"fullVideoLabel":"sponsor|selfpromo|exclusive_access|null"}',
      '',
      'Annotated Transcript:',
      annotated || '[]',
    ].join('\n');
  }

  function buildChatPrompt(question, context, config = {}) {
    const { analyzeTranscript, buildPatternHints } = getPatterns();
    const hintsEnabled = config.prompts?.chat?.enablePatternHints !== false;
    const transcriptText = formatTranscriptForPrompt(context.transcript, config.ai?.maxTranscriptChars || 180000);
    const hints = hintsEnabled && transcriptText ? buildPatternHints(analyzeTranscript(transcriptText)) : '';

    const historyLines =
      Array.isArray(context.chatHistory) && context.chatHistory.length > 0
        ? '\nPrevious Conversation:\n' +
          context.chatHistory
            .slice(-8)
            .map(turn => `${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.text}`)
            .join('\n')
        : '';

    return [
      'Role: Grounded YouTube video assistant.',
      'Rules: Answer ONLY from the provided video context and transcript. Cite [MM:SS] timestamps when referencing moments. If the video does not contain the answer, say so clearly.',
      '',
      buildContextString(context),
      hints ? `\nPattern Hints:\n${hints}` : '',
      historyLines,
      '',
      `User Question: ${question}`,
      transcriptText ? `\nTranscript:\n${transcriptText}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  function buildCommentsPrompt(commentList, config = {}) {
    if (!Array.isArray(commentList) || commentList.length === 0) return '';
    const { analyzeSentiment, detectSpam, isQuestion } = getPatterns();
    const cCfg = config.comments || {};
    const pCfg = config.prompts?.comments || {};
    const spamEnabled = cCfg.filterSpam !== false;
    const sentEnabled = cCfg.analyzeSentiment !== false;
    const maxThemes = pCfg.maxThemes || 7;
    const maxQuestions = pCfg.maxQuestions || 5;
    const minLikes = pCfg.minLikesForHighEngagement || 0;
    const opportunitiesEnabled = pCfg.includeCreatorOpportunities !== false;
    const role =
      pCfg.roleDescription || 'Community Sentiment Analyst identifying themes, questions, and audience feedback';

    const analyzed = commentList.slice(0, 50).map(c => {
      const author = String(c.author || 'Unknown');
      const content = String(c.text || '');
      const sentiment = sentEnabled ? analyzeSentiment(content) : 'neutral';
      const spam = spamEnabled ? detectSpam(content) : false;
      const question = isQuestion(content);
      return { author, content, sentiment, spam, question, likes: c.likes || 0 };
    });

    const counts = { positive: 0, negative: 0, neutral: 0 };
    for (const item of analyzed) counts[item.sentiment]++;
    const filtered = spamEnabled ? analyzed.filter(c => !c.spam) : analyzed;
    const lines = filtered
      .map(c => `- ${sentEnabled ? `[${c.sentiment.toUpperCase()}] ` : ''}${c.author}: ${c.content} (${c.likes} likes)`)
      .join('\n');

    return [
      `Role: ${role}`,
      'Task: Analyze comment sentiment, recurring themes, disagreements, and viewer questions.',
      '',
      `Pre-Analysis: Positive=${counts.positive}, Negative=${counts.negative}, Neutral=${counts.neutral}, Questions=${analyzed.filter(c => c.question).length}, SpamFiltered=${analyzed.filter(c => c.spam).length}`,
      `Configuration: MinLikes=${minLikes}, MaxThemes=${maxThemes}, MaxQuestions=${maxQuestions}`,
      '',
      'OUTPUT FORMAT (Strict Markdown):',
      '## Sentiment Overview',
      '## Key Themes',
      '## Controversial Topics',
      '## Top Viewer Questions',
      '## Engagement Insights',
      opportunitiesEnabled ? '## Creator Opportunities' : '',
      '',
      'Comments:',
      lines,
    ]
      .filter(Boolean)
      .join('\n');
  }

  function extractSection(markdown, heading) {
    if (!markdown) return '';
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^##\\s+${escaped}\\s*$\\n?([\\s\\S]*?)(?=^##\\s+|$)`, 'im');
    const match = String(markdown).match(re);
    return match ? match[1].trim() : '';
  }

  function extractTimestamps(text) {
    if (!text) return [];
    const re = /\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?/g;
    const set = new Set();
    let m;
    while ((m = re.exec(String(text))) !== null) {
      let secs;
      if (m[3] !== undefined) {
        secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      } else {
        secs = Number(m[1]) * 60 + Number(m[2]);
      }
      if (Number.isFinite(secs)) set.add(secs);
    }
    return [...set].sort((a, b) => a - b);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Inline Markdown tokens. The UI builds DOM nodes from these (YouTube enforces Trusted Types,
  // so no HTML strings are parsed into the page). renderMarkdown() below is a string form for tests.
  const INLINE_RE =
    /`([^`]+)`|==([^=]+)==|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|[[(](\d{1,2}:\d{2}(?::\d{2})?)[\])]|\b(\d{1,2}:\d{2}(?::\d{2})?)\b/g;

  function parseInline(text) {
    const s = String(text || '');
    const out = [];
    let last = 0;
    let m;
    const re = new RegExp(INLINE_RE.source, 'g');
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
      if (m[1] !== undefined) out.push({ t: 'code', v: m[1] });
      else if (m[2] !== undefined) out.push({ t: 'mark', c: parseInline(m[2]) });
      else if (m[3] !== undefined) out.push({ t: 'strong', c: parseInline(m[3]) });
      else if (m[4] !== undefined) out.push({ t: 'em', c: parseInline(m[4]) });
      else if (m[5] !== undefined) out.push({ t: 'link', v: m[5], href: m[6] });
      else {
        const label = m[7] || m[8];
        const sec = getSegments().parseTimestamp(label);
        if (sec === null) out.push({ t: 'text', v: m[0] });
        else out.push({ t: 'ts', v: label, sec });
      }
      last = re.lastIndex;
    }
    if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
    return out;
  }

  function parseBlocks(markdown) {
    const lines = String(markdown || '')
      .replace(/\r\n/g, '\n')
      .split('\n');
    const blocks = [];
    let list = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        list = null;
        continue;
      }
      const h = line.match(/^(#{1,6})\s+(.+)$/);
      const ul = line.match(/^[-*+]\s+(.+)$/);
      const ol = line.match(/^\d+[.)]\s+(.+)$/);
      if (h) {
        list = null;
        blocks.push({ type: 'h', level: h[1].length, inline: parseInline(h[2]) });
      } else if (ul || ol) {
        const type = ul ? 'ul' : 'ol';
        if (!list || list.type !== type) {
          list = { type, items: [] };
          blocks.push(list);
        }
        list.items.push(parseInline((ul || ol)[1]));
      } else {
        list = null;
        blocks.push({ type: 'p', inline: parseInline(line) });
      }
    }
    return blocks;
  }

  function inlineToHtml(tokens) {
    return tokens
      .map(tok => {
        switch (tok.t) {
          case 'code':
            return `<code>${escapeHtml(tok.v)}</code>`;
          case 'mark':
            return `<mark>${inlineToHtml(tok.c)}</mark>`;
          case 'strong':
            return `<strong>${inlineToHtml(tok.c)}</strong>`;
          case 'em':
            return `<em>${inlineToHtml(tok.c)}</em>`;
          case 'link':
            return `<a href="${escapeHtml(tok.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tok.v)}</a>`;
          case 'ts':
            return `<button type="button" data-yan-seek="${tok.sec}">${escapeHtml(tok.v)}</button>`;
          default:
            return escapeHtml(tok.v);
        }
      })
      .join('');
  }

  function renderMarkdown(markdown) {
    return parseBlocks(markdown)
      .map(b => {
        if (b.type === 'h') {
          const level = Math.min(b.level + 2, 6);
          return `<h${level}>${inlineToHtml(b.inline)}</h${level}>`;
        }
        if (b.type === 'p') return `<p>${inlineToHtml(b.inline)}</p>`;
        return `<${b.type}>${b.items.map(i => `<li>${inlineToHtml(i)}</li>`).join('')}</${b.type}>`;
      })
      .join('\n');
  }

  const api = {
    formatTranscriptForPrompt,
    buildContextString,
    buildComprehensivePrompt,
    buildSegmentsPrompt,
    buildChatPrompt,
    buildCommentsPrompt,
    extractSection,
    extractTimestamps,
    escapeHtml,
    parseInline,
    parseBlocks,
    renderMarkdown,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanPrompts = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
