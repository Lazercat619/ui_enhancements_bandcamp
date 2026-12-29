// The cache cleanup (docs/plan-cached-data.md, 2026-12-10). Cached data is of two kinds
// (shared/cache-kinds.js): your data, never removed by age, and other data (other fans,
// artists you don't follow, releases that aren't yours), removed once unused for the hub's
// "Remove other data unused for" (cachedData.unusedMonths, 1 to 24 months, 6 by default).
// - Last use: storage.local "cacheUsed" = { "<storage key>": day number (days since 1970) },
//   written only here, and only when a day changes. A use is an entry read to show something:
//   release details through release:get or read from storage by a page (release:seen, in
//   releases.js), a fan's numbers or an artist's details through fan:get and artist:get, other
//   fans' cached collections and follows read by a page (cache:used). Every cache entry's day is
//   kept, your data's too, so a release taken off your wishlist has one when it becomes other
//   data. An entry with no day gets that day's, so nothing goes at once.
// - Your new releases list: releases published longer ago than the hub's "Keep new releases for"
//   (newReleasesTab.keepMonths) are removed (NewReleasesData.prune); looking back has no limit,
//   so what it finds stays until here.
// Replaces (2026-12-10) "releaseSeen" (release details' days, in releases.js) and "visits" (your
// visits to fans' profiles and artists' discographies), converted at the first cleanup.
// Runs when Firefox starts, when the extension is installed or updated, once a day (an alarm:
// the event page keeps no timer), and when one of the two settings settles. Defines
// globalThis.CacheExpiry.
(() => {
  if (globalThis.CacheExpiry) return;
  const USED = "cacheUsed";
  const ALARM = "cache-cleanup";
  const DAY = 24 * 60 * 60 * 1000;
  const MONTH_DAYS = 30.5; // 6 months: 183 days
  const monthsToDays = (months) => Math.round((Number(months) || 6) * MONTH_DAYS);
  const today = (now = Date.now()) => Math.floor(now / DAY);

  // ---- Last use ----------------------------------------------------------------------------

  // Changes to the index, one after another (noted uses, the cleanup).
  let queue = Promise.resolve();
  const pending = new Set();
  let timer = null;
  // Uses are gathered for 20 s from the first and written together: a page reports many at once,
  // and a scan notes one per item, each write being the whole index. 20 s stays under the about
  // 30 s after which the browser unloads an idle background; a lost note only means an older
  // last-use day.
  function noteUsed(keys) {
    for (const key of keys ?? []) if (typeof key === "string" && CacheKinds.isCache(key)) pending.add(key);
    timer ??= setTimeout(flush, 20000);
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    const keys = [...pending];
    pending.clear();
    if (!keys.length) return queue;
    queue = queue.then(async () => {
      const day = today();
      const { [USED]: used = {} } = await browser.storage.local.get(USED);
      let changed = false;
      for (const key of keys) if (used[key] !== day) { used[key] = day; changed = true; }
      if (changed) await browser.storage.local.set({ [USED]: used });
    }).catch(() => {});
    return queue;
  }

  // ---- From the indexes before 2026-12-10 ----------------------------------------------------

  // The visit key ("u:<username>", "h:<host>") an entry went by before, if any.
  function visitOf(key, value, all) {
    if (key.startsWith("fan:")) return `u:${key.slice(4).toLowerCase()}`;
    if (key.startsWith("artist:")) return value?.host ? `h:${value.host}` : null;
    if (key.startsWith("cvmeta:othercollection:")) return visitOf(key.slice(7), all[key.slice(7)], all);
    return value?.username ? `u:${String(value.username).toLowerCase()}` : null;
  }

  // The last-use index made from "releaseSeen" (release details' days) and "visits" (other
  // fans' and artists' entries: the later of when read and your last visit), over `used`.
  function migrated(all, used = {}) {
    const next = { ...used };
    for (const [k, day] of Object.entries(all.releaseSeen ?? {})) next[`release:${k}`] ??= day;
    const visits = all.visits ?? {};
    for (const [key, value] of Object.entries(all)) {
      if (!CacheKinds.isCache(key) || key in next || key.startsWith("release:")) continue;
      const read = value?.at ?? value?.fetched;
      const seen = visits[visitOf(key, value, all)];
      const last = Math.max(typeof read === "number" ? read : 0, typeof seen === "number" ? seen : 0);
      if (last) next[key] = today(last);
    }
    return next;
  }

  // ---- The cleanup ---------------------------------------------------------------------------

  // Which entries go (other data unused for more than maxDays) and the index after: entries with
  // no day get today's, days of entries no longer stored are dropped.
  function stale(all, used, day, maxDays) {
    const { mine, others } = CacheKinds.classify(all);
    const remove = [];
    const kept = {};
    for (const key of mine) kept[key] = used[key] ?? day;
    for (const key of others) {
      const last = used[key] ?? day;
      if (day - last > maxDays) remove.push(key);
      else kept[key] = last;
    }
    return { remove, used: kept };
  }

  // Your new releases lists without the releases older than the range. A list written while this
  // ran (its rev changed) is left for the next cleanup, so nothing it just added is lost.
  async function pruneNewReleases(all, now, months) {
    for (const [key, store] of Object.entries(all)) {
      if (!key.startsWith("newReleases:")) continue;
      const { store: next, changed } = NewReleasesData.prune(store, now, months);
      if (!changed) continue;
      const { [key]: current } = await browser.storage.local.get(key);
      if (current?.rev !== store.rev) continue;
      await browser.storage.local.set({ [key]: { ...next, rev: Math.random().toString(36).slice(2) } });
    }
  }

  let running = null;
  function prune() {
    running ??= (async () => {
      const settings = await Toolkit.load();
      const now = Date.now();
      await pruneNewReleases(await browser.storage.local.get(null), now, settings.newReleasesTab.keepMonths);
      flush();
      let removed = [];
      const run = queue.then(async () => {
        const all = await browser.storage.local.get(null);
        const old = "releaseSeen" in all || "visits" in all;
        const used = old ? migrated(all, all[USED]) : (all[USED] ?? {});
        const result = stale(all, used, today(now), monthsToDays(settings.cachedData.unusedMonths));
        removed = result.remove;
        if (removed.length) await browser.storage.local.remove(removed);
        await browser.storage.local.set({ [USED]: result.used });
        if (old) await browser.storage.local.remove(["releaseSeen", "visits"]);
      });
      queue = run.catch(() => {}); // noted uses still go in after a failed cleanup
      await run;
      return removed;
    })().catch((err) => {
      console.warn("Couldn't clear old cached data:", err);
      return [];
    }).finally(() => { running = null; });
    return running;
  }

  if (globalThis.browser?.runtime?.onStartup) {
    const daily = () => browser.alarms?.create(ALARM, { periodInMinutes: 24 * 60 });
    browser.runtime.onStartup.addListener(() => { daily(); prune(); });
    browser.runtime.onInstalled.addListener(() => { daily(); prune(); });
    browser.alarms?.onAlarm.addListener((alarm) => { if (alarm.name === ALARM) prune(); });
    // The hub's sliders save on each step: checked once they have settled, so dragging one down
    // and back up doesn't clear what the final value keeps.
    let settle = null;
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.features) return;
      const was = changes.features.oldValue ?? {};
      const now = changes.features.newValue ?? {};
      if (was.cachedData?.unusedMonths === now.cachedData?.unusedMonths && was.newReleasesTab?.keepMonths === now.newReleasesTab?.keepMonths) return;
      clearTimeout(settle);
      settle = setTimeout(prune, 3000);
    });
  }
  globalThis.Platform?.onMessage((message) => {
    if (message?.type !== "cache:used") return undefined;
    noteUsed(Array.isArray(message.keys) ? message.keys : []);
    return Promise.resolve({ ok: true });
  });

  globalThis.CacheExpiry = { USED, monthsToDays, today, noteUsed, flush, migrated, stale, prune };
})();
