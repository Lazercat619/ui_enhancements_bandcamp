# Where things stand

Last updated 2026-12-24. Read this first when resuming, after `architecture.md`.

## Now

- **UI Enhancements for Bandcamp**, add-on ID `ui-enhancements-bandcamp@lazercat619`, version
  0.4.25. 0.4.9 was accepted by Mozilla on addons.mozilla.org (2026-12-14; submitted 2026-12-11). The three
  tesseract.js `eval` warnings were explained in the notes to reviewers, not patched
  (`build-and-sign.md`).
- Releases are tagged on `main` (`v0.4.25` the latest, 2026-12-25); `develop` is behind `main` since the 0.4.1x releases
  (they were made on `main`). GitHub releases attach the `.xpi` and the Chrome `.zip` (for the Chrome Web Store; no `.crx`
  since 2026-12-15).
- Every feature is on by default (since 2026-12-11). Most are checked live on desktop Firefox;
  `features.md` lists each one with what was tested and what wasn't. Several features built
  2026-12-12 to 2026-12-14 are not checked live yet (listed there).
- Tests: `python test/run.py` (134 pass), `python test/smoke.py` (passes), `npm run lint`
  (3 known warnings in the bundled tesseract files).

## Features

| Feature | State |
| --- | --- |
| Edit playlists | built 2026-12-09 (Subsonic; generating a login from the extension itself not checked live yet) |
| Discover filters | built 2026-12-09 (with disliked artists and labels, also on the feed); album prices under results 2026-12-13 |
| Collection cache | built; Refresh reads only new items, item details are a separate scan, genre search and tags, favorite track and comment editing (2026-12-12 to 2026-12-14); hiding items from your public profile with the eye on each cover (2026-12-14; the owner's first hide worked, the unhide straight after was refused with HTTP 429, so frame posts are now paced, the frame and its crumb kept and reused, and a 429 waited out twice: needs another live try); syncing order, folders, favorites and Listened between devices is later |
| Collection cache browser and saved lists (hub tools) | built 2026-12-13 and 2026-12-14; not opened live with real data yet |
| Discography details | built; Refresh table and Scan missing 2026-12-13 |
| Feed filters | built; "Hide what I own" and genre filters are later |
| New releases tab | built; looking back without limit and the cleanup by months built 2026-12-10, not checked on Bandcamp yet |
| Player | built (desktop); Discover 2026-12-11; bonus tracks of albums you own and growing feed / Discover queues 2026-12-14; wishlist heart, buy now and scroll to the item playing in the bar 2026-12-14 |
| Seamless playback and crossfade | built 2026-12-16 (`plan-seamless-playback.md`); live-checked headless in Firefox (2 ms between tracks, was 139 ms; crossfade in front and behind); Chrome and the bars on Bandcamp's pages remain |
| Queue several albums | built |
| Supporter cards | built (public playlists count 2026-12-13); a Follow button on the cards is later |
| Wishlist folders | built |
| Cached data (two caches) | built 2026-12-10; not checked on Bandcamp's pages yet |
| Chrome port | built 2026-12-11 (`npm run build:chrome` → `dist/chrome/`, `npm run build:crx`); service worker, offscreen player and OCR checked headless; live Bandcamp checks in Chrome remain |
| Scan pacing | 2026-12-14: the owner saw frequent HTTP 429s during discography scans in Chrome but not Firefox. The delay setting was never the difference (one shared `scanSettings.delay`, same code in both builds); the scan sent more requests than that delay suggested. Fixed: the 429/503 backoff is now shared (`src/shared/scan-pace.js`) and used by the discography scan as well as the collection view's, the release page is paced as a request of its own, and your library is read under the scan lock with a scan waiting for it. Needs a live Chrome scan to confirm |
| Scan after Back | 2026-12-14: a discography scan interrupted by leaving the page sat on the release it was reading and was still stuck after Back. It now ends that wait on pagehide and goes on from the releases left on pageshow, as the collection view's scan does. Needs a live check |

## Next

1. Live checks of what was built 2026-12-12 to 2026-12-14 (the "Not tested yet" column of
   `features.md`), and of Chrome on real Bandcamp pages — first a discography scan in Chrome,
   to see whether the 2026-12-14 pacing ends the 429s. The eye that hides an item from your
   public profile has had no live check at all: hiding one item and showing it again is the
   check, and it changes the real account, so the owner does it.
2. The owner brings new features one at a time; each gets a row in `features.md`.
3. Phone testing (Firefox for Android) waits until everything is tested on desktop (decided
   2026-12-07).
