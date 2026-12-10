// The two caches of the hub's Cached data card (docs/plan-cached-data.md, decided 2026-12-10):
// - "mine", your data: your collection and wishlist, your new releases list, the artists and
//   genres you follow, and the details of your releases and of the artists you follow. Never
//   removed by age (the new releases list keeps its own range, newReleasesTab.keepMonths).
// - "others", other data: other fans' collections, follows and profiles, artists you don't
//   follow, releases you don't own, haven't wishlisted and aren't in your new releases. Removed
//   once unused for cachedData.unusedMonths (background/cache-expiry.js).
// Release details ("release:") and artists' details ("artist:") can be either: decided from
// what's stored at the time (your library, your cached collection and wishlist, your new
// releases list, your following list), so a release becomes yours when you wishlist it and stops
// being when you take it off. What isn't known (no library yet, no following list yet) counts as
// other data: it's read again when needed, and can't make the cache grow unbounded.
// Releases by artists you follow that you don't own are other data (2026-12-10).
// Everything else in storage (settings, marks, orders, folders, favorites, plays, playlist
// backups, dismissed releases, remembered sorts…) is in neither and never cleared from the hub.
// Pure; used by the background (cleanup) and the hub (sizes, clearing). Defines
// globalThis.CacheKinds.
(() => {
  if (globalThis.CacheKinds) return;
  // Written only for your own fan id (your own profile page).
  const MINE = ["collection:", "wishlistview:", "cvmeta:collection:", "cvmeta:wishlistview:", "newReleases:", "following:", "followedgenres:"];
  const OTHERS = ["othercollection:", "cvmeta:othercollection:", "otherwishlist:", "cvmeta:otherwishlist:", "otherfollowing:", "otherfollowedgenres:", "fan:"];
  const MIXED = ["release:", "artist:"];
  const MINE_KEYS = ["library"];

  const has = (prefixes, key) => prefixes.some((p) => key.startsWith(p));
  const isCache = (key) => MINE_KEYS.includes(key) || has(MINE, key) || has(OTHERS, key) || has(MIXED, key);

  // The release keys ("a123") and band ids ("456") that are yours, from storage's contents.
  function yours(all) {
    const releases = new Set([...(all.library?.owned ?? []), ...(all.library?.wishlist ?? [])]);
    const artists = new Set();
    for (const [key, value] of Object.entries(all)) {
      if (key.startsWith("collection:") || key.startsWith("wishlistview:")) {
        for (const item of value?.items ?? []) if (item?.k) releases.add(item.k);
      } else if (key.startsWith("newReleases:")) {
        for (const k of Object.keys(value?.items ?? {})) releases.add(k);
      } else if (key.startsWith("following:")) {
        for (const a of value?.list ?? []) if (a?.band_id != null) artists.add(String(a.band_id));
      }
    }
    return { releases, artists };
  }

  // { mine: [keys], others: [keys] }: every cache entry in `all` (storage.local's contents).
  function classify(all) {
    const { releases, artists } = yours(all);
    const mine = [];
    const others = [];
    for (const key of Object.keys(all)) {
      if (MINE_KEYS.includes(key) || has(MINE, key)) mine.push(key);
      else if (has(OTHERS, key)) others.push(key);
      else if (key.startsWith("release:")) (releases.has(key.slice(8)) ? mine : others).push(key);
      else if (key.startsWith("artist:")) (artists.has(key.slice(7)) ? mine : others).push(key);
    }
    return { mine, others };
  }

  globalThis.CacheKinds = { MINE, OTHERS, MIXED, isCache, classify };
})();
