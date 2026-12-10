/*
 * No Gemini — shared/settings.js
 * Reading and writing settings in browser.storage.sync, shared by the
 * background script, the popup, the options page and the content script.
 *
 * Storage layout (storage.sync, small keys so a single toggle is one write):
 *   "f:<featureId>"  boolean   – a feature toggle (missing = off)
 *   "paused"         boolean   – pause switch (missing = not paused)
 *   "debug"          boolean   – debug mode (missing = off)
 *   "cr:<ruleId>"    object    – a custom rule from the element picker
 *                                { selector, label, enabled, created }
 * Everything defaults to OFF: a fresh install has no keys at all.
 *
 * storage.local (this device only):
 *   "undo"           { features: {id: bool}, at }  – state before the last
 *                                                    "Turn all on/off"
 *   "dnrSig"         string – signature of the installed redirect rules
 */
(function () {
  "use strict";
  if (globalThis.NGSettings) return;

  const R = globalThis.NG_RULES;
  const FEATURE_PREFIX = "f:";
  const RULE_PREFIX = "cr:";
  const MAX_RULES = 200;
  const MAX_SELECTOR = 1000;

  const sync = () => browser.storage.sync;
  const local = () => browser.storage.local;

  /** Turn whatever is stored into a complete, validated settings object. */
  function normalize(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const features = {};
    for (const f of R.FEATURES) features[f.id] = data[FEATURE_PREFIX + f.id] === true;
    const customRules = [];
    for (const [key, value] of Object.entries(data)) {
      if (!key.startsWith(RULE_PREFIX)) continue;
      const rule = cleanRule(value, key.slice(RULE_PREFIX.length));
      if (rule) customRules.push(rule);
    }
    customRules.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
    return { features, paused: data.paused === true, debug: data.debug === true, customRules };
  }

  /** Validate one custom rule; returns null if unusable. */
  function cleanRule(value, id) {
    if (!value || typeof value !== "object") return null;
    if (typeof id !== "string" || !/^[a-z0-9]{4,40}$/i.test(id)) return null;
    if (typeof value.selector !== "string") return null;
    const selector = value.selector.trim();
    if (!selector || selector.length > MAX_SELECTOR || !isValidSelector(selector)) return null;
    return {
      id,
      selector,
      label: typeof value.label === "string" ? value.label.slice(0, 120) : "",
      enabled: value.enabled !== false,
      created: Number.isFinite(Number(value.created)) ? Number(value.created) : 0,
    };
  }

  /** True if the browser accepts the string as a CSS selector. */
  function isValidSelector(selector) {
    if (typeof document === "undefined") return true;
    try {
      document.createDocumentFragment().querySelector(selector);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function load() {
    return normalize(await sync().get(null));
  }

  /** What is effectively switched on (nothing while paused). */
  function plan(settings) {
    const active = settings.paused ? [] : R.FEATURES.filter((f) => settings.features[f.id]).map((f) => f.id);
    const customOn = !settings.paused && settings.customRules.some((r) => r.enabled);
    return { active, customOn, anyOn: active.length > 0 || customOn };
  }

  /** Host permission patterns needed by a list of feature ids. */
  function originsFor(featureIds) {
    const needs = new Set();
    for (const id of featureIds) {
      const f = R.feature(id);
      if (f) for (const n of f.needs) needs.add(n);
    }
    const origins = [];
    for (const n of needs) origins.push(...(R.HOSTS.origins[n] || []));
    return origins;
  }

  /** Host permissions needed for the current settings (custom rules need Google). */
  function requiredOrigins(settings) {
    const ids = R.FEATURES.filter((f) => settings.features[f.id]).map((f) => f.id);
    const origins = originsFor(ids);
    if (settings.customRules.length && !ids.some((id) => R.feature(id).needs.includes("google"))) {
      origins.push(...R.HOSTS.origins.google);
    }
    return origins;
  }

  function setFeature(id, on) {
    if (!R.feature(id)) return Promise.resolve();
    return sync().set({ [FEATURE_PREFIX + id]: on === true });
  }

  function setFeatures(map) {
    const out = {};
    for (const [id, on] of Object.entries(map || {})) if (R.feature(id)) out[FEATURE_PREFIX + id] = on === true;
    return sync().set(out);
  }

  function setAll(on) {
    return setFeatures(Object.fromEntries(R.FEATURES.map((f) => [f.id, on])));
  }

  function setPaused(on) {
    return sync().set({ paused: on === true });
  }

  function setDebug(on) {
    return sync().set({ debug: on === true });
  }

  function newId() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 12);
  }

  async function addCustomRule(selector, label) {
    const rule = cleanRule({ selector, label, enabled: true, created: Date.now() }, newId());
    if (!rule) throw new Error("Invalid selector");
    const { customRules } = await load();
    if (customRules.length >= MAX_RULES) throw new Error("Too many custom rules");
    await sync().set({ [RULE_PREFIX + rule.id]: { selector: rule.selector, label: rule.label, enabled: true, created: rule.created } });
    return rule.id;
  }

  async function updateCustomRule(id, patch) {
    const key = RULE_PREFIX + id;
    const current = (await sync().get(key))[key];
    if (!current) return;
    const next = cleanRule(Object.assign({}, current, patch), id);
    if (!next) throw new Error("Invalid selector");
    await sync().set({ [key]: { selector: next.selector, label: next.label, enabled: next.enabled, created: next.created } });
  }

  function removeCustomRule(id) {
    return sync().remove(RULE_PREFIX + id);
  }

  /* ---- Undo for "Turn all on" / "Turn all off" ---------------------------- */
  async function saveUndo(settings) {
    await local().set({ undo: { features: Object.assign({}, settings.features), at: Date.now() } });
  }

  async function loadUndo() {
    const { undo } = await local().get("undo");
    return undo && typeof undo === "object" && undo.features ? undo : null;
  }

  function clearUndo() {
    return local().remove("undo");
  }

  /* ---- Export / import ------------------------------------------------------ */
  function exportData(settings) {
    return {
      app: "no-gemini",
      format: 1,
      exportedAt: new Date().toISOString(),
      paused: settings.paused,
      debug: settings.debug,
      features: Object.assign({}, settings.features),
      customRules: settings.customRules.map((r) => ({ selector: r.selector, label: r.label, enabled: r.enabled })),
    };
  }

  /**
   * Validate an imported JSON object. Unknown features are ignored, invalid
   * custom rules are skipped. Throws if the file is not a No Gemini export.
   * @returns {{settings: object, skipped: number}}
   */
  function parseImport(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Not a settings file.");
    if (obj.app !== undefined && obj.app !== "no-gemini") throw new Error("This file is not a No Gemini export.");
    if (!obj.features || typeof obj.features !== "object") throw new Error("The file has no feature settings.");
    const features = {};
    for (const f of R.FEATURES) features[f.id] = obj.features[f.id] === true;
    const customRules = [];
    let skipped = 0;
    const list = Array.isArray(obj.customRules) ? obj.customRules.slice(0, MAX_RULES) : [];
    list.forEach((r, i) => {
      const rule = cleanRule(Object.assign({ created: Date.now() + i }, r), newId());
      if (rule) customRules.push(rule);
      else skipped++;
    });
    return { settings: { features, paused: obj.paused === true, debug: obj.debug === true, customRules }, skipped };
  }

  /** Replace all stored settings (used by import). */
  async function replaceAll(settings) {
    const current = await sync().get(null);
    const stale = Object.keys(current).filter((k) => k.startsWith(RULE_PREFIX) || k.startsWith(FEATURE_PREFIX));
    if (stale.length) await sync().remove(stale);
    const out = { paused: settings.paused === true, debug: settings.debug === true };
    for (const f of R.FEATURES) out[FEATURE_PREFIX + f.id] = settings.features[f.id] === true;
    for (const r of settings.customRules) {
      out[RULE_PREFIX + r.id] = { selector: r.selector, label: r.label, enabled: r.enabled, created: r.created };
    }
    await sync().set(out);
  }

  /** Ask the background script to re-sync now (storage events may not wake it). */
  function kick() {
    return browser.runtime.sendMessage({ type: "nogemini:sync" }).catch(() => {});
  }

  globalThis.NGSettings = Object.freeze({
    load,
    normalize,
    plan,
    originsFor,
    requiredOrigins,
    setFeature,
    setFeatures,
    setAll,
    setPaused,
    setDebug,
    addCustomRule,
    updateCustomRule,
    removeCustomRule,
    saveUndo,
    loadUndo,
    clearUndo,
    exportData,
    parseImport,
    replaceAll,
    isValidSelector,
    kick,
  });
})();
