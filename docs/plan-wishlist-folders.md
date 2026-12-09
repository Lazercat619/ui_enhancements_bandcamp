# Plan: wishlist folders (the toolkit view on the wishlist tab)

Started 2026-12-09. Status: built and live-checked 2026-12-09 (see `features.md`).

## Goal

On your own profile page, with the custom user profile layout on, organize wishlist items into
folders the way the collection tab does.

## Decided (2026-12-09, the user)

- **The toolkit view on the wishlist tab**, as on the collection tab, rather than a folder bar
  on Bandcamp's own wishlist grid.
- **Separate folders**: the wishlist has its own folder list; the collection's folders don't
  appear there.
- **Bought items**: nothing carries over; an item leaves the wishlist and its wishlist folder,
  and starts in no folder in the collection.

## How it works

- `collection-view.js` is made twice (`createView("collection")`, `createView("wishlist")`); the
  wishlist one starts only on your own profile, in `#wishlist-grid`.
- Its own storage: cache `wishlistview:<fanId>` (not `collection:…`, which album-page.js takes
  for your collection), order `wishorder:<fanId>`, folders `wishfolders:<fanId>`, filters
  `wishlistViewState`. The hub's "Your collection and wishlist" cache row clears both caches.
- Read from Bandcamp's `wishlist_items` API, 500 at a time, like the collection. Each item's
  date added (the "Recently added" sort) and price (`price`, `is_set_price`, `currency`,
  `is_purchasable`, `is_preorder`) come with it; a price read with the genres (Refresh now)
  replaces it.
- Shown: search, Albums / Tracks, Name your price, sorts (Custom order, Recently added, Release
  date, plays, Title, Artist), genres, favorites, folders, Arrange (custom order, Move to
  folder, export / import). Not shown: hidden items (the wishlist has none), Bulk download,
  Queue albums.
- Each item: its price under the artist, the favorite ☆ in the bottom-right corner, and a ♥ in
  the bottom-left to remove it from your wishlist (shared/wishlist.js, as elsewhere).
- A cover click plays its featured track, with the wishlist shown as the list (as Bandcamp's
  wishlist covers and other fans' collections do).
- `data-bct-wview-ready` on `<html>` (a cache exists) hides Bandcamp's wishlist grid;
  `wishlist-prices.js` stops pricing Bandcamp's hidden items then.
- The wishlist is read again on every visit (the cache shows meanwhile): coming back with the
  browser's Back button can show Bandcamp's page as it was stored, with the old count, so the
  count can't tell that items were added (2026-12-09, the user). Also when the browser restores
  the page as it was left (pageshow, persisted), when the stored library's wishlist changes (a
  heart in the new releases tab, on an artist's page or in another tab), or when the tab's count
  differs from the cache as the tab is opened.

## Open questions

None for now.
