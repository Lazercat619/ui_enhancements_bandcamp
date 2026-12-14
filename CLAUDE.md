# UI Enhancements for Bandcamp

A Firefox and Chrome extension (Manifest V3, plain JavaScript, no bundler or transpiler: `src/` is the
extension). `scripts/build.mjs` only copies it into `dist/firefox/` and `dist/chrome/`, changing the
manifest for each browser and writing Chrome's service worker loader.

## Read first

1. `docs/architecture.md`: how the code works, design rules, where things live.
2. `docs/status.md`: where work stands and what's next.

## Other docs

- `docs/features.md`: every built feature, its files, how it was tested, what wasn't. Update it
  when a feature is built or tested.
- `docs/build-and-sign.md`: building the Firefox `.xpi` and Chrome `.crx`, signing, releases and
  publishing.
- `docs/notes.md`: the original research on Bandcamp's redeem page (Yum Code Tester).
- `README.md`: the user-facing overview.

Design plans for each feature are kept locally, outside the repository; see `CLAUDE.local.md`
if it exists.

## Checks

- `python test/run.py`: unit tests.
- `python test/smoke.py`: smoke test.
- `npm run lint`: lints `dist/firefox/` (built first); 3 known warnings, all in the bundled
  tesseract files.
- `npm test` runs both Python tests.
