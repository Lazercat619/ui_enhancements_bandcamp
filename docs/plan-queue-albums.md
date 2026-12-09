# Plan: queue several albums from your collection

Started 2026-12-08. Status: built and live-checked 2026-12-08 (see `features.md`).

## Goal

In the collection toolkit view (custom user profile layout) on **your own** collection, pick
several albums and play them, or add them to the end of the persistent player's queue
(`plan-player.md`), in one go instead of one at a time.

## Decided (2026-12-08, the user)

- **Queue mode**, a mode like Arrange and Bulk download, not a + on each cover, not a "play all
  shown" button, not part of Arrange.
- **Grid order**: selected albums go in the order the view shows them (the current sort), as
  Bulk download does. A **Shuffle** checkbox puts them in random order instead.
- **At the end of the queue, without duplicates**: albums already in the queue are skipped,
  and a note says how many.
- **No "queued" mark** on the grid's items; the bar's queue panel shows the queue.
- **Album and track pages' "+ Add Album to Queue"** (also on the custom album page) follows
  the same rules: it adds through `enqueueList`, so an album already queued is skipped, the
  Player tab isn't reopened just to add, and it plays when the queue is empty. When the row is
  shown doesn't change: while something is queued and this release isn't in it.

## How it looks

- A **Queue albums** button next to **Arrange items** and **Bulk download**, shown only on your
  own collection while the player is on (`data-bct-player-on`). Pressed, it reads **Done
  queueing**. The three modes are exclusive: turning one on turns the others off and clears
  the selection.
- In Queue mode, as in the other two:
  - each item shows its checkbox; a click on the cover or title selects instead of playing
    or opening;
  - items without a page (`u` empty) can't be selected ("No page for this item").
- A bar under the controls, like the download bar:
  - **Select all shown** / **Select none**;
  - **Shuffle** checkbox (not remembered);
  - **Play selected (n)**: replaces the queue with them and starts the first;
  - **Add selected to queue (n)**: adds them to the end. If the queue is empty, it plays them
    (the same as Play selected);
  - a one-line result: "Added 12 albums to the queue; 3 were already in it."
- After Play or Add, the mode stays on with the selection kept, so you can add more. **Done
  queueing** clears it.
- At most **500** albums at once; more selected than that: the first 500 (after shuffling),
  and the note says so. That keeps `player:state` in `storage.local` small.

## How it works

The player already holds releases it hasn't read yet (the wishlist and new releases tab use
`PlayerData.pickedStub`), and reads each one when it reaches it (`fresh()` in
`player/player.js`). A stub whose `pick` is null becomes the **whole release**
(`onlyPicked(release, null)` returns it whole). So nothing is fetched up front, even for
hundreds of albums: each page is read when its turn comes.

1. **Collection view** (`collection-view.js`): the mode, the bar and the selection, reusing
   `state.selected`, `.bct-cv-pick` and the `bct-cv-downloading` CSS pattern (a new
   `bct-cv-queueing` class). The list is built from `matched` (the shown order), filtered to
   the selection, shuffled if asked: `{ url: u, key: k, title: t, artist: a, art, pick: null }`.
   It goes to the bar as DOM events, as covers already do:
   - Play: the existing `bct-player-list` with `at: 0`;
   - Add: a new `bct-player-enqueue-list` `{ list }`. The answer (added, skipped) comes back as
     a `bct-player-enqueued` event for the result line.
2. **Bar** (`player-bar.js`): passes `bct-player-enqueue-list` to the background as the
   command `enqueueList`. Playing an album twice in a row still toggles pause (`playList`'s
   existing check). The queue panel shows a release not read yet as its header plus one
   muted line, "Tracks load when it plays", instead of the stub's single placeholder track
   (title = album title, 0:00).
   The album page's "+ Add … to Queue" button sends `enqueueList` too, with this page's release
   (already read, with its tracks), instead of `enqueue`. Nothing else uses `enqueue` then, so
   it's removed (bar, background `NEEDS_HOST`, Player tab).
3. **Background** (`player-host.js`): `enqueueList` added to the commands. With no Player tab:
   - a stored queue (tab closed, bar paused): append in `storage.local` without opening the tab
     (as `remove` does), since nothing needs to sound;
   - no queue: open the tab and play, as `playList` does (reading the first album's page while
     the tab opens).
   The duplicate rule lives in `PlayerData`, so the background and the Player tab do the same.
4. **Player tab** (`player/player.js`): command `enqueueList({ list })`: turn the list into stubs,
   drop keys already in the queue, push the rest, save; empty queue: `playList({ list, at: 0 })`.
   Answers `{ added, skipped }`. An entry may be a release already read (from an album page:
   it has `tracks` with stream addresses); it goes in as it is, with its read time noted, as
   `enqueue` does now.
5. **PlayerData** (`shared/player-data.js`): `appendNew(queue, stubs)` returns
   `{ queue, added, skipped }` (skips keys already in the queue and repeats within the list).
   Unit tests for it and for `next()` / `previous()` across whole-release stubs.

Collection keys (`a123` / `t123`) are the same as the player's release keys
(`${type}${data.id}`), so the duplicate check works before a stub has been read.

## Play while a queue is playing (2026-12-08, the user)

Today any play button replaces the queue with that release. With a queue built on purpose, one
click must not throw it away. For every play button that starts one release, or one of its
tracks: covers in the collection view and in Bandcamp's grid, album and track pages (big button
and track rows), discography covers, the music feed, the wishlist and other one-track lists.

- **The release playing now**: pause or resume, as today. No prompt.
- **The queue holds one release (or none)**: clear it and play the new one, as today. No prompt.
- **The queue holds more than one release**, and the clicked one isn't in it: a prompt above the
  bar, in its shadow root:

  > Your queue has 12 albums. **Clear queue and play** · **Add to end of queue** · Cancel

  - Clear queue and play: what a play button does today (from the clicked track, if a track).
  - Add to end of queue: through `enqueueList`, as the album page's button. From a track row,
    the whole release goes in (queue entries are releases); from a one-track list (wishlist,
    another fan's collection, new releases), only that item, one track.
  - Cancel, Esc or a click outside the prompt: nothing changes. Focus goes to Clear queue and
    play, so Enter keeps today's behavior; Esc returns focus to where it was.
- **The clicked release is already in the queue** (not the one playing): jump to it, at the
  track clicked, with no prompt, since nothing is lost. This also keeps one-track lists usable:
  playing from the wishlist queues up to 250 items on each side, so clicking another wishlist
  item jumps instead of asking every time. But a whole album asked for (a cover with the feed's
  track lists on, an album page's play button) isn't "in the queue" when only one of its tracks
  is (a featured track queued from the feed or the wishlist): it's played as a release not
  queued, by the rules above (2026-12-09: the feed's covers otherwise played one track).
- **Queue mode's Play selected** replaces the queue with no prompt: the button says what it does.

Matching "in the queue": by release key when the click knows it (collection items, album pages),
else by the release's address (`samePage`, as the bar's toggle check does now).

Where: one gate in `player-bar.js`, `startPlaying(request)`, that every play path goes through
(`bct-player-play`, `bct-player-list`, the album page's buttons, the feed, discography covers)
and that decides: toggle, send as today, `jump`, or prompt. The decision is a pure function in
`PlayerData` (`playDecision(state, clicked)` → `"toggle" | "replace" | { jump: { r, t } } |
"ask"`), unit-tested.

## Tests

- Unit (`test/tests.js`): `appendNew` (duplicates in the queue, repeats in the list, empty
  queue); `next()` from a read release into a whole-release stub and on into the next one;
  `onlyPicked(release, null)` keeps every track. `playDecision`: the playing release → toggle;
  queue of 0 or 1 → replace; in the queue by key, by address, with a track → jump to it; else
  → ask.
- Live (logged in): Queue mode on and off, exclusive with Arrange and Download; Select all
  shown with a search; Play selected (first album plays, the rest follow at the end of each);
  Add with some already queued (note right, no repeats); Add with the Player tab closed
  (queue grows, no tab opens); Shuffle; the queue panel's "Tracks load when it plays" turning
  into the track list when an album starts; an album with no streamable tracks is skipped.
  Album page (custom layout on and off): + Add Album to Queue adds it and the row hides; with
  the Player tab closed it adds without opening the tab; an album added from the collection
  first has no row on its page.
  Prompt: with one album playing, another cover plays at once; with several queued, the prompt
  appears on a collection cover, an album page's big button and a track row, a discography
  cover and a feed story; each of its three choices; Esc; a queued album jumps with no prompt;
  a wishlist item while the wishlist plays jumps.

## Steps

1. `PlayerData.appendNew`, `PlayerData.playDecision` and unit tests.
2. Player tab `enqueueList`, background routing, bar event, queue-panel line, the album
   page's button moved to `enqueueList` (and `enqueue` removed).
3. The play gate in the bar and its prompt; every play path through it.
4. Queue mode in the collection view: button, bar, selection, Shuffle, result line, CSS.
5. Live checks; `docs/features.md` row; hub text for the custom profile layout (one list item).

## Open questions

None for now.
