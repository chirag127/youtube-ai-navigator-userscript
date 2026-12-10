/* Transcript regex patterns, segment rule annotators, and comment sentiment/spam heuristics. */
(function (root) {
  'use strict';

  const TRANSCRIPT_PATTERNS = {
    sponsor: [
      /\b(?:sponsored\s+by|brought\s+to\s+you\s+by|thanks\s+to\s+(?:our\s+)?sponsor|partnered\s+with|in\s+partnership\s+with|this\s+video\s+is\s+sponsored|today'?s\s+sponsor)\b/gi,
      /\b(?:use\s+(?:code|promo\s+code)|discount\s+code|coupon\s+code|affiliate\s+link)\b/gi,
      /\b(?:get\s+\d+%\s+off|save\s+\d+%|special\s+offer|limited\s+time\s+offer)\b/gi,
    ],
    selfpromo: [
      /\b(?:my\s+(?:course|merch|merchandise|patreon|website|book|app|product)|check\s+out\s+my|link\s+in\s+(?:the\s+)?description|available\s+on\s+my)\b/gi,
      /\b(?:join\s+my\s+(?:discord|community|membership)|become\s+a\s+(?:member|patron)|support\s+me\s+on)\b/gi,
      /\b(?:buy\s+my|purchase\s+my|get\s+my|download\s+my)\b/gi,
    ],
    interaction: [
      /\b(?:like\s+and\s+subscribe|smash\s+that\s+like|hit\s+the\s+(?:like\s+)?button|don'?t\s+forget\s+to\s+(?:like|subscribe))\b/gi,
      /\b(?:subscribe\s+(?:for\s+more|to\s+my\s+channel)|turn\s+on\s+notifications|hit\s+the\s+bell|enable\s+notifications)\b/gi,
      /\b(?:leave\s+a\s+comment|comment\s+(?:below|down)|let\s+me\s+know\s+in\s+the\s+comments)\b/gi,
      /\b(?:share\s+this\s+video|follow\s+me\s+on|check\s+out\s+my\s+(?:instagram|twitter|tiktok))\b/gi,
    ],
    intro: [
      /\b(?:hey\s+(?:guys|everyone|folks)|what'?s\s+up\s+(?:guys|everyone)|welcome\s+back|hello\s+(?:everyone|there))\b/gi,
      /\b(?:in\s+today'?s\s+video|today\s+we'?re\s+(?:going\s+to|gonna)|this\s+video\s+is\s+about)\b/gi,
      /\b(?:before\s+we\s+(?:begin|start)|let'?s\s+get\s+(?:started|into\s+it))\b/gi,
    ],
    outro: [
      /\b(?:that'?s\s+(?:it|all)\s+for\s+(?:today|now)|thanks\s+for\s+watching|see\s+you\s+(?:next\s+time|in\s+the\s+next))\b/gi,
      /\b(?:until\s+next\s+time|catch\s+you\s+later|peace\s+out|take\s+care)\b/gi,
      /\b(?:if\s+you\s+enjoyed|hope\s+you\s+enjoyed|enjoyed\s+this\s+video)\b/gi,
    ],
    preview: [
      /\b(?:coming\s+up|up\s+next|later\s+in\s+(?:this\s+)?video|stick\s+around\s+(?:for|to\s+see))\b/gi,
      /\b(?:previously\s+on|last\s+time|in\s+the\s+(?:last|previous)\s+(?:video|episode))\b/gi,
      /\b(?:recap|let'?s\s+recap|quick\s+recap)\b/gi,
    ],
    filler: [
      /\b(?:by\s+the\s+way|anyway|so\s+yeah|like\s+I\s+said)\b/gi,
      /\b(?:off\s+topic|random\s+(?:thought|tangent)|side\s+note)\b/gi,
      /\b(?:fun\s+fact|interesting\s+(?:fact|story)|quick\s+story)\b/gi,
    ],
    hook: [
      /\b(?:watch\s+(?:this|what\s+happens)|you\s+won'?t\s+believe|wait\s+(?:for\s+it|till\s+the\s+end))\b/gi,
      /\b(?:before\s+we\s+(?:get\s+)?start|first\s+things\s+first|quick\s+announcement)\b/gi,
      /\b(?:in\s+this\s+video|today\s+I'?m\s+(?:going\s+to|gonna)|we'?re\s+going\s+to)\b/gi,
    ],
  };

  function detectCategory(category, text) {
    const list = TRANSCRIPT_PATTERNS[category] || [];
    const input = String(text || '');
    const out = [];
    list.forEach((regex, idx) => {
      const re = new RegExp(regex.source, regex.flags);
      const match = re.exec(input);
      if (match) {
        out.push({ type: category, pattern: idx, match: match[0], index: match.index });
      }
    });
    return out;
  }

  function analyzeTranscript(text) {
    const result = {};
    for (const cat of Object.keys(TRANSCRIPT_PATTERNS)) {
      result[cat] = detectCategory(cat, text);
    }
    return result;
  }

  function buildPatternHints(matches) {
    const lines = [];
    for (const [cat, list] of Object.entries(matches || {})) {
      if (Array.isArray(list) && list.length > 0) {
        lines.push(`[${cat.toUpperCase()}] Detected ${list.length} pattern(s): ${list.map(x => x.match).join(', ')}`);
      }
    }
    return lines.join('\n');
  }

  // Segment-level rule engine (mirrors extension/services/segments/rule-engine.js)
  const SEGMENT_RULES = [
    {
      type: 'sponsor',
      detect(text) {
        const low = text.toLowerCase();
        return ['sponsor', 'brought to you by', 'thanks to', 'partnered with', 'affiliate'].some(k => low.includes(k));
      },
    },
    {
      type: 'selfpromo',
      detect(text) {
        const low = text.toLowerCase();
        return [
          'merch',
          'patreon',
          'buy my',
          'check out my',
          'my course',
          'my book',
          'shout out',
          'shoutout',
          'donate',
        ].some(k => low.includes(k));
      },
    },
    {
      type: 'interaction',
      detect(text) {
        return [/like.*subscribe/i, /subscribe.*bell/i, /hit.*like/i, /smash.*like/i, /leave.*comment/i].some(p =>
          p.test(text),
        );
      },
    },
    {
      type: 'intro',
      detect(text, ctx) {
        const start = ctx?.segment?.start ?? 0;
        const duration = ctx?.segment?.duration ?? 0;
        if (start < 30 && duration < 20) {
          if ([/welcome/i, /hey.*guys/i, /what's up/i, /today.*going to/i].some(p => p.test(text))) return true;
        }
        const total = Number(ctx?.metadata?.duration || ctx?.metadata?.lengthSeconds || 0);
        if (total > 0 && total - start < 30) {
          if ([/thanks.*watching/i, /see you.*next/i, /catch you/i].some(p => p.test(text))) return true;
        }
        return false;
      },
    },
    {
      type: 'preview',
      detect(text) {
        return [/coming up/i, /up next/i, /previously/i, /recap/i, /to summarize/i, /in this video.*going to/i].some(
          p => p.test(text),
        );
      },
    },
    {
      type: 'filler',
      detect(text) {
        return [/by the way/i, /speaking of/i, /random.*but/i, /off topic/i, /quick.*story/i].some(p => p.test(text));
      },
    },
    {
      type: 'highlight',
      detect(text, ctx) {
        const title = String(ctx?.metadata?.title || '').toLowerCase();
        if (!title) return false;
        const low = text.toLowerCase();
        const words = title.split(/\s+/).filter(w => w.length > 3);
        const hits = words.filter(w => low.includes(w));
        return hits.length >= 2;
      },
    },
  ];

  function annotateTranscript(transcriptSegments, metadata) {
    if (!Array.isArray(transcriptSegments)) return '';
    return transcriptSegments
      .map(segment => {
        const hints = [];
        const text = String(segment.text || '');
        const ctx = { segment, metadata };
        for (const rule of SEGMENT_RULES) {
          try {
            if (rule.detect(text, ctx)) hints.push(rule.type);
          } catch (_err) {
            // ignore rule errors
          }
        }
        const startStr = Number(segment.start || 0).toFixed(1);
        return hints.length > 0
          ? `[${startStr}] ${text} [Hint: Possible ${hints.join(', ')}]`
          : `[${startStr}] ${text}`;
      })
      .join('\n');
  }

  // Comment sentiment, question, and spam detection (fresh regex per call, no lastIndex leaks).
  const COMMENT_PATTERNS = {
    positive: [
      /\b(?:amazing|awesome|great|excellent|fantastic|love|perfect|brilliant|outstanding|incredible)\b/gi,
      /\b(?:thank\s+you|thanks|appreciate|helpful|useful|informative)\b/gi,
    ],
    negative: [
      /\b(?:terrible|awful|horrible|worst|hate|disappointing|useless|waste|garbage|trash)\b/gi,
      /\b(?:dislike|boring|stupid|dumb|bad|poor|sucks)\b/gi,
    ],
    question: [/\?/, /\b(?:how|what|why|when|where|who|can\s+(?:you|someone)|could\s+(?:you|someone))\b/i],
    spam: [
      /\b(?:check\s+out\s+my|subscribe\s+to\s+my|visit\s+my|click\s+(?:here|link))\b/i,
      /\b(?:free\s+(?:money|gift|download)|win\s+(?:money|prize)|make\s+money)\b/i,
    ],
  };

  function analyzeSentiment(text) {
    const s = String(text || '');
    let pos = 0;
    let neg = 0;
    for (const p of COMMENT_PATTERNS.positive) {
      const m = s.match(p);
      if (m) pos += m.length;
    }
    for (const p of COMMENT_PATTERNS.negative) {
      const m = s.match(p);
      if (m) neg += m.length;
    }
    if (pos > neg) return 'positive';
    if (neg > pos) return 'negative';
    return 'neutral';
  }

  function detectSpam(text) {
    const s = String(text || '');
    return COMMENT_PATTERNS.spam.some(p => p.test(s));
  }

  function isQuestion(text) {
    const s = String(text || '');
    return COMMENT_PATTERNS.question.some(p => p.test(s));
  }

  const api = {
    TRANSCRIPT_PATTERNS,
    SEGMENT_RULES,
    analyzeTranscript,
    buildPatternHints,
    annotateTranscript,
    analyzeSentiment,
    detectSpam,
    isQuestion,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanPatterns = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
