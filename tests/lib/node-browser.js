/*
 * A small in-memory stand-in for Firefox's `browser` API, used to run the
 * extension's background script in Node (tests only, not shipped).
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const EXT = path.resolve(__dirname, "../../extension");
const read = (file) => fs.readFileSync(path.join(EXT, file), "utf8");
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function event() {
  const listeners = [];
  return {
    addListener: (fn) => listeners.push(fn),
    removeListener: (fn) => listeners.splice(listeners.indexOf(fn) >>> 0, 1),
    listeners,
  };
}

function createBrowser({ granted = [], tabs = [] } = {}) {
  const grantedSet = new Set(granted);
  const storageChanged = event();
  const calls = { executeScript: [], insertCSS: [], setIcon: [], setTitle: [], register: [], update: [], unregister: [] };
  const registered = new Map();
  let dynamicRules = [];

  function area(name) {
    const data = {};
    return {
      data,
      async get(keys) {
        if (keys === null || keys === undefined) return clone(data);
        const out = {};
        const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        for (const k of list) if (k in data) out[k] = clone(data[k]);
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: clone(data[k]), newValue: clone(v) };
          data[k] = clone(v);
        }
        for (const fn of storageChanged.listeners) fn(changes, name);
      },
      async remove(keys) {
        const changes = {};
        for (const k of [].concat(keys)) {
          if (!(k in data)) continue;
          changes[k] = { oldValue: data[k] };
          delete data[k];
        }
        for (const fn of storageChanged.listeners) fn(changes, name);
      },
    };
  }

  const onMessage = event();
  const browser = {
    storage: { sync: area("sync"), local: area("local"), onChanged: storageChanged },
    runtime: {
      onInstalled: event(),
      onStartup: event(),
      onMessage,
      async sendMessage(message) {
        for (const fn of onMessage.listeners) {
          const r = fn(message, {});
          if (r) return r;
        }
        return undefined;
      },
      openOptionsPage: async () => {},
    },
    permissions: {
      onAdded: event(),
      onRemoved: event(),
      async getAll() {
        return { origins: Array.from(grantedSet), permissions: [] };
      },
      async contains({ origins = [] }) {
        return origins.every((o) => grantedSet.has(o));
      },
      async request({ origins = [] }) {
        origins.forEach((o) => grantedSet.add(o));
        return true;
      },
    },
    scripting: {
      async getRegisteredContentScripts() {
        return Array.from(registered.values()).map(clone);
      },
      async registerContentScripts(list) {
        for (const s of list) {
          if (registered.has(s.id)) throw new Error("duplicate id " + s.id);
          registered.set(s.id, clone(s));
          calls.register.push(s.id);
        }
      },
      async updateContentScripts(list) {
        for (const s of list) {
          if (!registered.has(s.id)) throw new Error("unknown id " + s.id);
          registered.set(s.id, Object.assign(registered.get(s.id), clone(s)));
          calls.update.push(s.id);
        }
      },
      async unregisterContentScripts(filter) {
        const ids = filter && filter.ids ? filter.ids : Array.from(registered.keys());
        for (const id of ids) {
          registered.delete(id);
          calls.unregister.push(id);
        }
      },
      async executeScript(details) {
        calls.executeScript.push(details);
        const tab = tabs.find((t) => t.id === details.target.tabId);
        if (!tab || !tab.allowed) throw new Error("Missing host permission for the tab");
        if (details.func) return [{ frameId: 0, documentId: "d0", result: { running: !!tab.running, href: tab.url, referrer: "" } }];
        tab.running = true;
        return [{ frameId: 0, documentId: "d0", result: undefined }];
      },
      async insertCSS(details) {
        calls.insertCSS.push(details);
      },
    },
    declarativeNetRequest: {
      async getDynamicRules() {
        return clone(dynamicRules);
      },
      async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
        dynamicRules = dynamicRules.filter((r) => !removeRuleIds.includes(r.id));
        for (const r of addRules) {
          if (dynamicRules.some((x) => x.id === r.id)) throw new Error("duplicate rule id " + r.id);
          dynamicRules.push(clone(r));
        }
      },
    },
    action: {
      async setIcon(details) {
        calls.setIcon.push(details);
      },
      async setTitle(details) {
        calls.setTitle.push(details);
      },
    },
    tabs: {
      async query() {
        return tabs.map((t) => ({ id: t.id, url: t.allowed ? t.url : undefined, discarded: false }));
      },
    },
  };
  return { browser, calls, registered, tabs, getRules: () => clone(dynamicRules), grantedSet };
}

/** Load rules.js + settings.js (+ optionally background.js) into a fresh VM context. */
function loadExtension(browser, { background = true } = {}) {
  const context = {
    browser,
    console,
    URL,
    URLSearchParams,
    crypto: require("crypto").webcrypto,
    setTimeout,
    clearTimeout,
    Promise,
  };
  context.globalThis = context;
  vm.createContext(context);
  const files = ["rules.js", "shared/settings.js"].concat(background ? ["background/background.js"] : []);
  for (const file of files) vm.runInContext(read(file), context, { filename: file });
  return context;
}

module.exports = { createBrowser, loadExtension, read, EXT };
