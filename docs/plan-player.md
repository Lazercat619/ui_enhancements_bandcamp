# Plan: persistent player (desktop)

Started 2026-12-07. Status: built 2026-12-07 (steps 2–5 except collection-view buttons); live-tested headless.

## Goal

Like SoundCloud's player: start an album or track, then keep browsing Bandcamp (album pages,
other artists, your collection) and the music keeps playing. Slim controls at the bottom of
every Bandcamp page, taking little room. **Desktop only** (decided 2026-12-07): on Firefox
for Android the player doesn't appear; play buttons there open the release's page instead.

## Why it has to work this way

SoundCloud never reloads its page; Bandcamp loads a new page for every link, which stops
anything playing inside the page. So:

1. **The audio plays outside the page**, in an extension context that stays open while you
   browse (the "audio host").
2. **Each Bandcamp page shows a slim bar** that is only a remote control: it shows what the
   audio host is playing and sends it play, pause, next, seek. On a new page the new bar
   connects and shows the same state, with no gap in the sound.

Bandcamp's embedded player can't be used for this: it's a frame from bandcamp.com whose
controls can't be driven from outside it. So the toolkit plays the audio itself, with an
`<audio>` element in the audio host.

## Where the audio comes from

- Each release page's `data-tralbum` has `trackinfo`, one entry per track with `title`,
  `duration`, `track_num` and `file["mp3-128"]`: a `bandcamp.com/stream_redirect?…&ts=…&t=…`
  address. It's the same 128 kbps stream Bandcamp's own page player uses.
- Those addresses expire, so they're **fetched when playing**, never cached: on Play the
  audio host fetches the release page (or reuses `data-tralbum` from the page you're on),
  takes the track list, and plays.
- Checked 2026-12-07 on an owned album, logged in: all 8 tracks had a `file`, and
  `play_cap_data` was empty.
- A track with no `file` can't be streamed (the artist turned streaming off for it): it's
  shown greyed out and skipped.
- Bandcamp limits how often a release you don't own can be streamed in full
  (`play_cap_data`); the stream links follow those limits as they do on Bandcamp's page.
- **Risk:** this relies on undocumented page data rather than Bandcamp's official embedded
  player. If Bandcamp changes it, the player stops working (with a message), and it's less
  clearly within Bandcamp's terms than the embedded player.

## The audio host

Behind `src/shared/platform.js`, so the rest of the code doesn't care which it is:

- **Chrome:** an offscreen document (`chrome.offscreen`, reason `AUDIO_PLAYBACK`), made for
  exactly this. Chrome closes it after 30 s of silence, which is fine: the bar then shows the
  last track, paused, and Play makes a new one.
- **Firefox: a pinned extension tab, "Player"** (decided by test, 2026-12-07, Firefox 161,
  headless, with a throwaway extension):
  - **The background page can't host it.** It played (autoplay is allowed there), but Firefox
    unloaded the background page after about 30 s while the audio was playing, and the
    sound stopped with it.
  - **A pinned extension tab works**, with one condition: Firefox doesn't start media in a
    tab that has never been in front. Opened in the background, `play()` never settled
    (100 s, no sound). Shown for 1 s and then left behind another tab, it played the whole
    100 s, with no click needed (autoplay is allowed for extension pages).
  - So the first Play of a session opens the Player tab pinned and in front, and switches
    back to the Bandcamp tab you were on as soon as the tab has drawn one frame (2026-12-08:
    about 15 ms in front, headless; the track list is read in the background meanwhile, and
    the audio loads behind your tab). A brief flash, once. After that it stays
    in the background for every later track. It closes itself when the music is stopped;
    closing it yourself stops the music, and the bars show the last track, paused.
- The audio host keeps the state (queue, current track, position, volume) and saves it in
  `storage.session`, so a new host can resume after Chrome closes an idle one.

## The bar

- Fixed at the bottom of every Bandcamp page (`bandcamp.com`, `*.bandcamp.com`), about
  48 px high, in a shadow root so Bandcamp's styles and the bar's don't mix. The page gets
  the same amount of padding at the bottom, so nothing is hidden behind it.
- Shown once something has been played in this browser session; hidden again by its close
  button (which stops the music).
- Left to right: cover (small), title and artist (links to the release), previous,
  play/pause, next, a seek bar with elapsed and total time, volume, a queue button, close.
- The queue opens as a small panel above the bar: the tracks of the current release, then
  any releases added after it. Click a track to play it; remove or reorder entries.
- Follows the browser's light or dark setting.
- Keyboard: space for play/pause while the bar has focus. Media keys and the system's
  "now playing" controls through `navigator.mediaSession` in the audio host, where the
  browser supports it there (to check).

## Starting playback

- **Discography page:** a play button on each cover (on hover), and **Add to queue** in a
  small menu. Play replaces the queue with that release.
- **Album and track pages:** a play button next to Bandcamp's own, and one per track in the
  track list.
- **Collection toolkit view** (`plan-collection-cache.md`): the same play button on each item.
- Bandcamp's own player on the page and the toolkit's never play at once: when one starts,
  the other pauses. A content script sees Bandcamp's `<audio>` start (media events, caught
  on the document) and tells the audio host to pause, and pauses Bandcamp's when ours starts.

## Hub

A **Player** card: on/off (off: no bar, no play buttons), volume remembered, and whether
playing continues to the next release in the queue.

## Steps

1. ~~Test the Firefox audio host.~~ Done 2026-12-07: the pinned Player tab (see above).
2. Audio host: queue, play/pause/seek/next, fetching the track list on play, state in
   `storage.session`, messages to and from the bars.
3. The bar: content script on all Bandcamp pages, shadow root, controls, seek, queue panel.
4. Play buttons on discography covers, album and track pages; pausing Bandcamp's player.
5. Hub card. Later: play buttons in the collection toolkit view (after that view exists).
6. Chrome: the offscreen document behind `platform.js` (with the Chrome task,
   `plan-chrome.md`).

## Open questions

None for now.

## Built (2026-12-07)

- `src/player/` (the Player tab), `src/background/player-host.js` (opens it, passes commands,
  switches back to your tab), `src/features/player-bar/` (bar and play buttons),
  `src/shared/player-data.js` (track list and queue logic, unit-tested).
- State in `storage.local` "player:state", cleared at browser start; the bars follow it.
- Album and track pages: Bandcamp's own big play button and track-list play buttons play
  through the bar while the player is on (decided 2026-12-07, the user: no separate "Play while
  browsing" button); they show the bar's play state, and Bandcamp's title, time, progress bar
  and previous/next beside the big button follow and control the bar (live-checked). **+ Add Album to Queue** ("Track" on track pages) under Bandcamp's player, shown only while the
  queue has something and this release isn't in it (2026-12-07, the user).
  Collection page (2026-12-07, the user): a click on a cover plays it in the bar, in the toolkit
  view (▶ on hover; not while arranging or downloading) and in Bandcamp's own grid (instead of
  Bandcamp's collection player); clicking the playing one pauses/resumes. Live-checked on both.
  Music feed (2026-12-07): a story's play button plays the release in the bar, from the featured
  track; with the feed layout, a click on a track in its list plays that track. Live-checked.
  Since 2026-12-08 (the user): the cover plays the featured track only, and Previous / Next go to
  the stories before and after it, one featured track each, as on the wishlist (live-checked).
  Discography covers (2026-12-07): a round ▶ on each cover on hover, in Bandcamp's grid and the
  table's cover column, plays the release in the bar (⏸ on the one playing; again to pause). The
  rest of the cover opens the page as before. Live-checked on both.
- Live (headless, logged in): Player tab in front 0.3 s; kept playing across artists' pages;
  Next, seek, pause, queue, + Queue, next release after the album ends, close all work.
