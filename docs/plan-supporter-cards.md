# Plan: hover cards for supporters on album pages

Wanted (2026-12-07): on album and track pages, hovering a fan's icon in **supported by**
shows more about them: collection size, whether you follow them, how many items you have in
common, their followers count, and how many artists they follow.

## The page (checked 2026-12-07)

- "supported by" is `.collected-by .deets`; each fan is `a.fan.pic` linking to
  `https://bandcamp.com/<username>?from=fanthanks`, with Bandcamp's own hover box
  (`.tooltip`: larger picture and display name) inside it. More icons appear when "more" is
  clicked; the card has to work for those too (one listener on the section).

## Where the numbers come from

One request per fan: their profile page (`bandcamp.com/<username>`, about 370 KB), read
logged in. Checked on one supporter's page:

| Shown | From the profile page | Example |
| --- | --- | --- |
| Collection size | `collection_data.item_count` (also `current_fan.collection_count`) | 208 |
| You follow them | `current_fan.is_following` | no |
| Items in common | the header line "Electronic, **18 items in common**" (`.info .genre-wrapper`); Bandcamp's own count between you and them | 18 |
| Followers | `fan_data.followers_count` | 1 |
| Artists they follow | `fan_data.following_bands_count` (artists and labels) | 95 |

Also there, and cheap to show: wishlist size (`wishlist_data.item_count`), fans they follow
(`following_fans_count`), genres they follow, and their main genre ("Electronic").

- "Items in common" and "you follow them" only exist when you're logged in; logged out
  the card shows the other three.
- A private or hidden collection: show what the page has, "–" for the rest.

## Behaviour

- **Requests only on purpose:** the profile is fetched after the pointer rests on an icon
  for 300 ms (not when passing over), one at a time, by the extension's background script
  with your Bandcamp login (album pages are on the artist's site, profiles on bandcamp.com).
- **Cached** per fan until cleared in the hub (Cached data → Other fans; it was 24 hours until 2026-12-08) (a few hundred bytes each), so hovering again is instant
  and other albums they supported show the card without a request.
- **The card:** Bandcamp's hover box is extended rather than a second box added: under the
  name, lines like
  "208 items · 18 in common · follows 95 artists · 1 follower · **You follow them**"
  while loading: "…"; on failure: "Couldn't load".
- Keyboard: the same card when an icon gets focus.
- Desktop only (phones have no hover); on phones the icons stay links.
- A **Supporter cards** switch in the hub (on/off).

## Built (2026-12-08)

`src/background/fans.js` (message `fan:get`: the profile read with your login, one at a time,
kept as `fan:<username>` until cleared in the hub; `Fans.parseProfile` unit-tested) and
`src/features/supporter-cards/` (on `*.bandcamp.com`); hub card **Supporter cards**, off by
default.
- After a short wait on an icon (or focus), lines under the name in Bandcamp's own hover box, one
  number per line (the box is about 140 px wide): "1,712 items", "281 items in common", "488 artists
  followed", "18 followers", and "✓ You follow them" when you do ("That's you" on your own icon).
  "…" while loading, "Couldn't load: …" on failure. Its own dark background, so it reads on any
  artist's colors.
- Live logged in, on two albums (Strawberry Station "Future Funk 2024", 60 fans; Male Alchemy
  "après-ski", a dark page): passing over icons quickly loads nothing; resting shows the card
  (first fan about 1 s); after a reload it comes from storage; off removes it. Not seen yet: a
  fan you follow (none on those albums).
- Clicking an icon opens the fan's profile in a new tab (wanted 2026-12-08), icons added by
  "more" too. Live: a click opened the fan's profile in a new tab, the album stayed open.
- Faster (2026-12-08, the user found about 2 s): the wait on an icon is 120 ms, and the
  background is woken as the pointer enters "supported by". Live: 0.6-1.3 s to the card;
  the rest is Bandcamp's profile page (0.4-0.8 s to the first byte). Possible later: preload
  the fans before and after the one rested on.

## Later, if wanted

- A **Follow** button on the card (Bandcamp's `/fan_follow_cb`; changes your account, so
  tested first).
- The same card wherever fan icons appear: "appears in N other collections" on collection
  pages, fans on the feed, followers lists.

## Steps

1. Background: fetch and parse a profile, the 24-hour cache, one request at a time.
2. Album and track pages: the hover listener, extending Bandcamp's box, focus support.
3. Hub card and settings.

## Open questions

None for now.
