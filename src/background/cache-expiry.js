// Other fans' and artists' cached data is kept for the hub's "Keep other fans' and artists' data
// for" (cachedData.keepDays, 14 to 180 days; its own setting since 2026-12-09, apart from the new
// releases tab's), counted from when you last opened their page (2026-12-09): an entry goes once
// both its reading and your last visit are older than that, and is read again from Bandcamp when
// next needed.
// - Other fans, by your last visit to their profile (bandcamp.com/<username>, any tab of it):
//   their profiles' numbers (supporter cards, "fan:<username>", dated `at`), their collections
//   cached in the toolkit view ("othercollection:<fan id>" and its "cvmeta:" marker, `fetched`),
//   the artists and genres they follow ("otherfollowing:", "otherfollowedgenres:", `fetched`).
//   The fan-id entries carry the fan's `username` (written since 2026-12-09; older ones go by
//   when they were read).
// - Artists and labels, by your last visit to their discography (<name>.bandcamp.com/ or
//   /music): their details for the artist cards ("artist:<band id>", `at`, with the site's `host`
//   since 2026-12-09). Release details ("release:") go by their own rule: unused for the hub's
//   "Keep unused release details for" (cachedData.releaseMonths; Releases.pruneReleases in
//   releases.js, run from here).
// Your own data isn't touched. Visits are noted here from the Bandcamp tabs' addresses
// (tabs.onUpdated, which the host permissions allow), so nothing runs in the pages and it works
// with every layout off; storage.local "visits" = { "u:<username>": time, "h:<host>": time },
// trimmed to the keep setting. Artists' own domains aren't seen.
// Checked when Firefox starts, when the extension is installed or updated, and when the setting
// changes (the event page keeps no timer). Defines globalThis.CacheExpiry.
(() => {
  if (globalThis.CacheExpiry) return;
  const PREFIXES = ["fan:", "othercollection:", "cvmeta:othercollection:", "otherfollowing:", "otherfollowedgenres:", "artist:"];
  const VISITS = "visits";
  const DAY = 24 * 60 * 60 * 1000;

  // The page a tab shows, as a visit key: a fan's profile ("u:<username>") or an artist's
  // discography ("h:<host>"), else null. bandcamp.com's own pages (discover, feed of yours…) may
  // come out as "u:" keys too: they match no cache and are trimmed like the rest.
  function visitKey(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol !== "https:") return null;
    if (u.hostname === "bandcamp.com") {
      const name = /^\/([\w.-]+)(\/|$)/.exec(u.pathname)?.[1];
      return name ? `u:${name.toLowerCase()}` : null;
    }
    if (u.hostname.endsWith(".bandcamp.com") && /^\/(music\/?)?$/.test(u.pathname)) return `h:${u.hostname}`;
    return null;
  }

  // An entry's visit key, if known.
  function visitOf(key, value, all) {
    if (key.startsWith("fan:")) return `u:${key.slice(4).toLowerCase()}`;
    if (key.startsWith("artist:")) return value?.host ? `h:${value.host}` : null;
    if (key.startsWith("cvmeta:othercollection:")) return visitOf(key.slice(7), all[key.slice(7)], all);
    return value?.username ? `u:${String(value.username).toLowerCase()}` : null;
  }

  // The keys of the entries whose reading and your last visit are both older than keepDays. An
  // entry with no date is kept.
  function expired(all, now, keepDays) {
    const oldest = now - Math.max(1, Number(keepDays) || 60) * DAY;
    const visits = all[VISITS] ?? {};
    return Object.entries(all)
      .filter(([key]) => PREFIXES.some((p) => key.startsWith(p)))
      .filter(([key, value]) => {
        const read = value?.at ?? value?.fetched;
        if (typeof read !== "number") return false;
        const seen = visits[visitOf(key, value, all)] ?? 0;
        return Math.max(read, seen) < oldest;
      })
      .map(([key]) => key);
  }

  // The visits still worth keeping (within keepDays).
  function trimVisits(visits, now, keepDays) {
    const oldest = now - Math.max(1, Number(keepDays) || 60) * DAY;
    return Object.fromEntries(Object.entries(visits ?? {}).filter(([, at]) => at >= oldest));
  }

  let running = null;
  function prune() {
    running ??= (async () => {
      const settings = await Toolkit.load();
      const keep = settings.cachedData.keepDays;
      const all = await browser.storage.local.get(null);
      const now = Date.now();
      const keys = expired(all, now, keep);
      if (keys.length) await browser.storage.local.remove(keys);
      await globalThis.Releases?.pruneReleases(all, settings.cachedData.releaseMonths);
      await noting; // a visit being written goes in first
      const { [VISITS]: visits } = await browser.storage.local.get(VISITS);
      await browser.storage.local.set({ [VISITS]: trimVisits(visits, now, keep) });
      return keys;
    })().catch((err) => {
      console.warn("Couldn't clear old cached data:", err);
      return [];
    }).finally(() => { running = null; });
    return running;
  }

  // One write at a time: two tabs loading together would otherwise both read the old list.
  let noting = Promise.resolve();
  function noteVisit(url, now = Date.now()) {
    const key = visitKey(url);
    if (!key) return noting;
    noting = noting.then(async () => {
      const { [VISITS]: visits = {} } = await browser.storage.local.get(VISITS);
      visits[key] = now;
      await browser.storage.local.set({ [VISITS]: visits });
    }).catch(() => {});
    return noting;
  }

  if (globalThis.browser?.runtime?.onStartup) {
    browser.runtime.onStartup.addListener(prune);
    browser.runtime.onInstalled.addListener(prune);
    // A Bandcamp tab's address changing (a profile's tab switched in the page) or a page done
    // loading (a reload keeps the address): only Bandcamp tabs wake the event page for it.
    browser.tabs?.onUpdated.addListener((_tabId, change, tab) => {
      if (change.url || change.status === "complete") noteVisit(change.url ?? tab?.url);
    }, { urls: ["https://bandcamp.com/*", "https://*.bandcamp.com/*"], properties: ["url", "status"] });
    // The hub's slider saves on each step: checked once it has settled, so dragging it down and
    // back up doesn't clear what the final value keeps.
    let settle = null;
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.features) return;
      const was = changes.features.oldValue?.cachedData ?? {};
      const now = changes.features.newValue?.cachedData ?? {};
      if (was.keepDays === now.keepDays && was.releaseMonths === now.releaseMonths) return;
      clearTimeout(settle);
      settle = setTimeout(prune, 3000);
    });
  }

  globalThis.CacheExpiry = { PREFIXES, VISITS, visitKey, expired, trimVisits, noteVisit, prune };
})();
