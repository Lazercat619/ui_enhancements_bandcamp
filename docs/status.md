# Where things stand

Last updated 2026-12-10. Read this first when resuming, after `architecture.md`.

## Now

- **UI Enhancements for Bandcamp**, add-on ID `ui-enhancements-bandcamp@lazercat619`, version
  0.4.6. Not published on addons.mozilla.org yet.
- Branch `develop`, pushed to GitHub; not merged into `main`.
- Every feature in the hub is built and checked live on desktop Firefox; `features.md` lists
  each one with what was tested and what wasn't.
- Tests: `python test/run.py` (95 pass), `python test/smoke.py` (passes), `npm run lint`
  (3 known warnings in the bundled tesseract files).

## Features

| Feature | State |
| --- | --- |
| Edit playlists | built 2026-12-09 (Subsonic; generating a login from the extension itself not checked live yet) |
| Discover filters | built 2026-12-09 (with disliked artists and labels, also on the feed) |
| Collection cache | built; syncing order, folders, favorites and Listened between devices is later |
| Discography details | built |
| Feed filters | built; "Hide what I own" and genre filters are later |
| New releases tab | built; looking back without limit and the cleanup by months built 2026-12-10, not checked on Bandcamp yet |
| Player | built (desktop) |
| Queue several albums | built |
| Supporter cards | built; a Follow button on the cards is later |
| Wishlist folders | built |
| Cached data (two caches) | built 2026-12-10 (not committed yet); not checked on Bandcamp's pages yet |
| Chrome port | built 2026-12-11 (`npm run build:chrome` → `dist/chrome/`); Chromium service worker, offscreen player & OCR verified headless; live Bandcamp checks in Chrome remain |

## Next

1. The owner brings new features one at a time; each gets a row in `features.md`.
2. Phone testing (Firefox for Android) waits until everything is tested on desktop (decided
   2026-12-07).
3. Publishing on addons.mozilla.org: `build-and-sign.md`.
