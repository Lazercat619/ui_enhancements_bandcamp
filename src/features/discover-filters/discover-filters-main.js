// Discover filters, page side (runs in the page, at document_start, on bandcamp.com/discover):
// passes on the results in Bandcamp's own answers to POST /api/discover/1/discover_web (made
// with fetch by its script: the first 24, then 24 more per "View more results", and again on
// each change of genre or sort; checked 2026-12-09), so discover-filters.js can filter them with
// no extra request. Only the fields it needs, as a JSON string (DiscoverRules.pick's shape).
(() => {
  if (!/^\/discover(\/|$)/.test(location.pathname)) return;
  if (window.__bctDiscoverResults) return; // added again to an open tab
  window.__bctDiscoverResults = true;
  const pick = (r) => ({
    id: String(r.itemId), type: r.itemType, band: r.bandId == null ? "" : String(r.bandId),
    tracks: r.trackCount ?? null, set: Boolean(r.isSetPrice), amount: r.price?.amount ?? null,
    currency: r.price?.currency ?? "",
  });
  const original = window.fetch;
  window.fetch = function (input, init) {
    const promise = original.apply(this, arguments);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? "";
    if (url.includes("/api/discover/1/discover_web")) {
      promise.then((response) => response.clone().json()).then((data) => {
        const results = Array.isArray(data?.results) ? data.results : [];
        document.dispatchEvent(new CustomEvent("bct-discover-results", { detail: JSON.stringify(results.map(pick)) }));
      }).catch(() => {
        // not the answer expected: these results stay unfiltered
      });
    }
    return promise;
  };
})();
