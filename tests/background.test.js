/*
 * Background script tests (Node's built-in test runner, no dependencies):
 *   node --test tests/background.test.js
 * They run the real background.js against an in-memory `browser` stub.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBrowser, loadExtension } = require("./lib/node-browser");

const GOOGLE = "https://www.google.com/*";
// Values created inside the VM have their own Array/Object prototypes: compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));

async function setup(options) {
  const env = createBrowser(options);
  const ctx = loadExtension(env.browser);
  await settle(env.browser);
  return Object.assign(env, { ctx, R: ctx.NG_RULES, S: ctx.NGSettings });
}

/** Wait until the background's queued syncs are done. */
async function settle(browser) {
  for (let i = 0; i < 3; i++) await browser.runtime.sendMessage({ type: "nogemini:sync" });
}

function lastIcon(calls) {
  const path = calls.setIcon[calls.setIcon.length - 1].path;
  return path[16];
}

test("fresh install: nothing registered, no redirect rules, grey icon", async () => {
  const env = await setup();
  assert.equal(env.registered.size, 0);
  assert.deepEqual(env.getRules(), []);
  assert.equal(lastIcon(env.calls), "/icons/icon-off.svg");
  const settings = await env.S.load();
  assert.ok(Object.values(settings.features).every((on) => on === false), "every toggle defaults to off");
  assert.equal(settings.paused, false);
  assert.equal(settings.debug, false);
  assert.equal(env.calls.executeScript.length, 0, "no script is injected anywhere");
});

test("one feature on: content script registered at document_start with its flag file", async () => {
  const env = await setup({ granted: [GOOGLE] });
  await env.S.setFeature("aiOverview", true);
  await settle(env.browser);
  const reg = env.registered.get("nogemini-search");
  assert.ok(reg, "search registration exists");
  assert.equal(reg.runAt, "document_start");
  assert.equal(reg.allFrames, false);
  assert.deepEqual(reg.js, ["content/flags/aiOverview.js", "rules.js", "shared/settings.js", "content/content.js"]);
  assert.deepEqual(reg.css, ["content/content.css"]);
  assert.ok(reg.matches.includes("https://www.google.de/search*"));
  assert.ok(reg.matches.includes("https://www.google.co.uk/"));
  assert.ok(reg.matches.includes("https://www.google.ch/?*"));
  assert.ok(reg.matches.every((m) => /^https:\/\/www\.google\.[a-z.]+\/(\?\*|webhp\*|search\*)?$/.test(m)), "only home, webhp and search paths");
  assert.equal(env.registered.has("nogemini-ogs"), false);
  assert.equal(lastIcon(env.calls), "/icons/icon-on.svg");
  assert.deepEqual(env.getRules(), [], "no redirect rule for a hiding feature");
});

test("apps launcher feature registers an all-frames script for ogs.google.com only", async () => {
  const env = await setup();
  await env.S.setFeature("appsGemini", true);
  await settle(env.browser);
  assert.equal(env.registered.has("nogemini-search"), false);
  const reg = env.registered.get("nogemini-ogs");
  assert.ok(reg);
  assert.equal(reg.allFrames, true);
  assert.deepEqual(reg.matches, ["https://ogs.google.com/*"]);
  assert.equal(reg.js[0], "content/flags/appsGemini.js");
});

test("redirect rules exist only while their toggle is on", async () => {
  const env = await setup();
  await env.S.setFeatures({ aiModeRedirect: true, blockGemini: true, webOnly: true });
  await settle(env.browser);
  assert.deepEqual(env.getRules().map((r) => r.id).sort(), [1201, 1401, 1501, 1502]);
  await env.S.setFeature("webOnly", false);
  await settle(env.browser);
  assert.deepEqual(env.getRules().map((r) => r.id).sort(), [1201, 1401]);
  await env.S.setAll(false);
  await settle(env.browser);
  assert.deepEqual(env.getRules(), []);
  assert.equal(env.registered.size, 0);
  assert.equal(lastIcon(env.calls), "/icons/icon-off.svg");
});

test("block gemini only: redirect rule but no content script", async () => {
  const env = await setup();
  await env.S.setFeature("blockGemini", true);
  await settle(env.browser);
  assert.equal(env.registered.size, 0);
  assert.deepEqual(env.getRules().map((r) => r.id), [1401]);
  assert.equal(lastIcon(env.calls), "/icons/icon-on.svg");
});

test("pause removes everything but keeps the toggles; un-pause restores them", async () => {
  const env = await setup();
  await env.S.setFeatures({ aiOverview: true, aiModeTab: true, aiModeRedirect: true });
  await settle(env.browser);
  assert.equal(env.registered.size, 1);
  await env.S.setPaused(true);
  await settle(env.browser);
  assert.equal(env.registered.size, 0);
  assert.deepEqual(env.getRules(), []);
  assert.equal(lastIcon(env.calls), "/icons/icon-off.svg");
  const paused = await env.S.load();
  assert.equal(paused.features.aiOverview, true);
  assert.equal(paused.features.aiModeTab, true);
  await env.S.setPaused(false);
  await settle(env.browser);
  assert.deepEqual(env.registered.get("nogemini-search").js.slice(0, 3), ["content/flags/aiOverview.js", "content/flags/aiModeTab.js", "content/flags/aiModeRedirect.js"]);
  assert.deepEqual(env.getRules().map((r) => r.id), [1201]);
  assert.equal(lastIcon(env.calls), "/icons/icon-on.svg");
});

test("turn all on / off with undo snapshot", async () => {
  const env = await setup();
  await env.S.setFeature("promos", true);
  const before = await env.S.load();
  await env.S.saveUndo(before);
  await env.S.setAll(true);
  await settle(env.browser);
  const all = await env.S.load();
  assert.ok(Object.values(all.features).every(Boolean));
  const undo = await env.S.loadUndo();
  assert.equal(undo.features.promos, true);
  assert.equal(undo.features.aiOverview, false);
  await env.S.setFeatures(undo.features);
  const restored = await env.S.load();
  assert.deepEqual(plain(restored.features), plain(before.features));
});

test("debug mode adds the debug flag; custom rules alone register the search script", async () => {
  const env = await setup();
  await env.S.addCustomRule("div.some-new-ai-thing", "test rule");
  await settle(env.browser);
  const reg = env.registered.get("nogemini-search");
  assert.ok(reg, "custom rules need the content script");
  assert.deepEqual(reg.js, ["rules.js", "shared/settings.js", "content/content.js"]);
  await env.S.setDebug(true);
  await env.S.setFeature("aiModeTab", true);
  await settle(env.browser);
  assert.deepEqual(env.registered.get("nogemini-search").js.slice(0, 2), ["content/flags/aiModeTab.js", "content/flags/_debug.js"]);
});

test("live injection only into open Google search tabs we may access", async () => {
  const tabs = [
    { id: 1, url: "https://www.google.de/search?q=photosynthesis", allowed: true },
    { id: 2, url: "https://www.google.com/maps/place/x", allowed: true },
    { id: 3, url: "https://example.org/", allowed: false },
    { id: 4, url: "https://www.google.fr/", allowed: true, running: true },
  ];
  const env = await setup({ tabs });
  await env.S.setFeature("aiOverview", true);
  await settle(env.browser);
  const injected = env.calls.executeScript.filter((c) => c.files).map((c) => c.target.tabId);
  assert.deepEqual(injected, [1], "maps, other sites and tabs already running the script are skipped");
  const css = env.calls.insertCSS.map((c) => c.target.tabId);
  assert.deepEqual(css, [1]);
  const probedMaps = env.calls.executeScript.some((c) => c.target.tabId === 2);
  assert.equal(probedMaps, false, "Google Maps is never touched");
});

test("settings import validates the file and export round-trips", async () => {
  const env = await setup();
  const { S } = env;
  assert.throws(() => S.parseImport(null));
  assert.throws(() => S.parseImport({ app: "something-else", features: {} }));
  assert.throws(() => S.parseImport({ app: "no-gemini" }));
  const parsed = S.parseImport({
    app: "no-gemini",
    format: 1,
    paused: true,
    features: { aiOverview: true, unknownFeature: true, aiModeTab: "yes" },
    customRules: [{ selector: "div.x", label: "x", enabled: false }, { selector: 42 }],
  });
  assert.equal(parsed.settings.features.aiOverview, true);
  assert.equal(parsed.settings.features.aiModeTab, false, "only real booleans count");
  assert.equal("unknownFeature" in parsed.settings.features, false);
  assert.equal(parsed.settings.customRules.length, 1);
  assert.equal(parsed.skipped, 1);
  await S.replaceAll(parsed.settings);
  const loaded = await S.load();
  assert.equal(loaded.paused, true);
  assert.equal(loaded.customRules[0].selector, "div.x");
  assert.equal(loaded.customRules[0].enabled, false);
  const exported = S.exportData(loaded);
  const again = S.parseImport(JSON.parse(JSON.stringify(exported)));
  assert.deepEqual(plain(again.settings.features), plain(loaded.features));
});

test("permission sets: Google features need the Google hosts, #14 needs gemini.google.com", async () => {
  const env = await setup();
  const { S, R } = env;
  const google = S.originsFor(["aiOverview"]);
  assert.ok(google.includes("https://www.google.com/*"));
  assert.ok(google.includes("https://www.google.it/*"));
  assert.ok(google.includes("https://ogs.google.com/*"));
  assert.equal(google.includes("https://gemini.google.com/*"), false);
  assert.deepEqual(plain(S.originsFor(["blockGemini"])), ["https://gemini.google.com/*"]);
  assert.equal(google.length, R.HOSTS.searchHosts.length + 1);
});
