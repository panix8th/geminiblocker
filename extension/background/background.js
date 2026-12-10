/*
 * No Gemini — background/background.js (Manifest V3 event page)
 * =====================================================================
 * Keeps Firefox in sync with the settings:
 *   1. Content scripts: registered with scripting.registerContentScripts
 *      (runAt document_start) ONLY while a feature that needs them is on.
 *      The registration lists one small flag file per enabled feature, so the
 *      content script knows what to do before the first paint. With all
 *      toggles off (or paused) nothing is registered: zero effect on Google.
 *   2. Redirect rules (features #12, #14, #15): dynamic declarativeNetRequest
 *      rules, installed only while their toggle is on.
 *   3. Toolbar icon: colored while anything is active, grey otherwise.
 *   4. Open Google tabs: when a feature is switched on, the content script is
 *      injected into tabs that don't have it yet (live, no reload). Tabs that
 *      already run it update themselves through storage.onChanged.
 *
 * No network requests, no analytics, nothing leaves the browser.
 */
"use strict";

const R = globalThis.NG_RULES;
const S = globalThis.NGSettings;

const CONTENT_JS = ["rules.js", "shared/settings.js", "content/content.js"];
const CONTENT_CSS = ["content/content.css"];
const SCRIPT_ID = { search: "nogemini-search", ogs: "nogemini-ogs" };
const ICON = {
  on: { 16: "/icons/icon-on.svg", 32: "/icons/icon-on.svg" },
  off: { 16: "/icons/icon-off.svg", 32: "/icons/icon-off.svg" },
};

/* ---- serialised, coalesced sync state (declared before anything calls requestSync) ---- */
let queue = Promise.resolve();
let queued = false;

/* ---- event listeners (registered synchronously so they can wake the event page) ---- */
browser.runtime.onInstalled.addListener(() => requestSync());
browser.runtime.onStartup.addListener(() => requestSync());
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "sync") requestSync();
});
browser.permissions.onAdded.addListener(() => requestSync());
browser.permissions.onRemoved.addListener(() => requestSync());
browser.runtime.onMessage.addListener((message) => {
  if (message && message.type === "nogemini:sync") return requestSync().then(() => ({ ok: true }));
  return undefined;
});

// The event page also starts when the add-on is enabled or reloaded: sync then too.
requestSync();

/* ---- serialised, coalesced sync ------------------------------------------------ */
function requestSync() {
  if (queued) return queue;
  queued = true;
  queue = queue.then(async () => {
    queued = false;
    try {
      await syncNow();
    } catch (e) {
      console.error("[No Gemini] sync failed:", e);
    }
  });
  return queue;
}

async function syncNow() {
  const settings = await S.load();
  const plan = S.plan(settings);
  const defs = contentScriptDefs(settings, plan);
  await syncContentScripts(defs);
  await syncRedirects(plan);
  await syncIcon(settings, plan);
  await injectIntoOpenTabs(defs);
}

/* ---- 1. content scripts --------------------------------------------------------- */
function flagFile(id) {
  return "content/flags/" + id + ".js";
}

/** The registrations we want for these settings (empty when nothing is on). */
function contentScriptDefs(settings, plan) {
  const defs = [];
  const debug = settings.debug ? [flagFile("_debug")] : [];
  const onPages = (pages) => plan.active.filter((id) => R.feature(id).pages.some((p) => pages.includes(p)));

  const searchIds = onPages(["home", "search"]);
  if (searchIds.length || plan.customOn) {
    defs.push({
      id: SCRIPT_ID.search,
      matches: R.HOSTS.pagePatterns,
      js: searchIds.map(flagFile).concat(debug, CONTENT_JS),
      css: CONTENT_CSS,
      runAt: "document_start",
      allFrames: false,
      persistAcrossSessions: true,
    });
  }
  const ogsIds = onPages(["ogs"]);
  if (ogsIds.length) {
    defs.push({
      id: SCRIPT_ID.ogs,
      matches: R.HOSTS.ogsPatterns,
      js: ogsIds.map(flagFile).concat(debug, CONTENT_JS),
      css: CONTENT_CSS,
      runAt: "document_start",
      allFrames: true, // the apps launcher is an iframe
      persistAcrossSessions: true,
    });
  }
  return defs;
}

function relativeFiles(list) {
  return (list || []).map((f) => String(f).replace(/^[a-z-]+:\/\/[^/]+\//i, "").replace(/^\//, ""));
}

function sameDef(current, wanted) {
  return (
    JSON.stringify(relativeFiles(current.js)) === JSON.stringify(wanted.js) &&
    JSON.stringify(relativeFiles(current.css)) === JSON.stringify(wanted.css) &&
    JSON.stringify(current.matches || []) === JSON.stringify(wanted.matches) &&
    !!current.allFrames === wanted.allFrames &&
    (current.runAt || "document_idle") === wanted.runAt
  );
}

async function syncContentScripts(defs) {
  const current = await browser.scripting.getRegisteredContentScripts();
  const wanted = new Map(defs.map((d) => [d.id, d]));
  const stale = current.filter((c) => !wanted.has(c.id)).map((c) => c.id);
  if (stale.length) await browser.scripting.unregisterContentScripts({ ids: stale });
  for (const def of defs) {
    const existing = current.find((c) => c.id === def.id);
    if (!existing) {
      await browser.scripting.registerContentScripts([def]);
    } else if (!sameDef(existing, def)) {
      try {
        await browser.scripting.updateContentScripts([def]);
      } catch (e) {
        await browser.scripting.unregisterContentScripts({ ids: [def.id] });
        await browser.scripting.registerContentScripts([def]);
      }
    }
  }
}

/* ---- 2. redirect rules ------------------------------------------------------------ */
async function syncRedirects(plan) {
  const wanted = R.redirectRulesFor(plan.active);
  const signature = JSON.stringify(wanted);
  const installed = await browser.declarativeNetRequest.getDynamicRules();
  const { dnrSig } = await browser.storage.local.get("dnrSig");
  const ids = (rules) => rules.map((r) => r.id).sort((a, b) => a - b).join(",");
  if (dnrSig === signature && ids(installed) === ids(wanted)) return;
  await browser.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: installed.map((r) => r.id),
    addRules: wanted,
  });
  await browser.storage.local.set({ dnrSig: signature });
}

/* ---- 3. toolbar icon ------------------------------------------------------------------ */
async function syncIcon(settings, plan) {
  await browser.action.setIcon({ path: plan.anyOn ? ICON.on : ICON.off });
  let title = "No Gemini — everything off";
  if (settings.paused) title = "No Gemini — paused";
  else if (plan.anyOn) {
    const n = plan.active.length;
    title = "No Gemini — " + n + " feature" + (n === 1 ? "" : "s") + " on" + (plan.customOn ? " + custom rules" : "");
  }
  await browser.action.setTitle({ title });
}

/* ---- 4. live injection into Google tabs that are already open ------------------ */
async function injectIntoOpenTabs(defs) {
  if (!defs.length) return; // running scripts switch themselves off via storage.onChanged
  const want = {
    search: defs.some((d) => d.id === SCRIPT_ID.search),
    ogs: defs.some((d) => d.id === SCRIPT_ID.ogs),
  };
  let tabs = [];
  try {
    tabs = await browser.tabs.query({});
  } catch (e) {
    return;
  }
  for (const tab of tabs) {
    // tab.url is only visible for tabs we have host permission for.
    if (!tab.url || tab.discarded || !R.pageType(tab.url, "")) continue;
    await ensureInjected(tab.id, want);
  }
}

/** Inject the engine into the frames of a tab that should run it but don't yet. */
async function ensureInjected(tabId, want) {
  let results;
  try {
    results = await browser.scripting.executeScript({
      target: { tabId, allFrames: want.ogs },
      func: () => ({
        running: typeof globalThis.__nogemini === "object" && globalThis.__nogemini !== null,
        href: location.href,
        referrer: document.referrer,
      }),
    });
  } catch (e) {
    return; // no permission for this tab (or it is not ready): the registration covers its next load
  }
  const missing = [];
  for (const r of results) {
    if (r.error || !r.result || r.result.running) continue;
    const page = R.pageType(r.result.href, r.result.referrer);
    if ((page === "ogs" && want.ogs) || ((page === "home" || page === "search") && want.search)) missing.push(r.frameId);
  }
  if (!missing.length) return;
  try {
    await browser.scripting.insertCSS({ target: { tabId, frameIds: missing }, files: CONTENT_CSS });
    await browser.scripting.executeScript({ target: { tabId, frameIds: missing }, files: CONTENT_JS });
  } catch (e) {
    // The tab navigated away meanwhile; the registered script handles the new page.
  }
}
