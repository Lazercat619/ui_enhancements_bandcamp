# UI Enhancements for Bandcamp

A Firefox extension (desktop Firefox 140+, Android 142+) with small tools that make Bandcamp
easier to use. Not made by or affiliated with Bandcamp. The toolbar button opens the hub,
where each feature is turned on and set up. Page layouts are off until you turn them on;
small fixes to Bandcamp's own behavior are on.

- **Code Sifter** finds a Bandcamp download code that hasn't been redeemed yet, from a list
  of codes or a picture of a code sheet. It only checks codes, and redeems one only when
  you press **Redeem code**.
- **Collection and wishlist layout** (`bandcamp.com/<fan>`): grid or list view, cover size,
  full window width, and hiding "appears in N other collections" and favorite tracks.
- **Custom user profile layout** (setting id `collectionView`, one switch for all the
  extension's changes to profile pages, the new releases tab included).
- **Collection toolkit view** (your own `bandcamp.com/<you>`, logged in, and other fans' collections read-only; the profile page then
  uses the full window width): your whole collection,
  hidden items included, cached in the browser and shown at once in place of Bandcamp's grid,
  with search (titles, artists and genre tags), a Genre menu (Refresh now also reads each release's tags, once),
  sorting (including Recently played, Most played and Least played, by plays in the extension's player), Albums/Tracks checkboxes and a hidden-items filter (Bandcamp's "hidden
  items" and "not seeing a purchase?" links are removed). The wishlist tab shows each item's current price, as in the new releases tab
  (read as items come into view, kept until you clear the cache in the hub). Searches ignore
  spaces before and after the text, in the toolkit view and in Bandcamp's own collection search. Uses the grid or
  list setting above. The first caching takes about a minute and a half for 4,600 items; after
  that the page reads the cache, and fetches again only when your collection's counts change
  (or on **Refresh now**).
  **Custom order:** the "Custom order" sort, and **Arrange items** to change it: drag items (the
  mouse wheel, Page Up/Down and holding near the window's top or bottom edge scroll meanwhile;
  Esc cancels), or use
  ⤒ (top), # (position) and ⤓ (bottom) on an item; tick several to move them together. New
  purchases appear on top. **Export order** / **Import order…** save it to a file and load it
  in another browser; **Reset to date bought** forgets it. Saved apart from the cache, so
  refreshing or clearing the cache keeps it.
  **Folders** (turn on **Use folders** in the hub): a bar of folders above the grid (All, each
  folder, Not in a folder, + New folder; Rename and Delete for the one shown). While
  arranging, 📁 on an item or **Move to folder…** for a selection puts items in a folder, and
  you can drag items onto a folder in the bar, which stays in view. One folder per item, one
  level; folders show items in the custom order and travel in the export file.
  **Favorites:** a ☆ in the corner of each cover (shown on hover, always when on) marks an
  item; **★ Favorite / ☆ Unfavorite** do it for a selection; the **★ Favorites** checkbox
  shows only favorites and combines with folders, search and the other filters. The same
  stars as in the artist discography table; in the export file too.
  **Bulk download:** **Bulk Download** turns on download mode: choose a format, tick items (or
  **Select all**, meaning everything shown, / **Select not downloaded yet**), then **Download selected**. One item at a
  time: Bandcamp prepares the file, then it's saved as `Bandcamp/Artist - Title.zip` (albums)
  or `.mp3`/`.flac`/`.m4a`… (tracks) in your download folder, with progress, a list of what
  finished, was skipped or failed, and **Cancel**. Downloaded items get a "downloaded" mark, shown only in download mode.
  Needs the `downloads` permission.
- **New releases tab** (your own profile page, logged in): a "new releases" tab after
  Bandcamp's, with releases from artists you follow, newest first: cover, title, artist, date,
  total duration and track count (loaded as you scroll, kept until you clear the cache in the hub),
  price ("Name your price", "$1 or more"…), **New** marks for releases newer than any the tab
  had when you last opened it, an **owned** mark, and a **♡ heart** on each cover (bottom right) that adds the
  release to your Bandcamp wishlist, or removes it when the heart is filled; the page's
  wishlist tab (count and items) follows without a reload. **Name your price
  only**, **Favorite artists only** (mark artists and labels with the ☆ on their picture in your
  profile's "following" tab) and an artist filter box. The "following" tab's artists & labels and genres get a
  search box that finds them by name among all those followed (not only those Bandcamp has shown);
  once their list is kept (until the count changes; yours also for at most a day, another fan's until you clear it in the hub), all are shown without "view all". Clicking a title or an artist opens the release's page in a
  new tab; with the player on, clicking a cover plays its featured track in the bar (previous/next:
  the releases before and after it in the tab). Read from your
  feed page and its newest stories, since Bandcamp's own list can be days behind (as soon as
  your profile page loads, again when you click the tab, or **Refresh**); visiting the feed adds its releases
  too. Kept for 60 days (a hub setting), so the list grows past the 40 Bandcamp shows.
  A × on each cover dismisses a release, here and in your feed's "New Releases", and
  **Dismiss all** dismisses every release shown (it asks first; can't be undone). Scrolling to the bottom (or **Look further back**) loads older releases from your feed's
  older stories, up to that limit.
- **Music feed filters** (`bandcamp.com/<fan>/feed`): a bar above the stories to show only the
  kinds you want (new releases, fans' purchases, listening suggestions, also bought, follows),
  name your price only, and no
  preorders; a price label on each release ("Name your price", "$1 or more"). The stories use the
  full width and the sidebar is hidden (your new releases are in the new releases tab). Off
  until turned on in the hub.
- **Music feed layout** (part of the feed filters, on with them): each album's track list to
  the right of its cover (all tracks, or the first 15 and "Show all" for longer albums),
  "supported by" under it, then the album's description (a setting). With the player on, a
  story's play button plays the release in the bar, and clicking a track plays that track
  there (instead of opening the album; Ctrl+click still opens it), shown in bold. Tracks the
  artist doesn't let be streamed are greyed out and do nothing when clicked. Track lists come from
  Bandcamp's album-details request (about 10 KB each), loaded as you scroll and kept until you clear the cache in the hub.
- **Player** (desktop, all Bandcamp pages): a slim bar at the bottom that keeps playing while
  you move between Bandcamp pages. On album and track pages, Bandcamp's own play buttons (the
  big one and each track's) play through the bar; Bandcamp's title, time, progress bar and
  previous/next beside the big button follow and control the bar; **+ Add Album to Queue** (or Track)
  adds the release to the end of the queue; it shows only when something is queued and this
  release isn't in the queue yet. On your collection page (Bandcamp's grid or the toolkit view)
  a click on a cover plays that release in the bar (a ▶ shows on hover); the title opens
  its page in a new tab. On the wishlist tab, a cover plays only that item's featured track, and
  previous/next go to the items before and after it on the wishlist. On artists' music pages, each cover gets a ▶ on hover:
  in Bandcamp's grid it plays the release in the bar (the rest of the cover still opens its page);
  in the table it plays only the release's featured track, and previous/next go to the rows above
  and below, as on the wishlist tab. The bar has previous, play/pause, next, a seek bar,
  volume, a queue panel and close (which stops the music). The audio plays in a pinned
  "Player" tab: the first Play shows it for a moment, then switches back. Plays Bandcamp's
  128 kbps streams; off until turned on in the hub.
- **Dark mode** (bandcamp.com and Bandcamp Daily): every page of bandcamp.com (feed, profiles
  and collections, playlists, Discover, home page, gift cards, radio…) and daily.bandcamp.com,
  one checkbox; artists' own pages keep their colors, except a music page in the discography table's Table layout. Code Sifter and the settings page turn dark with it. Emoji are turned back too. A see-through layer over the window inverts the page
  (`backdrop-filter`, so fixed parts like the player bar stay in place) and pictures (covers,
  banners, video, your avatar) are turned back, so they keep their colors. Off until turned
  on in the hub. Headless Firefox doesn't draw this layer, so screenshots in tests can't show it.
- **Custom album page layout** (album and track pages; the setting for all the extension's
  changes there, id `supporterCards`). The tags move up under the title and artist; the track list sits right under the player (and its
  "+ Add Album to Queue" row), above the buy section. On a release you own, a ☆ after "You own this"
  marks it a favorite (the same favorites as the discography table and the collection view), and under the
  total length its favorite track and your comment ("Why do you love this album?") can be set, as on your
  collection page (saved to your Bandcamp collection). Supporter cards: resting the pointer on a fan's icon in
  "supported by" adds their numbers to Bandcamp's hover box: collection size, items in common
  with you, artists they follow, followers, and whether you follow them. Each profile is read
  once and kept until you clear it in the hub. Clicking an icon opens the fan's profile in a new tab. Off until
  turned on in the hub.
- **Custom artist discography layout** (`<artist>.bandcamp.com/music`; the setting for all the
  extension's changes there, id `discographyTable`). So far, the discography table: a switch above the releases
  chooses Bandcamp's layout or a table you can sort and filter. **Scan releases** fills in
  each release's type (single or album), tracks, duration, price, release date and physical
  editions (cassette, vinyl, CD, other; sold out greyed). Owned and wishlisted come from your
  collection and wishlist; the heart adds to or removes from your Bandcamp wishlist.
  Listened and favorites are kept only in the extension. Listened is ticked for you on releases
  you own and have played in the extension's player (from your collection page or elsewhere);
  untick it and it stays unticked.

Each feature (`src/features/*/`) sets attributes on `<html>` from its settings, and every
rule in its stylesheet starts with them, so a feature that's off changes nothing. Settings changes show right away in open tabs.
Artists' own domains (not `*.bandcamp.com`) aren't covered yet.

## Code Sifter: how it works

1. Click the toolbar button, then **Open Code Sifter**.
2. Add codes: paste them, or read them from a picture (choose a file, paste or drop an image,
   or give a picture address: https:// only, as Mozilla's policies require). The list starts empty each
   time Code Sifter opens.
   A new picture's codes replace what the list held (several pictures chosen at once are combined).
   OCR runs inside the extension with [tesseract.js](https://github.com/naptha/tesseract.js).
   Codes OCR was unsure of, or that contain easily confused characters, are listed for you to compare with the picture.
3. **Find an available code** checks the codes one at a time and stops at the first valid one;
   **Check all codes** checks every code and shows which are available in a table (with a button to
   copy the valid ones), without the Redeem code box or the album's player. It goes on past a code it couldn't check (a timeout, or
   Bandcamp's "unknown error"), which stays in the list; it stops if the Bandcamp tab stops
   answering or after 3 such codes in a row. Used and unknown codes are removed from the list (with Undo).
4. After **Find an available code**, press **Redeem code** to claim the valid code. Code Sifter checks it once more, presses
   Redeem on the Bandcamp tab and switches to that tab, where the download page opens.

Checking happens on `https://bandcamp.com/yum`, which Code Sifter opens in a background tab.
It types each code into the page's code box, which makes the page check it, and reads
Bandcamp's answer. It waits 1 s between codes. With **Retry invalid codes using common
variations** ticked (off by default), once the whole list is checked it goes back to the codes
Bandcamp didn't know and tries each with one easily confused character swapped (5/s, 4/d, q/g,
l/i…), since OCR often misreads these.

When it finds a valid code it also shows Bandcamp's full-size player for the album (big
artwork, with its track list), and an **Open
the album page** button. A list of codes is assumed to be for one album, so it looks this up
once, for the first valid code. It reads the album from `bandcamp.com/yum?code=…`, which,
logged in, only asks "add this to your collection?": the code stays valid until you answer.
It skips this when you're logged out, where that address may redeem the code at once, and on
Android, where it hasn't been tried.

## Browser support

Firefox only for now, on desktop and Android. Not in private windows (`"incognito": "not_allowed"`):
the extension's storage outlives a private session, so it doesn't run there. Chrome is planned for later
(`docs/plan-chrome.md`), so the code keeps browser differences in `src/shared/platform.js`:
use `browser.*`, load that file first in every extension page and content script, and listen
for messages with `Platform.onMessage`.

## Develop

Needs Firefox 140+ on desktop or 142+ on Android, for Firefox's built-in data consent (tested on 161) and, for the npm scripts, Node.js.

```sh
npm install
npm start               # Firefox with the extension loaded, reloads on change
npm run start:fresh     # the same in a throwaway profile
npm run start:android   # on a phone over USB (adb)
npm run lint            # checks the manifest and code against addons.mozilla.org rules
npm run build           # packages a .zip into dist/
npm run build:xpi       # checks, lints and builds dist/ui-enhancements-for-bandcamp-<version>.xpi for AMO
                        # (sh scripts/build-xpi.sh; add --test to run the tests first, and --sign to have
                        # Mozilla sign it for you alone (unlisted) as ...-signed.xpi: needs AMO API keys;
                        # see docs/build-and-sign.md)
```

`npm start` uses a Firefox profile kept in `.firefox-profile/` (git-ignored; settings in
`web-ext-config.mjs`), so your Bandcamp login and the extension's data (settings, caches,
Listened and favorites) are still there next time. Delete the folder to start over.

Without Node: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**
and pick `src/manifest.json`.

### Tests

Need Python 3 and Firefox, nothing else. Neither contacts Bandcamp.

```sh
python test/run.py     # unit tests, the page script against a fake redeem page, and OCR on generated sheets
python test/smoke.py   # loads the extension into headless Firefox and reads a picture on its page
```

`test/run.py` also reads any pictures in `temp/` (ignored by git) and prints the codes it finds.

### Layout

- `src/manifest.json`: the manifest
- `src/shared/platform.js`: browser differences (see Browser support); `marks.js`: Listened
  and favorites; `release-format.js`: prices, durations, dates
- `src/background/`: toolbar button, the image menu, `releases.js`: release details and
  your library (owned and wishlisted), fetched for the pages, and `content-scripts.js`: which
  scripts each feature loads on Bandcamp's pages, registered only while the feature is on
- `src/hub/`: the hub page (toolbar button): tools and feature settings
- `src/features/`: page features. `settings.js` holds every feature's defaults and saved
  settings; each feature folder has a content script and stylesheet, registered by
  `background/content-scripts.js` (only Code Sifter's redeem-page scripts are in the manifest)
- `src/app/`: the Code Sifter page
- `src/content/`: scripts on the Bandcamp redeem page: `yum-main.js` runs in the page's
  context and drives its code box, `yum-bridge.js` relays messages to it
- `src/lib/`: finding codes in text, the checking loop, OCR
- `src/vendor/tesseract/`: tesseract.js 7, its WebAssembly core and English data, bundled
  because add-ons may not load code from the network. `scripts/fetch-vendor.sh` downloads them again.
- `docs/`: planning notes (`notes.md` for Code Sifter, `plan-*.md` for planned features)
