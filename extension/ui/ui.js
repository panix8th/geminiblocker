/*
 * No Gemini — ui/ui.js
 * Shared controls for the toolbar popup and the options page:
 * pause switch, "Turn all on" / "Turn all off" (+ undo), one toggle per
 * feature grouped into Homepage / Results / Other, the permission banner,
 * the hidden-elements counter, custom rules (element picker) and debug mode.
 * The options page additionally gets selector editing and export / import.
 *
 * Host permissions are requested from the click handler itself (the click is
 * the user gesture Firefox requires), before any await.
 */
(function () {
  "use strict";

  const R = globalThis.NG_RULES;
  const S = globalThis.NGSettings;

  /* ---- tiny DOM helper (no innerHTML anywhere) ---------------------------- */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") el.className = value;
      else if (key === "text") el.textContent = value;
      else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
      else if (key in el && typeof value !== "string") el[key] = value;
      else el.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  function switchInput(label) {
    return h("input", { type: "checkbox", role: "switch", class: "switch", "aria-label": label || null });
  }

  /**
   * Build the UI into `root`.
   * @param {HTMLElement} root
   * @param {{mode: "popup"|"options"}} options
   */
  async function mount(root, options) {
    const mode = options && options.mode === "options" ? "options" : "popup";
    const state = { settings: null, granted: new Set(), missing: [], tab: null, stats: null, undo: null };
    const els = { features: new Map() };
    let statsTimer = 0;
    let rulesKey = "";

    /* ---- permissions -------------------------------------------------- */
    /** Call from a click handler, before any await (user gesture). */
    function askPermission(origins) {
      const wanted = origins.filter((o) => !state.granted.has(o));
      if (!wanted.length) return Promise.resolve(true);
      let promise;
      try {
        promise = browser.permissions.request({ origins: wanted });
      } catch (e) {
        return Promise.resolve(false);
      }
      return promise.then(
        (granted) => {
          refreshPermissions().then(S.kick);
          return granted;
        },
        () => false
      );
    }

    async function refreshPermissions() {
      const all = await browser.permissions.getAll();
      state.granted = new Set(all.origins || []);
      const required = state.settings ? S.requiredOrigins(state.settings) : [];
      state.missing = required.filter((o) => !state.granted.has(o));
      if (state.missing.length && (await browser.permissions.contains({ origins: required }))) state.missing = [];
      render();
    }

    /* ---- header ----------------------------------------------------------- */
    const pause = switchInput("Pause");
    const stateText = h("p", { class: "state" });
    const header = h(
      "header",
      { class: "top" },
      h("img", { class: "logo", src: "../icons/icon-on.svg", alt: "", width: 32, height: 32 }),
      h("div", { class: "brand" }, h("h1", { text: "No Gemini" }), stateText),
      h("label", { class: "pause" }, h("span", { text: "Pause" }), pause)
    );
    pause.addEventListener("change", () => {
      // Un-pausing: make sure access is there for what is switched on.
      if (!pause.checked && state.settings) askPermission(S.requiredOrigins(state.settings));
      S.setPaused(pause.checked).then(S.kick);
    });

    /* ---- bulk actions ------------------------------------------------------- */
    const allOn = h("button", { type: "button", text: "Turn all on" });
    const allOff = h("button", { type: "button", text: "Turn all off" });
    const undo = h("button", { type: "button", class: "link", text: "Undo", hidden: true, title: "Restore the toggles from before the last “Turn all on/off”" });
    const bulk = h("div", { class: "bulk" }, allOn, allOff, undo);
    allOn.addEventListener("click", () => {
      askPermission(S.originsFor(R.FEATURES.map((f) => f.id)));
      const before = state.settings;
      S.saveUndo(before).then(() => S.setAll(true)).then(S.kick);
    });
    allOff.addEventListener("click", () => {
      const before = state.settings;
      S.saveUndo(before).then(() => S.setAll(false)).then(S.kick);
    });
    undo.addEventListener("click", () => {
      const snapshot = state.undo;
      if (!snapshot) return;
      const ids = Object.keys(snapshot.features).filter((id) => snapshot.features[id]);
      if (ids.length) askPermission(S.originsFor(ids));
      S.setFeatures(snapshot.features).then(() => S.clearUndo()).then(S.kick);
    });

    /* ---- banners ---------------------------------------------------------- */
    const grant = h("button", { type: "button", class: "primary", text: "Grant access to Google" });
    const permBanner = h(
      "div",
      { class: "banner warn", hidden: true, role: "status" },
      h("p", { text: "No Gemini has no access to Google right now, so it can't change anything there. Your toggles are kept." }),
      grant
    );
    grant.addEventListener("click", () => {
      askPermission(state.missing.length ? state.missing : R.HOSTS.origins.google);
    });
    const pausedBanner = h("div", { class: "banner info", hidden: true, role: "status", text: "Paused: Google is shown unchanged. Your toggles are kept." });

    /* ---- counter (popup) ---------------------------------------------------- */
    const counter = h("div", { class: "counter", role: "status" });

    /* ---- feature groups --------------------------------------------------- */
    const groups = R.GROUPS.map((group) => {
      const list = h("ul", { class: "features" });
      for (const f of R.FEATURES.filter((x) => x.group === group.id)) {
        const input = switchInput();
        input.id = "f-" + f.id;
        const count = h("span", { class: "count", hidden: true, title: "Hidden on this tab" });
        const row = h(
          "li",
          { class: "feature", "data-id": f.id },
          h(
            "label",
            { for: input.id },
            input,
            h("span", { class: "num", text: String(f.num) }),
            h("span", { class: "txt" }, h("span", { class: "title", text: f.title }), h("span", { class: "desc", text: f.desc })),
            count
          )
        );
        input.addEventListener("change", () => {
          if (input.checked) askPermission(S.originsFor([f.id]));
          S.setFeature(f.id, input.checked).then(() => S.clearUndo()).then(S.kick);
        });
        els.features.set(f.id, { input, count, row });
        list.append(row);
      }
      return h("section", { class: "group" }, h("h2", { text: group.title }), list);
    });

    /* ---- custom rules ------------------------------------------------------- */
    const pick = h("button", { type: "button", text: "Pick element to hide" });
    const pickNote = h("p", { class: "hint" });
    const rulesList = h("ul", { class: "rules" });
    const rulesEmpty = h("p", { class: "hint", text: "No custom rules yet. Use “Pick element to hide” on a Google page when Google ships something new before the built-in rules catch up." });
    const custom = h(
      "section",
      { class: "group custom" },
      h("div", { class: "group-head" }, h("h2", { text: "Custom rules" }), mode === "popup" ? pick : null),
      mode === "options" ? h("p", { class: "hint", text: "Open the toolbar popup on a Google page and use “Pick element to hide” to add rules. Each rule can be switched on and off, edited and deleted here." }) : null,
      pickNote,
      rulesList,
      rulesEmpty
    );
    pick.addEventListener("click", () => {
      const tab = state.tab;
      if (!tab || !tab.google) return;
      pick.disabled = true;
      askPermission(R.HOSTS.origins.google) // the rule needs access to work afterwards
        .then(() => browser.scripting.executeScript({ target: { tabId: tab.id }, files: ["rules.js", "shared/settings.js", "content/picker.js"] }))
        .then(
          () => window.close(),
          (e) => {
            pick.disabled = false;
            pickNote.textContent = "Can't pick on this page: " + (e && e.message ? e.message : e);
          }
        );
    });

    function renderRules() {
      const rules = state.settings.customRules;
      const key = JSON.stringify(rules);
      if (key !== rulesKey) {
        rulesKey = key;
        rulesList.replaceChildren(...rules.map(ruleRow));
      }
      rulesEmpty.hidden = rules.length > 0;
      for (const li of rulesList.children) {
        const n = state.stats && state.stats.byFeature ? state.stats.byFeature["c:" + li.dataset.id] || 0 : 0;
        const badge = li.querySelector(".count");
        badge.hidden = !n;
        badge.textContent = String(n);
      }
    }

    function ruleRow(rule) {
      const toggle = switchInput("Rule on/off");
      toggle.checked = rule.enabled;
      toggle.addEventListener("change", () => {
        if (toggle.checked) askPermission(R.HOSTS.origins.google);
        S.updateCustomRule(rule.id, { enabled: toggle.checked }).then(S.kick);
      });
      const remove = h("button", { type: "button", class: "icon danger", title: "Delete rule", "aria-label": "Delete rule", text: "✕" });
      remove.addEventListener("click", () => S.removeCustomRule(rule.id).then(S.kick));
      const title = h("span", { class: "title", text: rule.label || "Custom rule" });
      let selector;
      if (mode === "options") {
        selector = h("input", { type: "text", class: "sel-edit", value: rule.selector, spellcheck: "false", "aria-label": "CSS selector" });
        const error = h("span", { class: "error", hidden: true });
        selector.addEventListener("change", () => {
          const value = selector.value.trim();
          if (!S.isValidSelector(value) || !value) {
            error.hidden = false;
            error.textContent = "Not a valid CSS selector.";
            return;
          }
          error.hidden = true;
          S.updateCustomRule(rule.id, { selector: value }).then(S.kick, (e) => {
            error.hidden = false;
            error.textContent = e.message;
          });
        });
        return h("li", { class: "rule", "data-id": rule.id }, toggle, h("div", { class: "txt" }, title, selector, error), h("span", { class: "count", hidden: true }), remove);
      }
      selector = h("code", { class: "sel", text: rule.selector, title: rule.selector });
      return h("li", { class: "rule", "data-id": rule.id }, toggle, h("div", { class: "txt" }, title, selector), h("span", { class: "count", hidden: true }), remove);
    }

    /* ---- debug mode ------------------------------------------------------- */
    const debug = switchInput();
    debug.id = "debug";
    const advanced = h(
      "section",
      { class: "group" },
      h("h2", { text: "Advanced" }),
      h(
        "ul",
        { class: "features" },
        h(
          "li",
          { class: "feature" },
          h(
            "label",
            { for: "debug" },
            debug,
            h("span", { class: "num", text: "⚙" }),
            h(
              "span",
              { class: "txt" },
              h("span", { class: "title", text: "Debug mode" }),
              h("span", { class: "desc", text: "Outline every match in red with a label (feature number and id) instead of hiding it." })
            )
          )
        )
      )
    );
    debug.addEventListener("change", () => S.setDebug(debug.checked).then(S.kick));

    /* ---- backup (options page) ----------------------------------------------- */
    let backup = null;
    if (mode === "options") {
      const exportBtn = h("button", { type: "button", text: "Export settings…" });
      const importBtn = h("button", { type: "button", text: "Import settings…" });
      const file = h("input", { type: "file", accept: "application/json,.json", hidden: true });
      const status = h("p", { class: "hint", role: "status" });
      exportBtn.addEventListener("click", () => {
        const data = S.exportData(state.settings);
        const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = h("a", { href: url, download: "no-gemini-settings-" + new Date().toISOString().slice(0, 10) + ".json" });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status.classList.remove("error");
        status.textContent = "Exported.";
      });
      importBtn.addEventListener("click", () => file.click());
      file.addEventListener("change", async () => {
        const chosen = file.files && file.files[0];
        file.value = "";
        if (!chosen) return;
        try {
          if (chosen.size > 512 * 1024) throw new Error("the file is larger than 512 KB.");
          const parsed = S.parseImport(JSON.parse(await chosen.text()));
          await S.replaceAll(parsed.settings);
          await S.clearUndo();
          S.kick();
          const on = Object.values(parsed.settings.features).filter(Boolean).length;
          status.classList.remove("error");
          status.textContent =
            "Imported: " + on + " toggle" + (on === 1 ? "" : "s") + " on, " + parsed.settings.customRules.length + " custom rule" +
            (parsed.settings.customRules.length === 1 ? "" : "s") + (parsed.skipped ? ", " + parsed.skipped + " invalid rule(s) skipped" : "") + ".";
        } catch (e) {
          status.classList.add("error");
          status.textContent = "Import failed: " + (e && e.message ? e.message : e);
        }
      });
      backup = h(
        "section",
        { class: "group" },
        h("h2", { text: "Backup" }),
        h("p", { class: "hint", text: "Settings are saved in Firefox Sync storage. Export them to a JSON file or import a file exported before." }),
        h("div", { class: "bulk" }, exportBtn, importBtn, file),
        status
      );
    }

    /* ---- footer ----------------------------------------------------------- */
    let footer = null;
    if (mode === "popup") {
      const optionsLink = h("button", { type: "button", class: "link", text: "Options, export & import" });
      optionsLink.addEventListener("click", () => {
        browser.runtime.openOptionsPage();
        window.close();
      });
      footer = h("footer", null, optionsLink);
    }

    // (replaceChildren would turn null into the text "null": filter the optional parts)
    root.replaceChildren(
      ...[header, bulk, permBanner, pausedBanner, mode === "popup" ? counter : null, ...groups, custom, advanced, backup, footer].filter(Boolean)
    );

    /* ---- render ----------------------------------------------------------------- */
    function render() {
      const s = state.settings;
      if (!s) return;
      const enabled = R.FEATURES.filter((f) => s.features[f.id]).length;
      pause.checked = s.paused;
      debug.checked = s.debug;
      stateText.textContent = s.paused ? "Paused" : enabled ? enabled + " of " + R.FEATURES.length + " on" : "Everything off";
      document.documentElement.classList.toggle("paused", s.paused);
      for (const f of R.FEATURES) {
        const item = els.features.get(f.id);
        item.input.checked = s.features[f.id];
        const n = state.stats && state.stats.byFeature ? state.stats.byFeature[f.id] || 0 : 0;
        item.count.hidden = !n;
        item.count.textContent = String(n);
      }
      allOn.disabled = enabled === R.FEATURES.length;
      allOff.disabled = enabled === 0;
      const undoDiffers = state.undo && R.FEATURES.some((f) => !!state.undo.features[f.id] !== s.features[f.id]);
      undo.hidden = !undoDiffers;
      const anything = enabled > 0 || s.customRules.length > 0;
      permBanner.hidden = !(anything && state.missing.length);
      pausedBanner.hidden = !s.paused;
      renderRules();
      renderCounter();
      if (mode === "popup") {
        pick.disabled = !(state.tab && state.tab.google);
        pick.title = pick.disabled ? "Open a Google Search page first" : "Click an element on the page to hide it";
      }
    }

    function renderCounter() {
      if (mode !== "popup") return;
      const s = state.settings;
      if (!state.tab || !state.tab.google) {
        counter.textContent = "Open a Google Search page to see what No Gemini hides there.";
      } else if (s && s.paused) {
        counter.textContent = "Paused on all pages.";
      } else if (state.stats && typeof state.stats.total === "number") {
        const t = state.stats.total;
        counter.textContent = (state.stats.debug ? "Matches on this tab (debug, outlined): " : "Hidden on this tab: ") + t + (state.stats.added ? " · Google Search button added" : "");
      } else if (state.missing.length) {
        counter.textContent = "No access to this tab yet.";
      } else {
        counter.textContent = "Nothing hidden on this tab.";
      }
    }

    /* ---- data loading ------------------------------------------------------------ */
    async function loadSettings() {
      state.settings = await S.load();
      state.undo = await S.loadUndo();
    }

    async function loadTab() {
      if (mode !== "popup") return;
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        state.tab = tab ? { id: tab.id, google: !!(tab.url && R.pageType(tab.url, "")) } : null;
      } catch (e) {
        state.tab = null;
      }
    }

    async function loadStats() {
      if (mode !== "popup" || !state.tab || !state.tab.google) return;
      try {
        const results = await browser.scripting.executeScript({
          target: { tabId: state.tab.id, allFrames: true },
          func: () => (globalThis.__nogemini && globalThis.__nogemini.stats ? globalThis.__nogemini.stats() : null),
        });
        let total = null;
        let added = 0;
        let debugMode = false;
        const byFeature = {};
        for (const r of results) {
          const st = r && r.result;
          if (!st) continue;
          total = (total || 0) + st.total;
          added += st.added || 0;
          debugMode = debugMode || st.debug;
          for (const [k, v] of Object.entries(st.byFeature || {})) byFeature[k] = (byFeature[k] || 0) + v;
        }
        state.stats = total === null ? null : { total, added, byFeature, debug: debugMode };
      } catch (e) {
        state.stats = null;
      }
      render();
    }

    function scheduleStats() {
      if (mode !== "popup") return;
      clearTimeout(statsTimer);
      statsTimer = setTimeout(loadStats, 350); // let the page apply the change first
    }

    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "sync") {
        loadSettings().then(refreshPermissions).then(scheduleStats);
      } else if (area === "local" && changes.undo) {
        S.loadUndo().then((u) => {
          state.undo = u;
          render();
        });
      }
    });
    browser.permissions.onAdded.addListener(() => refreshPermissions().then(scheduleStats));
    browser.permissions.onRemoved.addListener(() => refreshPermissions());

    await Promise.all([loadSettings(), loadTab()]);
    await refreshPermissions();
    await loadStats();
    render();
  }

  globalThis.NGUI = Object.freeze({ mount });
})();
