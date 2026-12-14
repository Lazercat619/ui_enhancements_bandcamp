# Where things stand

Last updated 2026-12-14. Read this first when resuming, after `architecture.md`.

## Now

- **UI Enhancements for Bandcamp**, add-on ID `ui-enhancements-bandcamp@lazercat619`, version
  0.4.9. Accepted by Mozilla on addons.mozilla.org (2026-12-14; submitted 2026-12-11). The three
  tesseract.js `eval` warnings were explained in the notes to reviewers, not patched
  (`build-and-sign.md`).
- Releases are tagged on `main` (`v0.4.9` the latest); work goes on in `develop`, which has
  `main` merged in. GitHub releases attach the `.xpi` and a signed `.crx`.
- Every feature is on by default (since 2026-12-11). Most are checked live on desktop Firefox;
  `features.md` lists each one with what was tested and what wasn't. Several features built
  2026-12-12 to 2026-12-14 are not checked live yet (listed there).
- Tests: `python test/run.py` (108 pass), `python test/smoke.py` (passes), `npm run lint`
  (3 known warnings in the bundled tesseract files).

## Features

| Feature | State |
| --- | --- |
| Edit playlists | built 2026-12-09 (Subsonic; generating a login from the extension itself not checked live yet) |
| Discover filters | built 2026-12-09 (with disliked artists and labels, also on the feed); album prices under results 2026-12-13 |
| Collection cache | built; Refresh reads only new items, item details are a separate scan, genre search and tags, favorite track and comment editing (2026-12-12 to 2026-12-14); syncing order, folders, favorites and Listened between devices is later |
| Collection cache browser and saved lists (hub tools) | built 2026-12-13 and 2026-12-14; not opened live with real data yet |
| Discography details | built; Refresh table and Scan missing 2026-12-13 |
| Feed filters | built; "Hide what I own" and genre filters are later |
| New releases tab | built; looking back without limit and the cleanup by months built 2026-12-10, not checked on Bandcamp yet |
| Player | built (desktop); Discover 2026-12-11; bonus tracks of albums you own and growing feed / Discover queues 2026-12-14 |
| Queue several albums | built |
| Supporter cards | built (public playlists count 2026-12-13); a Follow button on the cards is later |
| Wishlist folders | built |
| Cached data (two caches) | built 2026-12-10; not checked on Bandcamp's pages yet |
| Chrome port | built 2026-12-11 (`npm run build:chrome` → `dist/chrome/`, `npm run build:crx`); service worker, offscreen player and OCR checked headless; live Bandcamp checks in Chrome remain |

## Next

1. Live checks of what was built 2026-12-12 to 2026-12-14 (the "Not tested yet" column of
   `features.md`), and of Chrome on real Bandcamp pages.
2. The owner brings new features one at a time; each gets a row in `features.md`.
3. Phone testing (Firefox for Android) waits until everything is tested on desktop (decided
   2026-12-07).
