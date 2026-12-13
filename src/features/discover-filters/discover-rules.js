// The Discover page's filters, the rules alone (no page), so the unit tests can check them.
// Defines globalThis.DiscoverRules. Fields of a result from /api/discover/1/discover_web, read
// live 2026-12-09: itemId, itemType ("a" or "t"), bandId (the account selling it: the artist's,
// or a label's), trackCount, isSetPrice, price.amount (in cents), isFreeDownload.
(() => {
  if (globalThis.DiscoverRules) return;

  // What the filters need from a result (also what the page script passes on).
  function pick(r) {
    return {
      id: String(r.itemId), type: r.itemType, band: r.bandId == null ? "" : String(r.bandId),
      tracks: r.trackCount ?? null, set: Boolean(r.isSetPrice), amount: r.price?.amount ?? null,
      currency: r.price?.currency ?? "",
    };
  }

  // Why a result is hidden ("listened", "disliked", "tracks", "nyp"), or null. Only releases
  // (albums and tracks) are ever hidden. ctx: { isListened(key), disliked: the list }.
  function hiddenBy(item, settings, ctx) {
    if (!item || !/^[at]$/.test(item.type)) return null;
    const key = `${item.type}${item.id}`;
    if (settings.hideDisliked && Disliked.has(ctx.disliked ?? {}, item.band)) return "disliked";
    if (settings.hideListened && ctx.isListened?.(key)) return "listened";
    if (settings.hideTracks && (item.type === "t" || item.tracks === 1)) return "tracks";
    // Name your price: no minimum and not a set price. Free downloads look the same: included,
    // as on the feed.
    if (settings.nyp && !(item.amount === 0 && !item.set)) return "nyp";
    return null;
  }

  globalThis.DiscoverRules = { pick, hiddenBy };
})();
