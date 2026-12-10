---
type: Architecture
description: Module layout, build concatenation and runtime boundaries of youtube-ai-navigator-userscript.
tags: [architecture, userscript, youtube, basecoat]
generated: { by: claude-code, at: 2026-12-11 }
---

# Architecture

- Plain JavaScript IIFE modules under `src/` load both in Node (CommonJS for `node:test`) and in the built userscript (attached to a private `YAN_ROOT` object inside one outer IIFE so no globals leak onto `window`).
- `build.cjs` concatenates 15 modules in dependency order behind the `==UserScript==` header into `youtube-ai-navigator.user.js`.
- UI runs inside an open Shadow DOM (`#yan-userscript-host`) styled with Basecoat (`@resource basecoat`, pinned to `basecoat-css@1.3.0`). `src/kit.js` adapts Basecoat for YouTube's `html { font-size: 10px }` and Shadow DOM (`rem` -> `px`, `@property` -> `@layer properties`, `:root` -> `:root,:host`, `html.dark` -> `.dark`).
- Every DOM node is built with `document.createElement` and `textContent`; no `innerHTML` is used anywhere (YouTube enforces Trusted Types).
- Cross-origin requests use `GM_xmlhttpRequest` (`src/http.js`); same-origin YouTube requests (`timedtext`, `/youtubei/v1/next`) use `fetch(..., { credentials: 'include' })`.
- Persistence uses `GM_getValue` / `GM_setValue` / `GM_deleteValue` with separate keys for config (`yan_config_v1`), secrets (`yan_provider_keys_v1`), consent (`yan_ai_consent_v1`), history (`yan_history_v1`) and TTL/LRU video cache (`yan_cache_v1_*`).
