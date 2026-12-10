/*
 * No Gemini — content/picker.js
 * Element picker, similar to uBlock Origin's: hover to highlight, click to
 * select, widen / narrow the selection, edit the generated CSS selector and
 * save it as a custom rule (each rule gets its own toggle in the popup).
 *
 * Injected on demand by the popup ("Pick element to hide") together with
 * rules.js and shared/settings.js. All UI lives in a closed shadow root, so
 * Google's CSS can't touch it and it can't touch Google's page.
 */
(function () {
  "use strict";

  const existing = globalThis.__nogeminiPicker;
  if (existing && existing.active) return; // already picking in this page
  const S = globalThis.NGSettings;
  if (!S) return;

  const OWN = "data-nogemini-own";
  const MAX_PREVIEW = 60;
  // Attributes that make a good, stable selector (in order of preference).
  const GOOD_ATTRS = ["aria-label", "data-attrid", "jsname", "role", "name", "title", "alt", "placeholder", "data-async-type"];
  const BLOCKED_EVENTS = ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "auxclick", "contextmenu", "touchstart", "touchend", "submit"];

  let host = null;
  let shadow = null;
  let ui = {};
  let hovered = null;
  let selected = null;
  let trail = []; // elements from the clicked one up to the current selection
  let previews = [];
  let panelOnTop = false;
  let frame = 0;

  const api = { active: true, stop };
  globalThis.__nogeminiPicker = api;

  /* ---- UI --------------------------------------------------------------- */
  const CSS_TEXT = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .hl { position: fixed; pointer-events: none; border: 2px solid #1a73e8; background: rgba(26,115,232,.18); border-radius: 2px; display: none; }
    .hl.sel { border-color: #e5484d; background: rgba(229,72,77,.18); }
    .pv { position: fixed; pointer-events: none; border: 1px dashed #e5484d; background: rgba(229,72,77,.08); }
    .tip { position: fixed; pointer-events: none; display: none; max-width: 60vw; padding: 2px 6px; border-radius: 4px;
           background: #1a73e8; color: #fff; font: 600 11px/16px system-ui, sans-serif; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .panel { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); width: min(640px, calc(100vw - 32px));
             pointer-events: auto; padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(0,0,0,.12);
             background: #fff; color: #1f1f1f; box-shadow: 0 8px 28px rgba(0,0,0,.28); font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .panel.top { top: 16px; bottom: auto; }
    .row { display: flex; gap: 8px; align-items: center; }
    .row + .row { margin-top: 8px; }
    .title { font-weight: 650; flex: 1; }
    .hint { color: #5f6368; font-size: 12px; }
    input { flex: 1; min-width: 0; padding: 6px 8px; border-radius: 6px; border: 1px solid #c4c7c5; background: #fff; color: inherit;
            font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    input:focus { outline: 2px solid #1a73e8; outline-offset: 0; }
    button { padding: 6px 10px; border-radius: 6px; border: 1px solid #c4c7c5; background: #f8f9fa; color: inherit; font: inherit; cursor: pointer; }
    button:hover:not(:disabled) { background: #eef0f2; }
    button:disabled { opacity: .5; cursor: default; }
    button.primary { background: #e5484d; border-color: #e5484d; color: #fff; font-weight: 600; }
    button.primary:hover:not(:disabled) { background: #d13438; }
    button.icon { padding: 4px 8px; }
    .spacer { flex: 1; }
    .info { font-size: 12px; color: #5f6368; }
    .info.err { color: #c5221f; }
    @media (prefers-color-scheme: dark) {
      .panel { background: #202124; color: #e8eaed; border-color: rgba(255,255,255,.14); }
      .hint, .info { color: #9aa0a6; }
      .info.err { color: #f28b82; }
      input { background: #303134; border-color: #5f6368; }
      button { background: #303134; border-color: #5f6368; }
      button:hover:not(:disabled) { background: #3c4043; }
    }
  `;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function buildUi() {
    host = document.createElement("nogemini-picker");
    host.setAttribute(OWN, "picker");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block;";
    shadow = host.attachShadow({ mode: "closed" });
    const style = el("style");
    style.textContent = CSS_TEXT;
    shadow.appendChild(style);

    ui.previewLayer = el("div");
    ui.hl = el("div", "hl");
    ui.tip = el("div", "tip");
    ui.panel = el("div", "panel");
    ui.panel.setAttribute("role", "dialog");
    ui.panel.setAttribute("aria-label", "No Gemini element picker");

    const head = el("div", "row");
    head.appendChild(el("div", "title", "No Gemini · Pick an element to hide"));
    ui.flip = el("button", "icon", "⇅");
    ui.flip.title = "Move this panel to the other edge";
    ui.close = el("button", "icon", "✕");
    ui.close.title = "Cancel (Esc)";
    head.append(ui.flip, ui.close);

    ui.hint = el("div", "hint", "Click an element on the page. Then: ↑ wider · ↓ narrower · Enter hide · Esc cancel.");
    const hintRow = el("div", "row");
    hintRow.appendChild(ui.hint);

    const selRow = el("div", "row");
    ui.input = el("input");
    ui.input.type = "text";
    ui.input.spellcheck = false;
    ui.input.placeholder = "CSS selector of the element to hide";
    ui.input.setAttribute("aria-label", "CSS selector");
    ui.input.disabled = true;
    selRow.appendChild(ui.input);

    const infoRow = el("div", "row");
    ui.info = el("div", "info", "Nothing selected yet.");
    infoRow.appendChild(ui.info);

    const buttons = el("div", "row");
    ui.wider = el("button", "", "↑ Wider");
    ui.narrower = el("button", "", "↓ Narrower");
    ui.again = el("button", "", "Pick again");
    ui.cancel = el("button", "", "Cancel");
    ui.save = el("button", "primary", "Hide it");
    for (const b of [ui.wider, ui.narrower, ui.again, ui.save]) b.disabled = true;
    buttons.append(ui.wider, ui.narrower, ui.again, el("div", "spacer"), ui.cancel, ui.save);

    ui.panel.append(head, hintRow, selRow, infoRow, buttons);
    shadow.append(ui.previewLayer, ui.hl, ui.tip, ui.panel);
    document.documentElement.appendChild(host);

    ui.flip.addEventListener("click", () => {
      panelOnTop = !panelOnTop;
      ui.panel.classList.toggle("top", panelOnTop);
    });
    ui.close.addEventListener("click", stop);
    ui.cancel.addEventListener("click", stop);
    ui.again.addEventListener("click", unselect);
    ui.wider.addEventListener("click", wider);
    ui.narrower.addEventListener("click", narrower);
    ui.save.addEventListener("click", save);
    ui.input.addEventListener("input", () => preview(ui.input.value));
  }

  /* ---- selectors ---------------------------------------------------------- */
  function cssString(value) {
    return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\a ") + '"';
  }
  // Readable ids and classes (with "-" / "_" or plain lowercase words) are
  // usually stable; short mixed-case tokens like "M8OgIe" are generated.
  function stableToken(s) {
    return /^[a-zA-Z][\w-]{1,40}$/.test(s) && (/[-_]/.test(s) || /^[a-z]+$/.test(s));
  }
  function hrefPart(href) {
    if (!href) return "";
    let url;
    try {
      url = new URL(href, location.href);
    } catch (e) {
      return "";
    }
    for (const key of ["udm", "tbm"]) if (url.searchParams.has(key)) return key + "=" + url.searchParams.get(key);
    if (url.hostname !== location.hostname) return url.hostname;
    return url.pathname.length > 1 ? url.pathname : "";
  }
  function describe(node) {
    const tag = node.localName;
    if (node.id && stableToken(node.id)) return "#" + CSS.escape(node.id);
    for (const attr of GOOD_ATTRS) {
      const v = node.getAttribute(attr);
      if (v && v.length <= 80) return tag + "[" + attr + "=" + cssString(v) + "]";
    }
    if (tag === "a") {
      const part = hrefPart(node.getAttribute("href"));
      if (part) return 'a[href*=' + cssString(part) + "]";
    }
    const classes = Array.from(node.classList);
    const stable = classes.filter(stableToken).slice(0, 2);
    const chosen = stable.length ? stable : classes.slice(0, 2);
    return tag + chosen.map((c) => "." + CSS.escape(c)).join("");
  }
  function count(selector) {
    try {
      return document.querySelectorAll(selector).length;
    } catch (e) {
      return -1;
    }
  }
  function nthOfType(node) {
    let i = 1;
    for (let s = node.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === node.localName) i++;
    return ":nth-of-type(" + i + ")";
  }
  /** Does a descriptor carry something specific (id, attribute, readable class), not just a tag? */
  function specific(desc) {
    return /[#[]/.test(desc) || /\.[a-zA-Z][\w]*[-_][\w-]*/.test(desc);
  }
  /**
   * A selector that matches this element (preferably only this one). A bare
   * tag like "h2" is never used alone, even if unique on this page: it would
   * hide every h2 on future pages. It gets anchored to a specific ancestor.
   */
  function selectorFor(node) {
    let selector = describe(node);
    let anchored = specific(selector);
    if (anchored && count(selector) === 1) return selector;
    let current = node;
    for (let i = 0; i < 8; i++) {
      const parent = current.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) break;
      const d = describe(parent);
      selector = d + " > " + selector;
      anchored = anchored || specific(d);
      if ((anchored && count(selector) === 1) || d.startsWith("#")) break;
      current = parent;
    }
    if (count(selector) > 1) {
      const pinned = selector.replace(/(\S+)$/, (last) => last + nthOfType(node));
      if (count(pinned) >= 1) selector = pinned;
    }
    return selector;
  }
  function labelFor(node) {
    const text = (node.getAttribute("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim();
    return (text ? "“" + text.slice(0, 50) + (text.length > 50 ? "…" : "") + "”" : node.localName) + " on " + location.hostname;
  }

  /* ---- drawing ------------------------------------------------------------- */
  function place(box, rect) {
    box.style.left = rect.left + "px";
    box.style.top = rect.top + "px";
    box.style.width = Math.max(rect.width, 2) + "px";
    box.style.height = Math.max(rect.height, 2) + "px";
  }
  function draw() {
    frame = 0;
    const target = selected || hovered;
    if (!target || !target.isConnected) {
      ui.hl.style.display = "none";
      ui.tip.style.display = "none";
    } else {
      const rect = target.getBoundingClientRect();
      ui.hl.style.display = "block";
      ui.hl.classList.toggle("sel", !!selected);
      place(ui.hl, rect);
      ui.tip.style.display = "block";
      ui.tip.textContent = selected ? ui.input.value : describe(target);
      ui.tip.style.left = Math.max(rect.left, 4) + "px";
      ui.tip.style.top = Math.max(rect.top - 20, 4) + "px";
    }
    const boxes = ui.previewLayer.children;
    for (let i = 0; i < previews.length && i < boxes.length; i++) place(boxes[i], previews[i].getBoundingClientRect());
  }
  function redraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  /* ---- selection --------------------------------------------------------- */
  function preview(selector) {
    previews = [];
    ui.previewLayer.replaceChildren();
    const n = count(selector.trim());
    ui.info.classList.remove("err");
    if (!selector.trim()) {
      ui.info.textContent = "Enter a CSS selector.";
      ui.save.disabled = true;
    } else if (n < 0) {
      ui.info.textContent = "Not a valid CSS selector.";
      ui.info.classList.add("err");
      ui.save.disabled = true;
    } else if (n === 0) {
      ui.info.textContent = "Matches nothing on this page.";
      ui.info.classList.add("err");
      ui.save.disabled = true;
    } else {
      ui.info.textContent = n === 1 ? "1 element on this page will be hidden." : n + " elements on this page will be hidden.";
      ui.save.disabled = false;
      const list = Array.from(document.querySelectorAll(selector.trim())).filter((e) => e !== host).slice(0, MAX_PREVIEW);
      for (const target of list) {
        previews.push(target);
        ui.previewLayer.appendChild(el("div", "pv"));
      }
    }
    redraw();
  }
  function select(node) {
    selected = node;
    trail = [node];
    syncSelection();
  }
  function syncSelection() {
    ui.input.disabled = false;
    ui.input.value = selectorFor(selected);
    ui.wider.disabled = !selected.parentElement || selected.parentElement === document.body;
    ui.narrower.disabled = trail.length <= 1;
    ui.again.disabled = false;
    preview(ui.input.value);
  }
  function wider() {
    if (!selected || !selected.parentElement || selected.parentElement === document.body) return;
    selected = selected.parentElement;
    trail.push(selected);
    syncSelection();
  }
  function narrower() {
    if (trail.length <= 1) return;
    trail.pop();
    selected = trail[trail.length - 1];
    syncSelection();
  }
  function unselect() {
    selected = null;
    trail = [];
    previews = [];
    ui.previewLayer.replaceChildren();
    ui.input.value = "";
    ui.input.disabled = true;
    for (const b of [ui.wider, ui.narrower, ui.again, ui.save]) b.disabled = true;
    ui.info.classList.remove("err");
    ui.info.textContent = "Nothing selected yet.";
    redraw();
  }

  async function save() {
    const selector = ui.input.value.trim();
    if (!selector || count(selector) < 1) return preview(selector);
    let unsafe = false;
    try {
      unsafe = document.documentElement.matches(selector) || document.body.matches(selector);
    } catch (e) {
      unsafe = true;
    }
    if (unsafe) {
      ui.info.textContent = "That would hide the whole page. Pick something smaller.";
      ui.info.classList.add("err");
      return;
    }
    ui.save.disabled = true;
    try {
      await S.addCustomRule(selector, labelFor(selected || document.querySelector(selector)));
      S.kick();
      stop();
    } catch (e) {
      ui.info.textContent = "Could not save the rule: " + e.message;
      ui.info.classList.add("err");
      ui.save.disabled = false;
    }
  }

  /* ---- events (capture phase, so the page doesn't react while picking) ---- */
  function fromUi(event) {
    return event.composedPath().includes(host);
  }
  function onMove(event) {
    if (selected || fromUi(event)) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!target || target === host || target === document.documentElement || target === document.body) return;
    if (target !== hovered) {
      hovered = target;
      redraw();
    }
  }
  function onBlocked(event) {
    if (fromUi(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click" && event.button === 0 && !selected) {
      const target = document.elementFromPoint(event.clientX, event.clientY) || hovered;
      if (target && target !== host && target !== document.documentElement && target !== document.body) select(target);
    }
  }
  function onKey(event) {
    const inInput = event.composedPath()[0] === ui.input;
    // Typing in our selector field: keep Google's "type anywhere to search" away
    // (stopping propagation does not cancel the typing itself).
    if (inInput && event.key !== "Escape" && event.key !== "Enter") {
      event.stopImmediatePropagation();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
      return;
    }
    if (!selected) return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopImmediatePropagation();
      save();
    } else if (!inInput && event.key === "ArrowUp") {
      event.preventDefault();
      event.stopImmediatePropagation();
      wider();
    } else if (!inInput && event.key === "ArrowDown") {
      event.preventDefault();
      event.stopImmediatePropagation();
      narrower();
    }
  }

  function onKeyOther(event) {
    if (fromUi(event)) event.stopImmediatePropagation();
  }

  function start() {
    buildUi();
    window.addEventListener("mousemove", onMove, true);
    for (const type of BLOCKED_EVENTS) window.addEventListener(type, onBlocked, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keypress", onKeyOther, true);
    window.addEventListener("keyup", onKeyOther, true);
    window.addEventListener("scroll", redraw, true);
    window.addEventListener("resize", redraw, true);
  }

  function stop() {
    api.active = false;
    window.removeEventListener("mousemove", onMove, true);
    for (const type of BLOCKED_EVENTS) window.removeEventListener(type, onBlocked, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keypress", onKeyOther, true);
    window.removeEventListener("keyup", onKeyOther, true);
    window.removeEventListener("scroll", redraw, true);
    window.removeEventListener("resize", redraw, true);
    if (frame) cancelAnimationFrame(frame);
    if (host) host.remove();
    host = null;
  }

  start();
})();
