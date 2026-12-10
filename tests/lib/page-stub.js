/*
 * Injected into test pages (Chromium has no `browser` namespace for pages):
 * an in-memory storage.sync/local with onChanged events, enough for
 * shared/settings.js and content/content.js. Tests only, not shipped.
 *
 * Inputs (set by the test before this script):
 *   window.__NG_TEST_STORAGE  initial storage.sync contents
 *   window.__NG_TEST_FLAGS    feature flags (simulates the registered flag files)
 */
(function () {
  "use strict";
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const listeners = new Set();
  function fire(changes, name) {
    if (!Object.keys(changes).length) return;
    setTimeout(() => {
      for (const fn of listeners) fn(changes, name);
    }, 0);
  }
  function area(name, data) {
    return {
      get(keys) {
        let out = {};
        if (keys === null || keys === undefined) out = clone(data);
        else if (typeof keys === "string") {
          if (keys in data) out[keys] = clone(data[keys]);
        } else if (Array.isArray(keys)) {
          for (const k of keys) if (k in data) out[k] = clone(data[k]);
        } else {
          for (const [k, d] of Object.entries(keys)) out[k] = k in data ? clone(data[k]) : d;
        }
        return Promise.resolve(out);
      },
      set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: clone(data[k]), newValue: clone(v) };
          data[k] = clone(v);
        }
        fire(changes, name);
        return Promise.resolve();
      },
      remove(keys) {
        const changes = {};
        for (const k of [].concat(keys)) {
          if (!(k in data)) continue;
          changes[k] = { oldValue: data[k] };
          delete data[k];
        }
        fire(changes, name);
        return Promise.resolve();
      },
    };
  }
  const sync = Object.assign({}, window.__NG_TEST_STORAGE || {});
  window.browser = {
    storage: {
      sync: area("sync", sync),
      local: area("local", {}),
      onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
    },
    runtime: { sendMessage: () => Promise.resolve({ ok: true }) },
  };
  const flags = window.__NG_TEST_FLAGS || [];
  if (flags.length) window.NG_FLAGS = new Set(flags);
})();
