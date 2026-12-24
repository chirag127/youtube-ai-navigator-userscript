> Maintained in [chirag127/youtube-ai-navigator-userscript](https://github.com/chirag127/youtube-ai-navigator-userscript). [Install](https://raw.githubusercontent.com/chirag127/youtube-ai-navigator-userscript/main/youtube-ai-navigator.user.js) · [Catalog](https://userscripts.oriz.in/)

# YouTube AI Navigator (Userscript)

A browser userscript for YouTube (`www.youtube.com` and `m.youtube.com`). It ports the features of the YouTube AI Navigator browser extension to a single `.user.js` file using standard `GM_*` APIs and Basecoat UI inside an isolated Shadow DOM.

## Features

- **No unsolicited UI**: Nothing is injected onto YouTube pages until you open the full-page view from your userscript manager menu or press `Alt+Shift+Y` (configurable). Pressing `Escape` or **Close** restores the page, scroll position and focus.
- **Bring your own key or keyless AI**:
  - Google Gemini (BYOK, key sent via `x-goog-api-key` header, plus model discovery).
  - Shared `yt-core-lib` AI settings when `Ytk` is available.
  - Pollinations (`https://text.pollinations.ai/openai`, keyless default fallback).
  - Local `g4f` server (`http://localhost:1337/v1`) and custom OpenAI-compatible endpoints, tried in top-to-bottom fallback order.
- **Grounded video analysis**: Timestamped Summary, Key Insights, FAQ, Additional Resources and Actionable Takeaways with clickable `[MM:SS]` seek buttons.
- **Smart segments & SponsorBlock**: Privacy-preserving 4-char SHA-256 hash-prefix SponsorBlock lookup merged with AI segment classification (13 categories, regex rule hints, gap filling), colored player progress-bar markers, title category pill, and opt-in per-category skip or speed-up.
- **Interactive transcript**: Reads YouTube caption tracks, falls back to YouTube's transcript panel, Genius lyrics (music videos), or opt-in Gemini audio transcription (<= 15 MB). Also supports importing VTT, SRT or JSON captions, live search, copy and `.txt` download.
- **Chat with video**: Multi-turn questions grounded in the transcript and SponsorBlock segments, saved per video.
- **Comment analysis**: Reads comments via YouTube's watch-page `next` endpoint or DOM, pre-labels sentiment/spam/questions, and generates a structured Markdown breakdown.
- **Reference context**: Optional DeArrow community titles (hash-prefix read), Genius lyrics, Wikidata, Datamuse, MusicBrainz, OpenLibrary, Open-Meteo, Semantic Scholar, and keyed TMDB, IGDB, NewsData and Google Fact Check.
- **History, cache & settings**: Per-video TTL/LRU cache, searchable analysis history with JSON export/import, opt-in Auto-Liker, and full settings UI with secret-free config backup.

Cache reads require an indexed entry. Writes reserve cleanup tracking before saving data and report storage failures; an interrupted write can leave a partial cache, but **Clear cache** can be retried to remove all tracked entries. Unindexed leftovers from earlier versions are ignored, including after clearing or writing that video again.

## Install

1. Install a userscript manager such as [ScriptCat](https://docs.scriptcat.org/), Violentmonkey or Tampermonkey.
2. Open the [install link](https://raw.githubusercontent.com/chirag127/youtube-ai-navigator-userscript/main/youtube-ai-navigator.user.js) and approve the installation.
3. Open any YouTube video and choose **Open YouTube AI Navigator** from the manager menu or press `Alt+Shift+Y`.
4. Approve AI sharing consent and optionally save your Gemini or OpenAI-compatible API key in **Settings**.

## Privacy

- Nothing is sent to an AI provider until you check the sharing consent box and start an AI action.
- API keys are kept only in userscript manager storage (`GM_getValue` / `GM_setValue`), never in YouTube `localStorage` and never in exported settings JSON.
- SponsorBlock and DeArrow lookups use 4-character SHA-256 video ID prefixes by default.
- Automatic segment skipping, Auto-Liker and Gemini audio transcription are all off by default.

## Development

Requires Node.js 20 or later.

```sh
npm ci
npm run build   # generates youtube-ai-navigator.user.js from src/*.js
npm run lint    # syntax checks, rebuilds, verifies metadata and Trusted Types safety
npm test        # runs Node unit, integration, UI and artifact tests
```

## Layout

- `src/config.js`: defaults, GM storage adapter, endpoint validation, shortcut matcher.
- `src/http.js`: `GM_xmlhttpRequest` / `fetch` transport, rate limiter, retries, SHA-256 prefix.
- `src/patterns.js`: segment regex patterns, rule-engine annotator, comment sentiment/spam helpers.
- `src/segments.js`: SponsorBlock taxonomy, JSON parser, gap fill, merge and `AutoSkipController`.
- `src/prompts.js`: grounded prompts, section/timestamp parsers, Trusted-Types-safe Markdown tokenizer.
- `src/youtube.js`: watch/shorts/live ID, metadata, captions, transcript panel, comments, audio stream.
- `src/providers.js`: ordered provider router (Gemini, OpenAI-compatible, `g4f`, `yt-core`).
- `src/external.js`: SponsorBlock, DeArrow, Genius lyrics and category-based reference APIs.
- `src/storage.js`: TTL/LRU per-video cache and searchable history with JSON export/import.
- `src/captions.js`: VTT, SRT and JSON caption import and `.txt` formatting.
- `src/analyzer.js`: end-to-end analysis, comment analysis and chat pipeline.
- `src/page.js`: YouTube player adapter, timeline markers, title category pill, toast and opt-in Auto-Liker.
- `src/kit.js`: Basecoat CSS adapter for Shadow DOM (rem-to-px, `@property` hoisting, `.dark` scoping).
- `src/settings-ui.js` & `src/ui.js`: full-page Basecoat Shadow DOM interface and menu/shortcut lifecycle.
- `build.cjs`, `scripts/check.cjs`, `scripts/verify-build.cjs`: build and verification tooling.
- `tests/*.test.cjs`: Node test suites.

More notes: [okf/index.md](okf/index.md). License: [MIT](LICENSE).
