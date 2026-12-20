// Browser differences, kept in this one file so the rest of the code can use Firefox's
// `browser.*` API as it is. Loaded first in every extension context: the background script,
// extension pages and content scripts (not page-context scripts like yum-main.js).
// In Firefox it changes nothing. For Chrome it points
// `browser` at `chrome`, whose Manifest V3 APIs also return promises, and covers what differs.
// Defines globalThis.Platform.
(() => {
  if (globalThis.Platform) return;
  if (!globalThis.browser && globalThis.chrome) globalThis.browser = globalThis.chrome;

  // Chrome's offscreen document (the persistent player's audio host) exposes runtime messaging
  // but not chrome.storage: proxy storage.local and storage.onChanged through the background.
  function createStorageProxy(runtime) {
    const changeListeners = new Set();
    runtime.onMessage.addListener((message) => {
      if (message?.type !== "platform:storageChanged") return false;
      for (const fn of changeListeners) fn(message.changes, message.area);
      return false;
    });
    const rpc = (op, extra) => runtime.sendMessage({ type: "platform:storage", op, ...extra }).then((res) => {
      if (res?.error) throw new Error(res.error);
      return res?.result;
    });
    return {
      local: {
        get: (keys = null) => rpc("get", { keys }),
        set: (items) => rpc("set", { items }),
        remove: (keys) => rpc("remove", { keys }),
      },
      onChanged: {
        addListener: (fn) => changeListeners.add(fn),
        removeListener: (fn) => changeListeners.delete(fn),
      },
    };
  }

  // The background side of that proxy answers only for some keys (player-host.js): are all the
  // keys asked (a key, a list of them, or an object of key → value to set) in the `allowed` Set?
  // Anything else, null (the whole storage) included, is refused.
  function storageKeysAllowed(keys, allowed) {
    if (typeof keys === "string") return allowed.has(keys);
    if (Array.isArray(keys)) return keys.every((k) => allowed.has(k));
    if (keys && typeof keys === "object") return Object.keys(keys).every((k) => allowed.has(k));
    return false;
  }

  if (globalThis.browser && !globalThis.browser.storage && globalThis.browser.runtime?.sendMessage) {
    globalThis.browser = Object.create(globalThis.browser, {
      storage: { value: createStorageProxy(globalThis.browser.runtime), enumerable: true },
    });
  }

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

  const offscreenApi = globalThis.browser?.offscreen ?? null;
  const offscreen = offscreenApi ? {
    async has(url) {
      if (browser.runtime.getContexts) {
        const contexts = await browser.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] });
        return contexts.length > 0;
      }
      return null; // caller can fall back to runtime messaging
    },
    open: (options) => offscreenApi.createDocument(options),
    close: () => offscreenApi.closeDocument(),
  } : null;

  // Chrome's extension URLs are chrome-extension://, Firefox's moz-extension://.
  let isChrome = false;
  try { isChrome = String(globalThis.browser?.runtime?.getURL?.("") ?? "").startsWith("chrome-extension:"); } catch {}

  // Firefox for Android? From runtime.getPlatformInfo where it exists (the background and
  // extension pages): the user agent loses "Android" whenever Firefox asks for the desktop site
  // (the Desktop site switch, its "always" setting, and by default on large screens). Content
  // scripts don't have getPlatformInfo, so there it falls back to the user agent.
  let android = null;
  function isAndroid() {
    android ??= Promise.resolve()
      .then(() => globalThis.browser.runtime.getPlatformInfo())
      .then((info) => info.os === "android", () => /Android/i.test(globalThis.navigator?.userAgent ?? ""));
    return android;
  }

  globalThis.Platform = {
    isChrome,
    isAndroid,
    onMessage,
    createStorageProxy,
    storageKeysAllowed,
    offscreen,
    // In a content script, a fetch made as the page itself (its origin, cookies and referrer),
    // which some Bandcamp requests require. Firefox gives content scripts `content.fetch` for
    // this; in Chrome a content script's fetch already is (must be called unbound, because
    // `globalThis` in a Chrome isolated world is not `Window`, and pages with `#content` expose
    // that element as `globalThis.content`).
    pageFetch: (...args) => (typeof globalThis.content?.fetch === "function" ? globalThis.content.fetch(...args) : fetch(...args)),
  };
})();
