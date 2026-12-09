// Feed filters, page side (runs in the page, at document_start, on bandcamp.com): on your feed,
// passes on the story data in Bandcamp's own "load more" answers (POST /fan_dash_feed_updates,
// made with XMLHttpRequest by its script), so feed-filters.js can show prices for stories added
// while you scroll, and hide disliked artists' and labels' ones, with no extra request. Only the
// fields it needs, as a JSON string.
(() => {
  if (!/^\/[^/]+\/feed\/?$/.test(location.pathname)) return;
  if (window.__bctFeedStories) return; // added again to an open tab
  window.__bctFeedStories = true;
  const pick = (e) => ({
    type: e.story_type, key: `${e.tralbum_type}${e.tralbum_id}`, item: e.item_type,
    price: e.price, set: e.is_set_price, currency: e.currency, preorder: e.is_preorder,
    purchasable: e.is_purchasable, discount: e.discount ?? null, band: e.band_id ?? null, label: e.label_id ?? null,
  });
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (String(url).includes("/fan_dash_feed_updates")) {
      this.addEventListener("load", () => {
        try {
          const entries = JSON.parse(this.responseText)?.stories?.entries ?? [];
          document.dispatchEvent(new CustomEvent("bct-feed-stories", { detail: JSON.stringify(entries.map(pick)) }));
        } catch {
          // not the answer expected: no prices for these stories
        }
      });
    }
    return open.call(this, method, url, ...rest);
  };
})();
