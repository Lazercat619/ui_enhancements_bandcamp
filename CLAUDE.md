# UI Enhancements for Bandcamp

A Firefox extension (Manifest V3, plain JavaScript, no build step: `src/` is the extension).

## Read first

1. `docs/architecture.md`: how the code works, design rules, where things live.
2. `docs/status.md`: where work stands and what's next.

## Other docs

- `docs/features.md`: every built feature, its files, how it was tested, what wasn't. Update it
  when a feature is built or tested.
- `docs/build-and-sign.md`: building the `.xpi`, signing and publishing.
- `docs/notes.md`: the original research on Bandcamp's redeem page (Yum Code Tester).
- `README.md`: the user-facing overview.

Design plans for each feature are kept locally, outside the repository; see `CLAUDE.local.md`
if it exists.

## Checks

- `python test/run.py`: unit tests.
- `python test/smoke.py`: smoke test.
- `npm run lint`: 3 known warnings, all in the bundled tesseract files.
- `npm test` runs both Python tests.
