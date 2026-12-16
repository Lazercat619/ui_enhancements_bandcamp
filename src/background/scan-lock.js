// One scan at a time across every tab (asked 2026-12-09): scans read one release after another
// (genres in the collection view, release details in the discography table), and two tabs
// scanning at once got throttled by Bandcamp (429). A scan asks for the lock first ("scan:begin");
// while another tab holds it, the answer says which, and the scan doesn't start.
// The holder is kept in storage.session (this event page is unloaded when idle): { tabId, what,
// title, url, at }. Its tab renews it every few seconds ("scan:alive", shared/scan-lock.js), so a
// tab that reloads, leaves or crashes without saying so frees it once `at` is STALE old; closing
// the tab frees it at once. In its own tab a newer page takes it over (the page before is gone), and
// each holder has an id, so the page before's late "scan:end" doesn't free the newer one's lock.
(() => {
  const KEY = "scanLock";
  const STALE = 30 * 1000;
  // Checks and changes one at a time: two tabs asking together must not both get it.
  let turn = Promise.resolve();
  const inTurn = (job) => {
    const run = turn.then(job);
    turn = run.catch(() => {});
    return run;
  };
  const holder = async () => (await browser.storage.session.get(KEY))[KEY] ?? null;
  const live = (h) => Boolean(h && Date.now() - h.at < STALE);

  function begin(message, tabId) {
    return inTurn(async () => {
      const h = await holder();
      if (live(h) && h.tabId !== tabId) return { busy: { what: h.what, title: h.title, url: h.url } };
      await browser.storage.session.set({ [KEY]: { tabId, id: message.id ?? null, what: message.what ?? "", title: message.title ?? "", url: message.url ?? "", at: Date.now() } });
      return { ok: true };
    });
  }

  const holds = (h, tabId, id) => Boolean(h && h.tabId === tabId && (id == null || h.id == null || h.id === id));

  function alive(tabId, id) {
    return inTurn(async () => {
      const h = await holder();
      if (!holds(h, tabId, id)) return { ok: false };
      await browser.storage.session.set({ [KEY]: { ...h, at: Date.now() } });
      return { ok: true };
    });
  }

  // id: the holder's own (shared/scan-lock.js); none for a closed tab, which frees whatever it held.
  function end(tabId, id = null) {
    return inTurn(async () => {
      const h = await holder();
      if (holds(h, tabId, id)) await browser.storage.session.remove(KEY);
      return { ok: true };
    });
  }

  Platform.onMessage((message, sender) => {
    const tabId = sender?.tab?.id;
    if (tabId == null) return undefined;
    if (message?.type === "scan:begin") return begin(message, tabId);
    if (message?.type === "scan:alive") return alive(tabId, message.id);
    if (message?.type === "scan:end") return end(tabId, message.id);
    return undefined;
  });

  browser.tabs.onRemoved.addListener((tabId) => { end(tabId); });
})();
