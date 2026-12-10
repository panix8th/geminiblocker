/*
 * No Gemini — feature flag #10 "AI suggestions in autocomplete".
 * The background script lists this file in the registered content script
 * (before rules.js and content.js) only while the feature is switched on, so
 * the engine knows at document_start, before the first paint, what to run.
 */
(globalThis.NG_FLAGS || (globalThis.NG_FLAGS = new Set())).add("autocompleteAi");
