# Plan: "new releases" tab on your profile page

Wanted (2026-12-07): on your own fan page (`bandcamp.com/<you>`, logged in), a new tab after
Bandcamp's own (collection, wishlist, followers, following, playlists) reading
**new releases 15**, showing the albums and tracks recently released by artists you follow,
newest first, with **Albums** and **Tracks** checkboxes.

## Where the data comes from (checked logged in, 2026-12-07)

- Bandcamp already makes this list: the feed page (`bandcamp.com/<you>/feed`) has a sidebar
  "New Releases from artists you follow" (`#new-releases-vm`). The page carries **40**
  releases as `li.new-release` elements, each with `data-item-json`:
  `tralbum_type` (`a`/`t`), `item_title`, `band_name`, `band_url`, `item_url`, `item_art`
  (cover URLs), `publish_date` ("05 Dec 2026 22:16:19 GMT"), `price`, `is_set_price`,
  `currency`, `is_preorder`, `is_purchasable`, `num_streamable_tracks`, `featured_track`,
  `band_id`, `tralbum_id`, `is_following`. The sidebar only shows 4 of them; the rest are in
  the page.
- The user's 40 covered 21 Nov to 5 Dec 2026 (about two weeks), all albums in that sample.
- The feed's `nr` stories ("new release from an artist you follow") are the same kind and
  can add to it as you scroll the feed.
- One request: the extension loads the feed page (same site, logged in) and reads the 40.
  No request per artist (you follow 1,871).

## Keeping more than 40

The extension keeps every new release it has seen (from the feed page and `nr` stories) in
its own storage for 60 days (a setting), so the tab grows past Bandcamp's 40 the more often
it's refreshed. Small: a few hundred bytes per release.

Refreshing: when the tab is opened, if the last refresh is over an hour old (and a
**Refresh** button). The tab's count comes from the stored list, so it shows without a
request; on the first visit it's "new releases …" until the first load.

## The tab

- Added only on your own profile page when logged in (`current_fan.is_own_collection`), in
  Bandcamp's tab row, styled like its neighbours: **new releases** plus the count of what the
  checkboxes show. Clicking it hides Bandcamp's grid and shows the toolkit's; clicking
  another tab brings Bandcamp's back. The address gets `#new-releases` so reloading opens it.
- Grid in the same style as the collection: cover, title, artist, release date
  ("5 Dec 2026"), and the price label from `plan-feed-filters.md` ("Name your price", "$1 or
  more", "· Preorder").
- (Removed 2026-12-08: the feed's new-release stories are albums only; Bandcamp announces
  standalone tracks by email, so a Tracks filter had nothing to show.)
- **☑ Albums ☑ Tracks** checkboxes, as in the collection view (`plan-collection-cache.md`):
  both on by default, the last one can't be unticked, remembered.
- **Sorted by release date, newest first** (`publish_date`; equal dates keep Bandcamp's
  order). A preorder shows Bandcamp's publish date, not its future release day.
- Marks: **Owned** (collection cache) and the wishlist heart (`plan-discography-details.md`,
  adds/removes on Bandcamp), once those exist.
- Clicking a release opens its page; listening from here uses the player
  (`plan-player.md`) once built.
- **☐ Name your price only** checkbox (wanted 2026-12-07), next to Albums and Tracks: shows
  only releases with a minimum price of 0 that aren't fixed price (`price` 0, `is_set_price`
  false). Free downloads look the same in this data, so they're included; once the release
  details cache knows one is free, it's labelled **Free**. "$1 or more" releases are left out.
  Off by default, remembered, works together with the other checkboxes.

Also decided (2026-12-07):
- **Dismiss** (×) on each release: removes it from the tab and, through Bandcamp's
  `POST /fan_dismiss_tralbum` (`for_fan_id`, `tralbum_id`, `tralbum_type`, with the page's
  crumb), from the feed's sidebar too. Changes your account, so it's tested with one release
  before building, with your go-ahead. Dismissed releases stay out of the stored list.
- **New since your last visit:** releases added since you last opened the tab get a small
  **New** mark, and the tab's count shows how many are new ("new releases 15 · 3 new").
- **Filter by artist:** a box that narrows the list to artists whose name matches as you
  type, plus clicking an artist's name in a release to show only theirs.

## Built (2026-12-07)

`src/features/new-releases/` (`new-releases-data.js` pure and unit-tested, `new-releases.js`,
`.css`); hub card **New releases tab** with "Keep releases for" 14–180 days (60).
- Stored as `newReleases:<fanId>` = `{ fetched, opened, items: { key: { k, type, t, a, u, bu,
  art, pub, price, seen } } }`. `seen` = first time the extension saw it; **New** = seen after
  the previous opening of the tab.
- Only on your own profile (`identities.fan.username` matches the address, and
  `fan_data.is_own_page`); the tab is added after Bandcamp's last tab and handles its own
  clicks; Bandcamp's tab that was active is re-marked when you click it again (Bandcamp
  ignores a click on the tab it thinks is active). `#new-releases` in the address reopens it.
- Visiting your feed page stores its 40 releases without a request.
- Owned marks from the collection cache (and the library list), wishlist marks from the
  library list (filled by the discography table). Hearts that change the wishlist: not yet.
- Live, logged in: 40 releases (21 Nov to 5 Dec), sorted newest first, 7 name your price,
  artist click, Albums/Tracks, switching to Bandcamp's tabs and back, reload with the hash,
  New marks after a refresh (2 of 40), turning it off.
- **Looking further back** (wanted 2026-12-07): reaching the bottom of the list, or **Look
  further back**, walks the feed's older stories with Bandcamp's own load-more request
  (`POST /fan_dash_feed_updates`, `fan_id`, `older_than` in seconds; 20 stories each) and keeps
  the `nr` ones (`story_date` instead of `publish_date`). Starts from the oldest release
  listed, up to 10 requests a second apart per look (or 6 releases found), and stops at the
  "Keep releases for" limit or the start of the feed; `store.back` remembers where it got to.
  About 1 story in 16 is a new release, and the feed answered as far back as asked (5 Nov from
  7 Dec). Loading the list and looking back take turns (they both change the stored list).
  Live: scrolling to the bottom 40 → 51 releases, the button → 59, kept after a reload.
- Clicking a release (cover or title) opens its page in a new tab; clicking an artist opens
  `<band_url>/music` in a new tab (changed 2026-12-07; before, it filtered the list by that
  artist, which the filter box still does).
- **Wishlist heart** (wanted 2026-12-07) on each cover's bottom-right corner: ♡ adds the release
  to your Bandcamp wishlist, ♥ removes it; the heart changes at once and changes back if
  Bandcamp refuses. Not on releases you own. Your whole wishlist is read when the tab opens
  (`wishlist_items`, 500 per request, through the background's `library:page`), so hearts are
  right even past the 20 the profile page carries. The request is shared with the discography
  table (`src/shared/wishlist.js`): your profile page has the crumbs for both adding and
  removing; a missing band ID (releases stored before `bid` was kept) is read from the release
  page by the background (`release:bandId`): a page on bandcamp.com may not read an artist's
  subdomain (CORS, found by the user's first click, 2026-12-07). Live: 40 hearts drawn, in place; not clicked by me (changes your wishlist).
- After a heart click Bandcamp accepts, the page's **wishlist** tab follows without a reload:
  its count goes up or down by one, and the release is added at the top of Bandcamp's wishlist
  grid (`#wishlist-items ol.collection-grid`, drawn with Bandcamp's classes) or taken out.
  Bandcamp's play button and search don't know an added item until a reload. Live (drawn
  without a request): added on top, kept when Bandcamp drew its own 15 on opening the tab,
  removed again.
- **New** (changed 2026-12-07): first seen since the previous opening of the tab *and*
  published no earlier than the newest release known then (`NewReleasesData.newKeys`), so
  older releases found by looking further back are never marked. The very first list counts
  as already known (`seen` 0). Live: 2 newest releases removed and refreshed → 2 New
  (5 Dec); 19 older ones found by looking back → still 2 New.
- **Bandcamp's list of 40 lags** (found by the user, 2026-12-07): on 8 Dec its newest was from
  5 Dec, while the feed's own `nr` stories had releases from 6–8 Dec (the user's example,
  vanhouse "パラダイスの香水店", published 7 Dec, was a story about 60 down). So each refresh
  also reads the feed's newest stories (`fan_dash_feed_updates` from now) back to the newest
  release known before, or the list's newest on a first load; at most 20 requests, 1 s apart.
  First load: about 35 s for two days of feed; later refreshes (at most hourly) cover only
  what's new since. Live: the example listed 6th, 46 releases.
- **When it refreshes** (changed 2026-12-08): as soon as your profile page loads (if the last
  refresh is over 10 minutes old), so the list is ready before you click the tab; and on each
  click of the tab (if over a minute old); **Refresh** always. 0.5 s between feed requests.
  Live: a first load in the background took 35 s (two days of feed to catch up), and the tab
  was ready 0.3 s after clicking; a later click refreshed in 0.6 s.
- **Duration** (wanted 2026-12-08) under the date: "48 min · 12 tracks" for albums, "3:45" for
  a track or one-track album. From the release details the extension keeps 30 days
  (`release:get`, Bandcamp's mobile details request, about 10 KB; shared with the
  discography table and the feed layout), asked for as each release comes within 300 px of
  the screen, one at a time, 0.5 s after each network request; a missing band ID is read
  first (`release:bandId`). The details also mark free downloads **Free**. Live: 16
  durations after 10 s, 28 after scrolling halfway; after a reload the ones seen come from
  storage at once.
- **Dismiss tested** (2026-12-08, with the user's go-ahead), on the oldest of the 40 sidebar
  releases (DJ Duch, "Y2K EP", 6 Nov). `POST /fan_dismiss_tralbum` with `for_fan_id`,
  `tralbum_id`, `tralbum_type` and `crumb`, from bandcamp.com (Origin and Referer of the feed):
  - The feed page has no crumb for it; without one Bandcamp rejects the request ("requires
    nucrumb").
  - With any placeholder crumb it answers 403 `invalid_crumb` with a fresh crumb; retrying with
    that one: `{ok: true}` (Bandcamp's own `Crumb.ajax` does the same).
  - The release was gone from the sidebar after a reload; the sidebar still had 40 (the next
    one moves up).
- **Dismiss built** (2026-12-08): a × on each cover's top-right corner (shown on hover, always
  on touch screens). It sends the request above from your profile page (`Platform.pageFetch`),
  then removes the release from the list; dismissed keys are kept in `store.dismissed` (for
  the "Keep releases for" days, at least 60) and `merge` never adds them again, even if the
  feed shows them. If Bandcamp refuses, the release stays and a message says why. Live: 44 ×
  buttons, hidden until hover, top-right of each cover; not clicked by me (changes your
  account). Unit test: dismissed releases aren't added again. A real dismiss checked by the
  user (works, 2026-12-08).
- **Dismiss all** (wanted 2026-12-08) next to Refresh: dismisses every release the list shows
  (so the checkboxes and the artist filter choose which), asking first with the count; one at
  a time, 0.5 s apart; the button shows "Stop (3 of 44 dismissed)" and stops it; it stops at
  the first refusal, with the message. Live: the question appears, No changes nothing.

## Steps

1. Read the 40 from the feed page in the extension; store and merge; refresh rules.
2. The tab and the grid, checkboxes (Albums, Tracks, Name your price only), sorting, New
   marks, artist filter; hub card **New releases tab** (on/off, how
   many days to keep).
3. Dismiss, after the one-release test.
4. Owned marks and hearts, with the collection cache and the discography table.

## Open questions

None for now.
