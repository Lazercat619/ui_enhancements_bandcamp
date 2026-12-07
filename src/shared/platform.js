// Browser differences, kept in this one file so the rest of the code can use Firefox's
// `browser.*` API as it is. Loaded first in every extension context: the background script,
// extension pages and content scripts (not page-context scripts like yum-main.js).
// In Firefox it changes nothing. For Chrome (planned, see docs/plan-chrome.md) it points
// `browser` at `chrome`, whose Manifest V3 APIs also return promises, and covers what differs.
// Defines globalThis.Platform.
(() => {
  if (globalThis.Platform) return;
  if (!globalThis.browser) globalThis.browser = globalThis.chrome;

  /**
   * Listens for runtime messages. `listener(message, sender)` returns the answer, or a promise
   * of it, or undefined to leave the message to other listeners. Firefox accepts a promise
   * returned from an onMessage listener; Chrome needs sendResponse, which both support.
   */
  function onMessage(listener) {
    browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
      const answer = listener(message, sender);
      if (answer === undefined) return false;
      Promise.resolve(answer).then(sendResponse, (err) => sendResponse({ error: String(err?.message ?? err) }));
      return true; // the answer comes later
    });
  }

  globalThis.Platform = {
    onMessage,
    // Right-click menu items: `menus` in Firefox, `contextMenus` in Chrome, missing on Android.
    menus: browser.menus ?? browser.contextMenus ?? null,
    // In a content script, a fetch made as the page itself (its origin, cookies and referrer),
    // which some Bandcamp requests require. Firefox gives content scripts `content.fetch` for
    // this; in Chrome a content script's fetch already is.
    pageFetch: (...args) => (globalThis.content?.fetch ?? globalThis.fetch).apply(globalThis.content ?? globalThis, args),
  };
})();
