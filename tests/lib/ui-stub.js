/*
 * `browser` stand-in for the popup / options page tests (tests only).
 * Records permission requests together with whether they happened during a
 * user gesture (synchronously inside a click/change handler), which is what
 * Firefox requires for permissions.request().
 *
 * Inputs: window.__UI_TEST = { storage, granted: [...], deny: bool, tabUrl, stats }
 */
(function () {
  "use strict";
  const cfg = window.__UI_TEST || {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const storageListeners = new Set();
  const permAdded = new Set();
  const permRemoved = new Set();
  const granted = new Set(cfg.granted || []);
  window.__log = { requests: [], messages: [], executed: [] };

  // Gesture tracking: true only while a click/change event is being dispatched.
  let gesture = false;
  for (const type of ["click", "change", "input", "keydown"]) {
    window.addEventListener(type, () => (gesture = true), true);
    window.addEventListener(type, () => (gesture = false), false);
  }

  function fire(changes, name) {
    if (!Object.keys(changes).length) return;
    setTimeout(() => storageListeners.forEach((fn) => fn(changes, name)), 0);
  }
  function area(name, data) {
    return {
      get(keys) {
        if (keys === null || keys === undefined) return Promise.resolve(clone(data));
        const out = {};
        for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]);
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
  const sync = Object.assign({}, cfg.storage || {});
  const local = {};
  window.__sync = sync;

  window.browser = {
    storage: {
      sync: area("sync", sync),
      local: area("local", local),
      onChanged: { addListener: (fn) => storageListeners.add(fn), removeListener: (fn) => storageListeners.delete(fn) },
    },
    permissions: {
      getAll: () => Promise.resolve({ origins: Array.from(granted), permissions: [] }),
      contains: ({ origins = [] }) => Promise.resolve(origins.every((o) => granted.has(o))),
      request({ origins = [] }) {
        window.__log.requests.push({ origins: origins.slice(), gesture });
        if (!gesture) return Promise.reject(new Error("permissions.request may only be called from a user input handler"));
        if (window.__UI_TEST.deny) return Promise.resolve(false);
        origins.forEach((o) => granted.add(o));
        setTimeout(() => permAdded.forEach((fn) => fn({ origins })), 0);
        return Promise.resolve(true);
      },
      onAdded: { addListener: (fn) => permAdded.add(fn) },
      onRemoved: { addListener: (fn) => permRemoved.add(fn) },
    },
    tabs: {
      query: () => Promise.resolve(cfg.tabUrl ? [{ id: 7, url: cfg.tabUrl }] : [{ id: 7 }]),
    },
    scripting: {
      executeScript(details) {
        window.__log.executed.push(details);
        if (details.func) return Promise.resolve([{ frameId: 0, result: cfg.stats || null }]);
        return Promise.resolve([{ frameId: 0 }]);
      },
    },
    runtime: {
      sendMessage(message) {
        window.__log.messages.push(message);
        return Promise.resolve({ ok: true });
      },
      openOptionsPage: () => Promise.resolve(),
    },
  };
})();
