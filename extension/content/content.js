/*
 * No Gemini — content/content.js
 * =====================================================================
 * The detection engine. The background script registers it (at
 * document_start) only while at least one feature is switched on, and only
 * on Google Search pages (plus the apps-launcher iframe for feature #13).
 *
 * Principles
 *   - Never remove Google's nodes. Matches get data-nogemini="<feature ids>"
 *     and content.css hides them with display:none !important. Switching a
 *     feature off removes the attribute again, so the element comes back
 *     instantly and Google's own scripts never see missing nodes.
 *   - All Google knowledge (selectors, strings, climb rules) lives in
 *     rules.js. This file only implements the generic helpers.
 *   - One MutationObserver per page, debounced with requestAnimationFrame.
 *     rAF callbacks run right before the next paint, so content that streams
 *     in (AI Overviews arrive after the page) is hidden before it is drawn.
 *   - Each pass only runs the checks of features that are switched on and
 *     only looks at the parts of the page that changed.
 *   - With everything off (or paused) the engine disconnects completely:
 *     no observer, no <style>, no attributes.
 */
(function () {
  "use strict";

  // Injected twice (registered at load + injected live by the popup/background)?
  // The first copy stays in charge and just re-reads the settings.
  if (globalThis.__nogemini) {
    globalThis.__nogemini.refresh();
    return;
  }

  const R = globalThis.NG_RULES;
  const S = globalThis.NGSettings;
  if (!R || !S) return;

  /* ---- attribute names (also used in content.css) ------------------------- */
  const ATTR = "data-nogemini"; // hidden by content.css
  const ATTR_DEBUG = "data-nogemini-debug"; // debug mode: outlined instead of hidden
  const ATTR_LABEL = "data-nogemini-label"; // debug label text
  const ATTR_FIX = "data-nogemini-fix"; // layout fixes (full width after hiding a sidebar)
  const ATTR_OWN = "data-nogemini-own"; // elements we created ourselves
  const MARKED = "[" + ATTR + "], [" + ATTR_DEBUG + "]";
  const MAX_PENDING = 400; // more changed roots than this in one frame → one full pass
  const TEXT_NODE_MAX = 400; // longer text nodes can't be labels

  /* =========================================================================
   * Text normalisation and the compiled dictionary
   * ======================================================================= */
  function norm(s) {
    return String(s == null ? "" : s)
      .normalize("NFKC") // also turns NBSP / narrow NBSP into normal spaces
      .replace(/[​-‍⁠﻿­]/g, "")
      .replace(/[‘’‛ʼ´`]/g, "'")
      .replace(/[‐-―−]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  const WORD_SPLIT = /[\s'"«»“”„()[\]{}:;,.!?¿¡\-–—/|·•…]+/u;
  const LETTER = /[\p{L}\p{N}]/u;
  const DICT = {}; // key -> [normalised labels]
  const WORDS = {}; // key -> Set(words) for a cheap pre-filter
  for (const [key, langs] of Object.entries(R.STRINGS)) {
    const labels = new Set();
    for (const list of Object.values(langs)) for (const s of list) if (norm(s)) labels.add(norm(s));
    DICT[key] = Array.from(labels);
    const words = new Set();
    for (const label of labels) for (const w of label.split(WORD_SPLIT)) if (w) words.add(w);
    WORDS[key] = words;
  }

  function onBoundary(text, start, len) {
    const before = start > 0 ? text[start - 1] : "";
    const after = start + len < text.length ? text[start + len] : "";
    return !(before && LETTER.test(before)) && !(after && LETTER.test(after));
  }

  /** Does a normalised text match one of the labels of a dictionary key? */
  function matchText(text, key, mode) {
    const labels = DICT[key];
    if (!labels || !text) return false;
    if (mode === "exact") {
      const t = text.replace(/[\s:.…!?·•|>›»\-–—]+$/u, "");
      return labels.includes(t);
    }
    if (mode === "prefix") {
      for (const l of labels) if (text.startsWith(l) && onBoundary(text, 0, l.length)) return true;
      return false;
    }
    for (const l of labels) {
      let i = text.indexOf(l);
      while (i !== -1) {
        if (onBoundary(text, i, l.length)) return true;
        i = text.indexOf(l, i + 1);
      }
    }
    return false;
  }

  /* =========================================================================
   * State
   * ======================================================================= */
  const state = {
    page: null, // "home" | "search" | "ogs" | null
    aiModePage: false, // /search?udm=50
    settings: null,
    active: new Set(), // feature ids active on this page
    custom: [], // enabled custom rules
    customKey: "[]",
    debug: false,
    enabledAny: false, // anything switched on at all (keeps the URL watcher alive)
  };
  const ctx = { feature: null, root: null }; // current detector + subtree
  const hits = new Map(); // featureId -> Map(anchor -> { resolve, opts })
  let marks = new Map(); // Element -> Set(tokens)
  const fixes = new Map(); // hidden container -> [[element, fixToken]]
  const inserted = new Map(); // featureId -> element we added (feature #2)
  const closedDialogs = new WeakSet();
  const pending = new Set(); // changed subtrees waiting for the next pass
  const cssCache = new Map();
  const warned = new Set();
  let pass = null; // per-pass caches
  let observer = null;
  let styleEl = null;
  let rafId = 0;
  let fullQueued = false;
  let navQueued = false;
  let lastHref = location.href;

  function warn(where, error) {
    if (!state.debug) return; // never pollute the console outside debug mode
    const key = where + ":" + (error && error.message);
    if (warned.has(key)) return;
    warned.add(key);
    console.warn("[No Gemini]", where, error);
  }

  /* =========================================================================
   * Per-pass caches
   * ======================================================================= */
  function newPass() {
    pass = { text: new WeakMap(), len: new WeakMap(), index: new Map(), input: undefined, form: undefined, aio: undefined, typed: undefined };
  }
  function cache() {
    if (!pass) newPass();
    return pass;
  }

  // Inline elements: text on both sides of them belongs to the same line.
  const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "em", "font", "i", "kbd", "label", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var"]);

  /** Is there a block (non-inline) element between text node a and the following text node b? */
  function blockBetween(a, b, root) {
    const above = new Set();
    for (let n = a.parentElement; n && n !== root; n = n.parentElement) above.add(n);
    let common = root;
    for (let n = b.parentElement; n && n !== root; n = n.parentElement) {
      if (above.has(n)) {
        common = n;
        break;
      }
      if (!INLINE.has(n.localName)) return true;
    }
    for (let n = a.parentElement; n && n !== common; n = n.parentElement) if (!INLINE.has(n.localName)) return true;
    return false;
  }

  /**
   * Normalised visible text of an element. Unlike textContent, text from
   * different blocks is separated by a space ("<h2>Meet AI Mode</h2><p>Ask…"
   * reads "meet ai mode ask…", not "meet ai modeask…").
   */
  function textOf(el) {
    const c = cache();
    let t = c.text.get(el);
    if (t !== undefined) return t;
    let out = "";
    let prev = null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const tag = node.parentElement ? node.parentElement.localName : "";
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") continue;
      if (prev && prev.parentElement !== node.parentElement && blockBetween(prev, node, el)) out += " ";
      out += node.data;
      prev = node;
    }
    t = norm(out);
    c.text.set(el, t);
    return t;
  }

  function textLength(el) {
    const c = cache();
    let n = c.len.get(el);
    if (n === undefined) {
      n = (el.textContent || "").replace(/\s+/g, " ").trim().length;
      c.len.set(el, n);
    }
    return n;
  }

  /** All short text nodes under a root, normalised once per pass. */
  function textIndex(root) {
    const c = cache();
    let index = c.index.get(root);
    if (index) return index;
    index = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const data = node.data;
      if (data.length > TEXT_NODE_MAX) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      const tag = parent.localName;
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template" || tag === "textarea" || tag === "title") continue;
      const t = norm(data);
      if (t) index.push({ el: parent, t });
    }
    c.index.set(root, index);
    return index;
  }

  /* =========================================================================
   * Generic DOM helpers used by rules.js (exposed as "h")
   * ======================================================================= */
  function all(selector, root) {
    const r = root || ctx.root || document.documentElement;
    const out = [];
    if (!r) return out;
    try {
      if (r.nodeType === 1 && r.matches(selector)) out.push(r);
      const list = r.querySelectorAll(selector);
      for (let i = 0; i < list.length; i++) out.push(list[i]);
    } catch (e) {
      warn("selector " + selector, e);
    }
    return out;
  }

  function near(selector) {
    const out = all(selector);
    const r = ctx.root;
    const up = r && r.nodeType === 1 && r.parentElement ? r.parentElement.closest(selector) : null;
    if (up && !out.includes(up)) out.push(up);
    return out;
  }

  function quick(t, words) {
    const parts = t.split(WORD_SPLIT);
    for (let i = 0; i < parts.length; i++) if (parts[i] && words.has(parts[i])) return true;
    return false;
  }

  function pickEl(el, o) {
    if (!o.pick) return el;
    let n = el;
    for (let i = 0; n && i < 7; i++, n = n.parentElement) {
      if (n.nodeType === 1 && n.matches(o.pick)) return n;
    }
    return o.pickRequired ? null : el;
  }

  /**
   * Elements whose visible text matches a dictionary key.
   * Starts at short text nodes and climbs (max 3 levels, while the text stays
   * short) to catch labels split over several elements.
   */
  function findText(key, o) {
    o = o || {};
    const mode = o.mode || "exact";
    const maxLen = o.maxLen || 80;
    const root = o.root || ctx.root;
    const words = WORDS[key];
    const out = new Set();
    if (!root || !words) return [];
    for (const entry of textIndex(root)) {
      if (!quick(entry.t, words)) continue;
      let el = entry.el;
      for (let i = 0; el && i < 4; i++, el = el.parentElement) {
        if (el === document.body || el === document.documentElement) break;
        if (textLength(el) > maxLen) break; // cheap check before building the spaced text
        const txt = textOf(el);
        if (txt.length > maxLen) break;
        if (matchText(txt, key, mode)) {
          const picked = pickEl(el, o);
          if (picked) out.add(picked);
          break;
        }
      }
    }
    return Array.from(out);
  }

  const DEFAULT_ATTRS = ["aria-label", "title", "placeholder", "aria-placeholder", "data-tooltip", "alt"];

  function hasAttr(el, key, mode, attrs) {
    for (const a of attrs || DEFAULT_ATTRS) {
      const v = el.getAttribute(a);
      if (v && v.length <= 300 && matchText(norm(v), key, mode || "exact")) return true;
    }
    return false;
  }

  /** Elements whose aria-label / title / placeholder … match a dictionary key. */
  function findAttr(key, o) {
    o = o || {};
    const attrs = o.attrs || DEFAULT_ATTRS;
    const out = [];
    for (const el of all(attrs.map((a) => "[" + a + "]").join(","), o.root)) {
      if (o.selector && !el.matches(o.selector)) continue;
      if (hasAttr(el, key, o.mode, attrs)) out.push(el);
    }
    return out;
  }

  /** Does any attribute in this (small) subtree contain one of the needles? */
  function attrsContain(el, needles) {
    const nodes = [el].concat(Array.from(el.querySelectorAll("*")));
    for (let i = 0; i < nodes.length && i < 300; i++) {
      for (const attr of nodes[i].attributes) {
        if (attr.name.startsWith("data-nogemini")) continue; // our own markers
        const v = attr.value;
        if (!v || v.length > 2000) continue;
        const lower = v.toLowerCase();
        for (const needle of needles) if (lower.includes(needle)) return true;
      }
    }
    return false;
  }

  function isOwn(el) {
    return !!(el && el.closest && el.closest("[" + ATTR_OWN + "]"));
  }

  function visible(el) {
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function closestIn(el, selector, limit) {
    let n = null;
    try {
      n = el.closest(selector);
    } catch (e) {
      return null;
    }
    if (!n) return null;
    if (limit && (n === limit || !limit.contains(n))) return null;
    return n;
  }

  /* ---- the main search box ------------------------------------------------ */
  function searchInput() {
    const c = cache();
    if (c.input === undefined) c.input = document.querySelector(R.SEL.searchInput); // first one = header search box
    return c.input;
  }
  function searchForm() {
    const c = cache();
    if (c.form === undefined) {
      const input = searchInput();
      c.form = input ? input.closest("form") : null;
    }
    return c.form;
  }
  function typed() {
    const c = cache();
    if (c.typed === undefined) {
      const input = searchInput();
      c.typed = input ? norm(input.value) : "";
    }
    return c.typed;
  }
  function isMainSearch(el) {
    const input = searchInput();
    return !!input && (el === input || el.contains(input));
  }
  function inSearchForm(el) {
    const form = searchForm();
    return !!form && form.contains(el);
  }
  /** Inside the search form, the dropdown it controls, or the small block around it. */
  function inSearchArea(el) {
    const form = searchForm();
    if (!form) return false;
    if (form.contains(el)) return true;
    const input = searchInput();
    for (const name of ["aria-controls", "aria-owns"]) {
      const ids = input && input.getAttribute(name);
      if (!ids) continue;
      for (const id of ids.split(/\s+/)) {
        const target = id && document.getElementById(id);
        if (target && (target === el || target.contains(el) || el.contains(target))) return true;
      }
    }
    const wrap = form.parentElement;
    return !!wrap && wrap !== document.body && wrap.contains(el) && textLength(wrap) <= 3000 && !inResults(el) && !inTabBar(el);
  }

  /* ---- regions -------------------------------------------------------------- */
  function inChrome(el) {
    return !!el.closest(R.SEL.chrome);
  }
  function inResults(el) {
    return !!el.closest(R.SEL.results);
  }
  function inListbox(el) {
    return !!el.closest(R.SEL.listbox);
  }
  /** The tab bar / "More" menu that contains el, or null. */
  function inTabBar(el) {
    let bar = el.closest(R.SEL.tabBar);
    while (bar) {
      if (bar.matches('g-menu, g-popup, [role="menu"]') || bar.querySelector(R.SEL.tabBarHint)) return bar;
      bar = bar.parentElement ? bar.parentElement.closest(R.SEL.tabBar) : null;
    }
    return null;
  }
  function inContent(el) {
    return !isOwn(el) && !inChrome(el) && !inSearchArea(el) && !inTabBar(el) && !inListbox(el) && !el.closest('nav, [role="navigation"]');
  }

  /* ---- organic results -------------------------------------------------------- */
  function isExternal(a) {
    const href = a.getAttribute("href") || "";
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) return false;
    let url;
    try {
      url = new URL(href, location.href);
    } catch (e) {
      return false;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (url.hostname === location.hostname) return url.pathname === "/url"; // Google's result redirect
    return true;
  }
  /** An organic result title: <h3> inside (or around) a link to an external site. */
  function isOrganicTitle(title) {
    const a = title.closest("a[href]") || title.querySelector("a[href]");
    return !!a && isExternal(a);
  }
  /** Is el part of an organic result title, link or snippet? */
  function inOrganic(el) {
    const title = el.closest(R.SEL.organicTitle);
    if (title && isOrganicTitle(title)) return true;
    const a = el.closest("a[href]");
    if (a && isExternal(a)) return true;
    return !!el.closest(R.SEL.snippet);
  }
  /** Is the match just words inside running text (e.g. a bold query term in a snippet)? */
  function isProse(el) {
    const hasWords = (n) => !!n && n.nodeType === 3 && LETTER.test(n.data);
    const inline = /^(em|b|strong|i|mark|span|a|u|s|small|sup|sub|cite|q)$/;
    let node = el;
    for (let i = 0; i < 2 && node; i++) {
      if (hasWords(node.previousSibling) || hasWords(node.nextSibling)) return true;
      const parent = node.parentElement;
      if (!parent || !inline.test(parent.localName)) break;
      node = parent;
    }
    return false;
  }

  /* ---- People also ask --------------------------------------------------------- */
  function looksLikeQuestion(toggle) {
    if (textLength(toggle) > 300) return false;
    return /[?？¿]\s*$/.test(textOf(toggle)) || !!toggle.closest(R.SEL.paaItem);
  }
  /** Inside a question toggle (a PAA question) — never an AI label. */
  function inToggle(el) {
    const t = el.closest(R.SEL.paaToggle);
    return !!t && looksLikeQuestion(t);
  }
  function headingMatches(root, keys) {
    const list = root.matches(R.SEL.heading) ? [root] : Array.from(root.querySelectorAll(R.SEL.heading + ", [aria-level]"));
    for (const hd of list) {
      const t = textOf(hd);
      if (t.length <= 60) for (const key of keys) if (matchText(t, key, "exact")) return true;
    }
    return false;
  }
  /**
   * The "People also ask" item that contains el, or null.
   * 1. Stable markers (.related-question-pair, [data-q]).
   * 2. Fallback: the smallest block with a question toggle that sits, one level
   *    or more further down, inside a module titled "People also ask".
   */
  function paaItem(el) {
    const direct = el.closest(R.SEL.paaItem);
    if (direct) return direct;
    let item = null;
    let node = el;
    for (let i = 0; i < 14; i++) {
      const p = node.parentElement;
      if (!p || p === document.body || isNeverHide(p)) break;
      if (!item) {
        for (const t of p.querySelectorAll(R.SEL.paaToggle)) {
          if (!t.contains(el) && looksLikeQuestion(t)) {
            item = p;
            break;
          }
        }
      } else if (headingMatches(p, ["peopleAlsoAsk"]) || findText("peopleAlsoAsk", { mode: "exact", maxLen: 40, root: p }).length) {
        return item;
      }
      node = p;
    }
    return null;
  }

  /* ---- climbing from a match to its container ------------------------------------ */
  function isNeverHide(el) {
    return el === document.documentElement || el === document.body || el.matches(R.LAYOUT.neverHide);
  }
  function holds(el, selector) {
    try {
      return el.matches(selector) || !!el.querySelector(selector);
    } catch (e) {
      return false;
    }
  }
  function holdsOrganic(el) {
    const list = el.matches(R.SEL.organicTitle) ? [el] : el.querySelectorAll(R.SEL.organicTitle);
    for (const title of list) if (isOrganicTitle(title)) return true;
    return false;
  }
  function siblingsHold(parent, node, test) {
    for (let k = parent.firstElementChild; k; k = k.nextElementSibling) {
      if (k !== node && test(k)) return true;
    }
    return false;
  }

  /**
   * Climb from a small match to the container that should be hidden.
   * Stops BEFORE a parent that:
   *   - must never be hidden (page wrappers, results column, lists, …),
   *   - would also contain the search box, a landmark, another module,
   *   - would also contain a normal organic result (h3 in an external link),
   *   - (options) is outside "within", matches "stopAt", holds "boundary",
   *     holds a heading listed in "boundaryText", or has more than "maxText" characters.
   */
  function climb(start, o) {
    o = o || {};
    const max = o.maxSteps || R.LAYOUT.maxClimb;
    const input = searchInput();
    let node = start;
    for (let i = 0; i < max; i++) {
      const p = node.parentElement;
      if (!p || isNeverHide(p) || isOwn(p)) break;
      if (o.within && (p === o.within || !o.within.contains(p))) break;
      if (o.stopAt && p.matches(o.stopAt)) break;
      if (input && p.contains(input) && !node.contains(input)) break;
      if (siblingsHold(p, node, (k) => holds(k, R.LAYOUT.landmarks))) break;
      if (siblingsHold(p, node, (k) => holds(k, R.LAYOUT.otherModules))) break;
      if (o.boundary && siblingsHold(p, node, (k) => holds(k, o.boundary))) break;
      if (o.boundaryText && siblingsHold(p, node, (k) => headingMatches(k, o.boundaryText))) break;
      if (o.organic !== false && siblingsHold(p, node, holdsOrganic)) break;
      if (o.maxText != null && textLength(p) > o.maxText) break;
      node = p;
    }
    return node;
  }

  /** Nothing visible in it (or already hidden by us)? */
  function isEmptyish(el) {
    const tag = el.localName;
    if (tag === "script" || tag === "style" || tag === "link" || tag === "meta" || tag === "template" || tag === "noscript") return true;
    if (el.hasAttribute(ATTR) || el.hasAttribute(ATTR_DEBUG)) return true;
    if (el.querySelector("img, svg, video, canvas, iframe, input, textarea, select, button")) return false;
    return !(el.textContent || "").trim();
  }
  function onlyChild(parent, node) {
    for (const k of parent.childNodes) {
      if (k === node) continue;
      if (k.nodeType === 3) {
        if (k.data.trim()) return false;
      } else if (k.nodeType === 1 && !isEmptyish(k)) {
        return false;
      }
    }
    return true;
  }
  /** Climb only through wrappers that hold nothing but this element. */
  function tight(start, o) {
    o = o || {};
    const max = o.maxSteps || 8;
    let node = start;
    for (let i = 0; i < max; i++) {
      const p = node.parentElement;
      if (!p || isNeverHide(p) || isOwn(p)) break;
      if (o.within && (p === o.within || !o.within.contains(p))) break;
      if (o.stopAt && p.matches(o.stopAt)) break;
      if (isMainSearch(p)) break;
      if (!onlyChild(p, node)) break;
      node = p;
    }
    return node;
  }

  /* ---- the main AI Overview (feature #9 must not touch it) ------------------------ */
  function mainAioContainers() {
    const c = cache();
    if (c.aio) return c.aio;
    c.aio = [];
    const det = R.DETECT.aiOverview;
    if (!det || typeof det.anchors !== "function" || state.aiModePage) return c.aio;
    const saved = ctx.root;
    ctx.root = document.documentElement;
    try {
      for (const anchor of det.anchors(h)) {
        if (paaItem(anchor)) continue;
        const box = climb(anchor, { organic: true, boundaryText: R.LAYOUT.otherModuleHeadings });
        if (box && !c.aio.includes(box)) c.aio.push(box);
      }
    } catch (e) {
      warn("aiOverview anchors", e);
    }
    ctx.root = saved;
    return c.aio;
  }
  function isMainAio(el) {
    for (const box of mainAioContainers()) if (box === el || box.contains(el) || el.contains(box)) return true;
    return false;
  }

  /* ---- recording a match ------------------------------------------------------------ */
  /**
   * Record a match for the current feature. "resolve" turns the anchor into the
   * container to hide; it runs again on every pass, so the container follows
   * the page while it streams in. Options: collapse (also hide a parent whose
   * children are all hidden), fullWidth (let the page use the space of a hidden
   * sidebar), modal (close a modal <dialog>).
   */
  function hide(anchor, resolve, opts) {
    if (!anchor || anchor.nodeType !== 1 || !ctx.feature || isOwn(anchor)) return;
    let m = hits.get(ctx.feature);
    if (!m) {
      m = new Map();
      hits.set(ctx.feature, m);
    }
    m.set(anchor, { resolve: typeof resolve === "function" ? resolve : null, opts: opts || null });
  }

  /* =========================================================================
   * Feature #2: our own "Google Search" button
   * ======================================================================= */
  function pageLang() {
    return (document.documentElement.getAttribute("lang") || navigator.language || "en").slice(0, 2).toLowerCase();
  }
  function localized(key) {
    const langs = R.STRINGS[key] || {};
    const lang = pageLang();
    return (langs[lang] && langs[lang][0]) || (langs.en && langs.en[0]) || "";
  }
  /** True once the HTML parser has moved past el (its content is complete). */
  function isParsed(el) {
    if (document.readyState !== "loading") return true;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) if (n.nextSibling) return true;
    return false;
  }
  function submitSearch(form) {
    const native = form.querySelector('input[name="btnK"], button[name="btnK"]');
    try {
      if (native && native.type === "submit") form.requestSubmit(native);
      else form.requestSubmit();
    } catch (e) {
      form.submit();
    }
  }
  function buildSearchButton(form, feature) {
    const row = document.createElement("div");
    row.className = "nogemini-btnrow";
    row.setAttribute(ATTR_OWN, feature);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "nogemini-btn";
    button.textContent = localized("googleSearchButton");
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      submitSearch(form);
    });
    row.appendChild(button);
    if (state.debug) {
      row.setAttribute(ATTR_DEBUG, feature);
      row.setAttribute(ATTR_LABEL, labelFor(new Set([feature])));
    }
    return row;
  }
  function removeInserted(feature) {
    const el = inserted.get(feature);
    if (el) el.remove();
    inserted.delete(feature);
  }
  function ensureSearchButton(spec) {
    const feature = ctx.feature;
    const form = searchForm();
    const input = searchInput();
    if (!form || !input || !spec) return;
    // While the suggestion dropdown is open Google shows its own buttons in it: keep the state.
    for (const list of form.querySelectorAll(R.SEL.listbox)) if (list.children.length && visible(list)) return;
    for (const b of form.querySelectorAll(spec.native)) {
      if (!isOwn(b) && !b.closest(R.SEL.listbox) && visible(b)) {
        removeInserted(feature); // Google shows a real "Google Search" button: nothing to add
        return;
      }
    }
    if (!isParsed(form)) return; // decide once the form is complete (no flash)
    const current = inserted.get(feature);
    if (current && current.isConnected && form.contains(current)) return;
    removeInserted(feature);
    let place = null;
    try {
      place = spec.place(form, input);
    } catch (e) {
      warn("place search button", e);
    }
    if (!place || !place.ref || !place.ref.isConnected) return;
    const row = buildSearchButton(form, feature);
    place.ref.insertAdjacentElement(place.where || "afterend", row);
    inserted.set(feature, row);
  }

  /* =========================================================================
   * The helper object handed to rules.js
   * ======================================================================= */
  const h = Object.freeze({
    get page() {
      return state.page;
    },
    get aiModePage() {
      return state.aiModePage;
    },
    get lang() {
      return pageLang();
    },
    get root() {
      return ctx.root;
    },
    all: (selector, root) => all(selector, root),
    near,
    text: findText,
    attr: findAttr,
    hasText: (el, key, mode) => matchText(textOf(el), key, mode || "exact"),
    hasAttr,
    textOf,
    textLength,
    climb,
    tight,
    closestIn,
    inResults,
    inChrome,
    inTabBar,
    inListbox,
    inSearchForm,
    inSearchArea,
    isMainSearch,
    inOrganic,
    isProse,
    inToggle,
    inContent,
    searchInput,
    searchForm,
    typed,
    paaItem,
    isMainAio,
    attrsContain,
    visible,
    hide,
    ensureSearchButton,
  });

  /* =========================================================================
   * Marking
   * ======================================================================= */
  function labelFor(tokens) {
    return Array.from(tokens)
      .map((t) => {
        if (t.startsWith("c:")) {
          const rule = state.custom.find((r) => "c:" + r.id === t);
          return "custom: " + (rule ? rule.label || rule.selector : t.slice(2));
        }
        const f = R.feature(t);
        return f ? "#" + f.num + " " + f.id : t;
      })
      .join(" + ");
  }

  function clearMark(el) {
    el.removeAttribute(ATTR);
    el.removeAttribute(ATTR_DEBUG);
    el.removeAttribute(ATTR_LABEL);
  }

  function writeMark(el, tokens, isNew) {
    if (state.debug) {
      el.setAttribute(ATTR_DEBUG, Array.from(tokens).join(" "));
      el.setAttribute(ATTR_LABEL, labelFor(tokens));
      if (isNew) console.info("[No Gemini] match:", labelFor(tokens), el);
    } else {
      el.setAttribute(ATTR, Array.from(tokens).join(" "));
    }
  }

  function sameSet(a, b) {
    if (a.size !== b.size) return false;
    for (const x of a) if (!b.has(x)) return false;
    return true;
  }

  function applyMarks(next) {
    for (const el of marks.keys()) if (!next.has(el)) clearMark(el);
    for (const [el, tokens] of next) {
      const prev = marks.get(el);
      if (!prev || !sameSet(prev, tokens)) writeMark(el, tokens, !prev);
    }
    marks = next;
  }

  function clearAllMarks() {
    for (const el of marks.keys()) clearMark(el);
    marks = new Map();
  }

  /** Remove one token from every marked element right now (instant restore). */
  function dropTokens(test) {
    for (const [el, tokens] of marks) {
      let changed = false;
      for (const t of Array.from(tokens)) {
        if (test(t)) {
          tokens.delete(t);
          changed = true;
        }
      }
      if (!changed) continue;
      if (tokens.size) writeMark(el, tokens, false);
      else {
        clearMark(el);
        marks.delete(el);
      }
    }
    sweepFixes();
  }

  function dropFeature(feature) {
    hits.delete(feature);
    removeInserted(feature);
    dropTokens((t) => t === feature);
  }

  /** Is it safe to hide this element? (custom rules skip most of these checks) */
  function safeToHide(el) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    if (el === document.documentElement || el === document.body || el.localName === "head") return false;
    if (isOwn(el) || isNeverHide(el) || isMainSearch(el)) return false;
    try {
      if (el.querySelector(R.LAYOUT.landmarks)) return false;
    } catch (e) {
      return false;
    }
    return true;
  }

  /** Also hide a parent whose visible children are all hidden (no empty rows). */
  function collapseUp(next, el, feature) {
    let node = el;
    for (let i = 0; i < 4; i++) {
      const p = node.parentElement;
      if (!p || !safeToHide(p)) break;
      let any = false;
      let ok = true;
      for (const k of p.childNodes) {
        if (k.nodeType === 3) {
          if (k.data.trim()) ok = false;
        } else if (k.nodeType === 1) {
          if (next.has(k)) any = true;
          else if (!isEmptyish(k)) ok = false;
        }
        if (!ok) break;
      }
      if (!ok || !any) break;
      let tokens = next.get(p);
      if (!tokens) next.set(p, (tokens = new Set()));
      tokens.add(feature);
      node = p;
    }
  }

  /* ---- layout fixes after hiding a sidebar (features #3 / #8) ---------------- */
  function addToken(el, attr, token) {
    const set = new Set((el.getAttribute(attr) || "").split(" ").filter(Boolean));
    if (set.has(token)) return;
    set.add(token);
    el.setAttribute(attr, Array.from(set).join(" "));
  }
  function removeToken(el, attr, token) {
    const set = new Set((el.getAttribute(attr) || "").split(" ").filter(Boolean));
    if (!set.delete(token)) return;
    if (set.size) el.setAttribute(attr, Array.from(set).join(" "));
    else el.removeAttribute(attr);
  }
  /**
   * The sidebar is gone; if its neighbours kept space for it, release that space:
   *   - grid parent: let the other children span all columns;
   *   - fixed / absolute sidebar: neighbours (or the parent) whose start margin
   *     or padding is about as wide as the sidebar get it set to 0.
   * An in-flow sidebar (flex/block) frees its space by itself.
   */
  function computeFixes(container, width) {
    const list = [];
    const parent = container.parentElement;
    if (!parent || parent === document.documentElement || width < 40) return list;
    const near = (v) => v >= width * 0.8 && v <= width * 1.25;
    const px = (v) => parseFloat(v) || 0;
    if (/grid/.test(getComputedStyle(parent).display)) {
      for (let k = parent.firstElementChild; k; k = k.nextElementSibling) if (k !== container && !isEmptyish(k)) list.push([k, "g"]);
    } else if (/^(fixed|absolute)$/.test(getComputedStyle(container).position)) {
      const candidates = [parent];
      for (let k = parent.firstElementChild; k; k = k.nextElementSibling) if (k !== container) candidates.push(k);
      for (const el of candidates) {
        if (isOwn(el) || el.hasAttribute(ATTR)) continue;
        const cs = getComputedStyle(el);
        if (near(px(cs.marginInlineStart))) list.push([el, "m"]);
        if (near(px(cs.paddingInlineStart))) list.push([el, "p"]);
      }
    }
    for (const [el, token] of list) addToken(el, ATTR_FIX, token);
    return list;
  }
  function sweepFixes() {
    for (const [container, list] of fixes) {
      if (marks.has(container) && container.isConnected && !state.debug) continue;
      for (const [el, token] of list) removeToken(el, ATTR_FIX, token);
      fixes.delete(container);
    }
  }
  function revertAllFixes() {
    for (const list of fixes.values()) for (const [el, token] of list) removeToken(el, ATTR_FIX, token);
    fixes.clear();
  }

  /** A promo shown as a modal <dialog> keeps the page inert even when hidden: close it. */
  function closeModals(containers) {
    for (const c of containers) {
      const dialogs = c.localName === "dialog" ? [c] : Array.from(c.querySelectorAll("dialog"));
      for (const d of dialogs) {
        if (closedDialogs.has(d) || !d.open) continue;
        let modal = false;
        try {
          modal = d.matches(":modal");
        } catch (e) {
          modal = false;
        }
        if (!modal) continue;
        closedDialogs.add(d);
        try {
          d.close();
        } catch (e) {
          warn("close dialog", e);
        }
      }
    }
  }

  /**
   * Turn all recorded anchors into marks. Containers are resolved again on
   * every pass, so they follow the page while it streams in.
   */
  function reconcile() {
    const next = new Map();
    const add = (el, token) => {
      let tokens = next.get(el);
      if (!tokens) next.set(el, (tokens = new Set()));
      tokens.add(token);
    };
    const fullWidth = new Set();
    const modals = new Set();
    const collapses = [];
    for (const [feature, anchors] of hits) {
      if (!state.active.has(feature)) {
        hits.delete(feature);
        continue;
      }
      for (const [anchor, rec] of anchors) {
        if (!anchor.isConnected) {
          anchors.delete(anchor);
          continue;
        }
        let container = anchor;
        if (rec.resolve) {
          try {
            container = rec.resolve(anchor);
          } catch (e) {
            container = null;
            warn("resolve " + feature, e);
          }
        }
        if (!safeToHide(container)) continue;
        add(container, feature);
        if (rec.opts) {
          if (rec.opts.fullWidth) fullWidth.add(container);
          if (rec.opts.modal) modals.add(container);
          if (rec.opts.collapse) collapses.push([container, feature]);
        }
      }
    }
    for (const [el, feature] of collapses) collapseUp(next, el, feature);
    // Custom rules from the element picker (the user's own selectors)
    for (const rule of state.custom) {
      let list;
      try {
        list = document.querySelectorAll(rule.selector);
      } catch (e) {
        continue;
      }
      for (const el of list) {
        if (el === document.documentElement || el === document.body || isOwn(el)) continue;
        add(el, "c:" + rule.id);
      }
    }
    // Measure sidebars before they disappear (needed for the full-width fix)
    const widths = new Map();
    if (!state.debug) for (const c of fullWidth) if (!marks.has(c)) widths.set(c, c.getBoundingClientRect().width);
    applyMarks(next);
    if (!state.debug) {
      for (const c of fullWidth) if (!fixes.has(c) && widths.has(c)) fixes.set(c, computeFixes(c, widths.get(c)));
      closeModals(modals);
    }
    sweepFixes();
  }

  /* =========================================================================
   * Passes
   * ======================================================================= */
  function cssList(feature) {
    let list = cssCache.get(feature);
    if (!list) {
      const det = R.DETECT[feature];
      list = ((det && det.css) || []).filter((s) => S.isValidSelector(s));
      cssCache.set(feature, list);
    }
    return list;
  }

  function runDetector(det, feature) {
    try {
      det.run(h);
    } catch (e) {
      warn("feature " + feature, e);
    }
  }

  function detect(roots) {
    for (const feature of state.active) {
      const det = R.DETECT[feature];
      if (!det) continue;
      ctx.feature = feature;
      if (det.perPass) {
        ctx.root = document.documentElement;
        if (det.run) runDetector(det, feature);
        continue;
      }
      const css = cssList(feature);
      for (const root of roots) {
        if (!root.isConnected) continue;
        ctx.root = root;
        if (css.length) for (const el of all(css.join(", "))) hide(el);
        if (det.run) runDetector(det, feature);
      }
    }
    ctx.feature = null;
    ctx.root = null;
  }

  /** Changed subtrees, minus those inside other changed subtrees or inside hidden blocks. */
  function compactRoots() {
    const out = [];
    for (const node of pending) {
      if (!node.isConnected) continue;
      let covered = false;
      for (let p = node.parentElement; p; p = p.parentElement) {
        if (pending.has(p)) {
          covered = true;
          break;
        }
      }
      if (covered || node.closest(MARKED)) continue;
      out.push(node);
    }
    return out;
  }

  function runPass() {
    rafId = 0;
    newPass();
    try {
      if (navQueued) {
        navQueued = false;
        onNavigate();
      }
      if (!state.active.size && !state.custom.length) {
        pending.clear();
        fullQueued = false;
        return;
      }
      if (!document.documentElement) {
        fullQueued = true; // nothing parsed yet: try again on the next mutation
        return;
      }
      let roots;
      if (fullQueued || pending.size > MAX_PENDING || !document.body) roots = [document.documentElement];
      else roots = compactRoots();
      fullQueued = false;
      pending.clear();
      if (roots.length) detect(roots);
      reconcile();
      if (styleEl && !styleEl.isConnected) attachStyle();
    } catch (e) {
      warn("pass", e);
    } finally {
      pass = null;
    }
  }

  function schedule() {
    if (!rafId) rafId = requestAnimationFrame(runPass);
  }

  function queueRoot(node) {
    if (fullQueued) return;
    if (node && node.nodeType === 3) node = node.parentElement;
    if (!node || node.nodeType !== 1) return;
    if (node.hasAttribute(ATTR_OWN) || isOwn(node)) return;
    pending.add(node);
    if (pending.size > MAX_PENDING) {
      fullQueued = true;
      pending.clear();
    }
  }

  function onMutations(records) {
    for (const r of records) {
      if (r.type === "childList") {
        for (const n of r.addedNodes) queueRoot(n);
      } else {
        queueRoot(r.target);
      }
    }
    if (location.href !== lastHref) navQueued = true;
    if (pending.size || fullQueued || navQueued) schedule();
  }

  function onHistory() {
    if (location.href === lastHref) return;
    navQueued = true;
    schedule();
  }

  function ensureObserver() {
    if (observer) return;
    observer = new MutationObserver(onMutations);
    observer.observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "aria-label", "placeholder", "open"],
    });
    window.addEventListener("popstate", onHistory, true);
    window.addEventListener("hashchange", onHistory, true);
  }

  /* ---- the injected <style>: instant CSS for stable selectors + custom rules ---- */
  function attachStyle() {
    const parent = document.head || document.documentElement;
    if (parent) parent.appendChild(styleEl); // otherwise the next pass attaches it
  }
  function updateStyle() {
    const rules = [];
    if (!state.debug) {
      for (const feature of state.active) for (const sel of cssList(feature)) rules.push(sel + "{display:none!important}");
      for (const rule of state.custom) rules.push(rule.selector + "{display:none!important}");
    }
    const css = rules.join("\n");
    if (!css) {
      if (styleEl) styleEl.remove();
      styleEl = null;
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.setAttribute(ATTR_OWN, "style");
    }
    if (styleEl.textContent !== css) styleEl.textContent = css;
    if (!styleEl.isConnected) attachStyle();
  }

  /* =========================================================================
   * Settings → what runs on this page
   * ======================================================================= */
  function currentPage() {
    return R.pageType(location.href, document.referrer);
  }
  function isAiModeUrl(href) {
    try {
      return new URL(href).searchParams.get("udm") === "50";
    } catch (e) {
      return false;
    }
  }

  function computeActive(settings) {
    const res = { features: new Set(), custom: [], debug: settings.debug === true, any: false };
    const enabled = R.FEATURES.filter((f) => settings.features[f.id]);
    res.any = !settings.paused && (enabled.length > 0 || settings.customRules.some((r) => r.enabled));
    if (settings.paused || !state.page) return res;
    for (const f of enabled) {
      if (!f.pages.includes(state.page)) continue;
      const det = R.DETECT[f.id];
      if (state.aiModePage && det && det.skipOnAiMode) continue;
      res.features.add(f.id);
    }
    if (state.page === "home" || state.page === "search") {
      res.custom = settings.customRules
        .filter((r) => r.enabled && S.isValidSelector(r.selector))
        .filter((r) => {
          // Never let a custom rule hide the whole page.
          try {
            const html = document.documentElement;
            return !(html && html.matches(r.selector)) && !(document.body && document.body.matches(r.selector));
          } catch (e) {
            return false;
          }
        })
        .map((r) => ({ id: r.id, selector: r.selector, label: r.label }));
    }
    return res;
  }

  function teardown() {
    if (observer) {
      observer.disconnect();
      observer = null;
      window.removeEventListener("popstate", onHistory, true);
      window.removeEventListener("hashchange", onHistory, true);
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    clearAllMarks();
    revertAllFixes();
    for (const feature of Array.from(inserted.keys())) removeInserted(feature);
    hits.clear();
    pending.clear();
    fullQueued = false;
    if (styleEl) styleEl.remove();
    styleEl = null;
  }

  function apply(settings) {
    state.settings = settings;
    state.page = currentPage();
    state.aiModePage = state.page === "search" && isAiModeUrl(location.href);
    const next = computeActive(settings);
    const prev = state.active;
    const turnedOff = Array.from(prev).filter((f) => !next.features.has(f));
    const turnedOn = Array.from(next.features).filter((f) => !prev.has(f));
    const debugChanged = next.debug !== state.debug;
    const customKey = JSON.stringify(next.custom);
    const customChanged = customKey !== state.customKey;

    state.active = next.features;
    state.custom = next.custom;
    state.customKey = customKey;
    state.debug = next.debug;
    state.enabledAny = next.any;

    if (debugChanged) {
      // Re-mark everything with the other attribute (outline instead of hide).
      clearAllMarks();
      revertAllFixes();
      for (const feature of Array.from(inserted.keys())) removeInserted(feature);
    }
    for (const feature of turnedOff) dropFeature(feature); // instant restore
    if (customChanged) dropTokens((t) => t.startsWith("c:"));
    updateStyle();

    if (!state.enabledAny) {
      teardown(); // zero footprint while everything is off or paused
      return;
    }
    ensureObserver();
    if (turnedOn.length || debugChanged || customChanged) fullQueued = true;
    if (turnedOn.length || turnedOff.length || debugChanged || customChanged) schedule();
  }

  /** The URL changed without a page load (Google's single-page navigation). */
  function onNavigate() {
    lastHref = location.href;
    if (state.settings) apply(state.settings);
    if (state.page === "search") {
      const target = R.spaRedirect(location.href, {
        aiModeRedirect: state.active.has("aiModeRedirect"),
        webOnly: state.active.has("webOnly"),
      });
      if (target && target !== location.href) {
        location.replace(target);
        return;
      }
    }
    fullQueued = true;
  }

  function refresh() {
    S.load().then(apply, (e) => warn("load settings", e));
  }

  /* =========================================================================
   * Public API (read by the popup through scripting.executeScript)
   * ======================================================================= */
  function stats() {
    const byFeature = {};
    let total = 0;
    for (const [el, tokens] of marks) {
      if (!el.isConnected) continue;
      for (const t of tokens) byFeature[t] = (byFeature[t] || 0) + 1;
      const parent = el.parentElement;
      if (!(parent && parent.closest(MARKED))) total++; // count each hidden block once
    }
    let added = 0;
    for (const [feature, el] of inserted) {
      if (!el.isConnected) continue;
      added++;
      byFeature[feature] = (byFeature[feature] || 0) + 1;
    }
    return { total, added, byFeature, debug: state.debug, page: state.page, paused: !!(state.settings && state.settings.paused) };
  }

  /* =========================================================================
   * Start
   * ======================================================================= */
  state.page = currentPage();
  if (!state.page) {
    // Not a page we handle (e.g. another frame on a Google domain): stay inert.
    globalThis.__nogemini = Object.freeze({ stats: () => null, refresh() {} });
    return;
  }
  globalThis.__nogemini = Object.freeze({ version: R.version, stats, refresh });

  // Registered injection: flag files tell us synchronously which features are on,
  // so we can start before the first paint (no flash of AI content).
  const flags = globalThis.NG_FLAGS;
  if (flags && flags.size) {
    const features = {};
    for (const f of R.FEATURES) features[f.id] = flags.has(f.id);
    apply({ features, paused: false, debug: flags.has("_debug"), customRules: [] });
  }
  // The stored settings are authoritative (custom rules, pause, changes since load).
  refresh();
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") refresh();
  });
  // Pages restored from the back/forward cache may have missed setting changes.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refresh();
  });
})();
