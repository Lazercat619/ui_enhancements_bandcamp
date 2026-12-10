# UI Enhancements for Bandcamp

A Firefox extension that makes Bandcamp faster and easier to use, especially if you follow many
artists and labels or own a large collection. Not made by or affiliated with Bandcamp.

Click the extension's toolbar button to open its settings page, where each feature is turned on
and set up. Everything that changes a page's layout is off until you turn it on, and turning a
feature off puts the page back exactly as Bandcamp made it.

## Features

**Persistent music player.** A slim player bar at the bottom of every Bandcamp page that keeps
playing while you browse. Play albums from your collection, album pages, artists' pages and your
feed, build a queue, and pick up where you left off.

**Custom user profile layout** (your profile page)
- Your whole collection, hidden items included, shown at once: instant search by title, artist or
  genre, sorting (date bought, release date, most played and more) and filters.
- Your own custom order, folders and favorites; export and import them.
- Queue many albums at once, with shuffle.
- Bulk download of your purchases in the format you choose.
- The same view for your wishlist, with prices and its own order and folders.
- A **new releases** tab: recent releases from the artists you follow, with prices, lengths,
  "new" marks, wishlist hearts and a filter for your favorite artists.
- Other fans' collections: search and sort them, see prices and lengths, add to your wishlist,
  and mark what you've listened to.

**Custom music feed layout** (your feed)
- Filters: show only the kinds of stories you want, name your price only, and hide preorders,
  single tracks or albums you've already listened to.
- A price on each release, a "listened" checkbox on each cover, and optionally each album's
  track list beside its cover.

**Custom Discover page layout** (bandcamp.com/discover)
- Filters above the results: hide what you've listened to, single tracks, and artists and labels
  you dislike, or show only name your price releases.
- A "listened" checkbox on each cover.
- Dislike an artist or label with a button on their page's picture; the list is in the settings
  page, and the music feed can hide their new releases and suggestions too.

**Edit playlists.** Bandcamp's website shows your playlists but can't change them; this edits
them through Bandcamp's own Subsonic server (made for apps like Feishin).
- Rename a playlist, change its description, drag its tracks into order, remove tracks, or
  delete it, right on its page.
- Add an album or a track you own to a playlist from its page, from your collection, or save the
  player's queue as a playlist. Make, copy and delete playlists from your profile's Playlists tab.
- A backup of each playlist is kept before every change, and restored from the settings page.
  Deleting a playlist deletes its backup too.

**Custom album page layout.** A tidier album page with the track list right under the player.
Hover a fan in "supported by" to see their collection size, items in common with you and more.
Mark albums you own as favorites.

**Custom artist discography layout.** Turn an artist's releases into a table you can sort and
filter by type, length, price, release date and physical editions (vinyl, cassette, CD), with
what you own, your wishlist, and a "listened" checkbox.

**Dark mode** for every page of bandcamp.com and Bandcamp Daily.

**Yum Code Tester.** Finds an unused Bandcamp download code in a list of codes or a photo of a code
sheet (read with OCR on your device). It only checks codes; it redeems one only when you say so.

## Privacy

The extension talks only to Bandcamp, as you, the same way Bandcamp's own pages do. It collects
nothing and sends nothing anywhere else. Everything it keeps (your settings, caches, custom
orders, favorites and "listened" marks) stays in your browser, and the cached data can be
cleared from the settings page. For playlist editing, it reads your Subsonic login from your
Bandcamp settings (making one if you have none) and keeps it in memory only, until Firefox closes.

## Install

Firefox 140 or later (desktop). Firefox for Android 142+ is supported for some features, but not
tested yet. The extension isn't on addons.mozilla.org yet. To try it, download this project, open
`about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on** and choose
`src/manifest.json`. It stays loaded until Firefox restarts.

It doesn't run in private windows.

## For developers

How the extension is built, and why: [docs/architecture.md](docs/architecture.md).

## License

MIT: see [LICENSE](LICENSE). The bundled OCR files in `src/vendor/tesseract/` keep their own
licenses (the files beside them).
