/*
 * No Gemini — blocked/blocked.js
 * Buttons of the local "blocked" page (inline scripts are not allowed in
 * extension pages, so the handlers live here).
 */
"use strict";

const back = document.getElementById("back");
// Nothing to go back to when gemini.google.com was the first page of a new tab.
back.disabled = history.length <= 1;
back.addEventListener("click", () => history.back());

document.getElementById("settings").addEventListener("click", () => {
  browser.runtime.openOptionsPage();
});
