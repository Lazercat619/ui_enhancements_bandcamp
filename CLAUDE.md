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

## UI text

- Don't include unnecessary explanatory text in the user-facing interface.

## Model Assignment Rules

- Architecture decisions and reviews: Use Opus
- Implementation tasks (new features, refactors): Use Sonnet
- Simple edits, formatting, renaming: Use Haiku
- Security-sensitive changes: Always escalate to Opus for review
- Delegate via the Agent tool's `model`, with a self-contained prompt that says "do not commit".
  Review the diff and run the checks below before reporting delegated work as done.
- Security-sensitive: secrets, the Bandcamp cookie (`.env`), `manifest.json` permissions and
  host permissions (and the per-browser changes in `scripts/build.mjs`), the Subsonic login
  (`src/background/playlists.js`: password, crumbs, `storage.session`), Last.fm keys and session
  (`src/shared/lastfm-keys.js`, `src/shared/scrobble.js`), anything sending user data to another
  site, signing and release scripts (`scripts/build-xpi.sh`, `scripts/build-crx.sh`, signing
  keys), and the vendored OCR (`src/vendor/tesseract`, `scripts/fetch-vendor.sh`).

## Checks

- `python test/run.py`: unit tests.
- `python test/smoke.py`: smoke test.
- `npm run lint`: lints `dist/firefox/` (built first); 3 known warnings, all in the bundled
  tesseract files.
- `npm test` runs both Python tests.
