# UI Enhancements for Bandcamp

Provides a suite of tools and page customization to make it easier to browse music on Bandcamp and to organize and search the items in your library.

## Features

- Adds a persistent music player so listening is not interrupted if you navigate to a different page on Bandcamp
- Adds support for organizing your collection and wishlist items into folders
- Adds more sorting and searching features when browsing your or other user's collections
- Edit and create playlists on your browser
- Various ease of use features when browsing artist discographies and album pages
- Adds new filter options when browsing your Music Feed or Bandcamp's Discover page
- Adds a tool for checking Yum code text lists or images to more easily find an available one to use
- Adds support for using Dark mode UI for most pages on Bandcamp
- Supports scrobbling listened tracks to your last.fm account

Each of these features may be disabled individually if you prefer not to use them.

## Privacy

The extension sends nothing to its developer. It talks to Bandcamp's servers the same way
Bandcamp's own pages do, including reporting what you play in its player. If you connect a Last.fm
account, it also sends the tracks you play there. Everything it keeps (your settings, caches, custom
orders, favorites and "listened" marks) stays in your browser, and the cached data can be
cleared from the settings page. For playlist editing, it reads your Subsonic login from your
Bandcamp settings (making one if you have none) and keeps it in memory until the browser closes.
See the [privacy policy](PRIVACY.md) for details.

## Install

- **Firefox (140 or later, desktop):** The extension isn't on addons.mozilla.org yet. Download this project, open `about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on**, and choose `src/manifest.json` (or `dist/firefox/manifest.json` after building). It stays loaded until Firefox restarts.
- **Chrome / Chromium (desktop):** Build the Chrome target (`npm install` then `npm run build:chrome`, which creates `dist/chrome/`), open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `dist/chrome` folder.

It doesn't run in private windows.

## For developers

How the extension is built, and why: [docs/architecture.md](docs/architecture.md).

## License

MIT: see [LICENSE](LICENSE). The bundled OCR files in `src/vendor/tesseract/` keep their own
licenses (the files beside them).
