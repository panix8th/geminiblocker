# Automated tests (optional)

These are development tests and not part of the extension (which has no build step and no
dependencies). They use Node’s built-in test runner and, for the browser tests, Playwright
with Chromium.

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

```bash
node --test tests/*.test.js
```

| File | What it checks |
|------|----------------|
| `background.test.js` | The real `background.js` against an in-memory `browser` stub: nothing registered on a fresh install; per-feature registration at `document_start` with flag files; ogs all-frames script; redirect rules only while their toggle is on; pause; turn all on/off + undo; debug flag; live injection only into Google Search tabs; import/export validation; permission sets. |
| `rules.test.js` | Redirect rules with a small declarativeNetRequest simulator (udm=50 removal, udm=14 without touching `udm`/`tbm` verticals, no loops, gemini block), domain list vs. `manifest.json`, page types (no Maps/Gmail/Docs/YouTube), dictionary coverage. |
| `content.test.js` | The real content engine in Chromium on synthetic Google-like pages: zero DOM change when everything is off, every hiding toggle, streamed AI Overview hidden in the same frame it arrives, live on/off, pause, debug mode, custom rules, the element picker, same-page redirect fallbacks, re-injection. |
| `ui.test.js` | Popup and options page with a stubbed `browser` API: toggles, permission request inside the user gesture, banner, bulk actions + undo, pause, debug, custom rules, export/import, blocked page. `NG_SCREENSHOTS=<dir>` also saves screenshots. |

**Limits:** the pages in `tests/lib/fixtures.js` encode the assumptions about Google’s DOM
listed in the main README. They prove the engine’s logic, not that Google’s live markup
still matches. For that, use the manual checklist in [../TESTING.md](../TESTING.md). The
browser tests run in Chromium because no Firefox is needed for that logic. The
Firefox-specific parts (manifest, APIs) are checked with `npx web-ext lint --source-dir extension`.
