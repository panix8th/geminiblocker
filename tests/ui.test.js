/*
 * Popup / options page tests (Playwright + Chromium, stubbed `browser` API):
 *   node --test tests/ui.test.js
 * Set NG_SCREENSHOTS=<dir> to also save popup screenshots (light and dark).
 */
"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");

const EXT = path.resolve(__dirname, "../extension");
const STUB = fs.readFileSync(path.join(__dirname, "lib/ui-stub.js"), "utf8");
const POPUP = pathToFileURL(path.join(EXT, "popup/popup.html")).href;
const OPTIONS = pathToFileURL(path.join(EXT, "options/options.html")).href;
const BLOCKED = pathToFileURL(path.join(EXT, "blocked/blocked.html")).href;
const GOOGLE_PAGE = "https://www.google.com/search?q=photosynthesis";

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function open(url, cfg = {}, { colorScheme = "light", width = 420 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 1100 }, colorScheme, acceptDownloads: true });
  const config = Object.assign({ storage: {}, granted: [], tabUrl: GOOGLE_PAGE, stats: { total: 3, added: 0, byFeature: { aiOverview: 1, aiModeTab: 2 }, debug: false } }, cfg);
  await context.addInitScript({ content: "window.__UI_TEST=" + JSON.stringify(config) + ";\n" + STUB });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") problems.push(m.type() + ": " + m.text());
  });
  await page.goto(url);
  await page.waitForSelector(".feature input");
  await page.waitForFunction(() => document.querySelector(".state").textContent !== "");
  return { page, context, problems };
}
const sync = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__sync)));
const log = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__log)));

test("popup renders 15 toggles in 3 groups, all off, with the tab counter", async () => {
  const { page, context, problems } = await open(POPUP);
  const groups = await page.$$eval("section.group h2", (hs) => hs.map((h) => h.textContent));
  assert.deepEqual(groups.slice(0, 3), ["Homepage", "Results", "Other"]);
  const counts = await page.$$eval("section.group", (ss) => ss.slice(0, 3).map((s) => s.querySelectorAll(".feature").length));
  assert.deepEqual(counts, [5, 6, 4]);
  assert.equal(await page.$$eval(".features .feature input:checked", (l) => l.length), 0);
  assert.equal(await page.textContent(".state"), "Everything off");
  assert.match(await page.textContent(".counter"), /Hidden on this tab: 3/);
  assert.equal(await page.isDisabled("text=Turn all off"), true);
  assert.equal(await page.isVisible(".banner.warn"), false, "no permission banner while nothing is on");
  assert.deepEqual(problems, []);
  await context.close();
});

test("switching a toggle on asks for Google access from the click itself", async () => {
  const { page, context, problems } = await open(POPUP);
  await page.click('li[data-id="aiOverview"] label');
  await page.waitForFunction(() => window.__sync["f:aiOverview"] === true);
  const { requests, messages } = await log(page);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].gesture, true, "permissions.request() ran during the user gesture");
  assert.ok(requests[0].origins.includes("https://www.google.de/*"));
  assert.ok(requests[0].origins.includes("https://ogs.google.com/*"));
  assert.equal(requests[0].origins.includes("https://gemini.google.com/*"), false);
  assert.ok(messages.some((m) => m.type === "nogemini:sync"), "background asked to sync");
  await page.waitForFunction(() => document.querySelector(".state").textContent === "1 of 15 on");
  assert.equal(await page.isVisible(".banner.warn"), false);
  // Block gemini.google.com asks for gemini.google.com
  await page.click('li[data-id="blockGemini"] label');
  await page.waitForFunction(() => window.__log.requests.length === 2);
  assert.deepEqual((await log(page)).requests[1].origins, ["https://gemini.google.com/*"]);
  assert.deepEqual(problems, []);
  await context.close();
});

test("denied access: toggle stays on, banner offers “Grant access to Google”", async () => {
  const { page, context } = await open(POPUP, { deny: true });
  await page.click('li[data-id="aiModeTab"] label');
  await page.waitForFunction(() => window.__sync["f:aiModeTab"] === true);
  await page.waitForSelector(".banner.warn:not([hidden])");
  assert.match(await page.textContent(".banner.warn"), /Grant access to Google/);
  await page.evaluate(() => (window.__UI_TEST.deny = false));
  await page.click("text=Grant access to Google");
  await page.waitForSelector(".banner.warn[hidden]", { state: "attached" });
  const { requests } = await log(page);
  assert.equal(requests[requests.length - 1].gesture, true);
  await context.close();
});

test("turn all on / off, undo, pause and debug", async () => {
  const { page, context } = await open(POPUP, { storage: { "f:promos": true }, granted: [] });
  await page.click("text=Turn all on");
  await page.waitForFunction(() => Object.keys(window.__sync).filter((k) => k.startsWith("f:") && window.__sync[k]).length === 15);
  const req = (await log(page)).requests[0];
  assert.equal(req.gesture, true);
  assert.ok(req.origins.includes("https://gemini.google.com/*"), "all permissions in one prompt");
  await page.waitForSelector("text=Undo");
  await page.click("text=Undo");
  await page.waitForFunction(() => window.__sync["f:aiOverview"] === false && window.__sync["f:promos"] === true);
  await page.click("text=Turn all off");
  await page.waitForFunction(() => window.__sync["f:promos"] === false);
  await page.click("text=Undo");
  await page.waitForFunction(() => window.__sync["f:promos"] === true);

  await page.click(".pause");
  await page.waitForFunction(() => window.__sync.paused === true);
  await page.waitForSelector(".banner.info:not([hidden])");
  assert.equal(await page.textContent(".state"), "Paused");
  assert.equal(await page.isChecked('li[data-id="promos"] input'), true, "toggles are kept while paused");
  await page.click(".pause");
  await page.waitForFunction(() => window.__sync.paused === false);

  await page.click('label[for="debug"]');
  await page.waitForFunction(() => window.__sync.debug === true);
  await context.close();
});

test("custom rules: listed with their own toggle and a delete button", async () => {
  const storage = { "f:aiOverview": true, "cr:abcd1234": { selector: "div.new-ai-box", label: "“Ask Gemini” box on www.google.com", enabled: true, created: 1 } };
  const stats = { total: 2, added: 0, byFeature: { aiOverview: 1, "c:abcd1234": 1 }, debug: false };
  const { page, context } = await open(POPUP, { storage, stats, granted: [] });
  await page.waitForSelector('.rule[data-id="abcd1234"]');
  assert.match(await page.textContent(".rule .sel"), /div\.new-ai-box/);
  assert.equal(await page.textContent('.rule[data-id="abcd1234"] .count'), "1");
  await page.click('.rule[data-id="abcd1234"] input');
  await page.waitForFunction(() => window.__sync["cr:abcd1234"].enabled === false);
  await page.click('.rule[data-id="abcd1234"] button[aria-label="Delete rule"]');
  await page.waitForFunction(() => !("cr:abcd1234" in window.__sync));
  await page.waitForSelector('.rule[data-id="abcd1234"]', { state: "detached" });
  await context.close();
});

test("pick element: injects the picker into the Google tab; disabled elsewhere", async () => {
  const { page, context } = await open(POPUP, { granted: ["https://www.google.com/*"] });
  await page.evaluate(() => (window.close = () => (window.__closed = true)));
  await page.click("text=Pick element to hide");
  await page.waitForFunction(() => window.__closed === true);
  const injected = (await log(page)).executed.find((d) => d.files);
  assert.deepEqual(injected.files, ["rules.js", "shared/settings.js", "content/picker.js"]);
  await context.close();

  const other = await open(POPUP, { tabUrl: "https://example.org/" });
  assert.equal(await other.page.isDisabled("text=Pick element to hide"), true);
  assert.match(await other.page.textContent(".counter"), /Open a Google Search page/);
  await other.context.close();
});

test("options page: export and import settings as JSON", async () => {
  const { page, context, problems } = await open(OPTIONS, { storage: { "f:aiOverview": true, "f:webOnly": true } }, { width: 900 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("text=Export settings…")]);
  const file = await download.path();
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(data.app, "no-gemini");
  assert.equal(data.features.aiOverview, true);
  assert.equal(data.features.webOnly, true);
  assert.equal(data.features.hpChips, false);

  const importFile = path.join(path.dirname(file), "import.json");
  fs.writeFileSync(importFile, JSON.stringify({ app: "no-gemini", format: 1, paused: false, debug: false, features: { aiModeTab: true }, customRules: [{ selector: "#rhs .ai", label: "x", enabled: true }, { selector: "div[[[", label: "broken" }] }));
  await page.setInputFiles('input[type="file"]', importFile);
  await page.waitForFunction(() => window.__sync["f:aiModeTab"] === true && window.__sync["f:aiOverview"] === false);
  assert.match(await page.textContent("section.group:last-of-type .hint[role=status]"), /Imported: 1 toggle on, 1 custom rule, 1 invalid rule\(s\) skipped/);
  await page.waitForSelector(".rule .sel-edit");
  // edit the selector of the imported rule
  await page.fill(".rule .sel-edit", "#rhs .ai-summary");
  await page.press(".rule .sel-edit", "Enter");
  await page.waitForFunction(() => Object.entries(window.__sync).some(([k, v]) => k.startsWith("cr:") && v.selector === "#rhs .ai-summary"));

  fs.writeFileSync(importFile, '{"hello": "world"}');
  await page.setInputFiles('input[type="file"]', importFile);
  await page.waitForFunction(() => /Import failed/.test(document.body.textContent));
  assert.deepEqual(problems, []);
  await context.close();
});

test("blocked page renders without errors", async () => {
  const context = await browser.newContext();
  await context.addInitScript({ content: "window.browser={runtime:{openOptionsPage:()=>Promise.resolve()}};" });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(BLOCKED);
  assert.match(await page.textContent("h1"), /gemini\.google\.com is blocked/);
  assert.equal(await page.isVisible("#back"), true);
  assert.equal(await page.isVisible("#settings"), true);
  assert.deepEqual(problems, []);
  await context.close();
});

test("screenshots (optional): popup in light and dark", async () => {
  const dir = process.env.NG_SCREENSHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const storage = { "f:aiOverview": true, "f:aiModeTab": true, "f:hpChips": true, "cr:abcd1234": { selector: "div.new-ai-box > div[jsname=\"x\"]", label: "“Ask Gemini” box on www.google.com", enabled: true, created: 1 } };
  for (const scheme of ["light", "dark"]) {
    const { page, context } = await open(POPUP, { storage, granted: [] }, { colorScheme: scheme, width: 390 });
    await page.screenshot({ path: path.join(dir, "popup-" + scheme + ".png"), fullPage: true });
    await context.close();
  }
  const { page, context } = await open(POPUP, { deny: true }, { width: 390 });
  await page.click('li[data-id="aiOverview"] label');
  await page.waitForSelector(".banner.warn:not([hidden])");
  await page.screenshot({ path: path.join(dir, "popup-permission.png"), clip: { x: 0, y: 0, width: 390, height: 330 } });
  await context.close();
  const options = await open(OPTIONS, { storage, granted: ["https://www.google.com/*"] }, { width: 900 });
  await options.page.screenshot({ path: path.join(dir, "options.png"), fullPage: true });
  await options.context.close();
});

test("no stray text nodes (e.g. “null”) in popup or options", async () => {
  for (const url of [POPUP, OPTIONS]) {
    const { page, context } = await open(url);
    const stray = await page.evaluate(() => Array.from(document.getElementById("app").childNodes).filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => n.data));
    assert.deepEqual(stray, []);
    await context.close();
  }
});
