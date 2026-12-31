// Loads each feature's scripts on Bandcamp's pages only while that feature is on, so pages don't
// parse (about 190 KB on bandcamp.com) code for features that are off: the scripts are
// registered with the browser (scripting.registerContentScripts) from the settings, and again
// whenever they change. A feature turned on in the hub (or a script another feature's setting
// loads) is also added to the Bandcamp tabs already open, so it shows without a reload; one turned off is undone by its own script
// (Toolkit.follow) and stops loading on new pages.
// Yum Code Tester's scripts for the redeem page stay in the manifest.
(() => {
  const BANDCAMP = { matches: ["https://bandcamp.com/*"], excludeMatches: ["https://bandcamp.com/yum*"] };
  const ARTISTS = { matches: ["https://*.bandcamp.com/*"], excludeMatches: ["https://bandcamp.com/*"] };
  const BASE = ["shared/platform.js", "features/settings.js"];

  // For each feature: where it runs, the shared files it uses (lib), its own scripts and styles,
  // and scripts that must run in the page's own context (main: at document_start or idle).
  // `when`: for scripts that aren't a feature of their own, which features' settings load them.
  const FEATURES = {
    collectionView: {
      sites: [BANDCAMP],
      lib: ["shared/marks.js", "shared/scan-lock.js", "shared/scan-pace.js", "shared/release-format.js", "shared/wishlist.js", "shared/bandcamp-frame.js", "features/collection-view/order.js", "features/collection-view/bulk-download.js", "shared/search-clear.js", "shared/player-data.js", "shared/queue-button.js"],
      // supporter-cards: the hover card on fans' pictures in the followers and following tabs.
      js: ["features/collection-search/collection-search.js", "features/collection-view/collection-view.js", "features/collection-view/wishlist-prices.js", "features/collection-view/wishlist-gift.js", "features/collection-view/wishlist-listened.js", "features/supporter-cards/supporter-cards.js"],
      css: ["shared/search-clear.css", "shared/queue-button.css", "features/collection-view/collection-view.css", "features/supporter-cards/supporter-cards.css"],
      mainIdle: ["features/collection-search/search-trim-main.js"],
    },
    feedFilters: {
      sites: [BANDCAMP],
      lib: ["shared/release-format.js", "shared/marks.js", "shared/disliked.js"],
      // The supporter cards' hover numbers, on fans' names and pictures in the feed's stories.
      js: ["features/feed-layout/feed-layout.js", "features/feed-filters/feed-filters.js", "features/supporter-cards/supporter-cards.js"],
      css: ["features/feed-layout/feed-layout.css", "features/feed-filters/feed-filters.css", "features/supporter-cards/supporter-cards.css"],
      mainStart: ["features/feed-filters/feed-filters-main.js"],
    },
    discoverFilters: {
      sites: [BANDCAMP],
      lib: ["shared/marks.js", "shared/disliked.js", "shared/release-format.js"],
      js: ["features/discover-filters/discover-rules.js", "features/discover-filters/discover-filters.js"],
      css: ["features/discover-filters/discover-filters.css"],
      mainStart: ["features/discover-filters/discover-filters-main.js"],
    },
    // The dislike button on artists' pages (artist-star.js), for the Discover and feed filters'
    // "Hide disliked": loaded on artists' sites while either is on. With the album page or
    // discography layout on, artist-star.js is there anyway (and shows the button too).
    dislikeButton: {
      when: (s) => Boolean(s.discoverFilters?.enabled || s.feedFilters?.enabled),
      sites: [ARTISTS], lib: ["shared/disliked.js"], js: ["features/artist-star/artist-star.js"], css: ["features/artist-star/artist-star.css"],
    },
    // Bandcamp's links opened in the same tab (same-tab-links.js): an option of the player's card
    // in the hub (player.sameTabLinks).
    sameTabLinks: {
      desktopOnly: true,
      when: (s) => Boolean(s.player?.enabled && s.player?.sameTabLinks),
      sites: [BANDCAMP, ARTISTS], js: ["features/same-tab-links/same-tab-links.js"],
    },
    newReleasesTab: {
      sites: [BANDCAMP],
      lib: ["shared/marks.js", "shared/release-format.js", "shared/bandcamp-frame.js", "shared/wishlist.js", "shared/scan-lock.js", "shared/scan-pace.js", "features/new-releases/new-releases-data.js", "shared/search-clear.js", "shared/player-data.js", "shared/queue-button.js"],
      js: ["features/new-releases/new-releases.js", "features/new-releases/favorite-artists.js", "features/new-releases/following-search.js", "features/new-releases/following-genres.js"],
      css: ["shared/search-clear.css", "shared/queue-button.css", "features/new-releases/new-releases.css"],
    },
    discographyTable: {
      sites: [ARTISTS],
      lib: ["shared/marks.js", "shared/scan-lock.js", "shared/scan-pace.js", "shared/bandcamp-frame.js", "shared/wishlist.js", "shared/release-format.js", "shared/disliked.js", "shared/search-clear.js"],
      js: ["features/discography-table/discography-table.js", "features/artist-star/artist-star.js"],
      css: ["shared/search-clear.css", "features/discography-table/discography-table.css", "features/artist-star/artist-star.css"],
    },
    // On artists' subdomains only for daily.bandcamp.com (dark-mode.js checks; its rules all need
    // the attribute it sets, so elsewhere they do nothing).
    darkMode: { sites: [BANDCAMP, ARTISTS], js: ["features/dark-mode/dark-mode.js"], css: ["features/dark-mode/dark-mode.css"] },
    // "Custom album page layout": the supporter cards and the album page's own changes.
    supporterCards: { sites: [ARTISTS], lib: ["shared/marks.js", "shared/bandcamp-frame.js", "shared/disliked.js"], js: ["features/supporter-cards/supporter-cards.js", "features/album-page/album-page.js", "features/artist-star/artist-star.js"], css: ["features/supporter-cards/supporter-cards.css", "features/album-page/album-page.css", "features/artist-star/artist-star.css"] },
    // Editing playlists: the Add to playlist menu (playlist-menu.js), release pages, the profile's
    // New playlist, the events from the collection view and the player bar (playlists.js), and
    // the editor on your playlist pages (playlist-editor.js).
    playlists: {
      sites: [BANDCAMP, ARTISTS],
      lib: ["features/playlists/playlist-menu.js"],
      js: ["features/playlists/playlists.js", "features/playlists/playlist-editor.js"],
      css: ["features/playlists/playlists.css"],
    },
    // Desktop only: never loaded on Firefox for Android, whatever its saved setting.
    player: { desktopOnly: true, sites: [BANDCAMP, ARTISTS], lib: ["shared/player-data.js", "shared/bandcamp-frame.js", "shared/wishlist.js"], js: ["features/player-bar/player-bar.js"], mainIdle: ["features/player-bar/play-limit-main.js"], css: ["features/player-bar/player-bar.css"] },
  };
  const PREFIX = "bct-";

  const unique = (list) => [...new Set(list)];
  // `android`: on Firefox for Android the desktop-only features are off.
  const isOn = (id, settings, android = false) => !(android && FEATURES[id].desktopOnly)
    && (FEATURES[id].when ? FEATURES[id].when(settings) : Boolean(settings[id]?.enabled));

  // The registrations for the features that are on: one per site and world, files in order
  // (shared files, then the features' own), each file once.
  function registrations(settings, { android = false } = {}) {
    const on = Object.keys(FEATURES).filter((id) => isOn(id, settings, android));
    const out = [];
    for (const [name, site] of [["bandcamp", BANDCAMP], ["artists", ARTISTS]]) {
      const here = on.map((id) => FEATURES[id]).filter((f) => f.sites.includes(site));
      if (!here.length) continue;
      const css = unique(here.flatMap((f) => f.css ?? []));
      out.push({
        id: `${PREFIX}${name}`, ...site, runAt: "document_start",
        js: unique([...BASE, ...here.flatMap((f) => f.lib ?? []), ...here.flatMap((f) => f.js)]),
        ...(css.length ? { css } : {}),
      });
      const start = unique(here.flatMap((f) => f.mainStart ?? []));
      if (start.length) out.push({ id: `${PREFIX}${name}-main-start`, ...site, runAt: "document_start", world: "MAIN", js: start });
      const idle = unique(here.flatMap((f) => f.mainIdle ?? []));
      if (idle.length) out.push({ id: `${PREFIX}${name}-main-idle`, ...site, runAt: "document_idle", world: "MAIN", js: idle });
    }
    return out;
  }

  let syncing = Promise.resolve();
  function sync(settings) {
    syncing = syncing.then(async () => {
      const wanted = registrations(settings ?? (await Toolkit.load()), { android: await Platform.isAndroid() });
      const ours = (await browser.scripting.getRegisteredContentScripts()).filter((s) => s.id.startsWith(PREFIX));
      if (ours.length) await browser.scripting.unregisterContentScripts({ ids: ours.map((s) => s.id) });
      if (wanted.length) await browser.scripting.registerContentScripts(wanted.map((s) => ({ ...s, persistAcrossSessions: true })));
    }).catch((err) => console.error("Couldn't register the features' scripts:", err));
    return syncing;
  }

  // A feature just turned on: add it to the open Bandcamp tabs that don't have it yet (a tab
  // that loaded it before keeps following its settings by itself).
  async function addToOpenTabs(id) {
    const feature = FEATURES[id];
    const tabs = await browser.tabs.query({ url: feature.sites.flatMap((s) => s.matches) });
    for (const tab of tabs) {
      if (feature.sites.every((s) => s.excludeMatches.some((x) => tab.url.startsWith(x.replace(/\*$/, ""))))) continue;
      try {
        const [probe] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: () => [...(globalThis.Toolkit?.followed ?? [])] });
        if (probe?.result?.includes(id)) continue;
        if (feature.css?.length) await browser.scripting.insertCSS({ target: { tabId: tab.id }, files: feature.css });
        if (feature.mainStart || feature.mainIdle) {
          await browser.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", files: [...(feature.mainStart ?? []), ...(feature.mainIdle ?? [])] });
        }
        await browser.scripting.executeScript({ target: { tabId: tab.id }, files: unique([...BASE, ...(feature.lib ?? []), ...feature.js]) });
      } catch {
        // A tab that's loading, discarded or an error page: it gets the feature when it loads.
      }
    }
  }

  browser.runtime.onInstalled.addListener(() => sync());
  browser.runtime.onStartup.addListener(() => sync());
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.features) return;
    const before = changes.features.oldValue ?? {};
    const after = changes.features.newValue ?? {};
    // With the saved values' rules (Toolkit.withDefaults: the new releases tab is on with the
    // profile layout, which a change to that switch alone doesn't save).
    const all = Toolkit.withDefaults(after);
    const was = Toolkit.withDefaults(before);
    sync(all).then(async () => {
      const android = await Platform.isAndroid();
      // Scripts loaded by other features' settings (`when`, such as the player's same-tab option)
      // too (2026-12-15: that option waited for a reload): their scripts skip a second run
      // themselves (a global set on the first), so a tab that has them already is left as it is.
      for (const id of Object.keys(FEATURES)) if (isOn(id, all, android) && !isOn(id, was, android)) addToOpenTabs(id);
    });
  });

  globalThis.ContentScripts = { registrations, FEATURES };
})();
