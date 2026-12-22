// New releases tab, data side (docs/plan-new-releases-tab.md): pure functions, unit-tested in
// test/tests.js. Bandcamp's feed page carries the 40 latest releases from artists you follow
// as li.new-release elements with data-item-json; the extension keeps them (up to the hub's
// range) so the list grows past 40. Also loaded in the background, for the cleanup.
// Defines globalThis.NewReleasesData.
(() => {
  if (globalThis.NewReleasesData) return;
  // One release from Bandcamp's item JSON, in the stored form.
  function fromJson(j) {
    const type = j.tralbum_type === "t" ? "t" : "a";
    const id = j.tralbum_id ?? j.item_id;
    if (!id) return null;
    // The sidebar's items have publish_date; the feed's "nr" stories have story_date instead.
    const published = Date.parse(j.publish_date ?? j.story_date ?? "");
    return {
      k: `${type}${id}`,
      type,
      t: j.item_title ?? j.album_title ?? "",
      a: j.band_name ?? "",
      u: j.item_url ?? "",
      bu: j.band_url ?? "",
      bid: j.band_id ? String(j.band_id) : "",
      art: j.item_art_id ?? j.item_art?.art_id ?? null,
      pub: Number.isFinite(published) ? published : null,
      price: {
        min: typeof j.price === "number" ? j.price : null,
        set: Boolean(j.is_set_price),
        free: false, // the feed can't tell a free download from name your price
        currency: j.currency ?? null,
        preorder: Boolean(j.is_preorder),
        purchasable: j.is_purchasable !== false,
        digital: true,
      },
    };
  }

  // Name your price: no minimum and not a fixed price (free downloads look the same here).
  const isNameYourPrice = (item) => item.price.purchasable && !item.price.set && !item.price.min;

  // Adds the fetched releases to the stored ones, keeping when each was first seen (seenAt for
  // new ones, now by default). Nothing is dropped here: looking back has no limit, and the
  // releases older than the hub's range go at the next cleanup (prune, background/cache-expiry.js).
  // dismissed: keys you dismissed ({ key: time }), never added again.
  function merge(stored, fetched, seenAt = Date.now(), dismissed = {}) {
    const items = { ...(stored ?? {}) };
    for (const item of fetched) {
      if (!item || dismissed?.[item.k]) continue;
      const old = items[item.k];
      // The details summary (d) and band ID are the extension's own, not in the feed's data.
      items[item.k] = { ...item, bid: item.bid || old?.bid || "", ...(old?.d ? { d: old.d } : {}), seen: old?.seen ?? seenAt };
    }
    return items;
  }

  // What the tab needs from a release's details (background/releases.js "release:<key>", ~10 KB),
  // kept on the release in the stored list (d) so the durations and the Hide singles and Hide
  // preorders checkboxes don't read the details again: track count, seconds, release day, and
  // free / preorder from the price (null without one), and the genre tags (g, only when the details
  // have them: details kept from before tags were read don't).
  function detailsSummary(entry) {
    const tracks = entry?.tracks ?? [];
    const price = entry?.price;
    const d = {
      n: tracks.length,
      s: tracks.reduce((sum, t) => sum + (t.d || 0), 0),
      r: entry?.release ?? null,
      pr: price ? { f: Boolean(price.free), p: Boolean(price.preorder) } : null,
    };
    if (Array.isArray(entry?.tags)) d.g = entry.tags;
    return d;
  }

  const DAY = 24 * 60 * 60 * 1000;
  const MONTH_DAYS = 30.5; // as the other caches' months (background/cache-expiry.js)

  // The cleanup (background/cache-expiry.js, decided 2026-12-10): the stored list without the
  // releases published (or, with no date, first seen) more than `months` ago. Where looking back
  // got to is forgotten once it's past that, so the next look starts again from the oldest
  // release kept instead of leaving a gap; the pause Dismiss all leaves (back.paused, 2026-12-22)
  // stays. -> { store, changed } (store unchanged if not changed).
  function prune(store, now, months) {
    if (!store?.items) return { store, changed: false };
    const oldest = now - Math.max(1, Number(months) || 6) * MONTH_DAYS * DAY;
    const items = {};
    let changed = false;
    for (const [key, item] of Object.entries(store.items)) {
      // seen is 0 for the very first list (already known): no date to go by, kept.
      if ((item.pub ?? (item.seen || now)) < oldest) changed = true;
      else items[key] = item;
    }
    const next = { ...store, items };
    if (store.back && (store.back.at ?? (store.back.paused ? now : 0)) < oldest) {
      if (store.back.paused) next.back = { paused: true };
      else delete next.back;
      changed = true;
    }
    return changed ? { store: next, changed } : { store, changed };
  }

  // Newest first; equal dates keep the order they came in (Bandcamp's).
  function sorted(items) {
    return Object.values(items)
      .map((item, i) => [item, i])
      .sort(([a, i], [b, j]) => (b.pub ?? 0) - (a.pub ?? 0) || i - j)
      .map(([item]) => item);
  }

  // The releases to mark New: first seen after `since` (the previous opening of the tab) and
  // published no earlier than the newest release known before then. Older ones found later
  // (by looking further back) aren't new to you, so they're never marked.
  function newKeys(items, since) {
    const keys = new Set();
    if (since == null) return keys;
    let floor = -Infinity;
    let knewAny = false;
    for (const item of Object.values(items)) {
      if (item.seen <= since) {
        knewAny = true;
        floor = Math.max(floor, item.pub ?? -Infinity);
      }
    }
    if (!knewAny) return keys;
    for (const item of Object.values(items)) {
      if (item.seen > since && (item.pub ?? Infinity) >= floor) keys.add(item.k);
    }
    return keys;
  }

  globalThis.NewReleasesData = { fromJson, isNameYourPrice, merge, detailsSummary, prune, sorted, newKeys };
})();
