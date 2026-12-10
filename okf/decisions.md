---
type: Reference
description: Design decisions made when porting youtube-ai-navigator-bs-ext to a standalone userscript.
tags: [decisions, port, privacy, ui]
generated: { by: claude-code, at: 2026-12-11 }
---

# Decisions

- **No unsolicited on-page widget**: The extension auto-injected a sidebar widget on every `/watch` page. The userscript follows the collection UI rule: no floating launcher or auto-opened panel. Users open the full-page Basecoat dialog from the manager menu or `Alt+Shift+Y`, and closing restores scroll, focus and page overflow.
- **No `chrome.cookies` or page-fetch monkey-patching**: The extension declared `cookies` (unused) and patched `window.fetch` in the main world to intercept YouTube traffic. The userscript reads YouTube's own `ytInitialPlayerResponse` / `ytInitialData` / `ytcfg` and calls YouTube's own `timedtext` and `/youtubei/v1/next` endpoints with `credentials: 'include'`, plus DOM fallbacks and VTT/SRT/JSON caption import.
- **Multi-provider AI with keyless fallback**: Ported Gemini BYOK (key moved from query string to `x-goog-api-key` header) and added ordered fallback to shared `yt-core-lib` settings, keyless Pollinations (`https://text.pollinations.ai/openai`), local `g4f` (`http://localhost:1337/v1`) and custom OpenAI-compatible endpoints.
- **Opt-in sensitive actions**: AI sharing consent, automatic segment skipping, Gemini audio speech-to-text, and Auto-Liker all default to off.
- **No `@require` hard dependency on `yt-core-lib`**: The script runs standalone without external code execution beyond the `@resource` Basecoat stylesheet, while automatically supporting `Ytk.settings()` if the user enables the `yt-core` provider.
- **Basecoat UI**: Adopted Basecoat (`basecoat-css@1.3.0`) default light and dark themes per workspace UI policy, replacing the extension's custom Liquid Glass CSS.
