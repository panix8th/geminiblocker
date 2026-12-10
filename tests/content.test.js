/*
 * Content-engine tests in a real browser engine (Playwright + Chromium):
 *   node --test tests/content.test.js
 * The pages are synthetic Google-like fixtures (tests/lib/fixtures.js) served
 * for https://www.google.com/ through request interception; the extension's
 * scripts are injected at document start with a stubbed `browser` API.
 * They verify the engine (hiding, climbing, live toggles, zero footprint),
 * not Google's real markup — see the manual checklist in TESTING.md for that.
 */
"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const fixtures = require("./lib/fixtures");

const EXT = path.resolve(__dirname, "../extension");
const read = (file) => fs.readFileSync(path.join(EXT, file), "utf8");
const STUB = fs.readFileSync(path.join(__dirname, "lib/page-stub.js"), "utf8");
const ENGINE = ["rules.js", "shared/settings.js", "content/content.js"].map(read).join("\n;\n");
const CSS = read("content/content.css");
const SERP = "https://www.google.com/search?q=how+does+photosynthesis+work";
const HOME = "https://www.google.com/";

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

/**
 * Open a fixture page. `features` are switched on in storage AND passed as flags
 * (like the registered flag files), unless flags:false (settings then load async).
 */
async function open(url, { features = [], storage = {}, flags = true, extension = true, css = true, homeOptions = {}, debug = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    let body = null;
    if (u.hostname === "ogs.google.com") body = fixtures.ogs();
    else if (u.hostname === "www.google.com" && (u.pathname === "/" || u.pathname === "/webhp")) body = fixtures.home(homeOptions);
    else if (u.hostname === "www.google.com" && u.pathname === "/search") body = fixtures.serp();
    if (body === null) return route.fulfill({ status: 204, body: "" });
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body });
  });
  const initial = Object.assign({}, storage);
  for (const id of features) initial["f:" + id] = true;
  if (debug) initial.debug = true;
  const flagList = flags ? features.concat(debug ? ["_debug"] : []) : [];
  if (extension) {
    // Stand-in for the registered content.css: present from the first paint.
    // (In Chromium the init script runs before <html> exists, so wait for it.)
    const cssInit = css
      ? `(function(){
          function add(){var s=document.createElement("style");s.setAttribute("data-test-registered-css","");s.textContent=${JSON.stringify(CSS)};(document.head||document.documentElement).appendChild(s);}
          if (document.documentElement) add();
          else new MutationObserver(function(_, mo){ if (document.documentElement) { mo.disconnect(); add(); } }).observe(document, { childList: true });
        })();`
      : "";
    await context.addInitScript({
      content: `window.__NG_TEST_STORAGE=${JSON.stringify(initial)};window.__NG_TEST_FLAGS=${JSON.stringify(flagList)};\n${cssInit}\n${STUB}\n${ENGINE}`,
    });
  }
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") problems.push(m.type() + ": " + m.text());
  });
  await page.goto(url);
  if (url.includes("/search")) await page.waitForFunction(() => !!document.getElementById("aio-block"));
  await frames(page);
  return { page, context, problems };
}

/** Wait two animation frames (one full engine pass). */
function frames(target) {
  return target.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
const visible = (target, selector) => target.evaluate((s) => { const el = document.querySelector(s); return !!el && el.checkVisibility(); }, selector);
const exists = (target, selector) => target.evaluate((s) => !!document.querySelector(s), selector);
async function expectHidden(target, selectors) {
  for (const s of [].concat(selectors)) {
    assert.equal(await exists(target, s), true, s + " exists");
    assert.equal(await visible(target, s), false, s + " should be hidden");
  }
}
async function expectVisible(target, selectors) {
  for (const s of [].concat(selectors)) assert.equal(await visible(target, s), true, s + " should stay visible");
}
const setStorage = (page, obj) => page.evaluate((o) => browser.storage.sync.set(o), obj);
const stats = (target) => target.evaluate(() => globalThis.__nogemini.stats());

/* Things that must never break on a results page. */
const SERP_KEEP = ["#q", "#searchbtn", "#tab-all", "#tab-images", "#tab-videos", "#tab-news", "#tab-maps", "#tab-more", "#org1", "#org2", "#paa", "#paa1q", "#paa2", "#paa2a", "#paa3q", "#tops", "#story", "#org-in-aiorg", "#kp", "#next"];

test("zero effect: with everything off the page is byte-for-byte untouched", async () => {
  for (const url of [SERP, HOME]) {
    const plain = await open(url, { extension: false });
    await plain.page.waitForTimeout(400);
    const baseline = await plain.page.evaluate(() => document.documentElement.outerHTML);
    await plain.context.close();

    const withExt = await open(url, { css: false });
    await withExt.page.waitForTimeout(400);
    await frames(withExt.page);
    const html = await withExt.page.evaluate(() => document.documentElement.outerHTML);
    assert.equal(html, baseline, "DOM identical for " + url);
    assert.equal((await stats(withExt.page)).total, 0);
    assert.deepEqual(withExt.problems, []);
    await withExt.context.close();
  }
});

test("#6 AI Overview: streamed block hidden before it is painted, results untouched", async () => {
  const { page, context, problems } = await open(SERP, { features: ["aiOverview"] });
  await page.waitForFunction(() => window.__aioHiddenBeforePaint !== undefined);
  assert.equal(await page.evaluate(() => window.__aioHiddenBeforePaint), true, "hidden in the same frame it arrived");
  await expectHidden(page, ["#aio-block", "#aio-heading", "#followup", "#dive"]);
  assert.equal(await page.evaluate(() => document.getElementById("aio-block").getAttribute("data-nogemini")), "aiOverview", "whole block (child of #rso) is the container: no empty gap");
  await expectVisible(page, SERP_KEEP.concat(["#paa1a", "#aiorg-head", "#aimode-btn", "#tab-aimode", "#aisb", "#labs", "#promo-tip"]));
  assert.equal(await visible(page, "#rso"), true);
  assert.equal((await stats(page)).total, 1);
  assert.deepEqual(problems, []);
  await context.close();
});

test("#6 also works when settings arrive asynchronously (no flag files)", async () => {
  const { page, context } = await open(SERP, { features: ["aiOverview"], flags: false });
  await page.waitForFunction(() => !document.getElementById("aio-block").checkVisibility());
  await expectVisible(page, SERP_KEEP);
  await context.close();
});

test("live toggling: on hides immediately, off restores immediately, no leftovers", async () => {
  const { page, context, problems } = await open(SERP);
  await expectVisible(page, ["#aio-block", "#tab-aimode"]);
  await setStorage(page, { "f:aiOverview": true, "f:aiModeTab": true });
  await page.waitForFunction(() => !document.getElementById("aio-block").checkVisibility() && !document.getElementById("tab-aimode").checkVisibility());
  await setStorage(page, { "f:aiOverview": false });
  await page.waitForFunction(() => document.getElementById("aio-block").checkVisibility());
  await expectHidden(page, "#tab-aimode");
  await setStorage(page, { "f:aiModeTab": false });
  await page.waitForFunction(() => document.getElementById("tab-aimode").checkVisibility());
  await frames(page);
  const leftovers = await page.evaluate(() => document.querySelectorAll("[data-nogemini], [data-nogemini-debug], [data-nogemini-fix], [data-nogemini-own]").length);
  assert.equal(leftovers, 0, "no attributes, styles or elements left behind");
  assert.deepEqual(problems, []);
  await context.close();
});

test("#7 AI Mode tab: hidden in the tab bar and under More; other tabs stay", async () => {
  const { page, context } = await open(SERP, { features: ["aiModeTab"] });
  await expectHidden(page, ["#tab-aimode", "#more-aimode"]);
  await expectVisible(page, SERP_KEEP.concat(["#aimode-btn", "#aisb", "#aio-block"]));
  assert.equal(await page.evaluate(() => document.getElementById("more-books").isConnected), true);
  await context.close();
});

test("#4 AI Mode button in the search box (results and homepage)", async () => {
  for (const url of [SERP, HOME]) {
    const { page, context } = await open(url, { features: ["aiModeButton"] });
    await expectHidden(page, "#aimode-btn");
    await expectVisible(page, ["#q", "#pill"]);
    if (url === SERP) await expectVisible(page, ["#tab-aimode", "#aio-block"]);
    await context.close();
  }
});

test("#8 results sidebar hidden, results layout untouched", async () => {
  const { page, context } = await open(SERP, { features: ["resultsSidebar"] });
  await expectHidden(page, "#aisb");
  await expectVisible(page, SERP_KEEP);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("rcnt")).paddingLeft), "180px");
  await context.close();
});

test("#9 AI inside modules: PAA AI answer and AI-organized header hidden, modules kept", async () => {
  const { page, context, problems } = await open(SERP, { features: ["aiInModules"] });
  await frames(page);
  await expectHidden(page, ["#paa1a", "#aiorg-head"]);
  await expectVisible(page, SERP_KEEP.concat(["#aio-block"]));
  assert.deepEqual(problems, []);
  await context.close();
});

test("#10 autocomplete: AI rows and the AI Mode pill hidden, normal suggestions kept", async () => {
  const { page, context } = await open(SERP, { features: ["autocompleteAi"] });
  await page.evaluate(() => {
    document.getElementById("q").value = "photosynthesis";
    document.getElementById("sugglist").innerHTML =
      '<li role="presentation" id="s1"><div role="option"><span>photosynthesis <b>equation</b></span></div></li>' +
      '<li role="presentation" id="s2"><div role="option" data-action="aimode"><svg aria-label="AI Mode" width="12" height="12"></svg><span>Ask AI Mode</span></div></li>' +
      '<li role="presentation" id="s3"><div role="option"><span>photosynthesis <b>for kids</b></span></div></li>';
    const pill = document.createElement("div");
    pill.id = "pillwrap";
    pill.innerHTML = '<button type="button" aria-label="AI Mode" id="ddpill">AI Mode</button>';
    document.getElementById("suggbox").appendChild(pill);
    document.getElementById("suggbox").style.display = "block";
  });
  await frames(page);
  await expectHidden(page, ["#s2", "#ddpill"]);
  await expectVisible(page, ["#s1", "#s3", "#sugglist", "#q"]);
  // Typing "ai mode" itself: a suggestion that just completes it is a normal suggestion.
  await page.evaluate(() => {
    document.getElementById("q").value = "ai mode";
    document.getElementById("sugglist").innerHTML = '<li role="presentation" id="t1"><div role="option"><span>ai mode</span><b> google</b></div></li>';
  });
  await frames(page);
  await expectVisible(page, "#t1");
  await context.close();
});

test("#11 Search Labs icon hidden (results and homepage)", async () => {
  for (const url of [SERP, HOME]) {
    const { page, context } = await open(url, { features: ["searchLabs"] });
    await expectHidden(page, "#labs");
    await expectVisible(page, ["#apps", "#q"]);
    await context.close();
  }
});

test("#5 promos: tooltip, dialog and modal <dialog> hidden; page stays usable", async () => {
  const serp = await open(SERP, { features: ["promos"] });
  await expectHidden(serp.page, "#promo-tip");
  await expectVisible(serp.page, SERP_KEEP);
  await serp.context.close();

  const home = await open(HOME, { features: ["promos"] });
  await expectHidden(home.page, ["#promo", "#modalpromo"]);
  assert.equal(await home.page.evaluate(() => document.getElementById("modalpromo").open), false, "modal closed, page not inert");
  await expectVisible(home.page, ["#q", "#pill", "#SIvCob", "#footer"]);
  await home.context.close();
});

test("#1 homepage chips hidden including their empty row", async () => {
  const { page, context } = await open(HOME, { features: ["hpChips"] });
  await expectHidden(page, ["#chip1", "#chip2", "#chip3", "#chips"]);
  assert.equal(await page.evaluate(() => document.getElementById("chips").getAttribute("data-nogemini")), "hpChips", "the row itself collapses (no gap)");
  await expectVisible(page, ["#q", "#pill", "#aimode-btn", "#SIvCob", "#hplogo"]);
  await context.close();
});

test("#2 Google Search button: added only when Google shows none, localized, submits the form", async () => {
  const de = await open(HOME, { features: ["hpSearchButton"], homeOptions: { lang: "de" } });
  await de.page.waitForSelector(".nogemini-btnrow .nogemini-btn");
  assert.equal(await de.page.textContent(".nogemini-btn"), "Google Suche");
  await de.context.close();

  const { page, context, problems } = await open(HOME, { features: ["hpSearchButton"], homeOptions: { modal: false } });
  await page.waitForSelector(".nogemini-btnrow .nogemini-btn");
  assert.equal(await page.textContent(".nogemini-btn"), "Google Search");
  assert.equal(await page.evaluate(() => document.querySelectorAll(".nogemini-btnrow").length), 1);
  await page.fill("#q", "cast iron");
  await Promise.all([page.waitForURL(/\/search\?/), page.click(".nogemini-btn")]);
  const url = new URL(page.url());
  assert.equal(url.searchParams.get("q"), "cast iron");
  assert.deepEqual(problems, []);
  await context.close();

  const classic = await open(HOME, { features: ["hpSearchButton"], homeOptions: { nativeVisible: true } });
  await frames(classic.page);
  assert.equal(await exists(classic.page, ".nogemini-btnrow"), false, "Google's own button is visible: nothing added");
  await classic.context.close();

  const toggled = await open(HOME, { features: ["hpSearchButton"] });
  await toggled.page.waitForSelector(".nogemini-btnrow");
  await setStorage(toggled.page, { "f:hpSearchButton": false });
  await toggled.page.waitForFunction(() => !document.querySelector(".nogemini-btnrow"));
  await toggled.context.close();
});

test("#3 homepage sidebar and handle hidden, page uses the full width, restored when off", async () => {
  const { page, context } = await open(HOME, { features: ["hpSidebar"] });
  await expectHidden(page, ["#sb", "#handle"]);
  await expectVisible(page, ["#q", "#pill", "#hplogo", "#gb"]);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("main-wrap")).marginLeft), "0px");
  await setStorage(page, { "f:hpSidebar": false });
  await page.waitForFunction(() => document.getElementById("sb").checkVisibility());
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("main-wrap")).marginLeft), "260px");
  await context.close();
});

test("#13 apps launcher iframe: Gemini hidden, other apps kept, results page untouched", async () => {
  const { page, context } = await open(SERP, { features: ["appsGemini"] });
  const ogs = page.frames().find((f) => f.url().startsWith("https://ogs.google.com/"));
  assert.ok(ogs, "launcher frame loaded");
  await ogs.waitForFunction(() => !document.getElementById("app-gemini").checkVisibility());
  await expectVisible(ogs, ["#app-search", "#app-maps", "#app-gmail"]);
  await expectVisible(page, ["#aio-block", "#tab-aimode"]);
  await context.close();
});

test("debug mode outlines and labels matches instead of hiding them", async () => {
  const { page, context, problems } = await open(SERP, { features: ["aiOverview", "aiModeTab"], debug: true });
  await page.waitForFunction(() => document.getElementById("aio-block").hasAttribute("data-nogemini-debug"));
  await expectVisible(page, ["#aio-block", "#tab-aimode"]);
  assert.equal(await page.evaluate(() => document.getElementById("aio-block").getAttribute("data-nogemini-label")), "#6 aiOverview");
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("aio-block")).outlineStyle), "solid");
  assert.equal(await exists(page, "[data-nogemini]"), false);
  assert.deepEqual(problems.filter((p) => !p.startsWith("warning")), []);
  await context.close();
});

test("pause keeps the toggles but restores the page; un-pause hides again", async () => {
  const { page, context } = await open(SERP, { features: ["aiOverview"], storage: { paused: true }, flags: false });
  await frames(page);
  await expectVisible(page, "#aio-block");
  await setStorage(page, { paused: false });
  await page.waitForFunction(() => !document.getElementById("aio-block").checkVisibility());
  await setStorage(page, { paused: true });
  await page.waitForFunction(() => document.getElementById("aio-block").checkVisibility());
  await context.close();
});

test("custom rule from the picker hides its element and has its own toggle", async () => {
  const rule = { selector: "#kp", label: "knowledge panel", enabled: true, created: 1 };
  const { page, context } = await open(SERP, { storage: { "cr:abcd1234": rule } });
  await page.waitForFunction(() => !document.getElementById("kp").checkVisibility());
  assert.equal((await stats(page)).byFeature["c:abcd1234"], 1);
  await setStorage(page, { "cr:abcd1234": Object.assign({}, rule, { enabled: false }) });
  await page.waitForFunction(() => document.getElementById("kp").checkVisibility());
  await context.close();
});

test("#12 / #15 same-page navigation fallbacks (network rules cover normal loads)", async () => {
  const ai = await open(SERP, { features: ["aiModeRedirect"] });
  await ai.page.evaluate(() => {
    history.pushState({}, "", "/search?q=photosynthesis&udm=50");
    document.body.appendChild(document.createElement("div"));
  });
  await ai.page.waitForURL((u) => u.searchParams.get("q") === "photosynthesis" && !u.searchParams.has("udm"));
  await ai.context.close();

  const web = await open(SERP, { features: ["webOnly"] });
  await web.page.evaluate(() => {
    history.pushState({}, "", "/search?q=cats");
    document.body.appendChild(document.createElement("div"));
  });
  await web.page.waitForURL((u) => u.searchParams.get("q") === "cats" && u.searchParams.get("udm") === "14");
  await web.page.evaluate(() => {
    history.pushState({}, "", "/search?q=dogs&udm=2");
    document.body.appendChild(document.createElement("div"));
  });
  await frames(web.page);
  await web.page.waitForTimeout(150);
  assert.equal(new URL(web.page.url()).searchParams.get("udm"), "2", "Images (udm=2) is not overridden");
  await web.context.close();
});

test("all features at once: page still works, counter adds up, re-injection is harmless", async () => {
  const all = ["hpChips", "hpSearchButton", "hpSidebar", "aiModeButton", "promos", "aiOverview", "aiModeTab", "resultsSidebar", "aiInModules", "autocompleteAi", "searchLabs", "aiModeRedirect", "appsGemini", "webOnly"];
  const { page, context, problems } = await open(SERP, { features: all });
  await frames(page);
  await expectHidden(page, ["#aio-block", "#tab-aimode", "#aimode-btn", "#aisb", "#paa1a", "#aiorg-head", "#labs", "#promo-tip"]);
  await expectVisible(page, SERP_KEEP);
  const before = await stats(page);
  assert.ok(before.total >= 8, "counter: " + JSON.stringify(before));
  await page.evaluate((code) => (0, eval)(code), ENGINE); // like scripting.executeScript injecting again
  await frames(page);
  assert.deepEqual((await stats(page)).total, before.total);
  assert.deepEqual(problems, []);
  await context.close();
});

test("element picker: click an element, Enter saves a rule that then hides it; Esc cancels", async () => {
  const PICKER = read("content/picker.js");
  const { page, context, problems } = await open(SERP, { features: ["aiOverview"] });
  await page.evaluate((code) => (0, eval)(code), PICKER);
  assert.equal(await exists(page, "nogemini-picker"), true, "picker UI attached");
  const box = await page.locator("#kp").boundingBox();
  // Remember what is under the mouse (the picker should save exactly that element).
  await page.evaluate(([x, y]) => document.elementFromPoint(x, y).setAttribute("data-test-target", ""), [box.x + 10, box.y + 10]);
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.click(box.x + 10, box.y + 10);
  assert.equal(page.url().startsWith(SERP), true, "the click did not reach the page");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector("nogemini-picker"));
  const rules = await page.evaluate(() => browser.storage.sync.get(null).then((all) => Object.entries(all).filter(([k]) => k.startsWith("cr:")).map(([, v]) => v)));
  assert.equal(rules.length, 1);
  assert.equal(await page.evaluate((s) => document.querySelector(s) === document.querySelector("[data-test-target]"), rules[0].selector), true, "selector " + rules[0].selector);
  assert.notEqual(rules[0].selector, "h2", "never a bare tag");
  await page.waitForFunction(() => !document.querySelector("[data-test-target]").checkVisibility());
  await expectVisible(page, ["#org1", "#q", "#rhs"]);

  // Esc cancels without saving
  await page.evaluate((code) => (0, eval)(code), PICKER);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("nogemini-picker"));
  const count = await page.evaluate(() => browser.storage.sync.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith("cr:")).length));
  assert.equal(count, 1);
  assert.deepEqual(problems, []);
  await context.close();
});
