# Plan: filters for the music feed

Started 2026-12-07. Status: filters and price labels built 2026-12-08 (see Built); hide what I own waits.

## Goal

On your feed (`bandcamp.com/<you>/feed`), which mixes new releases from artists you follow,
purchases and wishlists of fans you follow, and suggestions, show only the kinds of items
you want.

## What the page carries

Read on 2026-12-07 logged in as the user (cookie from the git-ignored `.env`), from the page
and its script (`fan_dash-*.js`):

- **The story list** (`#story-list`): each story is `<li class="story <type>">`, so its kind
  is in the page with no request. The first 10 come in `#stories-vm`'s `data-initial-values`
  (`stories`, `band_info`, `fan_info`, `track_list`); more load as you scroll, through
  `POST /fan_dash_feed_updates` with `fan_id` and `older_than` (a time).
- **Story types** (codes from the script's messages):

  | Code | Shown as |
  | --- | --- |
  | `nr` | *Artist* released an album / a track |
  | `fp` | *Fan* bought an album / a track (or pre-ordered) |
  | `fw` | *Fan* wishlisted *release* |
  | `np` | *Fan* also bought *release* (someone who shares your purchases) |
  | `bp` | *Fan* bought *artist*'s full discography |
  | `fs` | *Fan* subscribed to *artist* |
  | `nf` | *Fan* started following you |
  | `sm` | New message from *artist* (subscriptions) |
  | `st` | Thank you for your subscription to *artist* |
  | `df` | **Suggested in *genre or tag*** (a listening suggestion for a genre or tag you follow; with its fans' notes under "supported by") |

  The user's first 10 stories: 8 `fp`, 2 `nr`. The next 60 (three more pages, 20 each):
  35 `fp`, 22 `df`, 2 `np`, 1 `nr`. So listening suggestions are about a third of the feed.
- A `df` story names its topic in `discover_spec` (`tag_pretty_name` "ambient jungle",
  `spec_name` "ambient-jungle/all"; a genre, tag or place, with a format), and on the page in
  `<span class="discover-spec-name">` after "Suggested in". The user follows 103 such
  topics (`feed.following_specs`).
- Each story's data also has `item_type` (`a` album, `t` track), `is_preorder`, `price`,
  `is_set_price`, `currency`, `discount`, `genre_id`, `tags`, `label`, `tralbum_id`.
- **The sidebar:** "New Releases from artists you follow" (`#new-releases-vm`) and
  "Recommended Fans" (`#suggested-fans-vm`).

## Design

- A **filter bar** at the top of the story list, staying in view while scrolling:
  - **Kinds**, each on or off:
    - **New releases** (`nr`)
    - **Purchases by fans you follow** (`fp`, `bp`)
    - **Wishlists** (`fw`)
    - **Listening suggestions** (`df`, "Suggested in …"). With a second choice: which
      topics. The topics seen so far are listed ("ambient jungle", …), each on or off, so
      you can keep suggestions for some genres and hide others.
    - **Also bought** (`np`, fans who share your purchases)
    - **Subscriptions and messages** (`fs`, `sm`, `st`)
    - **Follows** (`nf`). Built 2026-12-09 as part of **Fan activity** (`fp`, `bp`, `nf`), the
      renamed "Fans' purchases": one checkbox for fans' purchases and new followers.
    - Anything new or unknown goes under **Other**, so nothing disappears unseen.
  - **Albums / Tracks**, each on or off.
  - **Hide what I own**, once the collection cache exists (`plan-collection-cache.md`): by
    `tralbum_id`, no request.
  - A count: "showing 12 of 40, 28 hidden by filters", and **Show all** to undo every filter.
- Filtering only hides stories (a class on each `li`, rules in the feature's stylesheet);
  nothing is removed, so turning a filter off shows them again at once. Stories Bandcamp adds
  while you scroll are filtered as they arrive (a `MutationObserver` on `#story-list`).
- With many stories hidden, the list gets short, so Bandcamp loads more as you scroll:
  that's its normal behavior, nothing extra is requested.
- **Sidebar:** hide "New Releases" and "Recommended Fans", each a setting.
- Choices are remembered. A **Music feed** card in the hub has the same settings.
- Later, if wanted: filters on genre or tags (the data comes the same way as the price,
  see below).

### Price on each story

Wanted (2026-12-07): show each release's price on the feed, and whether it's "name your
price".

What the story data means, checked 2026-12-07 against four album pages:
- `price` is the release's **minimum price**, in `currency`; `is_set_price` false means the
  buyer can pay more ("or more").

  | Story data | Album page | Show |
  | --- | --- | --- |
  | `price` 0, `is_set_price` false | "name your price" (3 albums) | **Name your price** |
  | `price` 1.0, `is_set_price` false | "$1 or more" | **$1 or more** |
  | `is_set_price` true (not seen yet) | fixed price | **$9** |
  | `is_preorder` true | preorder | adds **· Preorder** |
  | `discount` set (never seen; Bandcamp has no sale prices) | — | ignored |

- **Limit:** the story data has no `download_pref`, so a **free download** and name your
  price with no minimum look the same (`price` 0, not fixed). Shown as "Name your price"
  unless the release details cache (`plan-discography-details.md`) already knows it's free,
  in which case **Free**. No extra request per story.
- Currency symbol from the code (`USD` $, `EUR` €, `GBP` £, others as the code), with
  `Intl.NumberFormat`.

On the page: a small price label next to the story's title (or by its "buy now" link),
styled like Bandcamp's secondary text. Purchases you'd see on a "fan bought" story are the
release's current price, not what the fan paid.

Getting the data for every story:
- The first 10 stories: `#stories-vm`'s `data-initial-values` (`stories`).
- Stories loaded while scrolling: from Bandcamp's own `POST /fan_dash_feed_updates` answers
  (20 stories each, checked: `stories.entries` with the same fields). A small page-context
  script (like Code Sifter's `yum-main.js`) watches those answers and hands each story's
  price fields to the content script, matched to the story on the page by release
  (`tralbum_type` + `tralbum_id`). No extra requests.
- If a story's data can't be found, it simply has no label.

Since every story's price is then known, two filters become cheap and are added to the
filter bar: **Name your price only** and **Hide preorders**.

### Story layout: track list beside the cover

Wanted (2026-12-07): in each album story, the **track list** to the right of the cover and
Bandcamp's **supported by** section under it (the user's example: cover and title on the
left; "TRACKLIST" with numbers, titles and durations on the right, the release's text
below).

The page (feed's server-drawn stories, checked 2026-12-07): `li.story` →
`.story-innards` → `.tralbum-wrapper`, with `.tralbum-wrapper-col1` (cover
`.tralbum-art-container`, then `.tralbum-details`: title, artist, featured track) and
`.tralbum-wrapper-col2.tralbum-owners` (the "supported by" fans), then the buy/wishlist
controls and `.story-footer` (tags).

The track list isn't in the feed: its data only has each story's **featured track**
(`track_list` has one entry per story). So it's fetched per album:
- **Bandcamp's album-details request** (the one its mobile app uses):
  `GET https://bandcamp.com/api/mobile/24/tralbum_details?band_id=…&tralbum_type=a&tralbum_id=…`,
  about **10 KB** instead of the 310 KB album page. Checked 2026-12-07: `tracks` (number,
  title, duration), `about`, `credits`, `release_date`, `price`, `is_set_price`,
  `free_download`, `package_details_lite`, `tags`. The story already has `band_id`,
  `tralbum_type` and `tralbum_id`. Not a documented API, so if it stops working the list
  falls back to the album page (or is left out).
- Fetched when a story scrolls near the screen, one request at a time, 0.5 s apart, and
  kept in the release details cache (`plan-discography-details.md`) for 30 days, so albums
  seen again (or scanned on an artist page) need nothing.

Layout (CSS on Bandcamp's own elements plus one inserted block):
- `.tralbum-wrapper` becomes two columns: left, the cover with title, artist and featured
  track under it (as now); right, the inserted **Tracklist** (number, title, duration;
  the featured track highlighted), then Bandcamp's **supported by** (`.tralbum-owners`)
  moved under it.
- Lists show every track; albums with more than 15 show the first 15 and "Show all 24 tracks"
  (2026-12-07, the user; was 10). With the player on, a track click plays it in the bar and the
  story's play button plays the release there. Live-checked. (A full-window-width feed was tried
  and reverted the same day, at the user's request.)
- The release's **about** text under supported by, cut to 4 lines with "more": shown in
  the example; a setting, on by default.
- Clicking a track opens the album page at that track; playing it in place comes with the
  player (`plan-player.md`).
- **Track stories** (a single track): no list, just its duration in the right column, then
  supported by.
- Narrow windows (under about 600 px) and phones: the right column goes under the cover.
- Stories that aren't about a release (follows, messages) are left alone.
- While loading: "Loading tracks…"; if it fails, only supported by shows.
- A setting in the hub's **Music feed** card: **Track list beside the cover** (on/off).

## Built (2026-12-08)

`src/features/feed-filters/` (`feed-filters.js`, `.css`, and `feed-filters-main.js` in the page
at document_start, which passes on the story data of Bandcamp's own load-more answers);
setting `feedFilters`, hub card **New Music Feed Layout** (prices on/off; the
filters themselves are on the feed).
- Bar above the stories, sticky: kinds with counts (Other only when something is in it),
  Albums/Tracks (the last can't be unticked), Name your price only, Hide preorders, a count,
  **Show all**, and a list of listening-suggestion topics seen so far, each on or off.
- Price label under the artist on each release, from `#stories-vm` (first 10) and the
  load-more answers; no extra requests.
- **Wishlists** and **Subscriptions and messages** kinds removed (2026-12-08, the user: not
  used); such a story, if one ever appears, counts under **Other**.
- **Albums/Tracks** removed (2026-12-08, the user: the feed is albums); track stories are
  rare and always shown.
- The topic fold-out became a **Genres:** row (the genres seen so far, each on or off) with
  an **Edit followed genres** link to `bandcamp.com/<you>/following/genres` in a new tab
  (2026-12-08, the user). Live: the new tab opens Following › Genres.
  The link sits under "Genres:", the list is a box up to about 5 lines high, and the whole
  section shows only while **Listening suggestions** is ticked.
- The bar spans the stories and the sidebar (first in `#dash-container`, which is made a
  `flow-root` so it holds its two floats and the bar stays in view while scrolling): two rows
  at 975 px (2026-12-08, the user).
- Fan Activity as wide as the bar (2026-12-08, the user): while the filters are on, the
  sidebar (New Releases, Recommended Fans) is hidden and the stories take its room (975 px);
  the separate hide-sidebar-box settings were dropped. Live: stories 975 px, bar still sticky.
- The track list layout (step 3) has no switch of its own any more (2026-12-08, the user): it's
  on whenever the feed filters are; its description option moved to the filters' hub card
  (`feedFilters.showAbout`). With the full width the track list is 571 px wide.
- Live logged in: 10 stories, all priced (¥1,000 or more, Name your price, £2, £3 or more ·
  Preorder…); 70 after scrolling, 68 of 68 releases priced, 10 topics; Fans' purchases off
  → 30 of 70; a topic off → 27; Name your price only → 6, all labelled Name your price;
  Show all → 70; choices kept after a reload; off removes the bar, hiding and labels.

## Steps

1. Content script on `bandcamp.com/*/feed`: read each story's type, item type and suggestion
   topic, the filter bar, hiding, the count, the observer for new stories. Tests on a saved feed page.
2. Price labels: the page-context script reading `fan_dash_feed_updates`, the labels, the
   Name your price and Hide preorders filters.
3. Story layout: track list beside the cover, supported by under it. **Built 2026-12-07**
   (`src/features/feed-layout/`).
4. Sidebar settings, hub card.
5. Hide what I own, with the collection cache.

## Open questions

None for now.
