// The toolkit's features and their saved settings. A plain script, not a module, so the
// content scripts and the hub page can both load it. It defines globalThis.Toolkit.
(() => {
  if (globalThis.Toolkit) return;

  // Features are off until turned on in the hub.
  const FEATURES = {
    collectionLayout: {
      enabled: false,
      view: "grid", // "grid" or "list"
      gridSize: 180, // cover size in px, grid view
      listSize: 64, // cover size in px, list view
      fullWidth: true,
      hideCollectedBy: false,
      hideFavoriteTrack: false,
      hideItemMenus: false, // "download" and "hide album" under your collection's items
    },
    // "Custom user profile layout" in the hub: every change to profile pages (the toolkit view,
    // and the new releases tab below, whose switch follows this one). Its id is still
    // collectionView, so the stored settings carry over.
    collectionView: {
      enabled: false, // the toolkit view in place of Bandcamp's collection grid, and the rest
      showHidden: true, // include your hidden items
      useFolders: false, // folders to organize the collection (toolkit view only)
    },
    newReleasesTab: {
      enabled: false, // a "new releases" tab on your profile page: always as collectionView
      keepDays: 60, // how long releases stay in the list
    },
    feedFilters: {
      enabled: false, // the filter bar on your feed
      kindsOff: [], // kinds of story hidden: nr, fp, df, np, nf, other
      nyp: false, // name your price only
      hidePreorders: false,
      prices: true, // a price label on each release
      showAbout: true, // the release's description under the track list (feed-layout.js)
    },
    player: {
      enabled: false, // the bar at the bottom of Bandcamp's pages and the play buttons
      continueQueue: true, // go on to the next release in the queue
    },
    darkMode: {
      enabled: false, // every page of bandcamp.com and Bandcamp Daily dark (not artists' pages)
    },
    // "Custom album page layout" in the hub: every change to album and track pages. Its id is
    // still supporterCards, the first of them, so the stored on/off setting carries over.
    supporterCards: {
      enabled: false, // so far: fans' numbers on their icons in "supported by"
    },
    // "Custom artist discography layout" in the hub: every change to artists' discography pages.
    // Its id is still discographyTable, the first of them, so the stored settings carry over.
    discographyTable: {
      enabled: false,
      view: "table", // "table" or "bandcamp", switched on the artist's page
      delay: 1000, // ms between requests while scanning
      // Columns shown (cover and title always are)
      colType: true,
      colTracks: true,
      colDuration: true,
      colPrice: true,
      colReleased: true,
      colPhysical: true,
      colOwned: true,
      colWishlist: true,
      colListened: true,
      colFavorite: true,
    },
  };

  const KEY = "features";

  // Saved values over the defaults, so a feature added later gets its defaults.
  function withDefaults(saved) {
    const all = Object.fromEntries(Object.entries(FEATURES).map(([id, defaults]) => [id, { ...defaults, ...saved?.[id] }]));
    // One switch for profile pages: the new releases tab (and the following tab's stars and
    // search, which go with it) is on when the custom profile layout is.
    all.newReleasesTab.enabled = all.collectionView.enabled;
    return all;
  }

  async function load() {
    const { [KEY]: saved } = await browser.storage.local.get(KEY);
    return withDefaults(saved);
  }

  async function update(id, changes) {
    const all = await load();
    all[id] = { ...all[id], ...changes };
    await browser.storage.local.set({ [KEY]: all });
    return all;
  }

  function watch(callback) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[KEY]) callback(withDefaults(changes[KEY].newValue));
    });
  }

  // The features whose scripts run on this page (background/content-scripts.js checks it before
  // adding a feature to an open tab, so none runs twice).
  const followed = new Set();

  // Calls apply(settings) with a feature's settings now and whenever they change.
  function follow(id, apply) {
    followed.add(id);
    load().then((all) => apply(all[id]));
    watch((all) => apply(all[id]));
  }

  // Shows a layout feature's settings to its stylesheet as attributes on <html>, which
  // the stylesheet's rules all start with, and the cover size as a CSS variable.
  // `prefix` is e.g. "bct-collection": the view goes in data-bct-collection, and each
  // true flag in `flags` in data-bct-collection-<flag>.
  function setLayoutAttributes(prefix, settings, flags) {
    const root = document.documentElement;
    const on = settings.enabled;
    const set = (name, value) => (value == null ? root.removeAttribute(name) : root.setAttribute(name, value));
    set(`data-${prefix}`, on ? settings.view : null);
    for (const [flag, name] of Object.entries(flags)) set(`data-${prefix}-${name}`, on && settings[flag] ? "" : null);
    const size = settings.view === "list" ? settings.listSize : settings.gridSize;
    if (on) root.style.setProperty(`--${prefix}-size`, `${size}px`);
    else root.style.removeProperty(`--${prefix}-size`);
  }

  globalThis.Toolkit = { FEATURES, load, update, watch, follow, followed, setLayoutAttributes };
})();
