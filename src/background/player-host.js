// Persistent player (docs/plan-player.md), background side: passes the bars' commands to the
// audio host (player/player.html), opening it when needed.
// - Firefox: a pinned tab that must be in front once for its audio to start, so the first Play
//   of a session opens it in front and, as soon as it has been drawn, switches back.
// - Chrome: an offscreen document (AUDIO_PLAYBACK), which plays silently without opening a tab.
// Message "player:command" { command, ...args } -> the Player's answer.
(() => {
  const URL_ = browser.runtime.getURL("player/player.html");
  const KEY = "player:state";
  // Commands that start or continue sound and so need the audio host.
  const NEEDS_HOST = new Set(["play", "playList", "enqueueList", "toggle", "resume", "next", "prev", "seek", "jump"]);
  let ready = null; // resolves when a newly opened Firefox Player tab says it's ready
  let opening = null; // serializes concurrent Chrome offscreen document creation

  async function host() {
    if (Platform.offscreen) {
      const open = await Platform.offscreen.has(URL_);
      if (open !== null) return open ? { offscreen: true } : null;
    }
    const where = await browser.runtime.sendMessage({ type: "player:where" }).catch(() => null);
    return where?.tabId != null || where?.offscreen ? where : null;
  }

  // Opens the audio host: in Chrome an offscreen document; in Firefox a pinned tab in front
  // that switches back to returnTo as soon as it has been drawn once ("player:ready").
  async function openHost(returnTo) {
    if (Platform.offscreen) {
      if (opening) return opening;
      opening = (async () => {
        if (!(await host())) {
          await Platform.offscreen.open({
            url: URL_,
            reasons: ["AUDIO_PLAYBACK"],
            justification: "Play Bandcamp audio in the background while browsing Bandcamp.",
          }).catch((err) => {
            if (!/single offscreen/i.test(err?.message ?? "")) throw err;
          });
        }
        return { offscreen: true };
      })().finally(() => { opening = null; });
      return opening;
    }
    const tab = await showOnce(() => browser.tabs.create({ url: URL_, pinned: true, active: true, index: 0, windowId: returnTo?.windowId }), returnTo);
    return { tabId: tab.id, opened: true };
  }

  // Firefox: puts the Player tab in front (`bringForward` opens or activates it) until it has
  // been drawn once ("player:ready", at most 8 s), then switches back to returnTo.
  async function showOnce(bringForward, returnTo) {
    let markReady;
    ready = new Promise((resolve) => { markReady = resolve; });
    ready.resolve = markReady;
    const tab = await bringForward();
    await Promise.race([ready, new Promise((r) => setTimeout(r, 8000))]);
    if (returnTo?.id != null) await browser.tabs.update(returnTo.id, { active: true }).catch(() => {});
    return tab;
  }

  // A release's track list from its page, else from Bandcamp's player data (a release made
  // private or removed, or redirected to a custom domain the extension can't read; the Player tab
  // does the same when it's already open).
  async function readRelease(url, key = null) {
    const response = await fetch(url, { credentials: "include" }).catch(() => null);
    const found = response?.ok ? PlayerData.releaseFromHtml(await response.text(), url) : null;
    if (found) return PlayerData.withOwnedTracks(found); // an album you own: with its bonus tracks
    return PlayerData.readTracklist(key, url).catch(() => null);
  }

  // Adding to a queue kept from a closed Player tab: nothing needs to sound, so the stored queue
  // grows without opening the tab (docs/plan-queue-albums.md). An item without a title is read
  // now, as the Player tab does; one that can't be read is left out.
  async function enqueueStored(state, list) {
    const entries = [];
    for (const item of list ?? []) {
      if (PlayerData.isRead(item)) entries.push(await PlayerData.withOwnedTracks(item)); // an album page's: with its bonus tracks
      else if (item.title) entries.push(PlayerData.entryFor(item));
      else {
        const read = await readRelease(item.url, item.key).catch(() => null);
        if (read) entries.push(PlayerData.onlyPicked(read, item.pick ?? null, item.from));
      }
    }
    const { queue, added, skipped } = PlayerData.appendNew(state.queue, entries);
    await browser.storage.local.set({ [KEY]: { ...state, queue, updated: Date.now() } });
    return { ok: true, added, skipped };
  }

  // Shuffle on or off in a queue kept from a closed Player tab, as the Player tab does it.
  let shuffleRun = 0;
  async function shuffleStored(on) {
    const stored = async () => (await browser.storage.local.get(KEY))[KEY];
    const state = await stored();
    if (!state?.queue?.length) return;
    const run = ++shuffleRun;
    if (!(on ?? !state.shuffle)) {
      await browser.storage.local.set({ [KEY]: { ...state, ...PlayerData.unshuffleTracks(state.queue, state.at), shuffle: false } });
      return;
    }
    await browser.storage.local.set({ [KEY]: { ...state, shuffle: true } }); // the button lights
    const read = await PlayerData.readAll(state.queue, (r) => readRelease(r.url, r.key));
    if (run !== shuffleRun) return;
    // A Player tab opened while reading has the queue now.
    if (await host()) {
      await browser.runtime.sendMessage({ type: "player:do", command: "shuffle", on: true }).catch(() => {});
      return;
    }
    const latest = await stored();
    if (!latest?.shuffle || !latest.queue?.length) return;
    const byUrl = new Map(read.filter(PlayerData.isRead).map((r) => [r.url, r]));
    const queue = latest.queue.map((r) => (!PlayerData.isRead(r) && r.pick == null && byUrl.has(r.url) ? byUrl.get(r.url) : r));
    await browser.storage.local.set({ [KEY]: { ...latest, ...PlayerData.shuffleTracks(queue, latest.at) } });
  }

  async function command(message, sender) {
    const { command } = message;
    let where = await host();
    // A Player tab Firefox restored in the background at startup was never shown, and its audio
    // won't start until it is (play() waits, with no error): show it once first, as a new one is.
    if (where?.tabId != null && where.shown === false && NEEDS_HOST.has(command)) {
      await showOnce(() => browser.tabs.update(where.tabId, { active: true }), sender?.tab);
    }
    if (!where && command === "enqueueList") {
      const { [KEY]: state } = await browser.storage.local.get(KEY);
      if (state?.queue?.length) return enqueueStored(state, message.list);
    }
    if (!where) {
      if (!NEEDS_HOST.has(command)) {
        // No Player tab: change the stored state only.
        if (command === "stop") await browser.storage.local.remove(KEY);
        if (command === "volume") {
          const { [KEY]: state } = await browser.storage.local.get(KEY);
          if (state) await browser.storage.local.set({ [KEY]: { ...state, volume: message.volume } });
        }
        if (command === "shuffle") await shuffleStored(message.on);
        if (command === "repeat") {
          const { [KEY]: state } = await browser.storage.local.get(KEY);
          if (state) await browser.storage.local.set({ [KEY]: { ...state, repeat: PlayerData.nextRepeat(state.repeat) } });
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
      const first = command === "playList" ? message.list?.[message.at]
        : command === "enqueueList" && message.list?.[0] && !PlayerData.isRead(message.list[0]) ? message.list[0] : null;
      const reading = !message.release && message.url && command === "play"
        ? readRelease(message.url, message.key ?? null).catch(() => null)
        : first?.url ? readRelease(first.url, first.key ?? null).catch(() => null) : null;
      where = await openHost(sender?.tab);
      const release = await reading;
      if (release) message = command === "play" ? { ...message, release } : { ...message, first: release };
    }
    return browser.runtime.sendMessage({ ...message, type: "player:do" });
  }

  Platform.onMessage((message, sender) => {
    if (message?.type === "player:ready") {
      ready?.resolve?.();
      return undefined;
    }
    if (message?.type === "player:command") {
      return Platform.isAndroid().then((android) => (android ? { error: "The player isn't available on Firefox for Android." } : command(message, sender)));
    }
    // An album's whole track list from Bandcamp's player data, for the custom album page's bonus
    // tracks (album-page.js; its page is on another site, so it can't ask itself): { tracks:
    // [{ id, title, d }] }, or { tracks: null }.
    if (message?.type === "player:tracklist") {
      if (!/^a\d+$/.test(message.key ?? "")) return Promise.resolve({ tracks: null });
      return PlayerData.readTracklist(message.key, "")
        .then((r) => ({ tracks: r?.tracks.map(({ id, title, d }) => ({ id, title, d })) ?? null }), () => ({ tracks: null }));
    }
    return undefined;
  });

  // The bars live on Bandcamp's pages only, so once the last Bandcamp tab is closed nothing can
  // control the audio host: close it too (saving its track and position, paused, as it goes).
  // The host permissions are enough for tabs.query to match on URL.
  const BANDCAMP_TABS = ["https://bandcamp.com/*", "https://*.bandcamp.com/*"];
  browser.tabs.onRemoved.addListener(async (tabId) => {
    const where = await host();
    if (!where || where.tabId === tabId) return;
    const left = (await browser.tabs.query({ url: BANDCAMP_TABS })).filter((t) => t.id !== tabId);
    if (left.length) return;
    if (where.offscreen) {
      await browser.runtime.sendMessage({ type: "player:do", command: "pause" }).catch(() => {});
      await Platform.offscreen.close().catch(() => {});
    } else {
      await browser.tabs.remove(where.tabId).catch(() => {});
    }
  });

  // Chrome's offscreen document has no chrome.storage API, so the background handles its
  // storage reads/writes and forwards settings changes while the document is open.
  if (Platform.offscreen) {
    const STORAGE_KEYS = new Set([KEY, PlayerData.PLAYS_KEY, "features"]);
    const allowedKeys = (keys) => Platform.storageKeysAllowed(keys, STORAGE_KEYS);
    Platform.onMessage((message, sender) => {
      if (message?.type !== "platform:storage" || sender?.id !== browser.runtime.id || sender?.tab) return undefined;
      if (message.op === "get" && allowedKeys(message.keys)) return browser.storage.local.get(message.keys).then((result) => ({ result }));
      if (message.op === "set" && allowedKeys(message.items)) return browser.storage.local.set(message.items).then(() => ({ result: undefined }));
      if (message.op === "remove" && allowedKeys(message.keys)) return browser.storage.local.remove(message.keys).then(() => ({ result: undefined }));
      return Promise.resolve({ error: "disallowed storage operation" });
    });
    browser.storage.onChanged.addListener(async (changes, area) => {
      if (area !== "local" || !changes.features) return;
      if (!(await host())?.offscreen) return;
      browser.runtime.sendMessage({ type: "platform:storageChanged", area, changes: { features: changes.features } }).catch(() => {});
    });
  }

  // A new browser session starts with no player, and so does a new install. Firefox keeps an
  // extension's storage by its id: a temporarily loaded extension isn't uninstalled when Firefox
  // closes, so loading it again (an "install", with no onStartup) found the last session's queue
  // (seen 2026-12-09), as did installing the signed extension in a profile that had used it.
  // A Player tab already open at install was restored by Firefox before the extension was loaded
  // (`npm start` loads it after Firefox has started): a dead page (about:blank) that never answers,
  // so the next Play opened another one beside it (seen 2026-12-18). Close it.
  browser.runtime.onStartup.addListener(() => browser.storage.local.remove(KEY));
  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    if (reason !== "install") return;
    await browser.storage.local.remove(KEY);
    if (Platform.offscreen) return;
    const dead = await browser.tabs.query({ url: URL_ }).catch(() => []);
    if (dead.length) await browser.tabs.remove(dead.map((t) => t.id)).catch(() => {});
  });
})();
