# Where things stand

Last updated 2026-12-09. Read this first when resuming, after `architecture.md`.

## Now

- **UI Enhancements for Bandcamp**, add-on ID `ui-enhancements-bandcamp@lazercat619`, version
  0.3.10. Not published on addons.mozilla.org yet.
- Branch `toolkit-hub`, pushed to GitHub; not merged into `main`.
- Every feature in the hub is built and checked live on desktop Firefox; `features.md` lists
  each one with what was tested and what wasn't.
- Tests: `python test/run.py` (72 pass), `python test/smoke.py` (passes), `npm run lint`
  (3 known warnings in the bundled tesseract files).

## Plans

Each feature's design and the owner's decisions, with dates:

| Plan | State |
| --- | --- |
| `plan-collection-cache.md` | built; syncing order, folders, favorites and Listened between devices is later |
| `plan-discography-details.md` | built |
| `plan-feed-filters.md` | built; "Hide what I own" and genre filters are later |
| `plan-new-releases-tab.md` | built |
| `plan-player.md` | built (desktop) |
| `plan-queue-albums.md` | built |
| `plan-supporter-cards.md` | built; a Follow button on the cards is later |
| `plan-wishlist-folders.md` | built |
| `plan-chrome.md` | waiting: the Chrome port starts once the Firefox UI is settled |

## Next

1. The owner brings new features one at a time; each gets a plan or a row in `features.md`.
2. Phone testing (Firefox for Android) waits until everything is tested on desktop (decided
   2026-12-07).
3. Publishing on addons.mozilla.org: `build-and-sign.md`.
