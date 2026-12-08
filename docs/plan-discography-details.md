# Plan: release details on artist discography pages

Started 2026-12-07. Status: planning, nothing built yet.

## Goal

On an artist's music page (`<artist>.bandcamp.com/music`), show for each release:

- whether it's a single or an album. **A single is a standalone track (like
  `strawberrystation.bandcamp.com/track/future-funk-2021`) or an album with only one track**
  (decided 2026-12-07). Anything else is an album.
- number of tracks and total duration
- price: fixed price, "name your price" (with or without a minimum), or free
- whether it's already in your collection
- whether you've listened to it: a checkbox you tick yourself
- and play it from the page, without opening it

Details are kept in the browser so a page you've seen before shows them at once.

## What the pages carry

Read on 2026-12-07 from `strawberrystation.bandcamp.com`, logged out.

**The music page itself** (no extra requests):
- Each grid item has `data-item-id="album-3214477333"` or `track-…` and `data-band-id`, so
  **album or track is known at once**.
- `#music-grid`'s `data-client-items` lists the items Bandcamp draws after loading, with
  `type`, `id`, `title`, `page_url`, `art_id`, and `artist` when it differs from the band.

**Each release's own page** (one request each, about 310 KB of HTML):
- `data-tralbum` (JSON) has `item_type`, `trackinfo` (one entry per track, with `duration`
  in seconds), `current.minimum_price`, `current.set_price`, `current.is_set_price`,
  `current.download_pref`, `freeDownloadPage`, `is_purchased`, `is_preorder`,
  `album_release_date`, `defaultPrice`.
- `<script type="application/ld+json">` has `numTracks` and an `Offer` with `priceCurrency`
  (for example `GBP`) and `price`.
- `trackinfo` also carries stream addresses that expire: never cache them.

**Reading the price.** `data-tralbum` names the download setting itself: `FREE: 1`, `PAID: 2`,
and `current.download_pref` is one of them. Checked against three releases:

| Release | Data | Page shows | Show as |
| --- | --- | --- | --- |
| madamephoton / Submarine Dragon (2026-12-07) | `download_pref` 1 (FREE), `minimum_price` 0, `freeDownloadPage` set | "Free Download" button | Free |
| strawberrystation / Future Funk 2021 (track) | `download_pref` 2 (PAID), `minimum_price` 0, `freeDownloadPage` set | "name your price" | Name your price |
| strawberrystation / Future Funk 2024 | `download_pref` 2, `minimum_price` 0.5, `is_set_price` null | "£0.50 or more" | £0.50 or more |
| (user's preorder, 2026-12-07) | `download_pref` 2, `minimum_price` 5, `is_preorder` true | "€5 or more", preorder | €5 or more · Preorder |
| (two of the user's items, 2026-12-07) | `download_pref` 1, `minimum_price` 3 or 5 | "Free Download" | Free (`minimum_price` is ignored when FREE) |
| sandboaxtrials2electricboogaloo "2nd one" (checked 2026-12-08; the user: almost no one uses fixed prices) | `download_pref` 2, `is_set_price` 1, `minimum_price` 9, USD; the details request: `price` 9, `is_set_price` true | fixed price, the page shows "$9" | $9 |
| citiesaviv "Immortal Flame" (checked 2026-12-08; the user: Bandcamp stopped offering not-for-sale releases in 2013, so only old releases have it) | `download_pref` null, a stale `minimum_price` 100; the details request: `is_purchasable` false | no buy button, tracks stream only | Not for sale |
| vaporscaperecords "WAVRIDERZ" (checked 2026-12-08): discount codes, entered at checkout | `has_discounts` true (album and band, page only; not in the details request), the price unchanged: `minimum_price` 5, not fixed | "$5 USD or more", a code field in the buy dialog | $5 or more (a code lowers the price only at checkout, so the label stays) |

So `freeDownloadPage` alone doesn't mean free: a name-your-price release with no minimum has
one too. Use `download_pref`. The currency is the Offer's `priceCurrency` in the page's
ld+json (`USD`, `GBP`). Submarine Dragon also checks the durations: 18 tracks, 4,659 s in
`trackinfo` (1 h 18 min).

**In your collection:** two sources.
- The collection cache (`plan-collection-cache.md`) holds every item you own. A release is
  owned if its id is in it. This needs no request, and works for every item on the page.
- `is_purchased` on the release's page, logged in: **confirmed `true` for an owned album**
  (2026-12-07). Only as a fallback when there's no cache.

## Design

### A release details cache

- In the extension's storage, keyed by release (`a3214477333`, `t4197304101`), one small
  record each (about 200 bytes): type, track count, total duration, price fields and
  currency, release date, preorder, `fetchedAt`.
- **Filled for free when you visit a release page:** a content script on album and track
  pages reads `data-tralbum` and saves the details. No extra request.
- **Filled on the music page by a Scan button** (decided 2026-12-07), never on its own.
  - A **Scan releases** button above the grid fetches each release that isn't cached, or
    whose price is due for a refresh (see below), from the same artist site (same origin, so
    with your login), reads it and saves the record. Releases already cached are skipped, so
    a second scan of the same artist is quick. Order: top of the grid down.
  - **Progress:** a bar with "12 of 64 · Future Funk 2024", and each release's details line
    filling in as it's done. A **Stop** button. Errors (a page that fails or can't be read)
    are counted and listed at the end; the rest carry on.
  - **Delay between requests: adjustable** in the hub's Discography details card. Default
    1 s; from 0.5 s to 10 s. One request at a time, whatever the delay.
  - Stopping, or leaving the page, loses nothing: what's been scanned is saved, and the next
    scan starts with what's left.
  - A **Rescan all** choice (next to Scan) fetches everything again, ignoring the cache.
- **How long it's kept:** type, tracks and duration don't change after release, so keep them.
  Prices can, but since 2026-12-08 records are kept until the cache is cleared in the hub
  (Cached data → Release details) or **Rescan all** fetches them again: no age limit (it was 30
  days).

### Listened

- A checkbox on each release, saved in the extension's storage by release key. Only the
  toolkit has it; Bandcamp doesn't know.
- The same store is shown in the toolkit's collection view too, so a release ticked on the
  artist page is ticked in your collection.
- Included in the export file with the custom order, and in the future desktop-to-desktop
  sync. A few thousand keys fit in the same budget.

### Listening

Wanted (2026-12-07): play an album or track from the music page. Covered by the persistent
player (`plan-player.md`): a play button on each cover, and playback that carries on while
you browse other Bandcamp pages. Desktop only. Listened is ticked for you on a release you own
that the extension's player has played (any page; a play is 30 s of a track), shown that way
without being saved; unticking it then saves `l: false`, so it stays unticked (2026-12-08).

### On the page

- Under each title, a line such as: **Album · 12 tracks · 48 min · £7 · ✓ Owned** and the
  Listened checkbox. In list view the same details line up in columns.
- While a release's details load, the line shows what's known and fills in. A standalone
  track shows **Single** at once (the music page says it's a track). An album shows its label
  only once its track count is known, since a one-track album is also a single.
- In the hub, a **Discography details** card: on/off, which details to show, and the delay
  between requests when scanning.
- Possibly later: filter or dim releases you own or have listened to, and sort by duration
  or price.

### Table layout

Wanted (2026-12-07): a table layout for the music page, to get around very large
discographies easily, and a way to switch between it and Bandcamp's own layout.

- **The switch (confirmed 2026-12-07, as read from the user's "1."):** a small
  **Bandcamp layout / Table** control above the grid on each artist page, remembered for all
  artists, with the same setting in the hub.
- **The views (decided 2026-12-07): Bandcamp's layout or Table, nothing else.** The Grid
  and List views built for the discography page (`src/features/discography-layout/`, cover
  size, full width) are removed when the table is built, along with their hub card. The
  collection page keeps its Grid and List.

The table:
- **Drawn by the toolkit**, not a restyled grid: Bandcamp's `#music-grid` is hidden and a
  `<table>` is put in its place. Switching back shows Bandcamp's grid untouched.
- **Rows from the page:** Bandcamp draws 16 releases in the page's HTML and the rest from
  `data-client-items` (47 more on strawberrystation, 63 in all, checked 2026-12-07). The
  table reads both, once Bandcamp has drawn them. No requests.
- **Columns:** play button, cover (small), title, artist (when not the band's own),
  type (Single / Album), tracks, duration, price, release date, owned, listened (checkbox),
  physical formats (icons, see Physical formats), wishlist (heart, see Wishlist heart), favorite (star; decided 2026-12-07). The star can be clicked on the artist page too, for
  any release, owned or not; it's the same store as the collection view's favorites
  (`plan-collection-cache.md`), whose Favorites entry lists the owned ones. The table can
  sort by it (favorites first) and has a "favorites" quick filter.
  Type is known from the page; tracks, duration, price and release date come from the
  details cache, so they show "–" until scanned, with the Scan button above the table.
  Which columns show is set in the hub.
- **Sorting (asked for 2026-12-07: type, release date, price, total duration, in
  collection; title and track count too).** Click a column heading to sort by it, again to
  reverse; the artist's own order is the default, and the choice is remembered.
  - Type: singles first, then albums (reversed: albums first).
  - Release date: newest first.
  - Price, lowest first: free, then name your price with no minimum, then by amount (a
    minimum price counts as its amount, "£0.50 or more" sorts as £0.50), then not for sale.
    One artist sells in one currency, so amounts compare directly.
  - Total duration: shortest first.
  - In collection: owned first.
  - Ties keep the artist's order. Releases not scanned yet (shown "–") always go last,
    whichever way the column is sorted, and the Scan button says how many are missing.
- **Getting around:** A filter box (title, as you type) and quick filters: singles or
  albums, owned or not, listened or not, free or name your price. A count ("23 of 63").
  The heading row stays at the top while scrolling.
- **Large discographies:** plain rows with `content-visibility: auto` and lazy covers
  handle thousands; no extra libraries. Sorting and filtering happen in the page, at once.
- Clicking a title opens the release; the play button uses the persistent player
  (`plan-player.md`).
- On phones the table shows fewer columns (cover, title, type, listened) and scrolls
  sideways for the rest.

### A lighter source for the scan (evaluated 2026-12-07: used)

Found 2026-12-07 (`plan-feed-filters.md`, story layout): Bandcamp's mobile app request
`/api/mobile/24/tralbum_details` returns tracks with durations, price, `is_set_price`,
`free_download`, `release_date`, `package_details_lite` and `tags` in about 10 KB, against
310 KB for a release page. Before building the scan, compare it with the release page for
a few releases (free, name your price, preorder, physical formats, sold out, owned); if it
has everything, the scan uses it and falls back to the page.

Result (six releases: free, name your price track, minimum price and owned, preorder with
vinyl, CD/vinyl/box set, sold-out 7"): type, track count, minimum price, `is_set_price`, free
download, preorder, release date and currency agree with the page; durations are *better*
for preorders (the page only times released tracks). It lists physical editions by title
only (`package_details_lite`), without kind or stock, and doesn't say owned or wishlisted.
So the scan uses it for everything, reads the release page only for releases that have
physical editions, and takes owned and wishlisted from the library (your collection and
wishlist, about 12 requests for the user's 4,650 items).

### Physical formats

Wanted (2026-12-07): next to each release in the table, icons showing whether it's sold on
tape, vinyl, CD or another physical format.

Where it comes from (checked 2026-12-07 on two new releases): the release page's
`data-tralbum` has `packages`, one entry per physical item, e.g.
- `type_name` "2 x Vinyl LP", `type_id` 15, `price` 29, `currency` EUR,
  `quantity_available` 53, `release_date` 11 Dec 2026 (ships then);
- "Compact Disc (CD)" (`type_id` 1), "Vinyl LP" (2), "Vinyl Box Set" (17), each with its own
  price; `quantity_available` null means no stock limit shown.
- Digital-only releases have no `packages` (seen on all four earlier test pages).

The scan already loads each release page, so this adds **no requests**: the formats are
saved in the release details cache with the rest. Before a release is scanned its cell shows
"–", like the other scanned columns.

On the page:
- A **Physical** column with one small icon per kind, drawn by the extension (no Bandcamp
  artwork): **cassette**, **vinyl record**, **CD**, and a **box** for anything else
  (box sets of other things, USB, minidisc…). Grouped by name: "Vinyl", "LP", 7"/10"/12" →
  vinyl; "CD", "Compact Disc" → CD; "Cassette" → cassette; the rest → box. Several of a
  kind (LP and box set) show one icon.
- **Sold out:** `quantity_available` **0** (checked 2026-12-07 on a sold-out 7" vinyl from
  45trio: `quantity_available` 0, `sold_out` null, the page says "Sold Out"; the package is
  still listed). The icon is greyed out and crossed; if a kind has both sold-out and
  available items, it shows as available. `null` means no limit shown, so available.
- **Left out:** packages with `is_live_ticket` true (tickets to a live stream, not a
  physical item) and those marked `private`.
- Prices in the package's own currency with `Intl.NumberFormat` (that example is ¥2,200).
- Hovering (or focusing) an icon lists the items: "2 x Vinyl LP · €29 · 53 left · ships
  11 Dec 2026".
- Sort by it (has physical first) and quick filters **Physical available**, then by kind
  (Cassette, Vinyl, CD).

### Wishlist heart

Wanted (2026-12-07): in the table, an outlined heart ♡ for releases not on your wishlist and
a filled heart ♥ for those on it; clicking toggles it, adding to or removing from your
Bandcamp wishlist. Unlike Listened and favorites, this changes your Bandcamp account.

What Bandcamp does (`tralbum-*.js`, `fan_2017-*.js`; pages read logged in, 2026-12-07):
- Add: `POST /collect_item_cb` with `fan_id`, `item_id`, `item_type`, `band_id` (and
  `ref_token` if the page has one). Remove: `POST /uncollect_item_cb`, same fields. Sent to
  the artist's own site (same origin as the music page) with the login cookie, through
  Bandcamp's `Crumb.ajax`, which adds a security token ("crumb") per address.
- The page's crumbs are in `#js-crumbs-data` (`data-crumbs`). The **music page** has one for
  `collect_item_cb` but **not** for `uncollect_item_cb`; album pages have both.
- **Tested 2026-12-07 with a real add and remove** (the user agreed; their wishlist was left
  as it was), on "When The Bell Tolls" from the strawberrystation music page:
  - **Requests must come from the page.** Without an `Origin` or `Referer` header Bandcamp
    refuses ("expected either an origin or a referrer"). So the extension sends them from the
    page's own context (a page-context script using the page's `fetch`), where the browser
    adds both, with the login cookie.
  - **Add with the music page's crumb:** `{"ok": true}`, and the release showed as wishlisted.
  - **Remove with no crumb:** refused ("old or no crumb specified"), and *without* a fresh
    crumb to retry with, unlike Bandcamp's `invalid_crumb` answers.
  - **Remove with the release page's crumb:** `{"ok": true}`, and it was off the wishlist.
  - So: adding uses the music page's crumb; removing first reads the release's page
    (one request) for a fresh `uncollect_item_cb` crumb. If any answer is `invalid_crumb`
    with a new crumb, retry with it (at most twice), as `Crumb.ajax` does; if a crumb is
    refused as old, fetch the release page for fresh ones and try once more.
- **Label pages (2026-12-08):** on batovrecords.bandcamp.com/music, adding a release hosted on
  another artist's site (jirijiri.bandcamp.com) through the label's own address answered
  `{"ok": true}` but the release wasn't added (Bandcamp's `wishlist_items` didn't have it).
  Sending it to the release's own site from the label page: refused ("request must use the
  base domain"); it also needs `X-Requested-With` (without it the answer is just "oops", 400),
  so a plain form can't do it. `bandcamp.com/collect_item_cb` accepts the label's origin
  but has no CORS for a page, and from the extension's background (Origin `moz-extension://…`)
  it refuses: "custom domain host does not match any existing bands". So for a release on
  another address the page loads the release's embedded player (`bandcamp.com/EmbeddedPlayer/…`,
  made to be framed) in a hidden frame, and the background runs the request in that frame's
  page context (`scripting.executeScript`, `world: "MAIN"`), same-origin with bandcamp.com, the
  crumb learned from an `invalid_crumb` answer to a placeholder shaped like a crumb
  (`|collect_item_cb|0|placeholder`; a bare `x` is refused as "old or no crumb") (`wishlistSet` in
  `background/releases.js`). Every
  heart click is then checked by reading the wishlist back (`wishlist_items`, newest 500); a
  "Wishlist:" line in the console says what was found.
- Form fields, as sent: `fan_id`, `item_id`, `item_type` (`album` or `track`), `band_id`,
  `crumb`, form-encoded.
- Your id: `fan_id` from the page's identities. A release's ids: `data-item-id`
  (`album-3214477333`) and `data-band-id` on the music page.
- Wishlist state per release: album pages have `tralbum-collect-info` with **`is_collected`**
  (on your wishlist) and `is_purchased`, plus `collect_item_id`, `collect_item_type`,
  `collect_band_id` (seen logged in).

Design:
- **State for every row at once:** from a wishlist cache, fetched like the collection cache
  (`plan-collection-cache.md`; Bandcamp's `wishlist_items`, the same call as
  `collection_items`), so no request per release. Until it exists: from `is_collected` saved by the scan (the release details cache).
- **Clicking:** the heart changes at once, the request goes out; if Bandcamp answers with an
  error, the heart goes back and a short message says why. The wishlist cache is updated
  too, so the collection's wishlist view and other artist pages agree.
- **Owned releases:** no heart (Bandcamp doesn't wishlist what you own); the Owned column
  already says it.
- **Logged out:** no hearts.
- The table can sort by it (wishlisted first) and has a "wishlisted" quick filter.
- Only on the toolkit's table, not in Bandcamp's layout.

## Steps

1. Release page content script that saves details (passive cache), with tests on saved
   copies of an album page and a track page.
2. Music page: details line for cached releases, the Listened checkbox, hub card.
3. Table layout: remove the discography Grid and List views; the switch, the table from the page's releases, sorting, filters, columns
   from the details cache.
3b. Listening: see `plan-player.md` (needs no scan, so it can come early).
4. The Scan button: fetching uncached and stale releases, progress bar, Stop, Rescan all,
   the adjustable delay.
5. Owned: from the collection cache once it exists (`plan-collection-cache.md`); until then
   from `is_purchased` when logged in.
6. Check the price rules against the cases not seen yet: done 2026-12-08 (fixed price, not for sale, discount codes; Bandcamp has no sale prices, per the user) and fix
   the table above. Preorder and free were checked 2026-12-07.

## Risks

- Release pages are large (about 310 KB). Scanning only when asked, once per release, and
  keeping the result keeps this small after the first scan. Bandcamp's mobile API might give the same
  details in much less, but it's undocumented; test it before considering it.
- `data-tralbum` isn't a public format and can change. If it can't be read, show only what
  the music page itself says (album or track), and say so in the hub.
- Artists on their own domains aren't covered yet, as with the layouts.

## Open questions

None for now.
