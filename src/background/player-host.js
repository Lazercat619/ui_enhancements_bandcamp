// Persistent player (docs/plan-player.md), background side: passes the bars' commands to the
// Player tab (player/player.html), opening it when needed. Firefox: a pinned tab that must be
// in front once for its audio to start, so the first Play of a session opens it in front and,
// as soon as it has been drawn, switches back to the tab you were on. (Chrome will use an offscreen document,
// behind the same messages; see plan-chrome.md.)
// Message "player:command" { command, ...args } -> the Player tab's answer.
(() => {
  const URL_ = browser.runtime.getURL("player/player.html");
  const KEY = "player:state";
  // Commands that start or continue sound and so need the Player tab.
  const NEEDS_HOST = new Set(["play", "playList", "enqueue", "toggle", "resume", "next", "prev", "seek", "jump"]);
  let ready = null; // resolves when a newly opened Player tab says it's ready

  async function host() {
    const where = await browser.runtime.sendMessage({ type: "player:where" }).catch(() => null);
    return where?.tabId != null ? where : null;
  }

  // Opens the Player tab in front and switches back to returnTo as soon as the tab has been
  // drawn once (its "player:ready"): that is all Firefox needs to let it play later, so the
  // track list and the audio load behind your tab, not in front of it.
  async function openHost(returnTo) {
    let markReady;
    ready = new Promise((resolve) => { markReady = resolve; });
    ready.resolve = markReady;
    const tab = await browser.tabs.create({ url: URL_, pinned: true, active: true, index: 0, windowId: returnTo?.windowId });
    await Promise.race([ready, new Promise((r) => setTimeout(r, 8000))]);
    if (returnTo?.id != null) await browser.tabs.update(returnTo.id, { active: true }).catch(() => {});
    return { tabId: tab.id, opened: true };
  }

  // A release's track list from its page (the Player tab does the same when it's already open).
  async function readRelease(url) {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) return null;
    return PlayerData.releaseFromHtml(await response.text(), url);
  }

  async function command(message, sender) {
    const { command } = message;
    let where = await host();
    if (!where) {
      if (!NEEDS_HOST.has(command)) {
        // No Player tab: change the stored state only.
        if (command === "stop") await browser.storage.local.remove(KEY);
        if (command === "volume") {
          const { [KEY]: state } = await browser.storage.local.get(KEY);
          if (state) await browser.storage.local.set({ [KEY]: { ...state, volume: message.volume } });
        }
        if (command === "remove") {
          const { [KEY]: state } = await browser.storage.local.get(KEY);
          if (state?.queue?.[message.r]) {
            state.queue.splice(message.r, 1);
            if (!state.queue.length) await browser.storage.local.remove(KEY);
            else {
              if (message.r < state.at.r || state.at.r >= state.queue.length) state.at = { r: Math.max(0, state.at.r - 1), t: 0 };
              await browser.storage.local.set({ [KEY]: state });
            }
          }
        }
        return { ok: true };
      }
      // Read the track list while the Player tab opens, instead of after.
      const first = command === "playList" ? message.list?.[message.at]?.url : null;
      const reading = !message.release && message.url && (command === "play" || command === "enqueue")
        ? readRelease(message.url).catch(() => null)
        : first ? readRelease(first).catch(() => null) : null;
      where = await openHost(sender?.tab);
      const release = await reading;
      if (release) message = command === "playList" ? { ...message, first: release } : { ...message, release };
    }
    return browser.runtime.sendMessage({ ...message, type: "player:do" });
  }

  Platform.onMessage((message, sender) => {
    if (message?.type === "player:ready") {
      ready?.resolve?.();
      return undefined;
    }
    if (message?.type === "player:command") return command(message, sender);
    return undefined;
  });

  // The bars live on Bandcamp's pages only, so once the last Bandcamp tab is closed nothing can
  // control the Player tab: close it too (it saves its track and position, paused, as it goes).
  // The host permissions are enough for tabs.query to match on URL.
  const BANDCAMP_TABS = ["https://bandcamp.com/*", "https://*.bandcamp.com/*"];
  browser.tabs.onRemoved.addListener(async (tabId) => {
    const where = await host();
    if (!where || where.tabId === tabId) return;
    const left = (await browser.tabs.query({ url: BANDCAMP_TABS })).filter((t) => t.id !== tabId);
    if (!left.length) await browser.tabs.remove(where.tabId).catch(() => {});
  });

  // A new browser session starts with no player.
  browser.runtime.onStartup.addListener(() => browser.storage.local.remove(KEY));
})();
