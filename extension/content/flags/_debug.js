/*
 * No Gemini — debug mode flag.
 * Registered only while debug mode is on: matches are outlined and labelled
 * instead of hidden, from the very first paint.
 */
(globalThis.NG_FLAGS || (globalThis.NG_FLAGS = new Set())).add("_debug");
