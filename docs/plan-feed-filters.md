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
  | `discount` set (not seen yet) | a sale | to check when seen |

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

## Steps

1. Content script on `bandcamp.com/*/feed`: read each story's type, item type and suggestion
   topic, the filter bar, hiding, the count, the observer for new stories. Tests on a saved feed page.
2. Price labels: the page-context script reading `fan_dash_feed_updates`, the labels, the
   Name your price and Hide preorders filters.
3. Sidebar settings, hub card.
4. Hide what I own, with the collection cache.

## Open questions

None for now.
