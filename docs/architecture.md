# Architecture and design decisions

For developers forking this project, and for Claude starting on it from scratch. Read this
first, then `docs/features.md` (what's built and how each part was tested) and `docs/status.md`
(where work stands). The user-facing summary is the [README](../README.md).

## Goals and constraints

- **Firefox first, Manifest V3, plain JavaScript.** No bundler, no framework, no transpilation: the
  files in `src/` are the extension, and `scripts/build.mjs` copies them into `dist/firefox/` and
  `dist/chrome/` (transforming the manifest and generating `background/worker.js` for Chrome).
  Desktop Firefox 140+, Android 142+ (the built-in data consent, `data_collection_permissions: none`),
  and Chromium-based browsers (Chrome 111+). Browser differences stay in `src/shared/platform.js`.
- **addons.mozilla.org rules**: no code loaded from the network (tesseract.js and its WebAssembly
  are bundled in `src/vendor/`), `npm run lint` must pass (3 known warnings, all in the bundled
  tesseract files).
- **Made for large libraries**: the owner has about 4,600 purchases and follows over 1,000
  artists. Anything that scales with a collection is cached, drawn in chunks, and measured with
  real numbers (the comments say what was measured and when).
- **Polite to Bandcamp**: requests go one at a time, with a pause after each network request,
  back off when Bandcamp asks to slow down, and their results are cached (your data until cleared
  in the hub, other data until unused for the hub's setting).
- **Off means untouched**: a layout feature that's off changes nothing on the page, and its
  scripts aren't even loaded.
- **Never act for the user without asking**: Yum Code Tester never redeems a code by itself; nothing
  is bought, followed or wishlisted except by an explicit click. Playlists change only from the
  extension's own buttons, each change backed up first; a Subsonic login is made only when you
  turn on Edit playlists and have none, and never regenerated.

## Layout of the repository

```
src/manifest.json         the manifest
src/background/           the event page: services the pages ask for (see below)
src/features/<feature>/   content scripts and stylesheets, one folder per feature
src/features/settings.js  every feature's defaults and saved settings (globalThis.Toolkit)
src/shared/               code used by several contexts (globals, see below)
src/hub/                  the settings page (the toolbar button opens it), and its tools pages:
                          the collection cache browser and the saved lists
src/player/               the Player tab (Firefox) or offscreen document (Chrome) that plays the audio
src/app/                  Yum Code Tester's page
src/content/              Yum Code Tester's scripts on Bandcamp's redeem page
src/lib/                  Yum Code Tester: finding codes in text, the checking loop, OCR
src/vendor/tesseract/     tesseract.js 7, its WebAssembly core and English data (bundled)
test/                     unit tests (run.py, tests.js) and a headless smoke test (smoke.py)
scripts/                  build.mjs (dist/firefox/, dist/chrome/), the .xpi and .crx builds,
                          fetching the vendored files
docs/                     this file, status, the feature table, build and signing, Yum research
                          (each feature's design plan is kept locally, outside the repository)
```

## How the code is organized

- **Plain scripts, not modules.** Every file is an IIFE that defines at most one global
  (`Toolkit`, `Platform`, `Marks`, `ReleaseFormat`, `PlayerData`, `Wishlist`, `BandcampFrame`,
  `CollectionOrder`, `BulkDownload`, `ContentScripts`…) and returns early if it's already defined,
  so the same file can be injected twice. The order files are listed in (the manifest's
  background scripts, `content-scripts.js`'s lists) is the dependency order.
- **`Platform`** (`src/shared/platform.js`) is loaded first everywhere. Code uses Firefox's
  `browser.*` API as is; listeners use `Platform.onMessage` (Chrome needs `sendResponse`), and
  requests that must come from the page itself use `Platform.pageFetch` (Firefox's
  `content.fetch`).
- **Comments explain why**, and record what was checked against Bandcamp and when ("checked
  2026-12-08"). Bandcamp's internals aren't documented, so these dates are how you know what to
  re-check when something breaks.

## Features and settings

- **Settings** live in `storage.local` under `features`, one object per feature id
  (`src/features/settings.js`). `withDefaults` lays saved values over the defaults, so a new
  setting gets its default, and it holds the migrations (a renamed or merged setting is converted
  there, e.g. `showAbout` → `hideAbout`). Some ids predate their hub names: `collectionView` is
  "Custom user profile layout", `supporterCards` is "Custom album page layout", `feedFilters` is
  "Custom music feed layout". Every feature is on by default since 2026-12-11 (a hub switch turns
  it off); settings that aren't a feature, such as `cachedData` and `scanSettings`, have no switch.
- **The hub** (`src/hub/`) binds its form controls to settings by `name`, generically: adding a
  checkbox named after a setting is all the UI a boolean setting needs.
- **Scripts load only while their feature is on.** `src/background/content-scripts.js` registers
  each enabled feature's files with `scripting.registerContentScripts` (shared files first, then
  the feature's), and re-registers when settings change. An entry with `when` (the dislike button)
  is loaded by other features' settings, and only on the next page load. A feature turned on is also injected
  into the Bandcamp tabs already open. Only Yum Code Tester's redeem-page scripts are in the manifest.
- **Turning a feature on and off live**: each content script calls `Toolkit.follow(id, apply)`,
  which runs `apply(settings)` at once and whenever that feature's settings change. Features set
  attributes on `<html>` (`data-bct-…`), and **every rule in a feature's stylesheet starts with
  its attribute**, so removing the attribute undoes the whole feature. Class names are prefixed
  `bct-`.
- **Page-context scripts** (`world: "MAIN"`) are used only where the page's own JavaScript must be
  reached: Yum Code Tester drives the redeem page's Knockout view model, the feed filters read the
  stories from Bandcamp's own "load more" requests (an XHR hook, so no extra request), the
  Discover filters read the results from its `discover_web` requests (a fetch hook), and the
  collection search trims spaces before Bandcamp's search runs. They pass data to the content
  script with DOM events.

## The background (event page)

`src/background/` holds services the pages ask for by message, because the background has host
permissions for every Bandcamp address (an artist's page on `x.bandcamp.com` can't read
`bandcamp.com` itself). It's an event page: Firefox unloads it when idle, so it keeps no state
in memory; everything lasting is in `storage.local`.

| File | Messages | What it does |
|---|---|---|
| `releases.js` | `release:get`, `release:seen`, `release:bandId`, `library:*`, `collection:item`, `collection:favCandidates`, `frame:post` | Release details from the `api/mobile/24/tralbum_details` request Bandcamp's app uses (~10 KB; the release page, ~310 KB, for physical editions and, for the discography table, the "supported by" count). Your library (owned and wishlisted keys) from the `api/fancollection/1/` batches of 500. An album's favorite track choices (`fan_fav_track_candidates`, bonus tracks included) for the toolkit view's favorite track editor. |
| `fans.js` | `fan:get`, `fan:counts`, `fan:wake` | A fan's numbers from their profile page (supporter cards), and how many items your own library has, for the progress bar while it's read. |
| `artists.js` | `artist:get` | An artist's or label's name, location, genre and releases (artist cards). |
| `player-host.js` | `player:command`, `player:ready`, `player:tracklist`, `platform:storage` (Chrome) | Passes the player bars' commands to the audio host (Firefox: the Player tab; Chrome: an offscreen document), opening it when needed and closing it with the last Bandcamp tab; an album's whole track list from Bandcamp's player data, for the custom album page's bonus tracks. In Chrome it also answers the offscreen document's storage reads and writes, for the player's keys only (`Platform.storageKeysAllowed`). |
| `playlists.js` | `playlist:*` | Edit playlists through Bandcamp's Subsonic server: reads (or, from the hub's switch, makes) your Subsonic login, lists, reads, saves (one whole-list replace, sent as `songId[]`, read back), adds, deletes and restores playlists, and checks ownership (Subsonic answers only for your collection). Keeps a backup before each change. Uses `shared/md5.js` for Subsonic's token. |
| `scrobble.js` | `scrobble:nowPlaying`, `scrobble:add`, `scrobble:flush` (a 15-minute alarm while scrobbles wait, startup) | Scrobbling to Last.fm: the Player tab says what plays and what has been listened to enough (`shared/scrobble.js` decides); this sends them with the session key the hub got when you connected, only while scrobbling is on and (Firefox) the optional data permission is granted. Scrobbles that fail wait in `scrobbleQueue`; a revoked session is forgotten. |
| `downloads.js` | `download:*` | Saves bulk downloads with the `downloads` API, under `Bandcamp/Artist - Title.ext`. |
| `content-scripts.js` | (storage changes) | Registers the enabled features' scripts. |
| `scan-lock.js` | `scan:begin`, `scan:alive`, `scan:end` | One scan at a time across tabs (the collection view's Read / Refresh and Read missing items details, the discography table's Scan releases / Scan missing / Rescan all): the holder (tab, its own id, what, title) in `storage.session`, renewed every 10 s by its tab; `scan:alive` and `scan:end` count only from the holder with that id, so a late release from the page before in the same tab doesn't free a newer page's lock (`shared/scan-lock.js`), free once 30 s old or when its tab closes; a scan asked for meanwhile doesn't start and says which tab is scanning. |
| `cache-expiry.js` | `cache:used` (startup, install, a daily alarm, the two cache settings changing) | The cache cleanup. Notes each cached entry's last use (`cacheUsed`; releases.js, fans.js and artists.js note theirs), removes other data (`shared/cache-kinds.js`) unused for `cachedData.unusedMonths`, and removes releases older than `newReleasesTab.keepMonths` from your new releases list. |
| `background.js` | `open:hub`, `open:sifter`, `open:collection-cache`, `open:cached-lists` | The toolbar button opens or focuses the hub; the hub's tools open or focus Yum Code Tester, the collection cache browser and the saved lists page. |

## Talking to Bandcamp

- **Page data first**: Bandcamp's pages carry JSON in `#pagedata[data-blob]` (profile pages),
  `#stories-vm` (the feed), `data-tralbum` and `data-band` (release pages). These are read before
  making any request.
- **Release keys** are `a<id>` (album) or `t<id>` (track) everywhere: storage, marks, the queue.
- **Requests that must come from bandcamp.com**: some endpoints refuse an artist's domain and the
  extension's own origin (adding to your wishlist from another artist's site, editing a collection
  item, hiding one from your public profile). `BandcampFrame` loads a bandcamp.com embedded player
  in a hidden frame and runs the request there (`frame:post`). Since 2026-12-14 these posts go one
  at a time with a 0.5 s pause after each, the frame is kept 20 s and used again (with the crumb
  that worked, so a second post is one request, not two), and a 429 or 503 is waited out twice
  (2 s, then 5 s, or a short `Retry-After`): two clicks in a row were a burst of six requests and
  Bandcamp refused the second one.
- **Wishlist** changes use the page's crumbs (security tokens), from the current page or the
  release's page (`shared/wishlist.js`), as Bandcamp's own heart button does.
- **Scans** (item details and genres in the collection view, release details in the discography
  table, track counts in the feed) read one release at a time, pause after each network request,
  and back off with doubling waits when throttled (the collection view: 10 s first, at most 2 min).
  The pause for the collection and discography scans and for bulk downloads is the hub's
  "Delay between items while scanning" (`scanSettings.delay`, 0.25 to 3 s, 1 s by default; it
  was the discography table's until 2026-12-13); the feed's track counts and the wishlist's prices
  pause 0.5 s. Two readers at once got throttled (2026-12-08), so only one scan runs at a time
  across every tab (`background/scan-lock.js`, 2026-12-09).

## Storage

All in `storage.local`. Cached data is of two kinds (`shared/cache-kinds.js`, decided
2026-12-10), each cleared from the hub with its own button; user data never is:
- **Your data**: your collection, wishlist, library, new releases list and following lists, and
  the details of your releases (owned, wishlisted, in new releases) and of the artists you
  follow. Never removed by age.
- **Other data**: everything else cached: other fans' data, artists you don't follow, releases
  that aren't yours. Removed once unused for `cachedData.unusedMonths` (1–24 months, 6).
Release and artist details can be either, so the kind is decided from what's stored at the time
(wishlisting a release makes it your data); what isn't known (no library or following list yet)
counts as other data.

| Key | Kind | Contents |
|---|---|---|
| `features` | settings | every feature's settings |
| `release:<key>` | cache (either kind) | release details (tracks, durations, price, date, physical editions, supporters `fans: { n, more }`, and since 2026-12-27 `url`, the release page's address) |
| `cacheUsed` | index | the day each cached entry was last used (`cache-expiry.js`, the only writer; pages report what they read from storage with `release:seen` or `cache:used`). Replaced `releaseSeen` and `visits` on 2026-12-10 |
| `library` | cache (yours) | your owned and wishlisted keys, refreshed after 6 hours |
| `collection:<fan>`, `wishlistview:<fan>`, `othercollection:<fan>`, `otherwishlist:<fan>` | cache (yours; another fan's: other) | the toolkit view's items (1.7 MB for 4,600 items), with your favorite track and comment on each (`ft`, `ftt`, `ftn`, `w`) |
| `cvmeta:<cache key>` | cache | "a cache exists" and its size, read before the cache so the toolbar draws at once |
| `fan:<user>`, `otherfollowing:…`, `otherfollowedgenres:…` | cache (other) | other fans' numbers and follows |
| `artist:<id>` | cache (either kind) | artists' details for the artist cards |
| `following:<fan>`, `followedgenres:<fan>` | cache (yours) | the artists and genres you follow |
| `newReleases:<fan>` | cache (yours) | the new releases tab's list; looking back has no limit, the cleanup removes releases older than `newReleasesTab.keepMonths`; `rev`, a new random token with each write, tells the tab's own writes from the cleanup's; `read` (`[[from, to], ...]`, newest first) is the stretches of the feed read so far, saved in the same write as their releases, and `back` (`{ paused, pausedAt, from }`) the pause after Dismiss all (2026-12-26); `rechecked` is when the last day read was last read again for stories added late (2026-12-27); each release keeps a summary of its details (`d`: track count, seconds, release day, free/preorder) so the tab doesn't read `release:` again |
| `newReleasesDismissed:<fan>` | user data | releases you dismissed in the new releases tab, kept for good |
| `order:<fan>`, `folders:<fan>`, `wishorder:<fan>`, `wishfolders:<fan>` | user data | custom orders and folders |
| `marks` | user data | per release: `l` listened, `f` favorite (shared by every feature) |
| `dislikedArtists` | user data | artists and labels you dislike, by band id (`shared/disliked.js`): the Discover and feed filters |
| `favoriteArtists`, `browsedArtists`, `plays`, `genres`, `released`, `facts` | user data / index | favorite artists and artists ticked as browsed (`{ band id: { name, url, label, at } }`, at: when marked; as `dislikedArtists`); play counts (`plays`: `{ key: { n, at, t, a, u, art } }`, n plays, the last at `at`; since 2026-12-27 also the release's title, artist, page address and picture, absent from older entries); genre tags, release dates, lengths and prices read by scans |
| `player:state` | state | the player's queue and position |
| `playlistBackup:<playlist id>` | user data | each playlist as it was before the extension's latest change to it (one per playlist), restored from the hub |
| `subsonicLogin` (storage.session) | secret | your Subsonic login, in memory only (gone when Firefox closes; content scripts can't read storage.session) |
| `lastfmSession` | secret | your Last.fm session key and user name (`{ key, name }`), from the hub's Connect; never logged or synced, sent only to ws.audioscrobbler.com; removed by Disconnect or when Last.fm says it was revoked |
| `scrobbleQueue`, `lastfmStatus` | state | scrobbles not sent yet (at most a day old, 2,000); the last problem and how many were sent, for the hub |
| `scanLock` (storage.session) | state | the tab holding the scan lock (`background/scan-lock.js`); a holder with `yields` (the Saved lists name lookups) is taken over by any request that doesn't yield |
| `releaseNames` | index | names and addresses looked up for Saved lists rows missing either (`hub/release-names.js`): `{ key: { t, a, u, art } }`, or `{ none: ms }`, not asked again before then (30 days; a day after an HTTP 500); dropped when a removal there leaves the release in neither `plays` nor `marks` |
| `releaseNamesNext` (storage.session) | state | no name lookup starts before this time, in any Saved lists tab |
| `…State` (e.g. `collectionViewState`) | state | remembered sorts and filters |

## The persistent player

- **Where the audio plays**: Firefox unloads the background page while audio plays, so the audio
  lives in a pinned **Player tab** (`src/player/`). Firefox only lets a tab play after it has been
  in front once, so the first Play of a session opens it in front and switches back as soon as it
  has been drawn. In Chrome, the same `player/player.html` runs silently in an **offscreen document**
  (`Platform.offscreen` in `src/shared/platform.js` and `src/background/player-host.js`), using
  `Platform.createStorageProxy` over `runtime.sendMessage` because offscreen documents have no
  `chrome.storage` API.
- **Bars** (`src/features/player-bar/`, a shadow root on each Bandcamp page) send commands through
  the background and draw from `player:state` in storage, so every tab shows the same player.
- **The queue** holds releases. Entries not played yet are stubs (`PlayerData.pickedStub`): just
  an address, read only when their turn comes, so queueing 500 albums costs nothing up front.
  `pick` makes an entry one track of a release (the feed's and wishlist's featured tracks).
  `from` says where an entry was queued; a queue made only of entries that aren't yours (feed,
  discography, Discover, another fan's collection, an album page you don't own) offers no Save
  as playlist.
- **Albums you own** can have bonus tracks that no page lists, even to you: when a page says you
  own the album, the player reads Bandcamp's player data too and uses its longer track list
  (`PlayerData.withOwnedTracks`, kept 30 minutes per album).
- **Lists that grow**: items the music feed and Discover add later (scrolling, "View more
  results") go to the end of the queue a click there started, while the queue still ends with the
  last item queued from that page.
- **Play buttons** go through one decision, `PlayerData.playDecision`: the release playing
  toggles; one already queued is jumped to; otherwise it replaces a queue of one release, or asks
  (Clear queue and play / Add to end) when more are queued. Covered by unit tests.
- **Shuffle and Repeat** (the bar's two buttons) are `player:state`'s `shuffle` and `repeat`
  (null, "all", "one"), so every bar agrees; both carry over to a new queue and end when the
  player is closed. Shuffle splits the queue into one entry per track (`PlayerData.shuffleTracks`)
  and each entry notes its place (`was`), so turning it off restores the order
  (`unshuffleTracks`) without a second copy of the queue in the state. Anything that replaces a
  queue entry must keep `was` (`PlayerData.reread`, `withWas`), and anything that depends on the
  queue's order works on `unshuffleTracks(...)` (growing lists, `playDecision`). The Player tab
  reorders without touching the audio. What plays by itself next is `PlayerData.following`;
  after a track that fails it's never the same one again, and repeat all goes round only once
  until something plays.
- **Seamless playback** (`docs/plan-seamless-playback.md`): the Player tab has two `<audio>`; the
  current one plays and the spare holds the next track, loaded 30 s before the end (`prepareNext`),
  which starts the moment the current one ends, or earlier with a crossfade (`startPrepared`,
  `startFade`). The prepared track is kept as the queue entry object itself, so it's used only while
  that entry is still next (`PlayerData.preparedMatches`); otherwise `playAt` works as before.
- **Scrobbling** (`shared/scrobble.js`, `background/scrobble.js`): the Player tab tells the
  background what starts playing and what has been listened to enough (Last.fm's rule: longer than
  30 s, half the track or 4 minutes), only while `scrobbling.enabled`. The Last.fm API key and
  secret aren't in the repository: `scripts/build.mjs` writes them from `.env` into the built
  `shared/lastfm-keys.js` (empty in `src/`, so scrobbling is unavailable when loading `src/`).
- **Play counts** (for sorting and the "listened" rule) count a play after 30 s, or half a short
  track.

## The collection toolkit view

`src/features/collection-view/collection-view.js` is built twice on a profile page
(`createView("collection")` and `createView("wishlist")`), each with its own storage keys.

- **Cache, then draw**: the whole collection (and hidden items) is read once from the
  fancollection API (pages of 500) and stored, when you ask (Read collection). A page visit draws
  from the cache and reads nothing; **Refresh** asks for the newest 20 items and goes on only
  while all are new (`CollectionOrder.readPages`), adding them to the cache (same for your
  collection and another fan's, decided 2026-12-14). Your wishlist is read again on every visit;
  another fan's when its counts changed. The first read of 4,600 items takes about a minute and a
  half.
- **Item details** (genres, release date, length, price) are a separate scan, **Read missing
  items details**, one release at a time; it stops when the page goes into the back-forward cache
  and starts again on Back. They feed the Genre menu (searchable), the genre tags under each item
  and the hub's collection cache browser (with a CSV export).
- **Fast start**: the view starts when its grid is parsed (not at DOMContentLoaded) and draws the
  toolbar from the small `cvmeta:` marker before reading the multi-megabyte cache. Storage answers
  in order, so small reads are asked for before the cache.
- **Drawing in chunks**: sorting and filtering run over everything, but only 150 items are drawn
  at a time, more as you scroll. Moving all 4,600 items in the DOM took 6 to 46 s.
- **Sort keys are made once per item**: `Intl.Collator` and `localeCompare` are extremely slow
  from a content script in Firefox (45 s to sort 4,600 titles).
- **Custom order** is a list of keys merged with the cache (`order.js`): new purchases go on
  top, so it survives refreshes and cache clearing. Folders are one level, one folder per item.

## Yum Code Tester

Checks codes on `https://bandcamp.com/yum`, opened in a background tab: it sets each code in the
page's Knockout view model (`yum-main.js`, page context) and reads the page's answer, 1 s apart.
**Never open `yum?code=…` to check a code**: logged out it may redeem the code at once. OCR runs
in the extension's page with the bundled tesseract.js, hence `'wasm-unsafe-eval'` in the CSP.
Background in `docs/notes.md`.

## Testing

- `python test/run.py`: unit tests (`test/tests.js`, run in headless Firefox), the redeem-page
  script against a fake page, and OCR on generated code sheets. Never contacts Bandcamp.
- `python test/smoke.py`: loads the extension into headless Firefox and checks the manifest, the
  CSP and the bundled tesseract files together.
- `npm run lint`: addons.mozilla.org's checks.
- **Live checks** are how page features are verified: scripts drive headless Firefox over
  WebDriver BiDi with the extension loaded, logged in with a Bandcamp session cookie kept outside
  the repository, and check the page's state and screenshots. They're muted
  (`media.volume_scale` 0), never change the real account (no wishlist or purchase clicks), and
  aren't in the repository. `docs/features.md` records, per feature, what was checked live and
  what wasn't.

## Develop and build

Needs Firefox and, for the npm scripts, Node.js; the tests need Python 3.

```sh
npm install
npm start               # Firefox with dist/firefox/ loaded (profile kept in .firefox-profile/);
                        # rebuilt on every change in src/, and the extension reloads (scripts/start.mjs)
npm run start:fresh     # the same in a throwaway profile
npm run start:android   # on a phone over USB (adb)
npm run build:chrome    # builds dist/chrome/ and dist/<name>-<version>-chrome.zip
npm run lint            # builds dist/firefox/, then lints it
npm run build:xpi       # checks, lints and builds dist/<name>-<version>.xpi (--test, --sign)
npm run build:crx       # builds dist/<name>-<version>.crx, signed with your Chrome key (needs Chrome)
```

Without Node: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** →
`src/manifest.json`. In Chrome, `chrome://extensions` → Developer mode → **Load unpacked** →
`dist/chrome/` (built by `npm run build:chrome`). Signing and publishing: `docs/build-and-sign.md`.

**Versions**: each commit that ships features bumps the version in `src/manifest.json`,
`package.json` and `package-lock.json` together.

## Known limits

- **Bandcamp's internals can change** without notice: page data fields, the mobile API, the feed's
  XHR, the redeem page's view model. Features fail quietly (Bandcamp's page shows as it is) rather
  than break the page.
- Artists' custom domains (not `*.bandcamp.com`) aren't covered.
- The player is desktop only; Android is untested beyond Yum Code Tester's design.
- Chrome has been checked headless (service worker, offscreen player, OCR), not yet on live
  Bandcamp pages (`docs/features.md`, Chrome port).
- Not in private windows (`incognito: not_allowed`): the extension's storage would outlive the
  private session.

## Documentation map

- `docs/features.md`: every built feature, its files, how it was tested, what wasn't.
- `docs/status.md`: where work stands, what's next.
- `docs/notes.md`: Yum Code Tester's original research.
- Each feature's design plan (`docs/plan-*.md`) is kept locally, outside the repository.
- `docs/build-and-sign.md`: building, signing and publishing.
