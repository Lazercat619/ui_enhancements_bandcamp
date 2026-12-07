# Plan: filters for the music feed

Started 2026-12-07. Status: planning, nothing built yet.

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
    - **Follows** (`nf`)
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
- Later, if wanted: filters on preorder, price (free, name your price), genre or tags. The
  first 10 stories' data is in the page; for stories loaded later it would mean reading
  Bandcamp's `fan_dash_feed_updates` answers, so it waits until asked for.

## Steps

1. Content script on `bandcamp.com/*/feed`: read each story's type, item type and suggestion
   topic, the filter bar, hiding, the count, the observer for new stories. Tests on a saved feed page.
2. Sidebar settings, hub card.
3. Hide what I own, with the collection cache.

## Open questions

None for now.
