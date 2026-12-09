# Features and testing

What has been built, what is planned, and how each part has been tested. Update this when a
feature is built or tested. Details are in each `plan-*.md`; `status.md` is the short summary.

Tested by: **unit** = `python test/run.py`; **smoke** = `python test/smoke.py`; **live** =
headless Firefox with the extension on real Bandcamp pages (logged in where noted);
**probe** = a read-only request to Bandcamp to check how it behaves.

Phone testing (Firefox for Android) waits until everything is tested on desktop.

## Built

| Feature | Where | Tested | Not tested yet |
| --- | --- | --- | --- |
| Code Sifter: find an unredeemed code, OCR, redeem on request; full-size player (artwork, track list) for a valid code | `src/app`, `src/content` | unit, smoke, live (0.1.0); live 2026-12-08: new and unloaded redeem tabs, logged out; player sizes against the real player. Player with a valid code checked by the user | |
| Hub: opens Code Sifter, feature switches | `src/hub` | unit (settings), live (opens and reuses the Code Sifter tab) | |
| Collection and wishlist layout: grid/list, cover size, full width, hide extras | `src/features/collection-layout` | live: a public collection, desktop and 420 px; your wishlist tab logged in (grid and list) | a real Android phone |
| Collection search ignores extra spaces (on with the collection toolkit view, no setting of its own since 2026-12-07) | `src/features/collection-search` | unit (4), live logged in (with and without the fix) | — (the wishlist tab has no search box) |
| Discography table: Bandcamp/Table switch, scan, type, tracks, duration, price, release date, physical icons, owned, wishlist heart, Listened, favorites, sort, filters | `src/features/discography-table`, `src/background/releases.js` | unit (price labels, durations); live logged in on two artists (63 and 13 releases): scan, sorting, filters, switch, owned marks from your collection; wishlist heart clicked by the user (works, 2026-12-07); on a label page for a release on another artist's site, through a hidden bandcamp.com frame (works, checked by the user 2026-12-08) | a real Android phone (cramped beside Bandcamp's sidebar) |
| Collection toolkit view: cache (visible and hidden), search, sort, Albums/Tracks, hidden filter, refresh, hub switch and Clear cache | `src/features/collection-view` | live logged in on your collection (4,639 items): first caching 85 s, search, filters, sorts (under 1 s), list view, wishlist tab and back, reload from cache, off | |
| Collection custom order: Arrange (⤒ # ⤓, selection, drag), new purchases on top, export/import, reset | `src/features/collection-view` | unit (3: merge, moves, file); live logged in on your collection: each move, selection, position prompt, dragging with a simulated mouse (drop before/after, a selection of two, wheel and Page Down while dragging, Esc cancels), export file, import, reload, Refresh now keeps it, reset | — (a real mouse drag with Page Down checked by the user, 2026-12-07) |
| Collection folders: hub switch, folder bar, new/rename/delete, Move to folder (item, selection), drag onto a folder, folder marks, export/import | `src/features/collection-view` | unit (2); live logged in on your collection: each of those, sticky bar below Bandcamp's tabs while scrolled, reload keeps folders and the chosen folder, switching off | — (a real mouse drag onto a folder checked by the user, 2026-12-07) |
| Collection favorites: star per item, Favorite/Unfavorite for a selection, Favorites filter, shared with the discography table, export/import | `src/features/collection-view`, `src/shared/marks.js` | unit (1); live logged in: star on hover and click (page stays), selection, filter, with a folder, quick unstarring of several, export/import, the same star on the artist's table | |
| Collection bulk download: Download mode, format, select shown / not downloaded yet, queue one at a time, progress, results, cancel, downloaded marks | `src/features/collection-view`, `src/background/downloads.js` | unit (answer parsing, file names); live logged in: 2 tracks and 1 album downloaded and named, cancel, marks | a slow-to-prepare item; Firefox for Android (`downloads` API is partial). Checked by the user on desktop, 2026-12-07 |
| New releases tab: tab on your profile, list from your feed page kept 60 days, older releases on scrolling to the bottom, Albums/Tracks/Name your price only, artist filter, New marks, owned marks, wishlist heart on each cover, links open in new tabs, duration and track count, Dismiss (×) | `src/features/new-releases` | unit (2); probe: one release dismissed and gone from the feed's sidebar; live: × buttons drawn, Dismiss all asks first (No changes nothing); a real dismiss checked by the user (2026-12-08); live logged in: 40 releases, sorting, filters, tab switching, reload with #new-releases, New marks, off; scrolling to the bottom 40 → 51, Look further back → 59 | owned marks on a release you own (none of the 40 were). Heart clicked by the user (works, 2026-12-07) |
| Music feed filters and price labels: kinds (new releases, fans' purchases, suggestions, also bought, follows), suggestion topics, Name your price only, Hide preorders, Show all, sidebar boxes | `src/features/feed-filters` | live logged in: first 10 and 60 more stories, each filter, Show all, reload, off | no unit tests; fixed-price and sale labels (not seen yet) |
| Music feed layout: track list beside the cover, supported by under it, description (on with the feed filters) | `src/features/feed-layout` | live logged in: desktop, 420 px, off | no unit tests; a real Android phone |
| Supporter cards: a fan's numbers in Bandcamp's hover box on album pages (items, in common, artists followed, followers, you follow them); on the custom music feed, on fans' names and pictures (own card where Bandcamp has no box) | `src/features/supporter-cards`, `src/background/fans.js` | unit (profile reading); live logged in on two albums: hover delay, card, from storage after reload, off | the "You follow them" line on a fan you follow |
| Chrome groundwork (`shared/platform.js`) | `src/shared` | unit, smoke, live in Firefox | Chrome itself (comes with the port) |

## Planned

| Feature | Plan | Checked against Bandcamp so far | Still to check |
| --- | --- | --- | --- |
| Wishlist cache | `plan-collection-cache.md` | — (same request as the collection) | |
| Persistent player with a slim bar (desktop) | `src/player`, `src/background/player-host.js`, `src/features/player-bar`, `src/shared/player-data.js` | unit; live 2026-12-07 (headless, logged in): Bandcamp's big play and track play buttons routed to the bar (page audio stays paused), its time, progress bar and prev/next following the bar, ▶ on a track, Player tab in front 0.3 s then back, playing on through another artist's page, Next, seek, pause/play, queue panel, + Queue, continuing into the queued release, close; collection covers (toolkit view and Bandcamp's grid) play in the bar; ▶ on discography covers (grid and table) | media keys (listening checked by the user 2026-12-07) |
| Discography table: prices not seen yet | `plan-discography-details.md` | free, name your price, "or more", preorder, fixed price ("$9"), not for sale, discount codes (2026-12-08; unit tests with the real answers). Bandcamp has no sale prices (the user, 2026-12-08), so every price case is covered | |
| Chrome port | `plan-chrome.md` | — | starts once the Firefox UI is settled |

## Later (decided, not planned in detail)

- Desktop-to-desktop sync of order, folders, favorites and Listened (Firefox Sync, Chrome sync).
- A Follow button on supporter cards; the same cards wherever fan icons appear.
- Feed filters on genre and tags; "Hide what I own" on the feed (needs the collection cache).
