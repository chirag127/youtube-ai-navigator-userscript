---
type: Reference
description: Build, lint and test commands with verified output.
tags: [commands, testing, build]
generated: { by: claude-code, at: 2026-12-11 }
stale_after: 2027-03-11
---

# Commands

| Command | Purpose |
| --- | --- |
| `npm ci` | Install dev dependency (`jsdom`). |
| `npm run build` | Build `youtube-ai-navigator.user.js` from `src/*.js`. |
| `npm run check` | Syntax-check every `.js`/`.cjs` source, script and test file with `node --check`. |
| `npm run lint` | Run `check`, `build` and `verify-build` (metadata completeness, up-to-date artifact, zero `innerHTML`). |
| `npm test` | Run all `tests/*.test.cjs` suites with `node --test`. |

## Measured healthy output (2026-12-11)

- `npm run lint`: `OK: 23 files pass node --check` and `OK: build is current, metadata complete, no innerHTML`.
- `npm test`: `tests 38`, `pass 38`, `fail 0`.
