# Where things stand

Last updated 2026-12-07. Read this first when resuming.

## Built (committed on branch `toolkit-hub`)

- Named **UI Enhancements for Bandcamp** (chosen 2026-12-07; "Bandcamp Enhancement Suite" is taken by a
  Chrome extension), add-on ID `ui-enhancements-bandcamp@lazercat619`, version 0.3.1. Not published yet.
- **Hub** (`src/hub/`): the toolbar button's page. Opens Code Sifter, turns features on and off.
- **Collection layout** (`src/features/collection-layout/`): grid or list, cover size, full
  width, hide "appears in N other collections" and favorite tracks.
- **Discography layout** (`src/features/discography-layout/`): grid or list, cover size, full
  width. **To be removed** when the discography table is built (decided).
- **Collection search ignores extra spaces** (`src/features/collection-search/`, on with the
  collection toolkit view; its own setting removed 2026-12-07): trims the search text before Bandcamp's search; also for the
  wishlist search. Checked live on the user's collection 2026-12-07.
- **Artist discography table** (`src/features/discography-table/`, `src/background/releases.js`,
  off until turned on in the hub; replaces the discography grid/list layout): built and
  checked live 2026-12-07; wishlist heart tested by the user.
- **New releases tab** (`src/features/new-releases/`): built and checked live 2026-12-07, with
  looking further back, new-tab links and wishlist hearts; Dismiss waits for a go-ahead to test it.
- **Collection toolkit view, stage 1** (`src/features/collection-view/`): cache, search, sort,
  Albums/Tracks, hidden filter; checked live 2026-12-07. **Stage 2, custom order**: Arrange,
  export/import, reset; checked live 2026-12-07. **Folders**, **favorites** and **bulk
  download** built and checked live 2026-12-07. The collection plan is done (sync is later).
- **Music feed layout** (`src/features/feed-layout/`, off until turned on in the hub): track list beside each album's cover, supported by under it, then the
  description. Checked live on the user's feed 2026-12-07.
- **Chrome groundwork:** `src/shared/platform.js`; rules in `docs/plan-chrome.md`.
- Tests: `python test/run.py` (45 pass), `python test/smoke.py` (passes), `npm run lint`
  (3 warnings, all in the bundled tesseract files, as before).

## Planned

- `docs/plan-collection-cache.md`: collection cache (hidden items included), toolkit view (switched in the hub),
  custom order (new purchases at the top), optional folders (one folder per item, one level,
  shared order), favorites, Albums/Tracks checkboxes, file export/import, bulk download of owned items; desktop-to-desktop sync
  later.
- `docs/plan-discography-details.md`: release details (single/album, tracks, duration, price,
  release date, owned, listened checkbox), Scan button with progress and adjustable delay,
  **Bandcamp layout / Table** switch on the page, sortable table. Wishlist heart per release
  (adds/removes on Bandcamp). Physical format icons (cassette, vinyl, CD, other).
- `docs/plan-player.md`: persistent desktop player with a slim bar on every Bandcamp page,
  audio played outside the page so browsing doesn't stop it.
- `docs/plan-feed-filters.md`: filter the music feed by kind (new releases, fan purchases,
  wishlists, listening suggestions by topic, also bought, subscriptions) and by album or
  track. Price label on each story ("$1 or more", "Name your price"). Track list beside each
  album's cover, supported by under it.
- `docs/plan-chrome.md`: Firefox first; the Chrome port starts once the UI design is settled.
- `docs/build-and-sign.md`: building the .xpi, signing it for yourself (`--sign`, unlisted) and
  publishing on addons.mozilla.org.
- `docs/plan-new-releases-tab.md`: a tab on your own profile page
  listing recent releases by followed artists (from the feed page's 40, kept 60 days),
  newest first, Albums/Tracks/Name your price only checkboxes, New marks, artist filter,
  Dismiss.
- `docs/plan-wishlist-folders.md`: **built 2026-12-09** (0.3.7): the toolkit view on
  your wishlist tab, with its own custom order and folders.
- `docs/plan-queue-albums.md`: **built 2026-12-08** (0.3.6): Queue mode in your own
  collection view (Play selected / Add selected to queue, Shuffle, duplicates skipped), the album
  page's + Add by the same rules, and a prompt when a play button would replace a queue of several.
- `docs/plan-supporter-cards.md`: hovering a supporter on an album page shows their
  collection size, items in common, whether you follow them, followers, artists followed.

## Next

1. The user has **more features to discuss** before building.
2. Then pick a build order. Suggested: player (Firefox host decided: pinned Player tab),
   discography details and table, collection cache.
3. Logged-in checks done 2026-12-07 with the user's cookie (`.env`, git-ignored): collection
   API batches of 500 work, hidden items load the same way, the download flow works, owned
   pages say `is_purchased`. Still unseen: a fixed-price release, a not-for-sale release.
   Firefox audio host tested: a pinned Player tab (the background page is unloaded).
4. Branch `toolkit-hub` is not pushed or merged yet.

Phone testing waits until every feature is tested on desktop (decided 2026-12-07).
