// The Player tab (docs/plan-player.md): plays the audio for the bars on Bandcamp's pages, so it
// keeps playing while you move between pages. Firefox unloads the background page while audio
// plays, so the audio lives in this pinned tab (see the plan's test). The state the bars show is
// kept in storage.local "player:state"; commands come from the background (player-host.js).
(() => {
  const KEY = "player:state";
  const STALE = 10 * 60 * 1000; // stream addresses older than this are read again
  const audio = document.getElementById("audio");
  const now = document.getElementById("now");
  let state = null; // { queue, at, playing, pos, posAt, volume, error }
  let fileTimes = new Map(); // release key -> when its stream addresses were read
  let continueQueue = true;
  let saving = Promise.resolve();
  // Play counts (PlayerData.addPlay): time listened to the current track, not counting seeks.
  const listen = { seconds: 0, last: 0, counted: false };
  let counting = Promise.resolve();
  // Scrobbling (docs/plan-scrobbling.md, shared/scrobble.js): only while it's on in the hub; the
  // background sends them, and checks that you're connected. `startedAt`: when the track began
  // (the scrobble's timestamp); now playing is said once per track, at its first "playing".
  let scrobbling = false;
  let scrobblePercent = 50; // the hub's scrobbling.percent
  const scrobble = { startedAt: 0, announced: false, sent: false };
  const trackLength = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track()?.d ?? 0);
  function sendScrobble(type) {
    if (!scrobbling) return;
    const play = Scrobble.playOf(release(), track(), scrobble.startedAt, trackLength());
    if (play) browser.runtime.sendMessage({ type, play }).catch(() => {});
  }

  function countPlay(key) {
    counting = counting.then(async () => {
      const { [PlayerData.PLAYS_KEY]: plays = {} } = await browser.storage.local.get(PlayerData.PLAYS_KEY);
      await browser.storage.local.set({ [PlayerData.PLAYS_KEY]: PlayerData.addPlay(plays, key) });
    }).catch(() => {});
  }

  const save = () => {
    const copy = state ? { ...state, updated: Date.now() } : null;
    saving = saving.then(() => (copy ? browser.storage.local.set({ [KEY]: copy }) : browser.storage.local.remove(KEY)));
    return saving;
  };

  function release() {
    return state?.queue?.[state.at?.r];
  }
  function track() {
    return release()?.tracks?.[state.at.t];
  }

  function markPosition() {
    if (!state) return;
    state.pos = audio.currentTime || 0;
    state.posAt = Date.now();
    state.playing = !audio.paused && !audio.ended;
  }

  // From its page; when that can't be read (a release made private or removed, still in your
  // collection, or one whose bandcamp.com address redirects to the artist's custom domain, which
  // the extension may have no permission to read), from Bandcamp's player data for its key
  // (PlayerData.readTracklist). An album you own is read from both: its bonus tracks are only in
  // the player data (PlayerData.withOwnedTracks).
  async function readRelease(url, key = null) {
    const response = await fetch(url, { credentials: "include" }).catch((err) => err);
    const failed = response instanceof Error;
    const found = !failed && response.ok ? PlayerData.releaseFromHtml(await response.text(), url) : null;
    if (found) return PlayerData.withOwnedTracks(found); // an album you own: with its bonus tracks
    const fallback = await PlayerData.readTracklist(key, url).catch(() => null);
    if (fallback) return fallback;
    if (failed) throw response;
    throw new Error(response.ok ? "no track list on its page" : `its page answered HTTP ${response.status}`);
  }

  // The release at queue index r with fresh stream addresses.
  async function fresh(r) {
    const old = state.queue[r];
    if (old.tracks.some((t) => t.file) && Date.now() - (fileTimes.get(old.key) ?? 0) < STALE) return old;
    const read = PlayerData.onlyPicked(await readRelease(old.url, old.key), old.pick, old.from);
    fileTimes.set(read.key, Date.now());
    state.queue[r] = read;
    return read;
  }

  function showMetadata() {
    const t = track();
    const r = release();
    document.title = t ? `${audio.paused ? "⏸" : "▶"} ${t.title} · Player` : "Player · UI Enhancements for Bandcamp";
    now.textContent = t ? `${t.title} · ${r.artist} · ${r.title}` : "";
    if (!navigator.mediaSession) return;
    navigator.mediaSession.metadata = t
      ? new MediaMetadata({ title: t.title, artist: r.artist, album: r.title, artwork: r.art ? [{ src: r.art, sizes: "350x350", type: "image/jpeg" }] : [] })
      : null;
  }

  // One track of a release queued but not read yet (a featured track from the feed or a
  // discography page) shows no number, and often the release's name, in the queue panel until it
  // plays. So they're read in the background (asked 2026-12-09): 3 at a time, the AHEAD after the
  // track playing, again each time a track starts. One that can't be read isn't tried again.
  const AHEAD = 40;
  const unreadable = new Set();
  let filling = false;
  const stubId = (r) => `${r.key ?? r.url}|${r.pick}`;
  const needsFill = (r) => r.pick != null && !PlayerData.isRead(r) && !unreadable.has(stubId(r));
  async function fillPicked() {
    if (filling) return;
    filling = true;
    try {
      for (;;) {
        if (!state?.queue?.length) return;
        const from = state.at?.r ?? 0;
        const batch = state.queue.slice(from, from + AHEAD + 1).filter(needsFill).slice(0, 3);
        if (!batch.length) return;
        const read = await Promise.all(batch.map(async (r) => {
          try {
            const got = PlayerData.onlyPicked(await readRelease(r.url, r.key), r.pick, r.from);
            fileTimes.set(got.key, Date.now());
            return [stubId(r), got];
          } catch {
            unreadable.add(stubId(r));
            return null;
          }
        }));
        if (!state?.queue?.length) return;
        // The queue may have changed meanwhile: put each where its stub is now, if it still is.
        let changed = false;
        for (const [id, got] of read.filter(Boolean)) {
          const i = state.queue.findIndex((r) => needsFill(r) && stubId(r) === id);
          if (i >= 0) {
            state.queue[i] = got;
            changed = true;
          }
        }
        if (changed) {
          markPosition();
          await save();
        }
      }
    } finally {
      filling = false;
    }
  }

  async function playAt(at, pos = 0) {
    state.at = at;
    state.error = null;
    let r = await fresh(at.r);
    let t = PlayerData.firstPlayable(r, at.t);
    if (t == null) {
      const after = PlayerData.next(state.queue, { r: at.r, t: r.tracks.length - 1 }, continueQueue);
      if (!after) return stopAtEnd("Nothing in this release can be streamed.");
      return playAt(after);
    }
    state.at = { r: at.r, t };
    audio.src = r.tracks[t].file;
    audio.currentTime = pos;
    Object.assign(listen, { seconds: 0, last: pos, counted: false });
    Object.assign(scrobble, { startedAt: Date.now(), announced: false, sent: false });
    showMetadata();
    fillPicked();
    try {
      await audio.play();
    } catch (err) {
      state.error = `Couldn't play: ${err.message}`;
      markPosition();
      await save();
    }
  }

  function stopAtEnd(message = null) {
    audio.pause();
    state.error = message;
    markPosition();
    state.playing = false;
    state.pos = 0;
    return save();
  }

  // Commands from the bars, through the background.
  const commands = {
    // track: an index in the release's tracks; or trackId: a track's id (from the feed, or a track
    // row of an album you own: its page's tracks aren't all of them, PlayerData.withOwnedTracks).
    async play({ url, key = null, track = 0, trackId = null, release: given, from = null }) {
      const r = PlayerData.withFrom(given ? await PlayerData.withOwnedTracks(given) : await readRelease(url, key), from);
      if (given) fileTimes.set(r.key, Date.now());
      if (trackId != null) {
        const index = r.tracks.findIndex((t) => String(t.id) === String(trackId));
        if (index >= 0) track = index;
      }
      state = { ...(state ?? {}), queue: [r], at: { r: 0, t: track }, volume: state?.volume ?? 1 };
      audio.volume = state.volume;
      await playAt({ r: 0, t: track });
    },
    // One track of each release in `list` (PlayerData.pickedStub), starting at index `at`; `first`:
    // that release already read (by the background while this tab opened).
    async playList({ list, at = 0, first = null }) {
      const queue = list.map(PlayerData.pickedStub);
      if (!queue[at]) return;
      if (first) {
        queue[at] = PlayerData.onlyPicked(first, queue[at].pick, queue[at].from);
        fileTimes.set(queue[at].key, Date.now());
      }
      state = { ...(state ?? {}), queue, at: { r: at, t: 0 }, volume: state?.volume ?? 1 };
      audio.volume = state.volume;
      await playAt({ r: at, t: 0 });
    },
    // Add to the end of the queue (docs/plan-queue-albums.md): `list` of releases already read (an
    // album page's) or items to read when their turn comes ({ url, key, title, artist, art, pick };
    // pick null: the whole release). Already in the queue: skipped. An item without a title (a
    // cover that knows only its address) is read now, so the queue panel can name it. Empty
    // queue: plays them. `first`: list[0] read by the background while this tab opened.
    async enqueueList({ list = [], first = null }) {
      const entries = [];
      for (const [i, item] of list.entries()) {
        if (PlayerData.isRead(item)) {
          fileTimes.set(item.key, Date.now());
          entries.push(await PlayerData.withOwnedTracks(item)); // an album page's: with its bonus tracks
        } else if (i === 0 && first) {
          fileTimes.set(first.key, Date.now());
          entries.push(PlayerData.onlyPicked(first, item.pick ?? null, item.from));
        } else if (!item.title) {
          const read = PlayerData.onlyPicked(await readRelease(item.url, item.key), item.pick ?? null, item.from);
          fileTimes.set(read.key, Date.now());
          entries.push(read);
        } else entries.push(PlayerData.entryFor(item));
      }
      const empty = !state?.queue?.length;
      const { queue, added, skipped } = PlayerData.appendNew(empty ? [] : state.queue, entries);
      if (!empty) {
        state.queue = queue;
        await save();
      } else if (queue.length) {
        state = { ...(state ?? {}), queue, at: { r: 0, t: 0 }, volume: state?.volume ?? 1 };
        audio.volume = state.volume;
        await playAt({ r: 0, t: 0 });
      }
      return { added, skipped };
    },
    async toggle() {
      if (!state?.queue?.length) return;
      if (audio.paused) return commands.resume();
      audio.pause();
    },
    async resume() {
      if (!state?.queue?.length) return;
      if (!audio.src || audio.ended || state.error) return playAt(state.at, state.pos ?? 0);
      try {
        await audio.play();
      } catch {
        await playAt(state.at, audio.currentTime || state.pos || 0); // the stream address may have expired
      }
    },
    async pause() {
      audio.pause();
    },
    async next() {
      const at = state && PlayerData.next(state.queue, state.at, true);
      if (at) await playAt(at);
    },
    async prev() {
      if (!state) return;
      if (audio.currentTime > 3) {
        audio.currentTime = 0;
        return;
      }
      const at = PlayerData.previous(state.queue, state.at);
      await playAt(at ?? state.at);
    },
    async seek({ pos }) {
      if (!state) return;
      if (!audio.src) return playAt(state.at, pos);
      audio.currentTime = Math.max(0, pos);
    },
    async volume({ volume }) {
      audio.volume = Math.min(1, Math.max(0, volume));
      if (state) {
        state.volume = audio.volume;
        await save();
      }
    },
    async jump({ r, t }) {
      if (state?.queue?.[r]) await playAt({ r, t });
    },
    async remove({ r }) {
      if (!state?.queue?.[r]) return;
      if (r === state.at.r) {
        state.queue.splice(r, 1);
        if (!state.queue.length) return commands.stop();
        await playAt({ r: Math.min(r, state.queue.length - 1), t: 0 });
        return;
      }
      state.queue.splice(r, 1);
      if (r < state.at.r) state.at.r -= 1;
      await save();
    },
    async shuffle() {
      if (!state?.queue?.length) return;
      const read = await PlayerData.readAll(state.queue, async (r) => {
        const got = await readRelease(r.url, r.key);
        fileTimes.set(got.key, Date.now());
        return got;
      });
      if (!state?.queue?.length) return; // stopped while reading
      markPosition();
      // The queue may have changed while reading: shuffle what's in it now, read where it could be.
      const byKey = new Map(read.filter(PlayerData.isRead).map((r) => [r.key, r]));
      const now = state.queue.map((r) => (!PlayerData.isRead(r) && r.pick == null && byKey.has(r.key) ? byKey.get(r.key) : r));
      ({ queue: state.queue, at: state.at } = PlayerData.shuffleTracks(now, state.at));
      await save();
    },
    async stop() {
      audio.pause();
      audio.removeAttribute("src");
      state = null;
      await save();
      window.close();
    },
  };

  for (const type of ["play", "pause", "seeked", "loadedmetadata", "waiting", "playing"]) {
    audio.addEventListener(type, () => {
      markPosition();
      if (type === "play" || type === "pause") showMetadata();
      save();
    });
  }
  audio.addEventListener("timeupdate", () => {
    const step = audio.currentTime - listen.last;
    listen.last = audio.currentTime;
    if (step > 0 && step < 2) listen.seconds += step; // a jump (seek) isn't listening
    const key = release()?.key;
    if (!listen.counted && key && PlayerData.playedEnough(listen.seconds, audio.duration)) {
      listen.counted = true;
      countPlay(key);
    }
    if (!scrobble.sent && Scrobble.shouldScrobble(listen.seconds, trackLength(), scrobblePercent)) {
      scrobble.sent = true;
      sendScrobble("scrobble:add");
    }
  });
  audio.addEventListener("playing", () => {
    if (scrobble.announced) return;
    scrobble.announced = true;
    sendScrobble("scrobble:nowPlaying");
  });
  audio.addEventListener("ended", async () => {
    const at = PlayerData.next(state.queue, state.at, continueQueue);
    if (at) await playAt(at);
    else await stopAtEnd();
  });
  audio.addEventListener("error", async () => {
    if (!state || !audio.src) return;
    // Most likely an expired stream address: read the release again once, then skip the track.
    const key = release()?.key;
    if (key && !audio.dataset.retried) {
      audio.dataset.retried = "1";
      fileTimes.delete(key);
      await playAt(state.at, state.pos ?? 0);
      return;
    }
    delete audio.dataset.retried;
    const at = PlayerData.next(state.queue, state.at, continueQueue);
    if (at) await playAt(at);
    else await stopAtEnd("Couldn't play this track.");
  });
  audio.addEventListener("playing", () => delete audio.dataset.retried);

  if (navigator.mediaSession) {
    const on = (action, fn) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {
        // not supported here
      }
    };
    on("play", () => commands.resume());
    on("pause", () => commands.pause());
    on("nexttrack", () => commands.next());
    on("previoustrack", () => commands.prev());
    on("seekto", (d) => commands.seek({ pos: d.seekTime }));
  }

  // If the tab is closed, the bars show the last track, paused.
  window.addEventListener("pagehide", () => {
    if (!state) return;
    markPosition();
    state.playing = false;
    browser.storage.local.set({ [KEY]: { ...state, updated: Date.now() } });
  });

  Platform.onMessage((message, sender) => {
    if (message?.type === "player:where") {
      if (!browser.tabs?.getCurrent) return Promise.resolve({ offscreen: true });
      return browser.tabs.getCurrent().then((tab) => ({ tabId: tab?.id, windowId: tab?.windowId }));
    }
    if (message?.type !== "player:do") return undefined;
    const run = commands[message.command];
    if (!run) return Promise.resolve({ error: "unknown command" });
    return loaded.then(() => run(message)).then(
      (result) => ({ ok: true, playing: !audio.paused, ...(result && typeof result === "object" && "added" in result ? result : {}) }),
      async (err) => {
        if (state) {
          state.error = err.message;
          markPosition();
          await save();
        }
        return { error: err.message };
      },
    );
  });

  // Settings and the stored state; commands wait for them.
  const loaded = (async () => {
    const all = await Toolkit.load();
    continueQueue = all.player?.continueQueue !== false;
    scrobbling = all.scrobbling?.enabled === true;
    scrobblePercent = all.scrobbling?.percent ?? 50;
    Toolkit.watch((next) => {
      continueQueue = next.player?.continueQueue !== false;
      scrobbling = next.scrobbling?.enabled === true;
      scrobblePercent = next.scrobbling?.percent ?? 50;
    });
    ({ [KEY]: state = null } = await browser.storage.local.get(KEY));
    if (state) {
      state.playing = false;
      audio.volume = state.volume ?? 1;
      showMetadata();
    }
  })();

  // Ready once the tab has been drawn in front (frames are only drawn for a tab that is shown):
  // from then on Firefox lets it play, so the background can switch back to your tab at once.
  const sendReady = () => browser.runtime.sendMessage({ type: "player:ready" }).catch(() => {});
  if (browser.tabs?.getCurrent) requestAnimationFrame(sendReady);
  else sendReady();
})();
