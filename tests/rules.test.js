/*
 * rules.js tests (Node's built-in test runner):
 *   node --test tests/rules.test.js
 * Checks the redirect rules with a small declarativeNetRequest simulator, the
 * domain list against manifest.json, and the page-type logic.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createBrowser, loadExtension, EXT } = require("./lib/node-browser");

const { NG_RULES: R } = loadExtension(createBrowser().browser, { background: false });
// Values created inside the VM have their own Array prototype: compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));

/* ---- a tiny DNR evaluator: highest priority wins, allow beats redirect -------- */
function match(rules, url, type) {
  const u = new URL(url);
  const hits = rules.filter((r) => {
    const c = r.condition;
    if (c.resourceTypes && !c.resourceTypes.includes(type)) return false;
    if (c.requestDomains && !c.requestDomains.some((d) => u.hostname === d || u.hostname.endsWith("." + d))) return false;
    if (c.regexFilter && !new RegExp(c.regexFilter).test(url)) return false;
    return true;
  });
  if (!hits.length) return null;
  const top = Math.max(...hits.map((r) => r.priority || 1));
  const order = ["allow", "allowAllRequests", "block", "upgradeScheme", "redirect"];
  return hits.filter((r) => (r.priority || 1) === top).sort((a, b) => order.indexOf(a.action.type) - order.indexOf(b.action.type))[0];
}
function redirect(rule, url) {
  const r = rule.action.redirect;
  if (r.extensionPath) return "moz-extension://test" + r.extensionPath;
  const u = new URL(url);
  const q = r.transform.queryTransform;
  for (const key of q.removeParams || []) u.searchParams.delete(key);
  for (const p of q.addOrReplaceParams || []) u.searchParams.set(p.key, p.value);
  return u.href;
}
/** Follow redirects like the browser would; throws on loops. */
function load(ids, url, type = "main_frame") {
  const rules = R.redirectRulesFor(ids);
  for (let hop = 0; hop < 8; hop++) {
    const rule = match(rules, url, type);
    if (!rule || rule.action.type !== "redirect") return url;
    url = redirect(rule, url);
  }
  throw new Error("redirect loop");
}
const params = (url) => Object.fromEntries(new URL(url).searchParams);

test("#12 AI Mode redirect drops udm=50 and keeps the query", () => {
  assert.deepEqual(params(load(["aiModeRedirect"], "https://www.google.com/search?q=cast+iron&udm=50")), { q: "cast iron" });
  assert.deepEqual(params(load(["aiModeRedirect"], "https://www.google.de/search?udm=50&q=x&aep=1")), { q: "x", aep: "1" });
  // not AI Mode
  assert.deepEqual(params(load(["aiModeRedirect"], "https://www.google.com/search?q=x&udm=500")), { q: "x", udm: "500" });
  assert.deepEqual(params(load(["aiModeRedirect"], "https://www.google.com/search?q=x&udm=2")), { q: "x", udm: "2" });
  assert.equal(load(["aiModeRedirect"], "https://www.google.com/maps?udm=50"), "https://www.google.com/maps?udm=50");
  // only top-level navigations
  assert.equal(load(["aiModeRedirect"], "https://www.google.com/search?q=x&udm=50", "xmlhttprequest"), "https://www.google.com/search?q=x&udm=50");
  // off → nothing
  assert.equal(load([], "https://www.google.com/search?q=x&udm=50"), "https://www.google.com/search?q=x&udm=50");
});

test("#15 web only adds udm=14 but never overrides udm/tbm (Images, News, Videos, Shopping…)", () => {
  assert.deepEqual(params(load(["webOnly"], "https://www.google.ch/search?q=photosynthesis")), { q: "photosynthesis", udm: "14" });
  assert.deepEqual(params(load(["webOnly"], "https://www.google.com/search?client=firefox-b-d&q=x")), { client: "firefox-b-d", q: "x", udm: "14" });
  for (const vertical of ["udm=2", "udm=7", "udm=28", "tbm=isch", "tbm=nws", "tbm=vid", "tbm=shop", "tbm=bks", "udm=50", "udm=14"]) {
    const url = "https://www.google.com/search?q=x&" + vertical;
    assert.equal(load(["webOnly"], url), url, vertical + " must be left alone");
  }
  assert.equal(load(["webOnly"], "https://www.google.com/"), "https://www.google.com/");
  assert.equal(load(["webOnly"], "https://www.google.com/webhp?hl=de"), "https://www.google.com/webhp?hl=de");
  assert.equal(load(["webOnly"], "https://www.google.com/search?tbs=qdr:d"), "https://www.google.com/search?tbs=qdr:d", "no query, no redirect");
});

test("#12 + #15 together: AI Mode → normal → Web, without loops", () => {
  assert.deepEqual(params(load(["aiModeRedirect", "webOnly"], "https://www.google.it/search?q=x&udm=50")), { q: "x", udm: "14" });
});

test("#14 sends gemini.google.com (pages and frames) to the local blocked page", () => {
  assert.equal(load(["blockGemini"], "https://gemini.google.com/app"), "moz-extension://test/blocked/blocked.html");
  assert.equal(load(["blockGemini"], "https://gemini.google.com/app", "sub_frame"), "moz-extension://test/blocked/blocked.html");
  assert.equal(load(["blockGemini"], "https://www.google.com/search?q=gemini"), "https://www.google.com/search?q=gemini");
});

test("manifest optional_host_permissions = rules.js domains + ogs + gemini", () => {
  const expected = plain(R.HOSTS.origins.google.concat(R.HOSTS.origins.gemini)).sort();
  assert.deepEqual(manifest.optional_host_permissions.slice().sort(), expected);
  assert.equal(new Set(R.HOSTS.tlds).size, R.HOSTS.tlds.length, "no duplicate TLDs");
  for (const tld of ["com", "ch", "de", "fr", "it", "at", "co.uk", "com.au", "co.jp", "com.br"]) assert.ok(R.HOSTS.tlds.includes(tld), tld);
  assert.equal(manifest.host_permissions, undefined, "nothing is requested at install");
  assert.equal(manifest.content_scripts, undefined, "no static content scripts / CSS");
});

test("page types: only home, webhp, search (and the launcher of a search page)", () => {
  assert.equal(R.pageType("https://www.google.com/"), "home");
  assert.equal(R.pageType("https://www.google.de/?hl=de"), "home");
  assert.equal(R.pageType("https://www.google.fr/webhp?hl=fr"), "home");
  assert.equal(R.pageType("https://www.google.it/search?q=x"), "search");
  assert.equal(R.pageType("https://www.google.com/maps"), null);
  assert.equal(R.pageType("https://mail.google.com/mail/u/0/"), null);
  assert.equal(R.pageType("https://docs.google.com/document/d/1"), null);
  assert.equal(R.pageType("https://www.youtube.com/"), null);
  assert.equal(R.pageType("https://ogs.google.com/u/0/widget/app?origin=https%3A%2F%2Fwww.google.ch&hl=de"), "ogs");
  assert.equal(R.pageType("https://ogs.google.com/u/0/widget/app?origin=https%3A%2F%2Fmail.google.com"), null, "launcher inside Gmail is left alone");
  assert.equal(R.pageType("https://ogs.google.com/u/0/widget/app", "https://drive.google.com/"), null);
});

test("every feature has a detector entry, UI texts, and (if it runs in pages) a flag file", () => {
  assert.equal(R.FEATURES.length, 15);
  assert.deepEqual(plain(R.FEATURES.map((f) => f.num)), Array.from({ length: 15 }, (_, i) => i + 1));
  for (const f of R.FEATURES) {
    assert.ok(R.DETECT[f.id], "DETECT." + f.id);
    assert.ok(f.title && f.desc, "texts for " + f.id);
    assert.ok(["home", "results", "other"].includes(f.group));
    if (f.pages.length) assert.ok(fs.existsSync(path.join(EXT, "content/flags", f.id + ".js")), "flag file for " + f.id);
  }
  assert.ok(/knowledge panels/.test(R.feature("webOnly").desc), "#15 warns about knowledge panels");
  assert.ok(/image packs/.test(R.feature("webOnly").desc), "#15 warns about image packs");
});

test("dictionary covers English, German, French and Italian for the key labels", () => {
  for (const key of ["aiOverview", "aiMode", "followUp", "aiDisclaimer", "googleSearchButton", "newChat", "promo"]) {
    for (const lang of ["en", "de", "fr", "it"]) assert.ok(R.STRINGS[key][lang] && R.STRINGS[key][lang].length, key + "." + lang);
  }
  assert.ok(R.STRINGS.aiOverview.de.includes("Übersicht mit KI"));
  assert.ok(R.STRINGS.aiOverview.fr.includes("Aperçu IA"));
  assert.ok(R.STRINGS.aiOverview.it.includes("Panoramica AI"));
  assert.ok(R.STRINGS.aiMode.de.includes("KI-Modus"));
  assert.ok(R.STRINGS.aiMode.fr.includes("Mode IA"));
  assert.ok(R.STRINGS.aiMode.it.includes("Modalità AI"));
});
