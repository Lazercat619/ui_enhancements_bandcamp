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
    },
    newReleasesTab: {
      enabled: false, // a "new releases" tab on your profile page: always as collectionView
      keepDays: 60, // how long releases stay in the list
    },
    feedFilters: {
      enabled: false, // the filter bar on your feed
      kindsOff: [], // kinds of story hidden: nr, fp (fan activity: purchases, also bought, new followers), df, other
      nyp: false, // name your price only
      hidePreorders: false,
      hideListened: false, // releases you've marked Listened (shared/marks.js), or own and have played
      hideTracks: false, // single tracks, and albums of one track (from each album's details)
      prices: true, // a price label on each release
      showTracks: false, // each album's track list beside its cover (feed-layout.js); a cover click then plays the whole album
      hideAbout: false, // hide the release's description under the track list (feed-layout.js)
      hideSupporters: false, // hide each story's "supported by" section (feed-layout.css)
      hideDisliked: false, // new releases and listening suggestions by artists and labels you dislike (shared/disliked.js)
    },
    // "Custom Discover page layout" in the hub: the filter bar on bandcamp.com/discover.
    discoverFilters: {
      enabled: false,
      hideListened: false, // releases you've marked Listened, or own and have played
      hideDisliked: false, // releases sold by artists and labels you dislike (shared/disliked.js)
      hideTracks: false, // single tracks, and albums of one track
      nyp: false, // name your price only
    },
    // "Edit playlists" in the hub (docs/plan-playlists.md): edit buttons on your playlist pages,
    // Add to playlist on release pages and in the collection view, Save queue as playlist in the
    // player. Turning it on in the hub reads (or makes) your Subsonic login.
    playlists: {
      enabled: false,
    },
    player: {
      enabled: false, // the bar at the bottom of Bandcamp's pages and the play buttons
      continueQueue: true, // go on to the next release in the queue
    },
    // Not a page feature: how long other fans' and artists' cached data is kept since you last
    // opened their page (background/cache-expiry.js), set under Cached data in the hub. Its own
    // setting since 2026-12-09 (it was the new releases tab's keepDays for a day, never released).
    cachedData: {
      keepDays: 60, // 14 to 180 days
      releaseMonths: 6, // release details unused this long are removed (background/releases.js), 1 to 24 months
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
      delay: 500, // ms between requests while scanning
    },
  };

  const KEY = "features";

  // Saved values over the defaults, so a feature added later gets its defaults.
  function withDefaults(saved) {
    const all = Object.fromEntries(Object.entries(FEATURES).map(([id, defaults]) => [id, { ...defaults, ...saved?.[id] }]));
    // One switch for profile pages: the new releases tab (and the following tab's stars and
    // search, which go with it) is on when the custom profile layout is.
    all.newReleasesTab.enabled = all.collectionView.enabled;
    // The scan's wait between releases: 0.25 to 3 s (the hub's slider); a longer one saved
    // before the slider changed (it went to 10 s) counts as 3 s.
    all.discographyTable.delay = Math.min(3000, Math.max(250, Number(all.discographyTable.delay) || 500));
    all.cachedData.keepDays = Math.min(180, Math.max(14, Number(all.cachedData.keepDays) || 60));
    all.cachedData.releaseMonths = Math.min(24, Math.max(1, Math.round(Number(all.cachedData.releaseMonths) || 6)));
    // The grid's cover size: 100 to 300 px (the hub's slider); a larger one saved before the
    // slider changed (it went to 400 px) counts as 300.
    all.collectionLayout.gridSize = Math.min(300, Math.max(100, Number(all.collectionLayout.gridSize) || 180));
    // "Show the album's description" became "Hide album description" (2026-12-09): unticked
    // before, ticked now.
    if (saved?.feedFilters?.hideAbout === undefined && saved?.feedFilters?.showAbout === false) all.feedFilters.hideAbout = true;
    delete all.feedFilters.showAbout;
    // "Follows" (nf) and "Also bought" (np) became part of "Fan activity" (fp) (2026-12-09): their
    // own choices are dropped.
    all.feedFilters.kindsOff = (all.feedFilters.kindsOff ?? []).filter((k) => k !== "nf" && k !== "np");
    // Grid only: the hub's grid or list choice was removed (2026-12-08); a saved "list" counts as grid.
    all.collectionLayout.view = "grid";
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
  // apply(settings) now and whenever this feature's settings change: not when another feature's
  // do (a slider in the hub saves on each step, and redrawing on each one is slow).
  function follow(id, apply) {
    followed.add(id);
    let last = null;
    const changed = (all) => {
      const json = JSON.stringify(all[id]);
      if (json === last) return;
      last = json;
      apply(all[id]);
    };
    load().then(changed);
    watch(changed);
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
