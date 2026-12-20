// The toolkit's features and their saved settings. A plain script, not a module, so the
// content scripts and the hub page can both load it. It defines globalThis.Toolkit.
(() => {
  if (globalThis.Toolkit) return;

  // Features are on by default (the hub's switches turn them off).
  const FEATURES = {
    // "Custom user profile layout" in the hub: every change to profile pages (the toolkit view,
    // and the new releases tab below, whose switch follows this one). Its id is still
    // collectionView, so the stored settings carry over.
    collectionView: {
      enabled: true, // the toolkit view in place of Bandcamp's collection grid, and the rest
      // The toolkit view's cover size in px, 100 to 300 (the hub's slider). It was the collection
      // layout's until 2026-12-09, used by both; now only the toolkit view has one.
      gridSize: 180,
      // "Use the full window width": the profile page widened to the window. The collection
      // layout's until 2026-12-09 (and full width when that layout was off); now this one's only.
      fullWidth: true,
      // Under each item: its genre tags, and (collection only) its favorite track and your comment.
      // They were checkboxes in the toolkit view's filter row until 2026-12-14.
      showGenreTags: false,
      showFavoriteTrack: false,
      // "appears in N collections" under each item, in any fan's collection or wishlist (2026-12-17;
      // until then only in another fan's collection, always).
      showCollectedCount: true,
      // A "send as gift" link on each item of another fan's wishlist (2026-12-20).
      showGiftLink: false,
      // A cover click on the wishlist and new releases tabs plays the whole release from its
      // first track, not only its featured track (2026-12-18).
      playWholeAlbum: false,
    },
    newReleasesTab: {
      enabled: false, // a "new releases" tab on your profile page: always as collectionView
      // Releases published longer ago are removed at the next cleanup (background/cache-expiry.js);
      // looking further back has no limit (2026-12-10). 1 to 24 months. Was keepDays (14 to 180
      // days, a limit on looking back too) until 2026-12-10: converted in withDefaults.
      keepMonths: 6,
    },
    feedFilters: {
      enabled: true, // the filter bar on your feed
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
      enabled: true,
      hideListened: false, // releases you've marked Listened, or own and have played
      hideDisliked: false, // releases sold by artists and labels you dislike (shared/disliked.js)
      hideTracks: false, // single tracks, and albums of one track
      nyp: false, // name your price only
      // The covers' smallest width in px, 150 to 250 in steps of 10 (the hub's slider). 200 stands
      // for Bandcamp's own: its grid fills each row with covers at least (1080 px - 4 gaps of
      // 28 px) / 5 = 193.6 px wide (checked 2026-12-09); at 200 Bandcamp's grid is left as it is.
      coverSize: 200,
    },
    // "Edit playlists" in the hub (docs/plan-playlists.md): edit buttons on your playlist pages,
    // Add to playlist on release pages and in the collection view, Save queue as playlist in the
    // player. Turning it on in the hub reads (or makes) your Subsonic login.
    playlists: {
      enabled: true,
      // Add to playlist on releases you don't own too (asked 2026-12-19, for testing how
      // Bandcamp limits streams of them). Bandcamp's server accepts any track id.
      anyTrack: false,
    },
    player: {
      enabled: true, // the bar at the bottom of Bandcamp's pages and the play buttons
      continueQueue: true, // go on to the next release in the queue
      // docs/plan-seamless-playback.md (2026-12-16): the next track loaded ahead in a second
      // <audio>, started as soon as one ends; and an optional crossfade between tracks.
      seamless: true,
      crossfade: false,
      crossfadeSeconds: 4, // 1 to 12 (4 since 2026-12-16; was 2)
      crossfadeSkipAlbum: false, // no crossfade between tracks of the same release
      // Bandcamp's links open in the same tab: those Bandcamp opens in a new one, and (Firefox)
      // those clicked in a pinned tab (features/same-tab-links/same-tab-links.js, 2026-12-15).
      sameTabLinks: true,
    },
    // Not a page feature: scrobbling the player's plays to Last.fm (docs/plan-scrobbling.md,
    // background/scrobble.js), off until you connect an account in the hub. The account's session
    // key is kept apart, in storage.local "lastfmSession".
    scrobbling: {
      enabled: false,
      percent: 50, // how much of a track to listen to before it scrobbles (shared/scrobble.js)
    },
    // Not a page feature: how long cached "other data" (shared/cache-kinds.js: other fans,
    // artists you don't follow, releases that aren't yours) is kept since it was last used
    // (background/cache-expiry.js), set under Cached data in the hub. One setting since
    // 2026-12-10; before, keepDays (other fans and artists, 14 to 180 days) and releaseMonths
    // (release details, 1 to 24 months): converted in withDefaults.
    cachedData: {
      unusedMonths: 6, // 1 to 24 months
    },
    scanSettings: {
      delay: 1000, // ms between item requests during discography and profile scans
    },
    darkMode: {
      enabled: true, // every page of bandcamp.com and Bandcamp Daily dark (not artists' pages)
    },
    // "Custom album page layout" in the hub: every change to album and track pages. Its id is
    // still supporterCards, the first of them, so the stored on/off setting carries over.
    supporterCards: {
      enabled: true, // so far: fans' numbers on their icons in "supported by"
    },
    // "Custom artist discography layout" in the hub: every change to artists' discography pages.
    // Its id is still discographyTable, the first of them, so the stored settings carry over.
    discographyTable: {
      enabled: true,
      view: "table", // "table" or "bandcamp", switched on the artist's page
    },
  };

  const KEY = "features";

  // Saved values over the defaults, so a feature added later gets its defaults.
  function withDefaults(saved) {
    const all = Object.fromEntries(Object.entries(FEATURES).map(([id, defaults]) => [id, { ...defaults, ...saved?.[id] }]));
    // One switch for profile pages: the new releases tab (and the following tab's stars and
    // search, which go with it) is on when the custom profile layout is.
    all.newReleasesTab.enabled = all.collectionView.enabled;
    // The shared scan delay moved from discographyTable.delay to scanSettings.delay.
    const delay = saved?.scanSettings?.delay ?? saved?.discographyTable?.delay ?? FEATURES.scanSettings.delay;
    all.scanSettings.delay = Math.min(3000, Math.max(250, Number(delay) || FEATURES.scanSettings.delay));
    const months = (value, fallback) => Math.min(24, Math.max(1, Math.round(Number(value) || fallback)));
    // The new releases tab's range in days until 2026-12-10, now months (90 days → 3).
    const releases = saved?.newReleasesTab ?? {};
    if (releases.keepMonths == null && releases.keepDays != null) all.newReleasesTab.keepMonths = Math.max(1, Math.round(Number(releases.keepDays) / 30));
    all.newReleasesTab.keepMonths = months(all.newReleasesTab.keepMonths, 6);
    delete all.newReleasesTab.keepDays;
    // Other data's one setting since 2026-12-10: the longer of the two it replaces.
    const cached = saved?.cachedData ?? {};
    if (cached.unusedMonths == null && (cached.keepDays != null || cached.releaseMonths != null)) {
      all.cachedData.unusedMonths = Math.max(Number(cached.releaseMonths) || 6, Math.ceil((Number(cached.keepDays) || 60) / 30));
    }
    all.cachedData.unusedMonths = months(all.cachedData.unusedMonths, 6);
    delete all.cachedData.keepDays;
    delete all.cachedData.releaseMonths;
    // The toolkit view's cover size: 100 to 300 px (the hub's slider); a larger one saved before
    // the slider changed (it went to 400 px) counts as 300. Saved as the collection layout's
    // before 2026-12-09: carried over.
    // (The collection layout, "Collection and wishlist", was removed 2026-12-09; its saved
    // settings are only read here, and go with the next save.)
    if (saved?.collectionView?.gridSize === undefined && saved?.collectionLayout?.gridSize !== undefined) all.collectionView.gridSize = saved.collectionLayout.gridSize;
    // Full width: the toolkit view was narrow only with the collection layout on and its full
    // width off (before 2026-12-09): carried over.
    if (saved?.collectionView?.fullWidth === undefined && saved?.collectionLayout?.enabled && saved.collectionLayout.fullWidth === false) all.collectionView.fullWidth = false;
    all.collectionView.gridSize = Math.min(300, Math.max(100, Number(all.collectionView.gridSize) || 180));
    // Discover's cover size: 150 to 250 px in steps of 10. Saved before the slider changed
    // (2026-12-09: up to 350 in steps of 2, Bandcamp's own was 194): rounded to a step, 194 to 200.
    const cover = Number(all.discoverFilters.coverSize) || 200;
    all.discoverFilters.coverSize = cover === 194 ? 200 : Math.min(250, Math.max(150, Math.round(cover / 10) * 10));
    // "Show the album's description" became "Hide album description" (2026-12-09): unticked
    // before, ticked now.
    if (saved?.feedFilters?.hideAbout === undefined && saved?.feedFilters?.showAbout === false) all.feedFilters.hideAbout = true;
    delete all.feedFilters.showAbout;
    // "Follows" (nf) and "Also bought" (np) became part of "Fan activity" (fp) (2026-12-09): their
    // own choices are dropped.
    all.feedFilters.kindsOff = (all.feedFilters.kindsOff ?? []).filter((k) => k !== "nf" && k !== "np");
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

  globalThis.Toolkit = { FEATURES, withDefaults, load, update, watch, follow, followed };
})();
