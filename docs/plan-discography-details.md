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
| not seen yet (none in 6 albums checked) | `download_pref` 2, `is_set_price` true | fixed price | £9 |
| not seen yet | no digital price (merch only, streaming only) | no buy button | Not for sale |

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
  Prices can: a scan refetches a record older than 30 days. Preorders: refetch
  after the release date.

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
you browse other Bandcamp pages. Desktop only. Listened stays a checkbox you tick yourself;
playing doesn't tick it.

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
  favorite (star; decided 2026-12-07). The star can be clicked on the artist page too, for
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
6. Check the price rules against the cases not seen yet (fixed price, not for sale) and fix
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
