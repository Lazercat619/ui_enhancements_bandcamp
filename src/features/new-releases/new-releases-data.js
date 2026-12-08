// New releases tab, data side (docs/plan-new-releases-tab.md): pure functions, unit-tested in
// test/tests.js. Bandcamp's feed page carries the 40 latest releases from artists you follow
// as li.new-release elements with data-item-json; the extension keeps them for some days so
// the list grows past 40. Defines globalThis.NewReleasesData.
(() => {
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
  // new ones, now by default), and drops those published more than keepDays ago.
  // dismissed: keys you dismissed ({ key: time }), never added again.
  function merge(stored, fetched, now, keepDays, seenAt = now, dismissed = {}) {
    const items = { ...(stored ?? {}) };
    for (const item of fetched) {
      if (!item || dismissed?.[item.k]) continue;
      items[item.k] = { ...item, seen: items[item.k]?.seen ?? seenAt };
    }
    const oldest = now - keepDays * 24 * 60 * 60 * 1000;
    for (const [key, item] of Object.entries(items)) {
      if ((item.pub ?? item.seen) < oldest) delete items[key];
    }
    return items;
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

  globalThis.NewReleasesData = { fromJson, isNameYourPrice, merge, sorted, newKeys };
})();
