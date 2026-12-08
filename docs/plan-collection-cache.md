# Plan: cached collection and custom order

Started 2026-12-07. Status: planning, nothing built yet.

## Goals

1. **Speed.** A large collection (`bandcamp.com/smug_dog` has 5,103 items) shows in full at
   once from a copy kept in the browser, instead of 20 items at a time as you scroll.
2. **Custom order.** Arrange the collection in your own order, and see it that way on your
   collection page.

## What Bandcamp's page does now

Read from the page and its script (`fan_2017-*.js`) on 2026-12-07, logged out:

- The page carries its first 20 items in `#pagedata`'s `data-blob`: `item_cache.collection`
  (the items), `collection_data.sequence` (their order), `collection_data.last_token`,
  `item_count` (5103) and `batch_size` (20).
- Scrolling loads more through `POST /api/fancollection/1/collection_items` with JSON
  `{ fan_id, older_than_token, count }`. The answer has `items`, `last_token`, `more_available`,
  `tracklists`, `redownload_urls`, `item_lookup`, `purchase_infos`. It's plain `$.ajax`, with no
  crumb (security token), so a script on bandcamp.com can call it the same way.
- The order is newest first. A token looks like `1796405779:4222823930:a::`
  (time : item id : type), and the next page starts after the last token.
- Each item has about 45 fields (about 1.25 KB as JSON). The useful ones: `item_id`,
  `item_type`, `tralbum_id`, `item_title`, `band_name`, `band_id`, `item_art_id`,
  `item_url`, `purchased`, `also_collected_count`, `featured_track`, `hidden`, `is_private`,
  `gift_id`.
- Covers are `https://f4.bcbits.com/img/a<item_art_id>_<size>.jpg`: `_16` is 700 px
  (the collection uses it), `_2` is 350 px (artist pages).
- `tracklists` stream addresses carry a time and signature (`ts=…&t=…`) and expire, so
  they must never be cached.
- Fans can't reorder their collection on Bandcamp. **A custom order can only live in this
  extension: only you see it, in browsers where the extension has it.**

## API test results (2026-12-07, logged in as the user)

- `collection_items` honors `count`: 20 items in 0.6 s, 100 in 1.8 s, 500 in 6.4 s. Each
  answer: `items`, `last_token`, `more_available`, `redownload_urls` (499 of 500 items had
  one), `item_lookup`, `purchase_infos`, `collectors`, `tracklists`. Items carry `token` and
  `hidden`.
- `hidden_items` works the same way (100 in 1.8 s), items with `hidden: 1`. The page carries
  the first 20 hidden keys in `hidden_data.pending_sequence` and a `last_token`.
- So the first fetch uses **batches of 500**: the user's 1,041 + 3,597 items take about 10
  requests, a minute or so with the pause between them. Refreshes stay small batches.
- **Paging (corrected 2026-12-07):** continue from the **last item's `token`**, not
  `last_token`. For `collection_items`, `last_token` moves only 20 items on, so 500-item
  batches overlapped by 480 (14 requests gave 760 unique items). With the last item's token:
  3 requests for 1,042 visible items, 8 for 3,597 hidden, 1 for the wishlist, no repeats.
  (`hidden_items` and `wishlist_items` return the same token either way.)
- Firefox unloads the background page after about 30 s without messages, so a long fetch is
  driven from the page one batch per message (built for the discography table's owned and
  wishlist marks: `background/releases.js`, `library:page`).
- In the user's items, `is_purchasable: false` meant **free download** (both examples had a
  Free Download button), not "no longer for sale".

## Design

### The cache

- Saved in the extension's own storage (`browser.storage.local`), not the page's: Bandcamp's
  scripts can't read or clear it, and the hub can show it. One entry per fan cached:
  `collection:<fan_id>` → `{ fanId, username, fetchedAt, itemCount, items: [...] }`, newest
  first, with only the fields above. About 300 bytes an item, so roughly 1.5 MB for 5,000.
  Firefox doesn't hold `storage.local` to a small quota; add `unlimitedStorage` only if
  testing shows it's needed.
- Only collections you choose are cached ("Cache this collection" on the page, on by default
  for your own once logged in), not every fan page you visit.
- **First fetch:** page through `collection_items` from the start, waiting between requests
  as Code Sifter does (1 s), with progress shown on the page and in the hub. If `count` can be
  raised well above 20, that's a few requests; if not, about 255 requests, so about 4 minutes,
  once.
- **Refresh** each time the page opens: fetch from the top until reaching an item already
  cached (new purchases come first), so usually one request. Compare `item_count` with the
  cache. If they still differ (an item hidden, removed or refunded), do a full refetch in the
  background. Also a **Refresh now** and a **Clear cache** button.
- The fetch runs in the content script on bandcamp.com, so it uses your Bandcamp login like
  the page does (your hidden and private items appear only when logged in as you).

### Hidden items (decided 2026-12-07)

The cache includes **hidden items** too: on Bandcamp you can hide items from your collection
so other visitors don't see them. The user has 1,041 visible and 3,597 hidden.

- Only on **your own** collection, logged in: hidden items come from their own list
  (`hidden_data` on the page; more through `POST /api/fancollection/1/hidden_items`, the same
  way as `collection_items`, per `FanCollectionAPI.getItems` in `fan_2017-*.js`). Each item
  is saved with `hidden: true`.
- They stay hidden on Bandcamp: the toolkit never changes what other visitors see. The
  toolkit view is only in your browser anyway.
- In the toolkit view: a **Show hidden items** setting (on by default), a small "hidden"
  mark on each, and a quick filter (all, visible only, hidden only). They take part in the
  custom order, folders, search and bulk download like any other item.
- Refresh compares both counts (`item_count` of the collection and of hidden items).

### The cached view

- **Chosen in the hub (decided 2026-12-07).** The collection card in the hub gets a
  setting, **Collection view: Bandcamp's grid / Toolkit view (custom order)**. The hub is
  the only place to switch, and the change shows right away in open tabs, like the layout
  settings.
- With the toolkit view on, a cached collection's page hides Bandcamp's grid
  (`#collection-items`) and draws the toolkit's own from the cache, below Bandcamp's tabs.
  A short note above it names the view and links to the hub. With Bandcamp's grid chosen,
  the page is left as Bandcamp draws it, apart from the layout settings, and the cache still
  refreshes, so switching back is instant.
- A collection that isn't cached yet shows Bandcamp's grid with an offer to cache it.
- It uses the layout settings already built (grid or list, cover size, full width), and
  `loading="lazy"` covers. **Built 2026-12-07:** search, sort and filters run over the whole
  collection, but only the first 150 matches are drawn, and 150 more as you scroll near the
  end. Drawing all 4,639 at once was fine, but each re-sort then kept the browser busy for
  6 s, or 46 s with `content-visibility: auto` (measured), so that style isn't used.
  Also: `Intl.Collator`/`localeCompare` are very slow from a Firefox content script, so text
  sorts compare keys made once per item.
- **Built 2026-12-07, first version:** your own collection only (logged in); refresh fetches
  everything again (about 85 s for 4,639 items) when the page's collection or hidden counts
  differ from those at the last fetch, or on **Refresh now**; the hub shows the cache size
  and has **Clear cache**. Incremental refresh (only new purchases) can come later.
- Sort: custom order, date bought (Bandcamp's order), artist, title. A search box filters
  as you type, with no server request.
- Clicking an item opens its album page. **Listening from the toolkit view is a future
  feature (decided 2026-12-07): wanted, not in the first version.** Bandcamp's own play
  buttons work only in its grid; it will use the persistent player (`plan-player.md`).

### Custom order

- Saved apart from the cache, as a list of item keys (`a4222823930`, `t1490292508`):
  `order:<fan_id>`. Refetching or clearing the cache never loses it.
- An **Arrange** mode: drag items (desktop), plus a menu on each item with Move to top,
  Move to bottom, Move to position… (works on Android too, where dragging across 5,000 items
  would be impractical). Select several items and move them together.
- **New purchases go to the top of the custom order (decided 2026-12-07),** newest first,
  where you can move them like any other item. No setting for this. Items no longer in the
  collection drop out of the order.
- **Export / import** the order as a file, to back it up or move it to another browser.
  Works everywhere; in the first version.
- **Built 2026-12-07** (`collection-view/order.js`, Arrange mode in `collection-view.js`):
  - "Custom order" is the default sort; with nothing arranged yet it equals date bought.
  - Arrange: ⤒ # ⤓ on each item, selection checkboxes (clicking an item selects it while
    arranging), the same moves for the selection, dragging (left half of an item: before
    it, right half: after). The drag uses pointer events, not the browser's drag and drop,
    because Firefox ignores the mouse wheel and keys during a native drag; the wheel, Page
    Up/Down and the window's edges scroll, Esc cancels. Mouse and pen only; touch scrolls. Move to position counts in the whole order, whatever the filters.
  - File: `{ format: "ui-enhancements-for-bandcamp/collection", version: 1, fanId, exported,
    order }`. Import keeps items you own, skips the rest, and puts items missing from the file
    on top; it asks first if the file came from another account. Reset to date bought.
  - Other tabs follow a change to the order.

### Folders (optional)

Wanted (2026-12-07): folders to organize albums and tracks in the toolkit view. Optional:
off until turned on in the hub's collection card ("Use folders"); with it off, nothing about
folders shows.

- Folders exist only in the extension, like the custom order. Bandcamp doesn't see them.
- In the toolkit view: a folder bar above the grid (on phones, a drop-down) with **All**,
  each folder with its item count, and **Not in a folder**. Choosing one shows its items.
- Putting items in folders: **Move to folder…** in each item's menu, for one item or the
  selected items, and dragging onto a folder on desktop. New, rename and delete folder;
  deleting a folder never removes items from the collection, they go back to "Not in a
  folder".
- New purchases arrive in **Not in a folder** (and at the top of the order).
- Search and sort work inside the chosen folder.
- Saved with the custom order (`order:<fan_id>`), included in the export file, and in the
  future desktop-to-desktop sync.

Decided 2026-12-07:
- **One folder per item**, like files: an item is in one folder or in "Not in a folder".
- **One level:** no folders inside folders (could come later).
- **One shared order:** a folder shows its items in the collection's custom order;
  reordering inside a folder moves them in that order too.

Stored compactly: the folder list (id, name), and with each key in the custom order the
index of its folder. So folders add only a byte or two per item to the export file and the
sync budget.

**Built 2026-12-07** (stored more simply than above, for now): `folders:<fanId>` =
`{ list: [{ id: "f1", name }], of: { itemKey: folderId } }`, apart from the order; in the
export file as `folders` (imported files are cleaned: unknown folders and items you don't own
are dropped). "Use folders" in the hub's collection card, off by default. Folder bar: All,
each folder with its count, Not in a folder, + New folder, Rename / Delete folder for the one
shown; the chosen folder is remembered. While arranging: 📁 on each item and **Move to
folder…** for the selection open a small menu (folders, Not in a folder, + New folder…), and
items can be dragged onto a folder; the bar then sticks below Bandcamp's pinned tab bar
(`#grid-tabs-sticky.fixed`, 115 px), and edge scrolling starts below it. Items show their
folder's name as a mark (not inside that folder's own view).

### Wishlist cache

Also cache your **wishlist** (Bandcamp's `wishlist_items`, the same call as
`collection_items`), refreshed the same way. Used by the discography table's wishlist hearts
(`plan-discography-details.md`) to show every release's state at once, and kept up to date
when a heart is clicked.

### Albums and Tracks checkboxes

Wanted (2026-12-07): two checkboxes in the toolkit view's filter bar, **Albums** and
**Tracks**, to show either kind or both.
- Each cached item has Bandcamp's type (`item_type` `album` or `track`, `tralbum_type` `a` or
  `t`). In a sample of 520 of the user's items: 518 albums, 2 tracks.
- Both on by default. Unticking one hides that kind at once (no request); unticking the last
  ticked one isn't allowed, so the view is never empty because of these boxes.
- Works together with folders, Favorites, the hidden-items filter and search; the count reads
  e.g. "518 of 520". Remembered between visits.
- A one-track album counts as an album here, as Bandcamp has it. (The discography table's
  "Single" also counts one-track albums; the collection could do the same once track counts
  are cached, if wanted.)
- In bulk download mode, "select all" selects only what the boxes show.

### Favorites

Wanted (2026-12-07): mark albums and tracks as favorites in the toolkit view, to find them
easily.

- A **star** on each item (on hover on desktop, always on phones, and in the item's menu):
  click to mark or unmark. Works on one item or the selected items.
- **Finding them:** a **Favorites** entry in the folder bar, next to All (shown even with
  folders turned off), and a "Favorites" quick filter that combines with folders, search and
  the hidden-items filter. Search and sort work inside it; it shows items in the custom order.
- Independent of folders: an item can be in a folder and be a favorite.
- Only in the extension, like the custom order and Listened: Bandcamp doesn't see it. (Not
  the same as Bandcamp's own "favorite track", which picks one track inside an item.)
- Saved by release key (`a3214477333`, `t4197304101`) in the same store as Listened, so a
  favorite also shows as a star on artist pages (a column in the discography table, kept:
  decided 2026-12-07). Releases you don't own can be starred there too; the collection's
  Favorites entry shows the owned ones. Included
  in the export file and the future desktop-to-desktop sync: a bit per item, a few hundred
  bytes for thousands of items.
- **Built 2026-12-07:** the star sits in the cover's bottom-right corner (works outside
  Arrange too); ★ Favorite / ☆ Unfavorite in the arrange bar for the selection; a
  **★ Favorites** checkbox with the count in the filter row (instead of an entry in the
  folder bar, so it works with folders off and combines with any folder). Export writes
  `favorites: [keys]` for owned items; import sets your owned items' stars to the file's.
  Writes to the shared marks are queued, so quick clicks aren't lost (they were, checked).

### Bulk download (owned items)

Wanted (2026-12-07): download many of your purchases at once from the toolkit view.

**What Bandcamp gives.** Checked 2026-12-07 logged in as the user (cookie from the local,
git-ignored `.env`), reading pages only; nothing was downloaded:
- On **your own** collection, logged in (`current_fan.is_own_collection` true),
  `collection_data.redownload_urls` maps a sale item key to its download page:
  `item.sale_item_type + item.sale_item_id`, e.g. `p412856659`. The page carried 40; the
  rest come with each `collection_items` batch, so the cache keeps them. Logged out or on
  someone else's page it's empty, so bulk download is only offered on your own collection.
- The download page (`bandcamp.com/download?from=…&payment_id=…&sig=…`) has `data-blob`
  with `digital_items[0]`: `title`, `artist`, `type`, `track_count`, `ready`, and
  `downloads`: one entry per format with `size_mb` ("108.6MB"), `description`,
  `encoding_name` and `url`. Also `download_format`: the format you last chose on Bandcamp.
- Formats (`encoding_name`): `mp3-v0`, `mp3-320`, `flac`, `aac-hi`, `vorbis`, `alac`,
  `wav`, `aiff-lossless`. For the first album: 67 MB (Ogg Vorbis) to 786 MB (AIFF).
- Preparing the file (`download_2016-*.js`): replace `/download/` with `/statdownload/` in
  the format's `url` (on `popplers5.bandcamp.com`), add `&.rand=<time>&.vrs=1`, and GET it
  with the login cookie. Bandcamp holds the request while it prepares the file (the page
  waits up to 220 s). The answer is JSON: `{"result":"ok","download_url":…}` (tested: 1.1 s
  for an already prepared album), or `{"result":"err","errortype":…}` with `ExpirationError`,
  `DeletedError`, `EmptyError` and others, sometimes with a `retry_url` to try instead. The
  page runs at most 6 of these at once; the toolkit runs one.
- `download_url` is on `p4.bcbits.com` with its own `token` and `sig`, so the browser can
  download it without the login cookie.
- `HEAD` on a format link answers 405, so don't probe with it.
- **The user's collection is 1,041 visible items and 3,597 hidden ones**; hidden items are
  cached and downloadable too (see Hidden items).

**In the toolkit view:**
- A **Download** button in the view's toolbar turns on download mode. In download mode:
  - a **format** drop-down (remembered);
  - a **checkbox on each item** that can be downloaded, and **Select all / Select none /
    Select shown** (shown = what the current folder, search and filters show, so a whole
    folder can be downloaded at once);
  - **Download selected (N)** starts;
  - a **progress** area: overall "3 of 25", the current item's name and step (preparing,
    downloading 45 %, 120 of 260 MB), and a list of finished, failed and skipped items;
  - **Cancel** stops after cancelling the current file; finished files stay.
- **One at a time:** prepare item 1, download it, wait until the browser has finished
  saving it, then the next, with a pause between items (the same adjustable delay setting as
  the discography scan, default 1 s). Bandcamp preparing a large album can take a while: wait
  up to a few minutes, then count it as failed and go on.
- Files are saved with the `downloads` API (new permission), without a save dialog for each
  file, in the browser's download folder, in a `Bandcamp` subfolder (a setting), with the
  name Bandcamp gives.
- **Remembers what's been downloaded** (item and format, with the date) in the extension's
  storage, shows a small "downloaded" mark, and offers **Select not downloaded yet**.
- Leaving or closing the page stops the queue (the current file finishes in the browser);
  the next run can pick up with "Select not downloaded yet".
- Desktop first. Firefox for Android's support for the `downloads` API is partial: check it
  before offering download mode there.
- **Built 2026-12-07** (`collection-view/bulk-download.js`, `background/downloads.js`):
  - The cache (version 2) keeps each item's download page from `redownload_urls`: 4,637 of
    4,639 items had one, all 3,597 hidden items included.
  - The preparing answer is **not plain JSON**: `if ( window.Downloads ) {
    Downloads.statResult ( {…} ) };` (text/javascript); the JSON inside is parsed.
  - The page drives the queue (pageFetch, with the login), the background only calls
    `downloads.download/search/cancel` (short calls). Firefox names Bandcamp's links as a bare
    number, so the name is set: `Bandcamp/<artist> - <title>.zip` for albums, the format's
    extension for tracks (a track comes as the bare file: AAC gave an M4A). Artist and title
    from the collection, not the download page (which can name the label).
  - Live: two tracks (AAC, 4.7 and 7.5 MB) and an album (54 MB zip) in 6 and 13 s; cancel
    during preparing; marks and "Select not downloaded yet". Test files deleted.
  - Not done yet: a setting for the subfolder; a per-item timeout message beyond the 240 s
    preparing limit was not seen (all prepared in seconds).

### Syncing the order between devices

Decided 2026-12-07:

- **First version: file export and import** (above). Moves the order between any two
  browsers, including Firefox for Android and between Firefox and Chrome.
- **Future: automatic sync desktop to desktop** with `storage.sync`: Firefox ↔ Firefox over
  Firefox Sync (Add-ons sync on), Chrome ↔ Chrome over the Google account. Same code in both
  through `shared/platform.js`. Firefox ↔ Chrome, and anything with a phone, stay on file
  export.
- Not planned: syncing through a storage account (Google Drive, Dropbox, WebDAV).

Why phones are left out, checked 2026-12-07: Firefox for Android doesn't sync `storage.sync`
to the account (MDN; Mozilla bug 1625257, open), and Chrome on Android has no extensions.

For the future sync:
- Sync only the order, never the cache: each device builds its own cache.
- `storage.sync` allows 100 KB in all and 8 KB per value, so pack the order compactly (item
  ids in base 36 or binary) and split it into 8 KB pieces. Room for well over 10,000 items.
- Conflicts: newest change wins, with a timestamp per save. New purchases need no syncing:
  each device puts the ones it hasn't placed yet at the top.
- Firefox syncs extension data every 10 minutes or on Sync Now, so changes aren't instant.

## Steps

1. ~~Test the API.~~ Done 2026-12-07, logged in as the user (see "API test results").
2. Cache: fetch, store, refresh, progress, hub controls (size, last refreshed, refresh,
   clear). Tests with a fake API, like the fake redeem page.
3. Cached view on the collection page: grid or list, sort, search; the hub setting that
   chooses between it and Bandcamp's grid.
4. Custom order: Arrange mode, moves, new purchases added at the top, export and import.
4b. Folders (optional): folder bar, Move to folder, new/rename/delete, in the export file.
4b2. Favorites: star, Favorites entry and filter, in the export file.
4c. Bulk download: download mode, the queue, progress, cancel, the downloaded marks
    (Bandcamp's side verified 2026-12-07).
5. Later: desktop-to-desktop sync of the order (see above), listening from the toolkit view (player bar), the same
   for the wishlist.

## Risks

- `collection_items` isn't a public API: Bandcamp can change it. If it does, the cached view
  turns itself off and Bandcamp's grid comes back, with a message in the hub.
- Fetching 5,000 items is many requests at once; keep them slow and one at a time, and fetch
  in full only when needed.

## Open questions

None for now.
