// One scan at a time across every tab (asked 2026-12-09): scans read one release after another
// (genres in the collection view, release details in the discography table), and two tabs
// scanning at once got throttled by Bandcamp (429). A scan asks for the lock first ("scan:begin");
// while another tab holds it, the answer says which, and the scan doesn't start.
// The holder is kept in storage.session (this event page is unloaded when idle): { tabId, what,
// title, url, at }. Its tab renews it every few seconds ("scan:alive", shared/scan-lock.js), so a
// tab that reloads, leaves or crashes without saying so frees it once `at` is STALE old; closing
// the tab frees it at once.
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
      await browser.storage.session.set({ [KEY]: { tabId, what: message.what ?? "", title: message.title ?? "", url: message.url ?? "", at: Date.now() } });
      return { ok: true };
    });
  }

  function alive(tabId) {
    return inTurn(async () => {
      const h = await holder();
      if (!h || h.tabId !== tabId) return { ok: false };
      await browser.storage.session.set({ [KEY]: { ...h, at: Date.now() } });
      return { ok: true };
    });
  }

  function end(tabId) {
    return inTurn(async () => {
      const h = await holder();
      if (h && (tabId == null || h.tabId === tabId)) await browser.storage.session.remove(KEY);
      return { ok: true };
    });
  }

  Platform.onMessage((message, sender) => {
    const tabId = sender?.tab?.id;
    if (tabId == null) return undefined;
    if (message?.type === "scan:begin") return begin(message, tabId);
    if (message?.type === "scan:alive") return alive(tabId);
    if (message?.type === "scan:end") return end(tabId);
    return undefined;
  });

  browser.tabs.onRemoved.addListener((tabId) => { end(tabId); });
})();
