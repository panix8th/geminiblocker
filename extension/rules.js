/*
 * No Gemini — rules.js
 * =====================================================================
 * THE file to edit when Google changes its markup.
 *
 * Everything Google-specific lives here, grouped by feature:
 *   1. FEATURES   – the 15 toggles (ids, numbers, groups, texts for the UI)
 *   2. STRINGS    – visible texts / labels in English, German, French, Italian
 *   3. DOMAINS    – every Google Search ccTLD + match patterns
 *   4. SEL        – shared CSS selectors (stable signals first)
 *   5. LAYOUT     – guards for the "climb to the container" logic
 *   6. DETECT     – per-feature detection rules (selectors + small functions)
 *   7. REDIRECTS  – declarativeNetRequest rules for features 12, 14, 15
 *
 * This file is loaded by the background script, the popup/options pages and
 * (only while at least one feature is switched on) the content script.
 * It must therefore stay plain, dependency-free JavaScript.
 *
 * How the detection works (see content/content.js for the engine):
 *   - DETECT[feature].css    : plain CSS selectors for very stable signals.
 *                              They are hidden instantly by an injected <style>.
 *   - DETECT[feature].run(h) : finds "anchors" (a heading, a link, a label)
 *                              and tells the engine how to get from the anchor
 *                              to the container that should be hidden:
 *                                 h.hide(anchor, resolveFn, options)
 *   - The engine never removes nodes. It adds data-nogemini="<feature id>" and
 *     content.css hides that. Switching a feature off removes the attribute.
 *
 * Text matching (h.text / h.attr / h.hasText) is case-insensitive, ignores
 * extra whitespace, zero-width characters and curly vs. straight apostrophes.
 * Modes: "exact" (whole text equals a label), "prefix" (text starts with a
 * label), "contains" (label appears as whole words inside the text).
 *
 * Quick recipe when something stops being hidden:
 *   1. Switch on "Debug mode" in the popup: matches get a red outline + label.
 *   2. Right-click the element that is NOT outlined > Inspect.
 *   3. Look for a stable signal: a link (href), aria-label, role, data-*
 *      attribute or a visible label. Add it to STRINGS or to the feature's
 *      DETECT entry below. Avoid obfuscated class names (e.g. "M8OgIe").
 *   4. about:debugging > This Firefox > No Gemini > Reload, then reload the Google tab.
 *      (A signed, permanently installed copy needs a new version: see README.)
 */
(function () {
  "use strict";

  // Loaded twice into the same page (registered + injected)? Keep the first copy.
  if (globalThis.NG_RULES) return;

  /* =========================================================================
   * 1. FEATURES
   * -------------------------------------------------------------------------
   * id      : internal id (used in storage, data-nogemini="…", debug labels)
   * num     : the number shown in the UI (matches the specification)
   * group   : "home" | "results" | "other"  (popup sections)
   * pages   : where the content script runs this feature:
   *           "home"   = google.<tld>/ and /webhp
   *           "search" = google.<tld>/search
   *           "ogs"    = the apps launcher iframe on ogs.google.com
   *           (empty)  = no content script, redirect rule only
   * needs   : host permissions required: "google" (search pages + ogs.google.com)
   *           and/or "gemini" (gemini.google.com)
   * ======================================================================= */
  const FEATURES = [
    {
      id: "hpChips", num: 1, group: "home", pages: ["home"], needs: ["google"],
      title: "Gemini shortcut chips",
      desc: "Hides chips like “Create image”, “Analyze files” or “Brainstorm” under the search bar.",
    },
    {
      id: "hpSearchButton", num: 2, group: "home", pages: ["home"], needs: ["google"],
      title: "“Google Search” button",
      desc: "Shows a plain Google Search button under the search bar again (only if Google shows none).",
    },
    {
      id: "hpSidebar", num: 3, group: "home", pages: ["home"], needs: ["google"],
      title: "AI chat sidebar",
      desc: "Hides the left sidebar (chat history, New chat, Notebook, settings) and the bar that opens it.",
    },
    {
      id: "aiModeButton", num: 4, group: "home", pages: ["home", "search"], needs: ["google"],
      title: "AI Mode button in the search box",
      desc: "Hides the AI Mode button inside or next to the search box.",
    },
    {
      id: "promos", num: 5, group: "home", pages: ["home", "search"], needs: ["google"],
      title: "Gemini / AI Mode promos",
      desc: "Hides banners, tooltips and popups like “Meet AI Mode” or “Try Gemini”.",
    },
    {
      id: "aiOverview", num: 6, group: "results", pages: ["search"], needs: ["google"],
      title: "AI Overview",
      desc: "Hides the AI Overview in every state, incl. “Ask a follow-up” and “Dive deeper in AI Mode”.",
    },
    {
      id: "aiModeTab", num: 7, group: "results", pages: ["search"], needs: ["google"],
      title: "AI Mode tab",
      desc: "Hides the AI Mode tab in the tab bar, also when it sits under “More”.",
    },
    {
      id: "resultsSidebar", num: 8, group: "results", pages: ["search"], needs: ["google"],
      title: "AI Mode sidebar on results",
      desc: "Hides the AI Mode sidebar on results pages (history, new chat, settings).",
    },
    {
      id: "aiInModules", num: 9, group: "results", pages: ["search"], needs: ["google"],
      title: "AI inside other modules",
      desc: "Hides AI answers in “People also ask” and other AI-made parts; keeps the modules.",
    },
    {
      id: "autocompleteAi", num: 10, group: "results", pages: ["home", "search"], needs: ["google"],
      title: "AI suggestions in autocomplete",
      desc: "Hides “Ask AI Mode” and sparkle rows in the suggestion dropdown; keeps normal ones.",
    },
    {
      id: "searchLabs", num: 11, group: "results", pages: ["home", "search"], needs: ["google"],
      title: "Search Labs",
      desc: "Hides the Labs flask icon and Search Labs promos.",
    },
    {
      id: "aiModeRedirect", num: 12, group: "other", pages: ["search"], needs: ["google"], redirect: true,
      title: "Redirect AI Mode",
      desc: "Opens AI Mode pages (udm=50) as normal results for the same query.",
    },
    {
      id: "appsGemini", num: 13, group: "other", pages: ["ogs"], needs: ["google"],
      title: "Gemini in the apps launcher",
      desc: "Hides the Gemini icon in the Google apps grid (9 dots).",
    },
    {
      id: "blockGemini", num: 14, group: "other", pages: [], needs: ["gemini"], redirect: true,
      title: "Block gemini.google.com",
      desc: "Sends gemini.google.com to a small local “blocked” page.",
    },
    {
      id: "webOnly", num: 15, group: "other", pages: ["search"], needs: ["google"], redirect: true,
      title: "Web only mode (udm=14)",
      desc: "Adds Google’s text-only “Web” filter to searches (no AI Overviews). Warning: also removes knowledge panels, image packs and other rich results, and “All” opens as “Web”. Images, News, Videos and Shopping keep working.",
    },
  ];

  const GROUPS = [
    { id: "home", title: "Homepage" },
    { id: "results", title: "Results" },
    { id: "other", title: "Other" },
  ];

  /* =========================================================================
   * 2. STRINGS (EN / DE / FR / IT)
   * -------------------------------------------------------------------------
   * All languages are checked on every page (Google's UI language can differ
   * from the content language). Add new variants to the right list.
   * ======================================================================= */
  const STRINGS = {
    // #6 heading of the AI Overview block (matched as "exact"/"prefix")
    aiOverview: {
      en: ["AI Overview", "AI Overviews"],
      de: ["Übersicht mit KI", "KI-Übersicht", "KI-Übersichten", "Überblick mit KI"],
      fr: ["Aperçu IA", "Aperçus IA", "Aperçu de l'IA", "Aperçu généré par l'IA", "Aperçu généré par IA"],
      it: ["Panoramica AI", "Panoramiche AI", "Panoramica IA", "Panoramica generata dall'AI", "Panoramica generata dall'IA"],
    },
    // #6 notices that belong to the AI Overview block ("not available", "generate")
    aiOverviewNotice: {
      en: ["An AI Overview is not available for this search", "AI Overview is not available", "Can't generate an AI Overview right now", "Get an AI Overview"],
      de: ["Für diese Suche ist keine Übersicht mit KI verfügbar", "Übersicht mit KI ist nicht verfügbar", "Übersicht mit KI kann gerade nicht generiert werden"],
      fr: ["Aucun aperçu IA n'est disponible pour cette recherche", "L'aperçu IA n'est pas disponible", "Impossible de générer un aperçu IA"],
      it: ["Panoramica AI non disponibile per questa ricerca", "La panoramica AI non è disponibile", "Impossibile generare una panoramica AI"],
    },
    // AI Mode label (#4 #6 #7 #10; matched "exact" for tabs/buttons, "contains" for phrases)
    aiMode: {
      en: ["AI Mode"],
      de: ["KI-Modus", "KI Modus"],
      fr: ["Mode IA", "Mode d'IA"],
      it: ["Modalità AI", "Modalità IA"],
    },
    // Phrases that send you into AI Mode (#6 "Dive deeper", #10 autocomplete rows)
    askAiMode: {
      en: ["Dive deeper in AI Mode", "Go deeper in AI Mode", "Continue in AI Mode", "Ask AI Mode", "Ask in AI Mode", "Search with AI Mode", "Try AI Mode"],
      de: ["Im KI-Modus genauer nachfragen", "Mit dem KI-Modus tiefer eintauchen", "Im KI-Modus fortfahren", "KI-Modus fragen", "Im KI-Modus fragen", "Mit dem KI-Modus suchen", "KI-Modus ausprobieren"],
      fr: ["Approfondir en mode IA", "Approfondir avec le mode IA", "Continuer en mode IA", "Demander au mode IA", "Demander en mode IA", "Rechercher avec le mode IA", "Essayer le mode IA"],
      it: ["Approfondisci in Modalità AI", "Approfondisci con la Modalità AI", "Continua in Modalità AI", "Chiedi alla Modalità AI", "Chiedi in Modalità AI", "Cerca con la Modalità AI", "Prova la Modalità AI"],
    },
    // #6 the "Ask a follow-up" input under the AI Overview (placeholder / aria-label / text)
    followUp: {
      en: ["Ask a follow-up", "Ask a follow up", "Ask follow-up", "Ask a follow-up question"],
      de: ["Folgefrage stellen", "Eine Folgefrage stellen", "Stelle eine Folgefrage", "Anschlussfrage stellen", "Weitere Frage stellen"],
      fr: ["Poser une question complémentaire", "Posez une question complémentaire", "Poser une question de suivi", "Posez une question de suivi", "Poser une autre question"],
      it: ["Fai una domanda di approfondimento", "Fai una domanda successiva", "Fai un'altra domanda", "Fai una domanda di follow-up", "Poni una domanda di follow-up"],
    },
    // #6 #9 disclaimers shown under AI-generated answers
    aiDisclaimer: {
      en: ["AI responses may include mistakes", "AI responses may contain mistakes", "Generative AI is experimental", "AI can make mistakes"],
      de: ["KI-Antworten können Fehler enthalten", "KI-generierte Antworten können Fehler enthalten", "Generative KI ist experimentell", "KI kann Fehler machen"],
      fr: ["Les réponses de l'IA peuvent contenir des erreurs", "Les réponses générées par l'IA peuvent contenir des erreurs", "L'IA générative est expérimentale", "L'IA peut faire des erreurs", "L'IA peut se tromper"],
      it: ["Le risposte dell'AI potrebbero contenere errori", "Le risposte dell'AI possono contenere errori", "Le risposte dell'IA potrebbero contenere errori", "L'AI generativa è sperimentale", "L'IA generativa è sperimentale", "L'AI può commettere errori"],
    },
    // #9 labels of AI-organized result sections ("contains")
    aiOrganized: {
      en: ["AI-organized", "AI-organised", "Organized with AI", "Organised with AI", "Organized by AI"],
      de: ["Mit KI organisiert", "KI-organisiert", "Von KI organisiert", "Mit KI sortiert"],
      fr: ["Organisé par l'IA", "Organisés par l'IA", "Organisé avec l'IA", "Organisés avec l'IA"],
      it: ["Organizzati dall'AI", "Organizzato dall'AI", "Organizzati con l'AI", "Organizzato con l'AI", "Organizzati dall'IA"],
    },
    // #9 small badges on AI-generated cards and summaries ("exact")
    aiGenerated: {
      en: ["AI-generated", "AI generated", "Generated with AI", "Generated by AI", "Summarized with AI", "Summarised with AI", "AI summary", "AI-generated summary"],
      de: ["KI-generiert", "Mit KI generiert", "Von KI generiert", "Mit KI erstellt", "Mit KI zusammengefasst", "KI-Zusammenfassung"],
      fr: ["Généré par IA", "Généré par l'IA", "Généré avec l'IA", "Résumé par l'IA", "Résumé généré par l'IA", "Résumé IA"],
      it: ["Generato dall'AI", "Generato con l'AI", "Generato dall'IA", "Riepilogo generato dall'AI", "Riepilogo AI", "Riassunto AI"],
    },
    // #9 heading of the "People also ask" module (to recognise PAA items)
    peopleAlsoAsk: {
      en: ["People also ask"],
      de: ["Ähnliche Fragen", "Nutzer fragen auch"],
      fr: ["Autres questions posées", "Les internautes demandent aussi"],
      it: ["Altre domande", "Le persone chiedono anche", "Domande correlate"],
    },
    // #6 "Show more" button that can sit right under a collapsed AI Overview
    showMore: {
      en: ["Show more", "Show more AI Overview"],
      de: ["Mehr anzeigen"],
      fr: ["Afficher plus"],
      it: ["Mostra altro", "Mostra di più"],
    },
    // #1 Gemini shortcut chips under the homepage search bar ("contains", short text only)
    geminiChips: {
      en: ["Create image", "Create images", "Create an image", "Generate image", "Generate an image", "Analyze files", "Analyze file", "Analyse files", "Analyze images", "Analyze image", "Brainstorm", "Brainstorm ideas", "Help me write", "Help me learn", "Help me plan", "Deep Research", "Create video", "Create a video", "Guided Learning"],
      de: ["Bild erstellen", "Bilder erstellen", "Ein Bild erstellen", "Bild generieren", "Dateien analysieren", "Datei analysieren", "Bilder analysieren", "Bild analysieren", "Brainstorming", "Ideen sammeln", "Hilf mir beim Schreiben", "Hilf mir beim Lernen", "Hilf mir beim Planen", "Video erstellen", "Geführtes Lernen"],
      fr: ["Créer une image", "Créer des images", "Générer une image", "Analyser des fichiers", "Analyser un fichier", "Analyser des images", "Analyser une image", "Brainstorming", "Trouver des idées", "Aide-moi à écrire", "Aidez-moi à écrire", "Aide-moi à apprendre", "Aide-moi à planifier", "Créer une vidéo", "Apprentissage guidé"],
      it: ["Crea immagine", "Crea un'immagine", "Crea immagini", "Genera immagine", "Genera un'immagine", "Analizza file", "Analizza immagini", "Analizza immagine", "Brainstorming", "Brainstorm", "Aiutami a scrivere", "Aiutami a imparare", "Aiutami a pianificare", "Crea video", "Crea un video", "Apprendimento guidato"],
    },
    // #2 label of the "Google Search" button (first entry = label we show)
    googleSearchButton: {
      en: ["Google Search"],
      de: ["Google Suche", "Google-Suche"],
      fr: ["Recherche Google"],
      it: ["Cerca con Google"],
    },
    // #3 #8 sidebar: "New chat" button
    newChat: {
      en: ["New chat", "New thread", "New conversation", "Start a new chat"],
      de: ["Neuer Chat", "Neue Unterhaltung", "Neuer Thread", "Neue Konversation"],
      fr: ["Nouveau chat", "Nouvelle discussion", "Nouvelle conversation", "Nouveau fil"],
      it: ["Nuova chat", "Nuova conversazione", "Nuovo thread"],
    },
    // #3 #8 sidebar: thread search field / button
    searchChats: {
      en: ["Search chats", "Search threads", "Search your chats", "Search conversations"],
      de: ["Chats durchsuchen", "Threads durchsuchen", "In Chats suchen", "Unterhaltungen durchsuchen"],
      fr: ["Rechercher dans les chats", "Rechercher des chats", "Rechercher dans les discussions", "Rechercher des discussions", "Rechercher dans les conversations"],
      it: ["Cerca nelle chat", "Cerca chat", "Cerca nelle conversazioni", "Cerca conversazioni"],
    },
    // #3 #8 the handle / toggle that opens or closes the sidebar (aria-label, "contains")
    sidebarToggle: {
      en: ["Open sidebar", "Close sidebar", "Show sidebar", "Hide sidebar", "Expand sidebar", "Collapse sidebar", "Open side panel", "Close side panel", "Expand side panel", "Collapse side panel", "Show chat history", "Hide chat history", "Open chat history"],
      de: ["Seitenleiste öffnen", "Seitenleiste schließen", "Seitenleiste einblenden", "Seitenleiste ausblenden", "Seitenleiste maximieren", "Seitenleiste minimieren", "Seitenleiste erweitern", "Seitenbereich öffnen", "Seitenbereich schließen", "Chatverlauf anzeigen", "Chatverlauf ausblenden"],
      fr: ["Ouvrir la barre latérale", "Fermer la barre latérale", "Afficher la barre latérale", "Masquer la barre latérale", "Développer la barre latérale", "Réduire la barre latérale", "Ouvrir le panneau latéral", "Fermer le panneau latéral", "Afficher l'historique des discussions", "Masquer l'historique des discussions"],
      it: ["Apri barra laterale", "Chiudi barra laterale", "Apri la barra laterale", "Chiudi la barra laterale", "Mostra barra laterale", "Nascondi barra laterale", "Espandi barra laterale", "Comprimi barra laterale", "Apri il riquadro laterale", "Chiudi il riquadro laterale", "Mostra cronologia chat", "Nascondi cronologia chat"],
    },
    // #5 promo / onboarding phrases ("contains")
    promo: {
      en: ["Meet AI Mode", "Try AI Mode", "Introducing AI Mode", "New: AI Mode", "New! AI Mode", "Get AI Mode", "Try Gemini", "Meet Gemini", "Get Gemini", "Try the Gemini app", "Get the Gemini app", "Chat with Gemini", "Ask Gemini"],
      de: ["Lerne den KI-Modus kennen", "Entdecke den KI-Modus", "KI-Modus ausprobieren", "Probiere den KI-Modus aus", "Neu: KI-Modus", "Jetzt neu: KI-Modus", "Gemini ausprobieren", "Probiere Gemini aus", "Lerne Gemini kennen", "Gemini-App herunterladen", "Mit Gemini chatten"],
      fr: ["Découvrez le mode IA", "Essayez le mode IA", "Essayer le mode IA", "Nouveau : mode IA", "Présentation du mode IA", "Essayez Gemini", "Essayer Gemini", "Découvrez Gemini", "Téléchargez l'application Gemini", "Discutez avec Gemini"],
      it: ["Scopri la Modalità AI", "Prova la Modalità AI", "Novità: Modalità AI", "Ti presentiamo la Modalità AI", "Prova Gemini", "Scopri Gemini", "Scarica l'app Gemini", "Chatta con Gemini"],
    },
    // #5 product name (whole word)
    gemini: {
      en: ["Gemini"], de: ["Gemini"], fr: ["Gemini"], it: ["Gemini"],
    },
    // #11 Search Labs (aria-label / title / text, "exact")
    searchLabs: {
      en: ["Search Labs", "Labs", "Google Labs"],
      de: ["Search Labs", "Labs", "Google Labs"],
      fr: ["Search Labs", "Labs", "Google Labs"],
      it: ["Search Labs", "Labs", "Google Labs"],
    },
  };

  /* =========================================================================
   * 3. DOMAINS
   * -------------------------------------------------------------------------
   * Match patterns can't wildcard the TLD, so every Google Search domain is
   * listed (source: google.com/supported_domains). The content script runs on
   * www.google.<tld> only for "/", "/?…", "/webhp…" and "/search…", so Maps
   * (www.google.<tld>/maps), Gmail, Drive, Docs and YouTube are never touched.
   * Keep this list in sync with "optional_host_permissions" in manifest.json.
   * ======================================================================= */
  const GOOGLE_TLDS = [
    "com", "ac", "ad", "ae", "al", "am", "as", "at", "az", "ba", "be", "bf", "bg", "bi", "bj", "bs", "bt", "by",
    "ca", "cat", "cd", "cf", "cg", "ch", "ci", "cl", "cm", "cn", "cv", "cz", "de", "dj", "dk", "dm", "dz", "ee", "es",
    "fi", "fm", "fr", "ga", "ge", "gg", "gl", "gm", "gr", "gy", "hn", "hr", "ht", "hu", "ie", "im", "iq", "is", "it",
    "je", "jo", "kg", "ki", "kz", "la", "li", "lk", "lt", "lu", "lv", "md", "me", "mg", "mk", "ml", "mn", "ms", "mu",
    "mv", "mw", "ne", "nl", "no", "nr", "nu", "pl", "pn", "ps", "pt", "ro", "rs", "ru", "rw", "sc", "se", "sh", "si",
    "sk", "sm", "sn", "so", "sr", "st", "td", "tg", "tk", "tl", "tm", "tn", "to", "tt", "vg", "vu", "ws",
    "co.ao", "co.bw", "co.ck", "co.cr", "co.id", "co.il", "co.in", "co.jp", "co.ke", "co.kr", "co.ls", "co.ma",
    "co.mz", "co.nz", "co.th", "co.tz", "co.ug", "co.uk", "co.uz", "co.ve", "co.vi", "co.za", "co.zm", "co.zw",
    "com.af", "com.ag", "com.ai", "com.ar", "com.au", "com.bd", "com.bh", "com.bn", "com.bo", "com.br", "com.bz",
    "com.co", "com.cu", "com.cy", "com.do", "com.ec", "com.eg", "com.et", "com.fj", "com.gh", "com.gi", "com.gt",
    "com.hk", "com.jm", "com.kh", "com.kw", "com.lb", "com.ly", "com.mm", "com.mt", "com.mx", "com.my", "com.na",
    "com.nf", "com.ng", "com.ni", "com.np", "com.om", "com.pa", "com.pe", "com.pg", "com.ph", "com.pk", "com.pr",
    "com.py", "com.qa", "com.sa", "com.sb", "com.sg", "com.sl", "com.sv", "com.tj", "com.tr", "com.tw", "com.ua",
    "com.uy", "com.vc", "com.vn",
  ];

  const SEARCH_HOSTS = GOOGLE_TLDS.map((tld) => "www.google." + tld);
  const SEARCH_HOST_SET = new Set(SEARCH_HOSTS);
  // Content script match patterns: homepage, /webhp and /search only.
  // "/" and "/?*" are both listed so the homepage matches with and without a query string.
  const PAGE_PATHS = ["/", "/?*", "/webhp*", "/search*"];
  const HOSTS = Object.freeze({
    tlds: GOOGLE_TLDS,
    searchHosts: SEARCH_HOSTS,
    pagePatterns: SEARCH_HOSTS.flatMap((host) => PAGE_PATHS.map((path) => "https://" + host + path)),
    ogsPatterns: ["https://ogs.google.com/*"],
    // Host permission sets, requested the first time a toggle is switched on.
    origins: {
      google: SEARCH_HOSTS.map((host) => "https://" + host + "/*").concat(["https://ogs.google.com/*"]),
      gemini: ["https://gemini.google.com/*"],
    },
    isSearchHost: (hostname) => SEARCH_HOST_SET.has(String(hostname).toLowerCase()),
  });

  /**
   * Which kind of page is this?
   * @returns {"home"|"search"|"ogs"|null}
   * For ogs.google.com (apps launcher iframe) we only act when the launcher
   * belongs to a Google Search page (its ?origin= parameter or the referrer),
   * so the launcher inside Gmail, Drive, YouTube … is left alone.
   */
  function pageType(href, referrer) {
    let url;
    try { url = new URL(href); } catch (e) { return null; }
    if (url.protocol !== "https:") return null;
    if (url.hostname === "ogs.google.com") {
      const embedder = url.searchParams.get("origin") || referrer || "";
      if (!embedder) return "ogs"; // can't tell who embeds it: it is the launcher anyway
      try { return HOSTS.isSearchHost(new URL(embedder).hostname) ? "ogs" : null; } catch (e) { return null; }
    }
    if (!HOSTS.isSearchHost(url.hostname)) return null;
    if (url.pathname === "/" || url.pathname === "/webhp" || url.pathname.startsWith("/webhp")) return "home";
    if (url.pathname === "/search") return "search";
    return null;
  }

  /* =========================================================================
   * 4. SHARED SELECTORS (stable signals first: href, role, aria, data-*)
   * ======================================================================= */
  const SEL = {
    // The main search box (the first one in the page is the real one)
    searchInput: 'textarea[name="q"], input[name="q"]:not([type="hidden"])',
    searchForm: 'form[action="/search"], form[role="search"]',
    // Links into AI Mode / Gemini / Labs
    aiModeLink: 'a[href*="udm=50"]',
    geminiLink: 'a[href*="gemini.google."]',
    labsLink: 'a[href*="labs.google"]',
    // Things a user can click
    clickable: 'a[href], button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], input[type="button"], input[type="submit"]',
    heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
    // The results area (IDs Google has used for many years)
    results: "#rcnt, #center_col, #rso, #search, #res, #botstuff, #rhs",
    resultColumns: "#center_col, #rso, #rhs",
    // Google bar + footer: never hide anything there except our explicit targets
    chrome: '#gb, footer, [role="contentinfo"], #footcnt, #fbar, #sfooter',
    // Tab bar (All / Images / Videos / News / …) and the "More" popup
    tabBar: '#hdtb, #hdtb-msb, #top_nav, [role="navigation"], [role="tablist"], [role="menu"], g-menu, g-popup',
    // A tab bar always links to other verticals; this tells it apart from other <nav>s
    tabBarHint: 'a[href*="udm=2"], a[href*="tbm=isch"], a[href*="tbm=nws"], a[href*="tbm=vid"], a[href*="udm=7"], a[href*="tbm=shop"], a[href*="udm=12"], a[href*="tbm=bks"]',
    tabItem: '[role="listitem"], [role="menuitem"], [role="tab"], g-menu-item, li',
    // Autocomplete
    listbox: '[role="listbox"]',
    suggestionRow: 'li, [role="option"]',
    // Promos, dialogs, tooltips
    promoBox: '[role="dialog"], [role="alertdialog"], [role="tooltip"], dialog, [aria-modal="true"]',
    // Sidebars
    sidebarBox: 'aside, nav, [role="navigation"], [role="complementary"]',
    // People also ask
    paaItem: '.related-question-pair, [data-q], [jsname="yEVEwb"]',
    paaToggle: '[aria-expanded]',
    // Organic results: an <h3> inside (or around) a link to an external site
    organicTitle: "h3",
    // Snippet containers of organic results (never treat their text as AI labels)
    snippet: "[data-sncf], [data-content-feature]",
    // Sparkle icons used for AI entries (path prefixes of known sparkle SVGs).
    // Add the "d" attribute prefix of a new sparkle icon here.
    sparkleIcon: 'svg path[d^="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1"], svg[aria-label*="AI Mode" i], img[src*="sparkle"], img[alt*="AI Mode" i]',
  };

  /* =========================================================================
   * 5. LAYOUT GUARDS for climbing from a small match to its container
   * -------------------------------------------------------------------------
   * The engine climbs from an anchor (e.g. the "AI Overview" heading) up the
   * DOM and stops BEFORE a parent that
   *   - is listed in neverHide (page wrappers, main columns, lists, …),
   *   - contains a landmark outside the current branch (results column,
   *     search box, tab bar, …),
   *   - contains another known module (People also ask, Top stories, ads …),
   *   - contains a normal organic result (h3 in a link to an external site).
   * ======================================================================= */
  const LAYOUT = {
    maxClimb: 25,
    neverHide: [
      "html", "body", "head", "#main", "#cnt", "#rcnt", "#center_col", "#res", "#search", "#rso", "#topstuff",
      "#botstuff", "#bres", "#rhs", "#appbar", "#hdtb", "#top_nav", "#searchform", "#tsf", "#sf", "#gb",
      "#footcnt", "#fbar", '[role="main"]', '[role="list"]', '[role="listbox"]', '[role="tablist"]', '[role="menubar"]',
    ].join(", "),
    landmarks: [
      "#rso", "#search", "#center_col", "#rhs", "#botstuff", "#topstuff", "#appbar", "#hdtb", "#top_nav",
      "#searchform", '[role="main"]',
    ].join(", "),
    // Other (non-AI) modules: never merged into an AI container.
    // Custom elements like g-section-with-header (Top stories, Videos) are stable.
    otherModules: [
      "g-section-with-header", "[data-initq]", ".related-question-pair", "#tvcap", "#tads", "#bottomads",
      "[data-text-ad]",
    ].join(", "),
    // Headings of other modules: the AI Overview container must not swallow them.
    otherModuleHeadings: ["peopleAlsoAsk"],
  };

  /* =========================================================================
   * 6. DETECTION RULES (one entry per feature)
   * -------------------------------------------------------------------------
   * css            : selectors hidden instantly via an injected <style> (and
   *                  marked by the engine so they are counted/labelled).
   * run(h)         : called for each changed part of the page (h.root).
   * skipOnAiMode   : don't run on AI Mode pages (udm=50) — the whole page is AI.
   *
   * h (helper API, implemented in content/content.js):
   *   h.page / h.aiModePage / h.lang
   *   h.all(sel)                 elements in the current root (incl. the root)
   *   h.near(sel)                like all(), plus the closest ancestor of the root
   *   h.text(key, {mode,maxLen,pick,pickRequired,root})  elements whose text matches STRINGS[key]
   *   h.attr(key, {attrs,mode,selector,root})            elements whose attributes match
   *   h.hasText(el, key, mode) / h.hasAttr(el, key, mode, attrs) / h.textLength(el) / h.textOf(el)
   *   h.climb(el, {within,stopAt,boundary,maxText,organic,maxSteps})  container by the rules above
   *   h.tight(el, {within,stopAt,maxSteps})   climb through wrappers that only hold this element
   *   h.closestIn(el, sel, limit)
   *   h.inResults / inChrome / inTabBar / inListbox / inSearchForm / inSearchArea /
   *   h.isMainSearch / inOrganic / isProse / inToggle / inContent (el) → boolean or element
   *   h.searchInput() / h.searchForm() / h.typed()
   *   h.paaItem(el) / h.isMainAio(el) / h.attrsContain(el, needles) / h.visible(el)
   *   h.hide(anchor, resolve?, {collapse, fullWidth, modal})
   *   h.ensureSearchButton(spec)
   * ======================================================================= */

  /** #6 Every element that proves an AI Overview is on the page (also used by #9). */
  function aiOverviewAnchors(h) {
    const out = new Set();
    const ok = (el) => h.inContent(el) && !h.inOrganic(el) && !h.isProse(el) && !h.inToggle(el);
    // a) Stable: links into AI Mode inside the results ("Dive deeper in AI Mode", "Show more" variants)
    for (const a of h.all(SEL.aiModeLink)) if (ok(a) && !h.inTabBar(a)) out.add(a);
    // b) The visible "AI Overview" heading (present in loading, collapsed and expanded states)
    for (const el of h.text("aiOverview", { mode: "prefix", maxLen: 60 })) if (ok(el)) out.add(el);
    for (const el of h.text("aiOverviewNotice", { mode: "contains", maxLen: 160 })) if (ok(el)) out.add(el);
    // c) Disclaimers ("AI responses may include mistakes")
    for (const el of h.text("aiDisclaimer", { mode: "contains", maxLen: 220 })) if (ok(el)) out.add(el);
    // d) "Ask a follow-up" input (placeholder / aria-label) and its visible text
    for (const el of h.attr("followUp", { mode: "contains", attrs: ["placeholder", "aria-label", "aria-placeholder", "data-placeholder", "title"] })) {
      if (ok(el) && !h.isMainSearch(el)) out.add(el);
    }
    for (const el of h.text("followUp", { mode: "contains", maxLen: 80 })) if (ok(el)) out.add(el);
    // e) "Dive deeper in AI Mode" & co. as buttons without a link
    for (const el of h.text("askAiMode", { mode: "contains", maxLen: 80 })) if (ok(el) && !h.inTabBar(el)) out.add(el);
    for (const el of h.text("aiMode", { mode: "contains", maxLen: 60, pick: SEL.clickable, pickRequired: true })) {
      if (ok(el) && !h.inTabBar(el)) out.add(el);
    }
    return out;
  }

  /**
   * #3 / #8 The AI chat sidebar (history, New chat, thread search, Notebook, settings) and its handle.
   * On the homepage (#3) the page may also get the sidebar's space back (fullWidth). On results
   * pages (#8) the layout is left alone: Google's results column has its own fixed left offset.
   */
  function findAiSidebar(h) {
    const fullWidth = h.page === "home";
    const anchors = new Set([
      ...h.text("newChat", { mode: "exact", maxLen: 40 }),
      ...h.attr("newChat", { mode: "exact" }),
      ...h.text("searchChats", { mode: "exact", maxLen: 40 }),
      ...h.attr("searchChats", { mode: "contains" }),
    ]);
    // A <nav>/<aside> that lists AI Mode threads (links with udm=50)
    for (const box of h.near(SEL.sidebarBox)) {
      if (box.querySelector(SEL.aiModeLink) && !h.inTabBar(box)) anchors.add(box);
    }
    for (const el of anchors) {
      if (h.inSearchForm(el) || h.closestIn(el, SEL.resultColumns) || h.inChrome(el)) continue;
      h.hide(el, (a) => sidebarRoot(h, a), { fullWidth });
    }
    // The gray handle / toggle that opens the sidebar
    for (const el of h.attr("sidebarToggle", { mode: "contains", selector: SEL.clickable })) {
      if (h.inSearchForm(el) || h.closestIn(el, SEL.resultColumns)) continue;
      h.hide(el, (a) => h.tight(a));
    }
  }

  function sidebarRoot(h, anchor) {
    const box = anchor.matches(SEL.sidebarBox) ? anchor : anchor.closest(SEL.sidebarBox);
    if (box && !box.querySelector(SEL.searchInput) && !box.querySelector(LAYOUT.landmarks)) return h.tight(box);
    // No <nav>/<aside>: climb until the next parent would hold the search box, logo or results.
    return h.climb(anchor, { organic: true });
  }

  /** #10 Is this autocomplete row an AI entry? */
  function isAiSuggestion(h, row, typed) {
    if (row.matches(SEL.aiModeLink) || row.querySelector(SEL.aiModeLink)) return true;
    if (h.attrsContain(row, ["udm=50", "aimode", "ai_mode", "ai-mode"])) return true;
    if (row.querySelector(SEL.sparkleIcon)) return true;
    const rowText = h.textOf(row);
    const labels = [
      ...h.text("askAiMode", { mode: "contains", maxLen: 80, root: row }),
      ...h.text("aiMode", { mode: "exact", maxLen: 30, root: row }),
      ...h.attr("aiMode", { mode: "contains", root: row }),
    ];
    for (const label of labels) {
      // The user typed "ai mode …": a row that merely completes the typed text is a
      // normal suggestion, even though it contains the words "AI Mode".
      const labelText = h.textOf(label);
      if (typed && rowText.startsWith(typed) && (typed.startsWith(labelText) || labelText.startsWith(typed))) continue;
      return true;
    }
    return false;
  }

  const DETECT = {
    /* ---- #1 Gemini shortcut chips under the homepage search bar ---------- */
    hpChips: {
      css: [],
      run(h) {
        const seen = new Set();
        const consider = (el) => {
          if (!el || seen.has(el)) return;
          seen.add(el);
          if (h.inChrome(el) || h.inListbox(el) || h.isMainSearch(el)) return;
          // The AI Mode button itself belongs to feature #4.
          if (h.hasText(el, "aiMode", "exact") || h.hasAttr(el, "aiMode", "exact")) return;
          h.hide(el, (a) => h.tight(a, { stopAt: SEL.searchForm }), { collapse: true });
        };
        // a) Stable: chips that open Gemini or AI Mode
        for (const el of h.all(SEL.geminiLink + ", " + SEL.aiModeLink)) consider(el);
        // b) Visible chip labels
        for (const el of h.text("geminiChips", { mode: "contains", maxLen: 40, pick: SEL.clickable })) consider(el);
        for (const el of h.attr("geminiChips", { mode: "contains", selector: SEL.clickable })) consider(el);
      },
    },

    /* ---- #2 Plain "Google Search" button --------------------------------- */
    hpSearchButton: {
      css: [],
      perPass: true, // runs once per pass on the whole page (it adds an element, it hides nothing)
      // Native buttons: if one of these is visible under the search bar we add nothing.
      native: 'input[name="btnK"], button[name="btnK"]',
      // Where to insert our button: right after the block (direct child of the
      // search form) that holds the search box.
      place(form, input) {
        let block = input;
        while (block.parentElement && block.parentElement !== form) block = block.parentElement;
        return { ref: block, where: "afterend" };
      },
      run(h) {
        h.ensureSearchButton(this);
      },
    },

    /* ---- #3 AI chat sidebar on the homepage ----------------------------- */
    hpSidebar: {
      css: [],
      run(h) {
        findAiSidebar(h);
      },
    },

    /* ---- #4 AI Mode button inside / next to the search box --------------- */
    aiModeButton: {
      css: [],
      run(h) {
        const candidates = new Set([
          ...h.all(SEL.aiModeLink),
          ...h.attr("aiMode", { mode: "exact", selector: SEL.clickable }),
          ...h.text("aiMode", { mode: "exact", maxLen: 30, pick: SEL.clickable }),
        ]);
        for (const el of candidates) {
          if (!h.inSearchArea(el) || h.isMainSearch(el)) continue;
          if (h.inListbox(el) || h.inTabBar(el) || h.inResults(el)) continue; // features #10, #7, #6
          if (h.hasText(el, "geminiChips", "contains")) continue; // a chip → feature #1
          h.hide(el, (a) => h.tight(a, { stopAt: SEL.searchForm }));
        }
      },
    },

    /* ---- #5 Gemini / AI Mode promos ------------------------------------- */
    promos: {
      css: [],
      run(h) {
        // a) Dialogs, popups and tooltips that talk about AI Mode / Gemini
        for (const box of h.near(SEL.promoBox)) {
          const len = h.textLength(box);
          if (len === 0 || len > 600 || h.inListbox(box)) continue;
          if (h.hasText(box, "promo", "contains") || h.hasText(box, "aiMode", "contains") || h.hasText(box, "gemini", "contains")) {
            h.hide(box, (a) => h.climb(a, { maxText: h.textLength(a) + 40, organic: true }), { modal: true });
          }
        }
        // b) Banners / callouts anywhere with a promo phrase
        for (const el of h.text("promo", { mode: "contains", maxLen: 200 })) {
          if (h.closestIn(el, SEL.promoBox) || h.inOrganic(el) || h.isProse(el)) continue;
          h.hide(el, (a) => h.climb(a, { maxText: 400, organic: true }));
        }
      },
    },

    /* ---- #6 AI Overview -------------------------------------------------- */
    aiOverview: {
      css: [],
      skipOnAiMode: true,
      anchors: aiOverviewAnchors,
      run(h) {
        for (const el of aiOverviewAnchors(h)) {
          if (h.paaItem(el)) continue; // AI answers inside "People also ask" → feature #9
          h.hide(el, (a) => h.climb(a, { organic: true, boundaryText: LAYOUT.otherModuleHeadings }));
        }
        // A lone "Show more" button right under the (hidden) AI Overview block
        for (const el of h.text("showMore", { mode: "exact", maxLen: 40, pick: SEL.clickable })) {
          if (!h.inResults(el) || h.paaItem(el) || h.inOrganic(el)) continue;
          const box = h.tight(el);
          const prev = box.previousElementSibling;
          if (prev && h.isMainAio(prev)) h.hide(el, () => box);
        }
      },
    },

    /* ---- #7 AI Mode tab -------------------------------------------------- */
    aiModeTab: {
      css: [
        '[role="navigation"]:has(a[href*="udm=2"], a[href*="tbm=isch"]) [role="listitem"]:has(> a[href*="udm=50"])',
        '[role="navigation"]:has(a[href*="udm=2"], a[href*="tbm=isch"]) a[href*="udm=50"]',
        '#hdtb a[href*="udm=50"]',
        'g-menu-item:has(a[href*="udm=50"])',
        '[role="menu"] [role="menuitem"]:has(a[href*="udm=50"])',
      ],
      run(h) {
        const candidates = new Set([...h.all(SEL.aiModeLink), ...h.text("aiMode", { mode: "exact", maxLen: 30 })]);
        for (const el of candidates) {
          const bar = h.inTabBar(el);
          if (!bar) continue;
          h.hide(el, (a) => h.closestIn(a, SEL.tabItem, bar) || h.tight(a, { within: bar }));
        }
      },
    },

    /* ---- #8 AI Mode sidebar on results pages ---------------------------- */
    resultsSidebar: {
      css: [],
      run(h) {
        findAiSidebar(h);
      },
    },

    /* ---- #9 AI inside other modules ------------------------------------- */
    aiInModules: {
      css: [],
      skipOnAiMode: true,
      run(h) {
        const okLabel = (el) => !h.inOrganic(el) && !h.isProse(el) && !h.inToggle(el) && h.inContent(el);
        // a) AI answers inside "People also ask": hide the answer, keep the question
        const paaAnchors = new Set([
          ...h.text("aiOverview", { mode: "prefix", maxLen: 60 }),
          ...h.text("aiDisclaimer", { mode: "contains", maxLen: 220 }),
          ...h.text("aiGenerated", { mode: "exact", maxLen: 40 }),
        ]);
        for (const el of paaAnchors) {
          if (!okLabel(el)) continue;
          const item = h.paaItem(el);
          if (!item) continue;
          h.hide(el, (a) => {
            const it = h.paaItem(a);
            return it ? h.climb(a, { within: it, boundary: SEL.paaToggle, organic: true }) : null;
          });
        }
        // b) AI-organized sections, AI badges and AI summaries in other modules
        //    (only the AI part: climbing stops before organic results)
        const otherAnchors = new Set([
          ...h.text("aiOrganized", { mode: "contains", maxLen: 80 }),
          ...h.text("aiGenerated", { mode: "exact", maxLen: 40 }),
          ...h.text("aiDisclaimer", { mode: "contains", maxLen: 220 }),
        ]);
        for (const el of otherAnchors) {
          if (!okLabel(el) || h.paaItem(el) || h.isMainAio(el)) continue;
          h.hide(el, (a) => h.climb(a, { organic: true, maxText: 1500 }));
        }
      },
    },

    /* ---- #10 AI suggestions in the autocomplete dropdown ---------------- */
    autocompleteAi: {
      css: [
        '[role="listbox"] li:has(a[href*="udm=50"])',
        '[role="listbox"] [role="option"]:has(a[href*="udm=50"])',
      ],
      run(h) {
        const typed = h.typed();
        for (const box of h.near(SEL.listbox)) {
          if (!h.inSearchArea(box)) continue; // only the search box suggestions
          for (const row of box.querySelectorAll(SEL.suggestionRow)) {
            if (row.querySelector(SEL.suggestionRow)) continue; // use the innermost row
            if (isAiSuggestion(h, row, typed)) h.hide(row, (r) => h.closestIn(r, "li", box) || r);
          }
          // The dropdown around the list (stops before the part that holds the search box):
          // an "AI Mode" pill in its footer is an AI entry too.
          const dropdown = h.climb(box, { organic: false });
          const pills = new Set([
            ...h.attr("aiMode", { mode: "contains", selector: SEL.clickable, root: dropdown }),
            ...h.text("aiMode", { mode: "exact", maxLen: 30, pick: SEL.clickable, pickRequired: true, root: dropdown }),
            ...h.text("askAiMode", { mode: "contains", maxLen: 80, pick: SEL.clickable, pickRequired: true, root: dropdown }),
          ]);
          for (const el of pills) {
            if (box.contains(el) || h.isMainSearch(el)) continue;
            h.hide(el, (a) => h.tight(a, { within: dropdown }));
          }
        }
      },
    },

    /* ---- #11 Search Labs ------------------------------------------------- */
    searchLabs: {
      css: ['#gb a[href*="labs.google"]', '#searchform a[href*="labs.google"]'],
      run(h) {
        for (const a of h.all(SEL.labsLink)) {
          if (h.inResults(a) || h.inOrganic(a)) continue;
          h.hide(a, (x) => h.tight(x));
        }
        for (const el of h.attr("searchLabs", { mode: "exact", selector: SEL.clickable })) {
          if (h.inResults(el)) continue;
          h.hide(el, (x) => h.tight(x));
        }
        for (const box of h.near(SEL.promoBox)) {
          const len = h.textLength(box);
          if (len > 0 && len <= 600 && h.hasText(box, "searchLabs", "contains")) {
            h.hide(box, (a) => h.climb(a, { maxText: h.textLength(a) + 40, organic: true }), { modal: true });
          }
        }
      },
    },

    /* ---- #12 Redirect AI Mode: network rule + SPA fallback (no hiding) --- */
    aiModeRedirect: { css: [] },

    /* ---- #13 Gemini icon in the apps launcher (ogs.google.com iframe) ---- */
    appsGemini: {
      css: ['li:has(> a[href*="gemini.google.com"])', 'a[href*="gemini.google.com"]'],
      run(h) {
        for (const a of h.all('a[href*="gemini.google.com"]')) h.hide(a, (x) => x.closest("li") || h.tight(x));
      },
    },

    /* ---- #14 Block gemini.google.com: network rule only ------------------ */
    blockGemini: { css: [] },

    /* ---- #15 Web only mode: network rule + SPA fallback (no hiding) ------ */
    webOnly: { css: [] },
  };

  /* =========================================================================
   * 7. REDIRECTS (declarativeNetRequest, dynamic rules)
   * -------------------------------------------------------------------------
   * Only installed while the matching toggle is on (background.js).
   * Rule ids are fixed so they can be replaced atomically.
   * Priority: AI Mode redirect (30) > "keep udm/tbm" allow (20) > add udm=14 (10).
   * ======================================================================= */
  const REDIRECTS = {
    aiModeRedirect: () => [
      {
        id: 1201,
        priority: 30,
        condition: {
          requestDomains: SEARCH_HOSTS,
          resourceTypes: ["main_frame"],
          regexFilter: "^https://[^/]+/search\\?([^#]*&)?udm=50(&|#|$)",
        },
        action: { type: "redirect", redirect: { transform: { queryTransform: { removeParams: ["udm"] } } } },
      },
    ],
    blockGemini: () => [
      {
        id: 1401,
        priority: 40,
        condition: { requestDomains: ["gemini.google.com"], resourceTypes: ["main_frame", "sub_frame"] },
        action: { type: "redirect", redirect: { extensionPath: "/blocked/blocked.html" } },
      },
    ],
    webOnly: () => [
      {
        // Searches that already choose a vertical (udm=… or tbm=…) are left alone:
        // Images, News, Videos, Shopping, Books, AI Mode, …
        id: 1501,
        priority: 20,
        condition: {
          requestDomains: SEARCH_HOSTS,
          resourceTypes: ["main_frame"],
          regexFilter: "^https://[^/]+/search\\?([^#]*&)?(udm|tbm)=",
        },
        action: { type: "allow" },
      },
      {
        id: 1502,
        priority: 10,
        condition: {
          requestDomains: SEARCH_HOSTS,
          resourceTypes: ["main_frame"],
          regexFilter: "^https://[^/]+/search\\?([^#]*&)?q=",
        },
        action: { type: "redirect", redirect: { transform: { queryTransform: { addOrReplaceParams: [{ key: "udm", value: "14" }] } } } },
      },
    ],
  };

  /** All dynamic rules for a list of active feature ids. */
  function redirectRulesFor(activeIds) {
    const rules = [];
    for (const id of activeIds) if (REDIRECTS[id]) rules.push(...REDIRECTS[id]());
    return rules;
  }

  /**
   * Same-document navigations (Google sometimes switches to AI Mode without a
   * page load) can't be caught by network rules; the content script calls this
   * when the URL changes and replaces the location if needed.
   */
  function spaRedirect(href, on) {
    let url;
    try { url = new URL(href); } catch (e) { return null; }
    if (url.pathname !== "/search") return null;
    if (on.aiModeRedirect && url.searchParams.get("udm") === "50") {
      url.searchParams.delete("udm");
      return url.href;
    }
    if (on.webOnly && !url.searchParams.has("udm") && !url.searchParams.has("tbm") && url.searchParams.get("q")) {
      url.searchParams.set("udm", "14");
      return url.href;
    }
    return null;
  }

  /* ---- exports ------------------------------------------------------------ */
  const FEATURE_BY_ID = new Map(FEATURES.map((f) => [f.id, f]));

  globalThis.NG_RULES = Object.freeze({
    version: 1,
    FEATURES,
    GROUPS,
    STRINGS,
    HOSTS,
    SEL,
    LAYOUT,
    DETECT,
    feature: (id) => FEATURE_BY_ID.get(id) || null,
    pageType,
    redirectRulesFor,
    spaRedirect,
  });
})();
