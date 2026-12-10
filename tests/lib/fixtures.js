/*
 * Synthetic Google-like pages for the content-engine tests.
 * IMPORTANT: these follow the ASSUMPTIONS documented in rules.js / README
 * (stable IDs, roles, hrefs, visible labels). They test the engine's logic
 * (climbing, text matching, live toggling, zero footprint), not Google's
 * real, ever-changing markup. Obfuscated class names are included on purpose
 * to make sure nothing depends on them.
 */
"use strict";

const STYLE = `
  body { margin: 0; font: 14px arial, sans-serif; }
  #gb { display: flex; justify-content: flex-end; gap: 12px; padding: 8px 16px; }
  .sbox { display: flex; gap: 8px; align-items: center; border: 1px solid #ccc; border-radius: 24px; padding: 6px 14px; width: 584px; }
  .sbox textarea { flex: 1; border: 0; resize: none; height: 22px; }
  .chips { display: flex; gap: 8px; justify-content: center; padding-top: 18px; }
  .chips > * { border: 1px solid #ccc; border-radius: 16px; padding: 6px 12px; background: none; }
  #suggbox { position: absolute; z-index: 5; background: #fff; border: 1px solid #ccc; width: 584px; }
`;

/**
 * Homepage. nativeVisible: Google still shows its own "Google Search" button.
 * modal: open a modal <dialog> promo (it makes the rest of the page inert).
 */
function home({ nativeVisible = false, lang = "en", modal = true } = {}) {
  return `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><title>Google</title><style>${STYLE}
  #sb { position: fixed; left: 0; top: 0; bottom: 0; width: 260px; background: #f1f3f4; }
  #handle { position: fixed; left: 0; top: 0; bottom: 0; width: 12px; background: #ddd; }
  #main-wrap { margin-left: 260px; display: flex; flex-direction: column; align-items: center; }
  .FPdoLc { ${nativeVisible ? "" : "display: none;"} text-align: center; padding-top: 18px; }
</style></head>
<body>
<div id="gb">
  <a class="gb_A" href="https://labs.google.com/search?source=hp" aria-label="Search Labs" id="labs">Labs</a>
  <a class="gb_B" role="button" aria-label="Google apps" href="#" id="apps">Apps</a>
  <a href="https://accounts.google.com/ServiceLogin" id="signin">Sign in</a>
</div>
<div id="sb" class="xQ7Gfe">
  <nav aria-label="Chats" id="sbnav">
    <button id="newchat"><span>New chat</span></button>
    <input id="chatsearch" type="search" placeholder="Search chats">
    <a href="/search?udm=50&amp;mtid=AbC1" id="hist1">Plant biology questions</a>
    <a href="/search?udm=50&amp;mtid=AbC2" id="hist2">Trip to Lucerne</a>
    <a href="https://notebooklm.google.com/" id="notebook">Gemini Notebook</a>
    <button aria-label="Settings" id="sbsettings">⚙</button>
  </nav>
</div>
<div role="button" tabindex="0" aria-label="Open sidebar" id="handle"></div>
<div id="main-wrap">
  <img id="hplogo" alt="Google" width="272" height="92" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
  <form action="/search" method="GET" role="search" id="hpform">
    <div class="A8SBwf">
      <div class="RNNXgb sbox" id="pill">
        <textarea name="q" role="combobox" aria-controls="suggbox" id="q" title="Search"></textarea>
        <a class="plR5qb" href="/search?udm=50&amp;aep=42&amp;source=hp" aria-label="AI Mode" id="aimode-btn"><svg width="16" height="16"><path d="M8 0L10 6 16 8 10 10 8 16 6 10 0 8 6 6Z"/></svg><span>AI Mode</span></a>
      </div>
      <div id="suggbox" role="presentation" style="display:none">
        <ul role="listbox" id="sugglist"></ul>
        <div class="lJ9FBc"><input type="submit" name="btnK" value="Google Search"></div>
      </div>
      <div class="FPdoLc lJ9FBc" id="native-buttons">
        <input class="gNO89b" type="submit" name="btnK" value="Google Search" aria-label="Google Search" id="native-btnK">
        <input class="RNmpXc" type="submit" name="btnI" value="I'm Feeling Lucky">
      </div>
      <div class="chips ZgTfrc" id="chips">
        <button class="Yc4Rbe" id="chip1"><svg width="14" height="14"></svg><span>Create image</span></button>
        <button class="Yc4Rbe" id="chip2"><span>Analyze files</span></button>
        <a class="Yc4Rbe" href="https://gemini.google.com/app?q=brainstorm" id="chip3">Brainstorm</a>
      </div>
    </div>
    <input type="hidden" name="source" value="hp">
  </form>
  <div id="SIvCob">Google offered in: <a href="https://www.google.com/setprefs?hl=de">Deutsch</a> <a href="https://www.google.com/setprefs?hl=fr">Français</a></div>
  <div role="dialog" aria-modal="false" id="promo" class="Kk3Ftc"><h2>Meet AI Mode</h2><p>Ask anything and get an AI-powered answer.</p><button>Not now</button> <a href="/search?udm=50">Try it</a></div>
  <dialog id="modalpromo"><p>Try Gemini — your AI assistant</p><button>Close</button></dialog>
</div>
<footer id="footer"><a href="https://about.google/">About</a> <a href="https://policies.google.com/privacy">Privacy</a></footer>
${modal ? '<script>document.getElementById("modalpromo").showModal();</script>' : ""}
</body>
</html>`;
}

/** Results page for "how does photosynthesis work". The AI Overview streams in after 200 ms. */
function serp() {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>how does photosynthesis work - Google Search</title><style>${STYLE}
  #searchform { padding: 16px; border-bottom: 1px solid #ddd; }
  #hdtb .list { display: flex; gap: 16px; padding: 8px 180px; }
  #rcnt { display: flex; gap: 40px; padding-left: 180px; }
  #center_col { width: 650px; }
  .MjjYud { margin-bottom: 28px; }
  #rhs { width: 370px; }
  #aisb { position: fixed; left: 0; top: 120px; width: 160px; }
</style></head>
<body>
<div id="searchform">
  <div id="gb">
    <a class="gb_A" href="https://labs.google.com/search?source=serp" aria-label="Search Labs" id="labs">Labs</a>
    <a class="gb_B" role="button" aria-label="Google apps" href="#" id="apps">Apps</a>
  </div>
  <form action="/search" method="GET" role="search" id="tsf">
    <div class="sbox" id="pill">
      <textarea name="q" role="combobox" aria-controls="suggbox" id="q">how does photosynthesis work</textarea>
      <a class="plR5qb" href="/search?q=how+does+photosynthesis+work&amp;udm=50&amp;aep=42" aria-label="AI Mode" id="aimode-btn"><span>AI Mode</span></a>
      <button type="submit" aria-label="Search" id="searchbtn">Go</button>
    </div>
    <div id="suggbox" role="presentation" style="display:none"><ul role="listbox" id="sugglist"></ul></div>
  </form>
</div>
<div id="hdtb" role="navigation">
  <div role="list" class="list">
    <div role="listitem" id="tab-aimode"><a href="/search?q=how+does+photosynthesis+work&amp;udm=50&amp;source=lnms"><span>AI Mode</span></a></div>
    <div role="listitem" id="tab-all"><span aria-current="page">All</span></div>
    <div role="listitem" id="tab-images"><a href="/search?q=how+does+photosynthesis+work&amp;udm=2">Images</a></div>
    <div role="listitem" id="tab-videos"><a href="/search?q=how+does+photosynthesis+work&amp;udm=7">Videos</a></div>
    <div role="listitem" id="tab-news"><a href="/search?q=how+does+photosynthesis+work&amp;tbm=nws">News</a></div>
    <div role="listitem" id="tab-maps"><a href="https://maps.google.com/maps?q=photosynthesis">Maps</a></div>
    <div role="listitem" id="tab-more"><g-popup><div role="button" aria-expanded="false">More</div>
      <g-menu role="menu">
        <g-menu-item role="menuitem" id="more-books"><a href="/search?q=x&amp;tbm=bks">Books</a></g-menu-item>
        <g-menu-item role="menuitem" id="more-aimode"><a href="/search?q=x&amp;udm=50">AI Mode</a></g-menu-item>
        <g-menu-item role="menuitem" id="more-shopping"><a href="/search?q=x&amp;udm=28">Shopping</a></g-menu-item>
      </g-menu></g-popup></div>
  </div>
</div>
<nav id="aisb" aria-label="AI Mode history"><button id="newchat">New chat</button><a href="/search?udm=50&amp;mtid=xyz" id="hist">Earlier chat about plants</a><button aria-label="AI Mode settings">⚙</button></nav>
<div id="rcnt">
 <div id="center_col">
  <div id="res">
   <div id="topstuff"></div>
   <div id="search"><div>
    <div id="rso">
      <div class="MjjYud" id="org1"><div class="g"><a href="https://en.wikipedia.org/wiki/Photosynthesis"><h3>Photosynthesis - Wikipedia</h3></a>
        <div data-sncf="1"><span>Photosynthesis is how plants make food. Google's <em>AI Overview</em> also explains it.</span></div></div></div>
      <div class="MjjYud" id="paa-wrap"><div data-initq="how does photosynthesis work" id="paa">
        <div role="heading" aria-level="2"><span>People also ask</span></div>
        <div class="related-question-pair" data-q="What are the 3 steps of photosynthesis?" id="paa1">
          <div role="button" aria-expanded="true" id="paa1q"><span>What are the 3 steps of photosynthesis?</span></div>
          <div id="paa1a"><div class="Kl2wBe" id="paa1ai">
            <div class="hdr"><svg width="12" height="12"></svg><span>AI Overview</span></div>
            <div>The three steps are absorbing light, converting it and storing it.</div>
            <div>AI responses may include mistakes. <a href="https://support.google.com/websearch">Learn more</a></div>
          </div></div>
        </div>
        <div class="related-question-pair" data-q="Where does photosynthesis take place?" id="paa2">
          <div role="button" aria-expanded="true" id="paa2q"><span>Where does photosynthesis take place?</span></div>
          <div id="paa2a"><span>In the chloroplasts.</span><a href="https://www.britannica.com/science/photosynthesis"><h3>Photosynthesis | Britannica</h3></a></div>
        </div>
        <div class="related-question-pair" data-q="AI Overview vs featured snippet?" id="paa3">
          <div role="button" aria-expanded="false" id="paa3q"><span>AI Overview vs featured snippet?</span></div>
        </div>
      </div></div>
      <div class="MjjYud" id="tops-wrap"><g-section-with-header id="tops"><h3 role="heading">Top stories</h3>
        <a href="https://news.example.com/a" id="story">Google expands AI Mode to Europe</a></g-section-with-header></div>
      <div class="MjjYud" id="aiorg"><div id="aiorg-head"><div><span>AI-organized results</span></div><div>Plants, light and sugar, summarised.</div></div>
        <div class="g" id="org-in-aiorg"><a href="https://www.khanacademy.org/photosynthesis"><h3>Khan Academy: Photosynthesis</h3></a></div></div>
      <div class="MjjYud" id="org2"><div class="g"><a href="https://www.nationalgeographic.org/photosynthesis"><h3>Photosynthesis - National Geographic</h3></a><div data-sncf="1">Plants use sunlight.</div></div></div>
    </div>
   </div></div>
  </div>
  <div id="botstuff"><div role="navigation" id="pager"><a href="/search?q=how+does+photosynthesis+work&amp;start=10" id="next">Next</a></div></div>
 </div>
 <div id="rhs" role="complementary"><div data-attrid="title" id="kp"><h2>Photosynthesis</h2><p>Biological process</p></div></div>
</div>
<div role="tooltip" id="promo-tip">Meet AI Mode: ask anything <button>Got it</button></div>
<iframe id="ogs" src="https://ogs.google.com/u/0/widget/app?origin=https%3A%2F%2Fwww.google.com&amp;hl=en" width="320" height="200"></iframe>
<script>
  // A test observer registered AFTER the extension's: its rAF callback runs after the
  // extension's in the same frame, i.e. right before that frame is painted.
  new MutationObserver(function () {
    var block = document.getElementById("aio-block");
    if (!block || window.__aioChecked) return;
    window.__aioChecked = true;
    requestAnimationFrame(function () {
      window.__aioHiddenBeforePaint = getComputedStyle(block).display === "none";
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
  // The AI Overview arrives after the page, like Google's streamed overview.
  setTimeout(function () {
    var rso = document.getElementById("rso");
    var block = document.createElement("div");
    block.className = "MjjYud";
    block.id = "aio-block";
    block.innerHTML = '<div class="M8OgIe" id="aio"><div class="hdr"><svg width="16" height="16"></svg><div role="heading" aria-level="2" id="aio-heading">AI Overview</div></div>'
      + '<div class="body"><span>Photosynthesis is how plants turn light, water and CO2 into sugar.</span><h3>Key steps</h3><ul><li>Light reactions</li><li>Calvin cycle</li></ul></div>'
      + '<div class="sources"><a href="https://en.wikipedia.org/wiki/Photosynthesis"><div>Wikipedia</div></a></div>'
      + '<div><button aria-expanded="false">Show more</button></div>'
      + '<div class="fu"><textarea name="q" placeholder="Ask a follow-up" id="followup"></textarea></div>'
      + '<div><a href="/search?q=how+does+photosynthesis+work&amp;udm=50&amp;aep=26" id="dive">Dive deeper in AI Mode</a></div>'
      + '<div class="disc">AI responses may include mistakes.</div></div>';
    rso.insertBefore(block, rso.firstChild);
  }, 200);
</script>
</body>
</html>`;
}

/** The apps launcher iframe (ogs.google.com). */
function ogs() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>apps</title></head>
<body><ul id="apps">
  <li id="app-search"><a href="https://www.google.com/"><span>Search</span></a></li>
  <li id="app-maps"><a href="https://maps.google.com/"><span>Maps</span></a></li>
  <li id="app-gemini"><a href="https://gemini.google.com/?utm_source=app_launcher"><span>Gemini</span></a></li>
  <li id="app-gmail"><a href="https://mail.google.com/"><span>Gmail</span></a></li>
</ul></body></html>`;
}

module.exports = { home, serp, ogs };
