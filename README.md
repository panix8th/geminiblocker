# No Gemini

A Firefox extension (Manifest V3) that removes Gemini and Google's AI features from
Google Search, **one toggle at a time**. Every feature is **off by default**: right
after installing, the extension changes nothing on Google and asks for nothing until
you switch something on yourself.

- Plain JavaScript, HTML and CSS. No build step, no frameworks, no libraries, no remote code.
- No network requests, no analytics, no tracking (`data_collection_permissions: none`).
- Works on all Google Search country domains (google.com, .ch, .de, .fr, .it, .at, .co.uk, … 193 in total).
- Never touches Gmail, Drive, Docs, YouTube or Maps.
- Every rule, selector and string lives in **one file: [`extension/rules.js`](extension/rules.js)**.

## Features (each one is its own toggle, all off by default)

| # | Toggle | What it does |
|---|--------|--------------|
| **Homepage** |||
| 1 | Gemini shortcut chips | Hides “Create image”, “Analyze files”, “Brainstorm” and similar chips under the search bar. |
| 2 | “Google Search” button | Shows a plain Google Search button under the search bar (only when Google shows none). It submits the normal search form. |
| 3 | AI chat sidebar | Hides the left sidebar (AI Mode chat history, New chat, thread search, Gemini Notebook, settings) and the gray handle that opens it; the page gets the full width back. |
| 4 | AI Mode button in the search box | Hides the AI Mode button inside or next to the search box (homepage and results). |
| 5 | Gemini / AI Mode promos | Hides banners, tooltips and popups such as “Meet AI Mode” or “Try Gemini” (modal ones are closed so the page stays usable). |
| **Results** |||
| 6 | AI Overview | Hides the AI Overview in every state (loading, collapsed, expanded, “Show more”), including “Ask a follow-up” and “Dive deeper in AI Mode”. The whole block goes, no empty gap. |
| 7 | AI Mode tab | Hides the AI Mode tab in the tab bar, also under “More”. |
| 8 | AI Mode sidebar on results | Hides the AI Mode sidebar (history, new chat, settings) on results pages. |
| 9 | AI inside other modules | Hides AI answers inside “People also ask”, AI-organized section headers and AI badges/summaries; the normal modules stay. |
| 10 | AI suggestions in autocomplete | Hides “Ask AI Mode”/sparkle rows and the AI Mode pill in the suggestion dropdown; normal suggestions stay. |
| 11 | Search Labs | Hides the Labs flask icon and Search Labs promos. |
| **Other** |||
| 12 | Redirect AI Mode | `…/search?…udm=50…` (AI Mode) opens as the normal results page for the same query. |
| 13 | Gemini in the apps launcher | Hides the Gemini icon in the 9-dot apps grid (the `ogs.google.com` iframe of Google Search pages). |
| 14 | Block gemini.google.com | Redirects gemini.google.com to a small local “blocked” page. |
| 15 | Web only mode (udm=14) | Adds Google’s text-only “Web” filter (`udm=14`) to searches, which disables AI Overviews server-side. **Also removes knowledge panels, image packs and other rich results, and “All” opens as “Web”.** Searches that already choose a vertical (`udm=…` or `tbm=…`: Images, News, Videos, Shopping, Books, …) are never changed. |

Plus:

- **Pause**: switches the whole extension off without forgetting your toggles.
- **Turn all on / Turn all off**, with **Undo** to get back the toggles you had before.
- **Counter**: how many elements are hidden on the current tab (and per toggle).
- **Pick element to hide**: an element picker like uBlock Origin’s. Hover to highlight, click to select, then ↑/↓ to widen or narrow the selection, Enter to save, Esc to cancel. Each saved rule appears in the list with its own on/off toggle and a delete button. Use it for new AI features Google ships before `rules.js` catches up.
- **Debug mode** (off by default): instead of hiding, every match is outlined in red with a label showing which feature matched (for example `#6 aiOverview`).
- **Options page**: the same controls, editable custom-rule selectors, and settings **export/import** as a JSON file.
- Toolbar icon: **grey** while nothing is active or the extension is paused, **colored** while at least one toggle is active.
- Settings are stored in `browser.storage.sync`; the popup and options follow the system light/dark theme.

## File tree

```
README.md                    this file
TESTING.md                   manual test checklist
extension/                   ← the extension (load or sign this folder)
  manifest.json              MV3 manifest (gecko id, strict_min_version 140.0, no install-time permissions)
  rules.js                   ALL Google-specific rules: features, strings (EN/DE/FR/IT), domains, selectors, redirect rules
  background/background.js   registers content scripts / redirect rules for enabled features, icon state, live injection
  shared/settings.js         settings in storage.sync, import/export validation, permission sets
  content/content.js         detection engine (marking, climbing, text matching, debounced MutationObserver)
  content/content.css        hides [data-nogemini], debug outlines, our "Google Search" button
  content/picker.js          element picker (injected on demand)
  content/flags/*.js         one tiny flag file per feature (+ _debug.js), registered only while that feature is on
  popup/popup.html, popup.js toolbar popup
  options/options.html, .js  options page
  ui/ui.js, ui/ui.css        controls shared by popup and options
  blocked/blocked.*          local page shown instead of gemini.google.com
  icons/icon-on.svg, icon-off.svg
tests/                       optional automated tests (not part of the extension, see tests/README.md)
```

## Install

### Temporary (for trying it out)

1. Open `about:debugging` in Firefox.
2. Click **This Firefox** → **Load Temporary Add-on…**
3. Select `extension/manifest.json`.

The add-on is removed when Firefox restarts. After editing files, click **Reload** next to
the add-on on the same page, then reload the Google tab.

### Permanent (signed, self-distributed)

Release Firefox only installs signed add-ons. You can sign this extension for yourself as an
**unlisted** add-on on addons.mozilla.org (AMO). It is then not published in the store, and
you get a signed `.xpi` back.

1. Create a free account on [addons.mozilla.org](https://addons.mozilla.org/) and open the
   **Developer Hub**.
2. Optional: change the add-on ID `no-gemini@geminiblocker` in `extension/manifest.json`
   (`browser_specific_settings.gecko.id`) to something of your own. The ID can’t change after
   the first upload.
3. Either:
   - **Web upload:** zip the *contents* of `extension/` (so `manifest.json` is at the root of
     the zip) and upload it via **Submit a New Add-on** → **On your own**; or
   - **Command line:** create API credentials under **Tools → Manage API Keys**, then run
     ```bash
     npx web-ext sign --source-dir extension --channel unlisted --api-key "$AMO_JWT_ISSUER" --api-secret "$AMO_JWT_SECRET"
     ```
4. Download the signed `.xpi` and install it: drag it into a Firefox window, or open
   `about:addons` → gear icon → **Install Add-on From File…**
5. For every later update, raise `"version"` in `manifest.json` and sign again.

**Alternative without signing:** Firefox Developer Edition, Nightly (and ESR) allow unsigned
add-ons. Open `about:config`, set `xpinstall.signatures.required` to `false`, zip the contents
of `extension/` as above, rename the zip to `no-gemini.xpi` and install it from file. (Release
and Beta builds ignore this pref.)

### First use

Nothing happens until you switch something on. The first time you switch a toggle on, Firefox
asks once for access to the Google Search domains (and the apps launcher, `ogs.google.com`).
Toggle 14 additionally asks for `gemini.google.com`. If access is denied or revoked later
(`about:addons` → No Gemini → Permissions), the popup shows a **Grant access to Google**
button. Your toggles are kept in the meantime.

## How it works

- **Nothing is registered by default.** The manifest has no `content_scripts` and no
  `host_permissions`. Host access is optional and requested on your first click.
- **Dynamic registration.** The background script registers the content script and
  `content.css` with `browser.scripting.registerContentScripts` (`runAt: document_start`) only
  while a feature that needs them is on, and re-registers whenever settings change. The
  registration lists one tiny flag file per enabled feature
  (`content/flags/<feature>.js`). That way the engine knows synchronously, before the first
  paint, which features to run (no flash of AI content). Disabled features are never even
  checked.
- **Hiding without removing.** A match gets `data-nogemini="<feature id>"` and
  `content.css` hides it with `display: none !important`. Google’s scripts never see nodes
  disappear. Switching a toggle off removes the attribute and the element is back at once.
  Very stable selectors (e.g. AI Mode tab links) are additionally hidden by an injected
  `<style>` that only contains rules for enabled features.
- **Layered detection (see `rules.js`).**
  1. Stable signals first: URL parameters (`udm=50`), link targets (`gemini.google.com`,
     `labs.google.com`), `aria-label`, `role`, `data-*` attributes, sparkle icons.
  2. Visible text in English, German, French and Italian, from one dictionary
     (`STRINGS` in `rules.js`). Matching ignores case, extra spaces, zero-width characters and
     curly vs. straight apostrophes.
  3. From a small match (a heading or label) the engine climbs to the container, stopping
     before a parent that would also contain a normal organic result (an `h3` in a link to an
     external site), the search box, the results column or another module. It never hides
     page wrappers or the main columns.
  4. One `MutationObserver` per page, debounced with `requestAnimationFrame`. It catches
     AI Overviews that stream in after the page, same-page navigation and the autocomplete
     dropdown. `requestAnimationFrame` callbacks run right before the next paint, so streamed
     content is hidden before it is drawn. No `setInterval`, no polling.
- **Redirects** (features 12, 14, 15) are `declarativeNetRequest` dynamic rules, installed only
  while their toggle is on:
  - `udm=50` is removed (12);
  - `gemini.google.com` → `blocked/blocked.html` (14);
  - `udm=14` is added unless the URL already has `udm` or `tbm` (15).

  Same-page navigations, which network rules can’t see, are handled by the content script.
- **Zero effect when off.** With every toggle off or paused, no content script is registered
  and no redirect rule exists. Scripts still running in open tabs disconnect and remove
  everything they added.

## Updating `rules.js` when Google changes its markup

`extension/rules.js` is organised in sections:

1. `FEATURES`: toggles, texts and the pages each one runs on.
2. `STRINGS`: every visible text, per language. **Most fixes are a new string here**
   (e.g. a new wording of “Dive deeper in AI Mode” or a new chip label).
3. `GOOGLE_TLDS`: the domain list. Keep it in sync with `optional_host_permissions` in
   `manifest.json` (a test checks this).
4. `SEL`: shared selectors (links, roles, results area, tab bar, …).
5. `LAYOUT`: the guards for climbing from a match to its container (`neverHide`,
   `landmarks`, `otherModules`).
6. `DETECT`: one entry per feature. `css` holds instant CSS selectors; `run(h)` finds anchors
   and calls `h.hide(anchor, resolveContainer)`. The helper API `h` is documented at the top of
   that section.
7. `REDIRECTS`: the `declarativeNetRequest` rules.

Prefer stable signals (link targets, `aria-label`, `role`, `data-*` attributes, visible text)
over Google’s generated class names such as `M8OgIe`. Class names change often; if you add
one, treat it as a hint only.

After editing: `about:debugging` → This Firefox → No Gemini → **Reload**, then reload the
Google tab. For a signed copy, raise the version and sign again.

### Finding new AI elements with debug mode

1. Open the popup and switch **Debug mode** on (with the relevant toggles on).
2. Reload Google. Everything the extension would hide is now outlined in red, with a label
   like `#6 aiOverview`. The Browser Console (Ctrl+Shift+J) also logs every match as
   `[No Gemini] match: …`. Element markers can be inspected as `data-nogemini-debug`.
3. Something AI-related **without** a red outline is a miss. Right-click it → **Inspect** and
   look for a stable signal: a link with `udm=50` or `gemini.google.com`, an `aria-label`, a
   `role`, a `data-*` attribute or its visible label. Add it to `STRINGS` or to the feature’s
   `DETECT` entry.
4. Something outlined that should stay is a false positive. Check which feature’s label it
   carries and tighten that entry, e.g. by adding a boundary to `LAYOUT`.
5. Quick fix without editing code: **Pick element to hide** in the popup saves a custom CSS
   rule (editable on the options page).

## Assumptions about Google’s DOM (and what happens if they are wrong)

No saved Google HTML was available while building this, so the rules rely on the signals
below. Each has a fallback, and debug mode plus the element picker are the escape hatch.

- **Organic results** have an `h3` title inside (or around) a link to an external site or
  Google’s `/url?q=` wrapper. *If not:* climbing still stops at the long-standing IDs (`#rso`,
  `#search`, `#center_col`, `#rhs`, `#topstuff`), at the search box and at `role=main`.
- **The main search box** is the first `textarea`/`input[name="q"]` on the page, in a
  `form[action="/search"]`. An AI follow-up box elsewhere is never mistaken for it.
- **The AI Overview shows a short, standalone label** (“AI Overview”, “Übersicht mit KI”,
  “Aperçu IA”, “Panoramica AI”) in all states. *If not:* the disclaimer (“AI responses may
  include mistakes”…), the follow-up box and the “Dive deeper” `udm=50` link are separate
  anchors. A loading skeleton without any label can show for a moment.
- **AI Mode entry points** link to `udm=50` or are labelled “AI Mode”, “KI-Modus”, “Mode IA”
  or “Modalità AI”.
- **The tab bar** is a `role=navigation` element that also links to other verticals
  (`udm=2`, `tbm=isch`…), and “More” is a `g-menu`/`role=menu`. This keeps AI Mode links in
  other navigation (e.g. the AI sidebar) out of feature 7.
- **“People also ask” items** are `.related-question-pair`/`[data-q]`, or an
  `[aria-expanded]` question under a “People also ask” heading.
- **Autocomplete rows** live in a `role=listbox` attached to the search box. A row that only
  completes what you typed (e.g. you typed “ai mode”) is never hidden.
- **Least certain** (newest UI, markup unknown): the homepage chips, the left AI sidebar
  and its handle, and promos. They are matched on links to gemini.google.com/`udm=50`, label
  dictionaries, `nav`/`aside` and aria-labels like “Open sidebar”.
- **Apps launcher:** an `ogs.google.com` iframe with `li > a[href*="gemini.google.com"]` per
  app. It only runs when the iframe belongs to a Google Search page (its `origin=` parameter
  or referrer), so the launcher in Gmail, Drive or YouTube is left alone.
- **Timing:** Google inserts streamed AI content from network callbacks, not inside its own
  `requestAnimationFrame` callbacks, so the debounced pass runs before the next paint.
- **CSP:** Google doesn’t restrict `style-src`. If it ever did, only the extra instant
  `<style>` would be blocked; the registered `content.css` still hides everything marked.
- **Parameters:** `udm=14` is “Web” and `udm=50` is AI Mode, and Google does not redirect
  plain searches back to AI Mode (with #12 on, Firefox would stop such a loop with “page
  isn’t redirecting properly”).

## Permissions

| Permission | Why |
|------------|-----|
| `storage` | Your settings (`storage.sync`) and the undo snapshot. |
| `scripting` | Registering the content script only for enabled features, live injection, the picker, the counter. |
| `activeTab` | The popup can read the counter and start the picker on the current tab. |
| `declarativeNetRequestWithHostAccess` | Redirect rules (12, 14, 15). No install warning: it only works on hosts you granted. |
| Optional host access: `www.google.<tld>` ×193, `ogs.google.com` | Requested on your first toggle. |
| Optional host access: `gemini.google.com` | Requested only when you switch on #14. |

Minimum Firefox version: 140 (current ESR); latest stable is the target.

## Development

- Lint like AMO does: `npx web-ext lint --source-dir extension` (0 errors, 0 warnings).
- Automated tests (optional, need Node 20+ and Playwright): see [tests/README.md](tests/README.md).
- Manual checklist for a real Firefox on live Google: [TESTING.md](TESTING.md).
