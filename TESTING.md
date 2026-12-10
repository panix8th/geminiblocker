# Manual test checklist

Run this in a real Firefox (latest stable) against live Google. The automated tests in
`tests/` cover the engine on synthetic pages; only this checklist proves the rules match
Google’s *current* markup. Tick each box; note the Google domain and language you used.

**Setup:** a fresh Firefox profile (`about:profiles` → Create a New Profile) so other
add-ons don’t interfere. Keep the Browser Console (Ctrl+Shift+J) open the whole time. It
must show **no errors** from No Gemini. In debug mode, `[No Gemini] match:` info lines are
expected.

Useful queries that usually trigger an AI Overview:

- EN: `how does photosynthesis work`, `best way to clean cast iron`
- DE: `wie funktioniert photosynthese`, `gusseisenpfanne reinigen`
- FR: `comment fonctionne la photosynthèse`, `nettoyer une poêle en fonte`
- IT: `come funziona la fotosintesi`, `come pulire una padella in ghisa`

Domains / languages: `www.google.com/?hl=en`, `www.google.de/?hl=de`,
`www.google.fr/?hl=fr`, `www.google.it/?hl=it`, and `www.google.ch` with each `hl`.

## 1. Fresh install changes nothing

- [ ] Load the add-on (`about:debugging` → This Firefox → Load Temporary Add-on →
      `extension/manifest.json`). **No permission prompt** appears at install.
- [ ] The toolbar icon is **grey**; its tooltip says “everything off”.
- [ ] The popup shows all 15 toggles **off**, Pause off, Debug mode off, “Everything off”.
- [ ] Open google.com and a results page. Inspector: search for `data-nogemini` → **no
      matches**; no `<style data-nogemini-own>` in `<head>`; the page looks exactly as without
      the add-on.
- [ ] `about:debugging` → No Gemini → Inspect → Console:
      `await browser.scripting.getRegisteredContentScripts()` → `[]` and
      `await browser.declarativeNetRequest.getDynamicRules()` → `[]`.

## 2. Permissions

- [ ] Switch any toggle on → Firefox asks **once** for access to Google sites → Allow.
      Icon turns **colored**.
- [ ] Switching on #14 asks for `gemini.google.com` only.
- [ ] Deny the prompt (new profile): the toggle stays on and the popup shows
      **Grant access to Google**. Clicking it prompts again; after allowing, the banner disappears.
- [ ] Revoke access in `about:addons` → No Gemini → Permissions: the banner reappears and
      Google is untouched.

## 3. Every toggle individually: on, then off, live (no reload)

For each row: open the page, switch the toggle **on** in the popup → the element disappears
without reloading. Switch it **off** → it comes back immediately. Also reload once with it on:
the element must not flash. Check that everything listed under “must stay” still works.

| # | Page | On: gone | Must stay |
|---|------|----------|-----------|
| 1 | Homepage | Chips under the search bar (“Create image”, “Analyze files”, “Brainstorm”…) and the empty row | Search box, logo, Google’s buttons, language links |
| 2 | Homepage | — (a plain **Google Search** button appears under the search bar if Google shows none; it submits the typed query; label is localized, e.g. “Google Suche”) | No duplicate button when Google shows its own |
| 3 | Homepage (logged in, where the sidebar exists) | Left AI sidebar (history, New chat, thread search, Notebook, settings) and the gray handle | Page content centered over the full width; search box |
| 4 | Homepage and results | AI Mode button inside/next to the search box | Search box, mic/camera/clear buttons |
| 5 | Homepage and results | “Meet AI Mode” / “Try Gemini” banners, tooltips, popups | Page stays scrollable and clickable |
| 6 | Results (queries above) | Whole AI Overview: loading state, collapsed, “Show more”, expanded, “Ask a follow-up”, “Dive deeper in AI Mode”; **no empty gap** above the first result | All organic results, People also ask, Top stories, knowledge panel |
| 7 | Results | “AI Mode” tab, also under “More” | All, Images, Videos, News, Shopping, Maps, More, Tools |
| 8 | Results / AI Mode pages where it exists | AI Mode sidebar (history, new chat, settings icon) | Results layout unchanged |
| 9 | Results with “People also ask” | AI answers inside expanded questions (the question stays); AI-organized section headers; AI badges/summaries | Normal PAA answers (featured snippets with source link), organic results in AI-organized sections |
| 10 | Homepage and results: type in the search box | “Ask AI Mode” rows, sparkle rows, AI Mode pill in the dropdown | Normal suggestions; typing **“ai mode”** still shows normal completions like “ai mode google” |
| 11 | Homepage and results | Labs flask icon, Search Labs promos | Apps grid, account button |
| 12 | Open `https://www.google.com/search?q=cast+iron&udm=50`, click the AI Mode tab (with #7 off), and the homepage AI Mode button (with #4 off) | You land on normal results for the same query (`udm=50` removed) | Back button works; no redirect loop |
| 13 | Results → 9-dot apps grid | Gemini icon | All other apps |
| 14 | Open `https://gemini.google.com/` (typed and via a link) | Local “gemini.google.com is blocked” page; “Go back” / “Open No Gemini settings” work | Other Google products |
| 15 | Search from the homepage, the address bar and the results search box | URL gets `udm=14` (the “Web” view, no AI Overview) | Images, News, Videos, Shopping, Books tabs keep their own view (`udm=2`, `tbm=nws`, …); pagination keeps working |

## 4. Pause, Turn all on, Turn all off

- [ ] Some toggles on → **Pause** → everything on Google reappears without reload, icon grey,
      redirects stop. The toggles keep their state in the popup.
- [ ] Un-pause → the same elements disappear again; icon colored.
- [ ] **Turn all on** → one permission prompt (Google + gemini.google.com) → all 15 on.
      **Undo** → exactly the previous toggles are back.
- [ ] **Turn all off** → everything back on Google, icon grey, no registered scripts or rules
      (see 1.). **Undo** → previous toggles back.
- [ ] Close and reopen the popup and restart Firefox: toggles and pause state persist.

## 5. Must not break (with all toggles on except #15, then with #15 too)

- [ ] Normal results, pagination (page 2, 3), “Did you mean”, Tools / time filter.
- [ ] Images, News, Videos, Shopping, Maps tab, Books under More.
- [ ] Knowledge panel (right column) — except with #15, which removes it by design.
- [ ] Normal “People also ask”: questions expand and show their (non-AI) answers.
- [ ] The search box: typing, suggestions, Enter, voice/lens buttons.
- [ ] No layout jumps while the page loads (the AI Overview never flashes).

## 6. Homepage logged in and logged out

- [ ] Logged out: #1–#5, #10, #11 behave as above. #2 adds nothing if Google shows its own button.
- [ ] Logged in (chips/sidebar variant): #1, #2, #3 behave as above.

## 7. Languages

- [ ] Repeat the AI Overview, AI Mode tab, autocomplete and promo checks on google.com (EN),
      google.de (DE), google.fr (FR), google.it (IT). Note any label that is not hidden and
      add it to `STRINGS` in `rules.js`.

## 8. Debug mode, picker, custom rules, backup

- [ ] Debug mode on: matches are **outlined in red** with labels like `#6 aiOverview`, nothing
      is hidden, the console logs `[No Gemini] match:`. Debug off: hidden again.
- [ ] The popup counter shows “Hidden on this tab: N” and per-toggle counts; it updates after
      changes.
- [ ] **Pick element to hide** on a results page → hover highlights → click selects (the click
      doesn’t follow links) → ↑/↓ widen/narrow → Enter saves → the element disappears. Esc cancels.
- [ ] The new rule is listed with its own toggle (off → element back) and a delete button.
- [ ] Options page: edit a rule’s selector; an invalid selector shows an error.
- [ ] Export settings → JSON file. Turn all off, delete rules → Import the file → everything
      restored. Importing a random JSON file shows “Import failed”.

## 9. Lightweight

- [ ] DevTools Performance: with the page idle, the extension uses no CPU (no timers, no polling).
- [ ] Typing in the search box stays smooth with #10 on.
