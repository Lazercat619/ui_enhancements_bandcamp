// Collection search: ignore spaces before and after the search text. Runs in the page's own
// context on bandcamp.com, because it changes the page's FanCollectionAPI. Does something only
// while <html> has data-bct-search-trim, which collection-search.js sets from the settings.
//
// Bandcamp sends the search box's text as typed: "  schemes" found nothing where "schemes"
// found 2 items (checked 2026-12-07). Bandcamp's code (fan_2017-*.js) searches on every change
// of the box, calls FanCollectionAPI.searchItems(fanId, key, type), and uses the answer only if
// the key the server echoes back (the 7th value it resolves with) equals the box's text.
(() => {
  if (window.__bctSearchTrim) return;
  window.__bctSearchTrim = true;

  const on = () => document.documentElement.hasAttribute("data-bct-search-trim");
  const KEY_INDEX = 6; // searchItems resolves with (tralbums, gifts, tracklists, redownload_urls, similar_gift_ids, item_lookup, search_key)

  // Searches for the trimmed text, then reports the answer under the text as typed, so Bandcamp's
  // check that the answer is for what's in the box still passes.
  function wrap() {
    const api = window.FanCollectionAPI;
    const $ = window.jQuery;
    if (!api || typeof api.searchItems !== "function" || !$?.Deferred) return false;
    if (api.searchItems.bctTrim) return true;
    const original = api.searchItems;
    const trimmed = function (fanId, key, type, ...rest) {
      const clean = typeof key === "string" ? key.trim() : key;
      if (!on() || clean === key) return original.call(this, fanId, key, type, ...rest);
      const answer = $.Deferred();
      original.call(this, fanId, clean, type, ...rest).then(
        (...values) => {
          if (values.length > KEY_INDEX) values[KEY_INDEX] = key;
          answer.resolve(...values);
        },
        (...error) => answer.reject(...error),
      );
      return answer.promise();
    };
    trimmed.bctTrim = true;
    api.searchItems = trimmed;
    return true;
  }

  if (!wrap()) {
    // The page's scripts may not have defined it yet.
    const timer = setInterval(() => wrap() && clearInterval(timer), 200);
    setTimeout(() => clearInterval(timer), 30000);
  }

  // A box holding only spaces: Bandcamp would search for them (and find odd results). Empty it
  // before Bandcamp's own handler reads it, so Bandcamp goes back to the whole collection.
  document.addEventListener("input", (event) => {
    const box = event.target;
    if (!on() || !(box instanceof HTMLInputElement) || !box.matches(".collection-controls .search-box")) return;
    if (box.value !== "" && box.value.trim() === "") box.value = "";
  }, true);
})();
