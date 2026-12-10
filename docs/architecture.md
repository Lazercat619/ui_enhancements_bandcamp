# Architecture and design decisions

For developers forking this project, and for Claude starting on it from scratch. Read this
first, then `docs/features.md` (what's built and how each part was tested) and `docs/status.md`
(where work stands). The user-facing summary is the [README](../README.md).

## Goals and constraints

- **Firefox first, Manifest V3, plain JavaScript.** No bundler, no framework, no build step: the
  files in `src/` are the extension. Desktop Firefox 140+, Android 142+ (the built-in data
  consent, `data_collection_permissions: none`). A Chrome port is planned,
  so browser differences stay in one file (`src/shared/platform.js`).
- **addons.mozilla.org rules**: no code loaded from the network (tesseract.js and its WebAssembly
  are bundled in `src/vendor/`), `npm run lint` must pass (3 known warnings, all in the bundled
  tesseract files).
- **Made for large libraries**: the owner has about 4,600 purchases and follows over 1,000
  artists. Anything that scales with a collection is cached, drawn in chunks, and measured with
  real numbers (the comments say what was measured and when).
- **Polite to Bandcamp**: requests go one at a time, with a pause after each network request,
  back off when Bandcamp asks to slow down, and their results are cached until cleared in the hub.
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
src/hub/                  the settings page (the toolbar button opens it)
src/player/               the Player tab, where the persistent player's audio plays
src/app/                  Yum Code Tester's page
src/content/              Yum Code Tester's scripts on Bandcamp's redeem page
src/lib/                  Yum Code Tester: finding codes in text, the checking loop, OCR
src/vendor/tesseract/     tesseract.js 7, its WebAssembly core and English data (bundled)
test/                     unit tests (run.py, tests.js) and a headless smoke test (smoke.py)
scripts/                  building the .xpi, fetching the vendored files
docs/                     this file, status, the feature table, and one plan per feature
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
  "Custom music feed layout".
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
| `releases.js` | `release:get`, `release:seen`, `release:bandId`, `library:*`, `collection:item`, `frame:post` | Release details from the `api/mobile/24/tralbum_details` request Bandcamp's app uses (~10 KB; the release page, ~310 KB, only for physical editions). Your library (owned and wishlisted keys) from the `api/fancollection/1/` batches of 500. |
| `fans.js` | `fan:get`, `fan:wake` | A fan's numbers from their profile page (supporter cards). |
| `artists.js` | `artist:get` | An artist's or label's name, location, genre and releases (artist cards). |
| `player-host.js` | `player:command`, `player:ready` | Passes the player bars' commands to the Player tab, opening it when needed. |
| `playlists.js` | `playlist:*` | Edit playlists through Bandcamp's Subsonic server: reads (or, from the hub's switch, makes) your Subsonic login, lists, reads, saves (one whole-list replace, sent as `songId[]`, read back), adds, deletes and restores playlists, and checks ownership (Subsonic answers only for your collection). Keeps a backup before each change. Uses `shared/md5.js` for Subsonic's token. |
| `downloads.js` | `download:*` | Saves bulk downloads with the `downloads` API, under `Bandcamp/Artist - Title.ext`. |
| `content-scripts.js` | (storage changes) | Registers the enabled features' scripts. |
| `scan-lock.js` | `scan:begin`, `scan:alive`, `scan:end` | One scan at a time across tabs (collection view's Refresh now / Scan collection, the discography table's Scan releases / Rescan all): the holder (tab, what, title) in `storage.session`, renewed every 10 s by its tab (`shared/scan-lock.js`), free once 30 s old or when its tab closes; a scan asked for meanwhile doesn't start and says which tab is scanning. |
| `cache-expiry.js` | (startup, install, the keep setting changing; Bandcamp tabs' addresses) | Notes your visits to fans' profiles and artists' discographies (`visits`), and removes other fans' cached data (`fan:`, `othercollection:`, `otherfollowing:`, `otherfollowedgenres:`) and artists' details (`artist:`) read and last visited longer ago than `cachedData.keepDays`. |
| `background.js` | `open:sifter` | The toolbar button: opens or focuses the hub. |

## Talking to Bandcamp

- **Page data first**: Bandcamp's pages carry JSON in `#pagedata[data-blob]` (profile pages),
  `#stories-vm` (the feed), `data-tralbum` and `data-band` (release pages). These are read before
  making any request.
- **Release keys** are `a<id>` (album) or `t<id>` (track) everywhere: storage, marks, the queue.
- **Requests that must come from bandcamp.com**: some endpoints refuse an artist's domain and the
  extension's own origin (adding to your wishlist from another artist's site, editing a collection
  item). `BandcampFrame` loads a bandcamp.com embedded player in a hidden frame and runs the
  request there (`frame:post`).
- **Wishlist** changes use the page's crumbs (security tokens), from the current page or the
  release's page (`shared/wishlist.js`), as Bandcamp's own heart button does.
- **Scans** (genres in the collection view, release details in the discography table, track
  counts in the feed) read one release at a time, pause 0.5 s after each network request, and
  back off with doubling waits when throttled. Two readers at once got throttled (2026-12-08),
  so only one scan runs at a time across every tab (`background/scan-lock.js`, 2026-12-09).

## Storage

All in `storage.local`. Caches can be cleared from the hub (`hub.js` CACHES groups them by key
prefix); user data never is.

| Key | Kind | Contents |
|---|---|---|
| `features` | settings | every feature's settings |
| `release:<key>` | cache | release details (tracks, durations, price, date, physical editions); removed when unused for `cachedData.releaseMonths` (6 by default) |
| `releaseSeen` | index | the day each stored release was last used (`releases.js`, the only writer; pages report what they read with `release:seen`) |
| `library` | cache | your owned and wishlisted keys, refreshed after 6 hours |
| `collection:<fan>`, `wishlistview:<fan>`, `othercollection:<fan>` | cache | the toolkit view's items (1.7 MB for 4,600 items) |
| `cvmeta:<cache key>` | cache | "a cache exists" and its size, read before the cache so the toolbar draws at once |
| `fan:<user>`, `artist:<id>`, `otherfollowing:…`, `newReleases:<fan>` | cache | other fans, artists, the new releases tab; other fans' and artists' entries go after the hub's keep setting (14–180 days) since read and since your last visit to their page (`cache-expiry.js`) |
| `visits` | state | when you last opened each fan's profile (`u:<username>`) and artist's discography (`h:<host>`), trimmed to the keep setting |
| `order:<fan>`, `folders:<fan>`, `wishorder:<fan>`, `wishfolders:<fan>` | user data | custom orders and folders |
| `marks` | user data | per release: `l` listened, `f` favorite (shared by every feature) |
| `dislikedArtists` | user data | artists and labels you dislike, by band id (`shared/disliked.js`): the Discover and feed filters |
| `favoriteArtists`, `plays`, `genres`, `released`, `facts` | user data / index | favorite artists; play counts; genre tags, release dates, lengths and prices read by scans |
| `player:state` | state | the player's queue and position |
| `playlistBackup:<playlist id>` | user data | each playlist as it was before the extension's latest change to it (one per playlist), restored from the hub |
| `subsonicLogin` (storage.session) | secret | your Subsonic login, in memory only (gone when Firefox closes; content scripts can't read storage.session) |
| `…State` (e.g. `collectionViewState`) | state | remembered sorts and filters |

## The persistent player

- **Where the audio plays**: Firefox unloads the background page while audio plays, so the audio
  lives in a pinned **Player tab** (`src/player/`). Firefox only lets a tab play after it has been
  in front once, so the first Play of a session opens it in front and switches back as soon as it
  has been drawn. (Chrome will use an offscreen document behind the same messages.)
- **Bars** (`src/features/player-bar/`, a shadow root on each Bandcamp page) send commands through
  the background and draw from `player:state` in storage, so every tab shows the same player.
- **The queue** holds releases. Entries not played yet are stubs (`PlayerData.pickedStub`): just
  an address, read only when their turn comes, so queueing 500 albums costs nothing up front.
  `pick` makes an entry one track of a release (the feed's and wishlist's featured tracks).
- **Play buttons** go through one decision, `PlayerData.playDecision`: the release playing
  toggles; one already queued is jumped to; otherwise it replaces a queue of one release, or asks
  (Clear queue and play / Add to end) when more are queued. Covered by unit tests.
- **Play counts** (for sorting and the "listened" rule) count a play after 30 s, or half a short
  track.

## The collection toolkit view

`src/features/collection-view/collection-view.js` is built twice on a profile page
(`createView("collection")` and `createView("wishlist")`), each with its own storage keys.

- **Cache, then draw**: the whole collection (and hidden items) is read once from the
  fancollection API and stored. A page visit draws from the cache and refreshes only when
  Bandcamp's item counts change. The first read of 4,600 items takes about a minute and a half.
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
npm start               # Firefox with the extension loaded (profile kept in .firefox-profile/)
npm run start:fresh     # the same in a throwaway profile
npm run start:android   # on a phone over USB (adb)
npm run lint
npm run build:xpi       # checks, lints and builds dist/<name>-<version>.xpi (--test, --sign)
```

Without Node: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** →
`src/manifest.json`. Signing and publishing: `docs/build-and-sign.md`.

**Versions**: each commit that ships features bumps the version in `src/manifest.json`,
`package.json` and `package-lock.json` together.

## Known limits

- **Bandcamp's internals can change** without notice: page data fields, the mobile API, the feed's
  XHR, the redeem page's view model. Features fail quietly (Bandcamp's page shows as it is) rather
  than break the page.
- Artists' custom domains (not `*.bandcamp.com`) aren't covered.
- The player is desktop only; Android is untested beyond Yum Code Tester's design.
- Not in private windows (`incognito: not_allowed`): the extension's storage would outlive the
  private session.

## Documentation map

- `docs/features.md`: every built feature, its files, how it was tested, what wasn't.
- `docs/status.md`: where work stands, what's next.
- `docs/notes.md`: Yum Code Tester's original research.
- `docs/build-and-sign.md`: building, signing and publishing.
