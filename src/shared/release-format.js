// How release details are shown: prices, durations, dates. Used by content scripts, and by the
// background for DETAILS_VERSION. Defines globalThis.ReleaseFormat.
(() => {
  if (globalThis.ReleaseFormat) return;

  // Formatters are slow to make (Firefox): one per currency and kind, kept. A whole list's dates
  // and prices made a formatter each, a third of drawing the new releases tab (2026-12-17).
  const formatters = new Map();
  function formatter(key, make) {
    let f = formatters.get(key);
    if (!f) formatters.set(key, f = make());
    return f;
  }

  function money(amount, currency) {
    if (amount == null) return "";
    if (!currency) return String(amount);
    try {
      const cents = amount % 1 ? 2 : 0;
      return formatter(`m${currency}${cents}`, () => new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: cents })).format(amount);
    } catch {
      return `${amount} ${currency}`;
    }
  }

  // "Free", "Name your price", "£0.50 or more", "£9", "Not for sale", plus " · Preorder".
  // Rules checked against release pages (docs/plan-discography-details.md); fixed price and
  // not for sale haven't been seen yet. With `short`, a minimum price is shown without
  // " or more" ("£0.50"), as in the discography table's Price column.
  function priceLabel(price, { short = false } = {}) {
    if (!price) return "";
    let label;
    if (price.free) label = "Free";
    else if (!price.purchasable || !price.digital) label = "Not for sale";
    else if (price.set) label = money(price.min, price.currency);
    else if (!price.min) label = "Name your price";
    else label = short ? money(price.min, price.currency) : `${money(price.min, price.currency)} or more`;
    return price.preorder ? `${label} · Preorder` : label;
  }

  // For sorting: free, name your price, then by amount, then not for sale.
  function priceRank(price) {
    if (!price) return null;
    if (price.free) return -2;
    if (!price.purchasable || !price.digital) return Number.MAX_SAFE_INTEGER;
    if (!price.set && !price.min) return -1;
    return price.min ?? 0;
  }

  function duration(seconds) {
    const s = Math.round(seconds ?? 0);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }

  // "48 min", "1 h 18 min"
  function longDuration(seconds) {
    const m = Math.round((seconds ?? 0) / 60);
    return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
  }

  function date(ms) {
    if (ms == null) return "";
    return formatter("date", () => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })).format(new Date(ms));
  }

  // Still a preorder: Bandcamp said so (`flagged`, from data that may be old: a cached collection,
  // the feed) and its release day, when known, hasn't come yet. Bandcamp gives a preorder's future
  // release day as its release_date, so a past one means it's out.
  function isPreorder(flagged, release, now = Date.now()) {
    return Boolean(flagged) && !(release && release <= now);
  }

  // The words for a collection cover's ribbon, by the rule of Bandcamp's own grid (checked
  // 2026-12-22): "Pre-order" for a preorder, else "New" for one bought after `newSince` (the
  // profile page's utc_for_new_banner), else "". Both times in ms.
  function coverRibbon(preorder, bought, newSince) {
    if (preorder) return "Pre-order";
    return bought && newSince && bought > newSince ? "New" : "";
  }

  // The version of the release details kept as storage.local "release:<key>" (written by
  // background/releases.js): one number for the background and the pages that read the records
  // (the discography table counts older ones as not scanned). 3: tracks say whether they can be
  // streamed (s).
  const DETAILS_VERSION = 3;

  globalThis.ReleaseFormat = { money, priceLabel, priceRank, duration, longDuration, date, isPreorder, coverRibbon, DETAILS_VERSION };
})();
