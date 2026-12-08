# Plan: Chrome support (future)

Decided 2026-12-07: develop for Firefox first. **The Chrome port starts once the UI design
is settled on Firefox.** Until then, code is written so that adding Chrome means a build step
and testing, not a rewrite.

## Already done

- `src/shared/platform.js` is the only place that knows which browser it is. It's loaded
  first in every extension context (background, pages, content scripts).
  - In Chrome it points `browser` at `chrome`. Chrome's Manifest V3 APIs return promises too,
    so `browser.tabs.query(...)` and the like work unchanged.
  - `Platform.onMessage(listener)` replaces `browser.runtime.onMessage.addListener`. Firefox
    lets a listener return a promise; Chrome needs `sendResponse`, which both support.
  - `Platform.menus` is `menus` in Firefox, `contextMenus` in Chrome, and null on Firefox for
    Android.
- Everything else already works in both: page-context scripts use `world: "MAIN"` (not
  Firefox's `wrappedJSObject`), OCR runs in an extension page with `'wasm-unsafe-eval'`,
  and the layouts are standard CSS (`:has()` included).

## Rules for new code

- Use `browser.*`, never `chrome.*`, and load `shared/platform.js` first in any new
  extension page or content script.
- Listen for messages with `Platform.onMessage`, not `browser.runtime.onMessage`.
- Anything Firefox has and Chrome doesn't goes in `platform.js`, or is checked for and
  skipped there (as `Platform.menus` is).
- The background script keeps no state of its own, and uses no DOM: in Chrome it will run as
  a service worker, which is stopped when idle and has no `document`.
- Nothing Firefox-only in the manifest beyond what the build step below changes.

## Left for the Chrome task

1. **A build step** that writes `dist/firefox/` and `dist/chrome/` from `src/`, changing the
   manifest for each:
   - Chrome: `"background": { "service_worker": ... }` in place of `"scripts"`. A service
     worker loads one file, so a small `background/worker.js` would `importScripts` the
     platform file and `background.js`.
   - Chrome: `contextMenus` in place of `menus` in `permissions`.
   - Chrome: drop `browser_specific_settings` (Firefox's add-on ID, minimum versions and
     data collection declaration).
   - `npm start` and the tests would then run from `dist/firefox/`.
2. **The player's audio host** (`plan-player.md`): an offscreen document, which needs the
   `offscreen` permission in Chrome's manifest.
3. **Permissions:** Chrome grants host permissions at install, Firefox may not. The "Allow
   access" notices already hide themselves when access is there, so nothing to change; check it.
4. **Tests:** the unit tests are a plain web page and should run in Chrome as they are.
   `test/smoke.py` drives Firefox over WebDriver BiDi; a Chrome version needs Chrome for
   Testing (Chrome itself no longer loads unpacked extensions from the command line).
5. **Phones:** Chrome on Android has no extensions, so on phones the toolkit stays
   Firefox-only.
6. **Publishing:** the Chrome Web Store needs its own listing, review and a one-time
   developer fee.

## Feature scripts registered at run time (2026-12-07)

Feature scripts are no longer in the manifest: `src/background/content-scripts.js` registers
them with `scripting.registerContentScripts` while each feature is on (MAIN-world ones
included, `persistAcrossSessions: true`), and adds a feature to open tabs with
`scripting.executeScript`/`insertCSS` when it's turned on. Chrome has the same API (MAIN world
in registered scripts since Chrome 111); its service worker must register its listeners at
the top level, as this file does.
