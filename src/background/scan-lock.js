// One scan at a time across every tab (asked 2026-12-09): scans read one release after another
// (genres in the collection view, release details in the discography table), and two tabs
// scanning at once got throttled by Bandcamp (429). A scan asks for the lock first ("scan:begin");
// while another tab holds it, the answer says which, and the scan doesn't start.
// The holder is kept in storage.session (this event page is unloaded when idle): { tabId, what,
// title, url, at }. Its tab renews it every few seconds ("scan:alive", shared/scan-lock.js), so a
// tab that reloads, leaves or crashes without saying so frees it once `at` is STALE old; closing
// the tab frees it at once. In its own tab a newer page takes it over (the page before is gone), and
// each holder has an id, so the page before's late "scan:end" doesn't free the newer one's lock.
// The new releases tab's catch-up has a lock of its own ("feed", 2026-12-26): it can go on for an
// hour, and shouldn't keep scans waiting.
// A holder that asked with `yields` (the Saved lists name lookups, one request at a time) doesn't
// refuse a scan: any other tab's request that doesn't yield takes the lock over. Another yielding
// one waits, as anyone else would.
(() => {
  const KEYS = { scan: "scanLock", feed: "feedLock" };
  const keyOf = (lock) => KEYS[lock] ?? KEYS.scan;
  const STALE = 30 * 1000;
  // Checks and changes one at a time: two tabs asking together must not both get it.
  let turn = Promise.resolve();
  const inTurn = (job) => {
    const run = turn.then(job);
    turn = run.catch(() => {});
    return run;
  };
  const holder = async (key) => (await browser.storage.session.get(key))[key] ?? null;
  const live = (h) => Boolean(h && Date.now() - h.at < STALE);

  function begin(message, tabId) {
    const key = keyOf(message.lock);
    return inTurn(async () => {
      const h = await holder(key);
      if (live(h) && h.tabId !== tabId && !(h.yields && !message.yields)) return { busy: { what: h.what, title: h.title, url: h.url } };
      await browser.storage.session.set({ [key]: { tabId, id: message.id ?? null, what: message.what ?? "", title: message.title ?? "", url: message.url ?? "", at: Date.now(), ...(message.yields ? { yields: true } : {}) } });
      return { ok: true };
    });
  }

  const holds = (h, tabId, id) => Boolean(h && h.tabId === tabId && (id == null || h.id == null || h.id === id));

  function alive(tabId, id, key) {
    return inTurn(async () => {
      const h = await holder(key);
      if (!holds(h, tabId, id)) return { ok: false };
      await browser.storage.session.set({ [key]: { ...h, at: Date.now() } });
      return { ok: true };
    });
  }

  // id: the holder's own (shared/scan-lock.js); none for a closed tab, which frees whatever it held.
  function end(tabId, id = null, key = KEYS.scan) {
    return inTurn(async () => {
      const h = await holder(key);
      if (holds(h, tabId, id)) await browser.storage.session.remove(key);
      return { ok: true };
    });
  }

  Platform.onMessage((message, sender) => {
    const tabId = sender?.tab?.id;
    if (tabId == null) return undefined;
    if (message?.type === "scan:begin") return begin(message, tabId);
    if (message?.type === "scan:alive") return alive(tabId, message.id, keyOf(message.lock));
    if (message?.type === "scan:end") return end(tabId, message.id, keyOf(message.lock));
    return undefined;
  });

  browser.tabs.onRemoved.addListener((tabId) => { for (const key of Object.values(KEYS)) end(tabId, null, key); });
})();
