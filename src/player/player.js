// The Player tab (docs/plan-player.md): plays the audio for the bars on Bandcamp's pages, so it
// keeps playing while you move between pages. Firefox unloads the background page while audio
// plays, so the audio lives in this pinned tab (see the plan's test). The state the bars show is
// kept in storage.local "player:state"; commands come from the background (player-host.js).
(() => {
  const KEY = "player:state";
  const STALE = 10 * 60 * 1000; // stream addresses older than this are read again
  // Two <audio> (docs/plan-seamless-playback.md): `audio` is the current one, the one the bars show
  // and control; the other is the spare, where the next track is loaded ahead (`prepared`), and
  // the track fading out during a crossfade (`fade.old`). Events from the spare are ignored.
  const elements = [document.getElementById("audio"), document.getElementById("audio2")];
  let audio = elements[0];
  const spare = () => (audio === elements[0] ? elements[1] : elements[0]);
  const now = document.getElementById("now");
  let state = null; // { queue, at, playing, pos, posAt, volume, error, shuffle, repeat: null | "all" | "one" }
  let fileTimes = new Map(); // release key -> when its stream addresses were read
  let continueQueue = true;
  let options = {}; // the hub's player settings: seamless, crossfade, crossfadeSeconds, crossfadeSkipAlbum
  let prepared = null; // { release, t }: the next track, loaded in the spare (PlayerData.preparedMatches)
  let preparing = null; // a token while the next track is being prepared
  let trackSerial = 0; // counts track starts, so the next track is prepared once per track
  let preparedFor = -1; // the trackSerial preparing was last tried for
  let fade = null; // { old, timer } while a crossfade runs
  let shuffleRun = 0; // a new one for each shuffle, shuffle off and new queue: older reads do nothing
  let layout = 0; // counts reorderings, so a track being read is found again
  let wrapped = false; // repeat all went round after a failure, and nothing has played since
  let saving = Promise.resolve();
  let shown = false; // the tab has been drawn in front once (sendReady), so its audio can start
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

  // `played`: the release as it is now; the write is queued and the track may change before it.
  function countPlay(key, played) {
    counting = counting.then(async () => {
      const { [PlayerData.PLAYS_KEY]: plays = {} } = await browser.storage.local.get(PlayerData.PLAYS_KEY);
      await browser.storage.local.set({ [PlayerData.PLAYS_KEY]: PlayerData.addPlay(plays, key, Date.now(), played) });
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
    const read = await freshEntry(old);
    const i = state?.queue?.indexOf(old) ?? -1; // shuffled or changed while reading
    if (i >= 0) state.queue[i] = read;
    return read;
  }
  // The same for a queue entry, without putting it in the queue: `old` itself while its addresses
  // are new enough.
  async function freshEntry(old) {
    if (old.tracks.some((t) => t.file) && Date.now() - (fileTimes.get(old.key) ?? 0) < STALE) return old;
    const read = PlayerData.reread(old, await readRelease(old.url, old.key));
    fileTimes.set(read.key, Date.now());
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
            state.queue[i] = PlayerData.withWas(got, state.queue[i].was);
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

  // Bandcamp's play stats (asked 2026-12-18), sent as its own page player does: one stat per track
  // load, with a random reference number, sent at several phases (PlayerData.statPhases). Never
  // waited for; errors are ignored.
  let stat = null; // { ref, sent: Set, duration, id: the track's id }
  function sendStat(phase) {
    const params = stat && PlayerData.statParams(release(), track(), phase, stat.ref, stat.duration);
    if (!params) return;
    fetch("https://bandcamp.com/stat_record", { method: "POST", credentials: "include", body: new URLSearchParams(params), keepalive: true }).catch(() => {});
  }
  // A play counts toward the artist's stream limit when the track completes. The answer has the
  // new count, kept so the page's nag knows when the limit is reached.
  async function capturePlay() {
    const r = release();
    const t = track();
    if (!r?.cap || t?.free || t?.id == null) return;
    try {
      const response = await fetch(PlayerData.captureUrl(r.url), { method: "POST", credentials: "include", body: new URLSearchParams({ track_id: t.id, phase: "complete" }) });
      const count = (await response.json())?.play_count;
      if (typeof count === "number" && state) {
        t.plays = count;
        await save();
      }
    } catch {
      // not counted
    }
  }
  function sendStatPhases() {
    if (!stat || stat.id !== track()?.id) return;
    for (const phase of PlayerData.statPhases(audio.currentTime, audio.duration, stat.sent)) {
      stat.sent.add(phase);
      if (phase === "complete") stat.duration = audio.duration;
      sendStat(phase);
      if (phase === "complete") capturePlay();
    }
  }

  // What every track start does once the track's element is the current one.
  function trackStarted(pos) {
    trackSerial += 1;
    // Resuming the same track part way (a new stream address after the old one expired) is the
    // same load for the stats: no new reference number, no second "started".
    if (pos === 0 || !stat || stat.id !== track()?.id) {
      stat = { ref: Math.round(1e9 * Math.random()), sent: new Set(), duration: null, id: track()?.id };
      sendStat("started");
    }
    state.started = Date.now(); // the bars tell a new track start by this (the play limit's nag)
    Object.assign(listen, { seconds: 0, last: pos, counted: false });
    Object.assign(scrobble, { startedAt: Date.now(), announced: false, sent: false });
    showMetadata();
    fillPicked();
  }
  async function startPlaying() {
    try {
      await audio.play();
    } catch (err) {
      state.error = `Couldn't play: ${err.message}`;
      markPosition();
      await save();
    }
  }

  // Empties an element that's no longer used, so it stops downloading.
  function unload(element) {
    element.pause();
    element.removeAttribute("src");
    element.load();
  }
  function dropPrepared() {
    if (prepared) unload(prepared.el);
    prepared = null;
    preparing = null;
    preparedFor = -1;
  }

  const comesNext = (candidate) => PlayerData.preparedMatches(state.queue, state.at, continueQueue, candidate, state.repeat);

  // Loads the track that comes next in the spare, once per track (trackSerial). A release not
  // read yet, or with old stream addresses, is read first. If anything fails, nothing is
  // prepared and the track change is made as without it (playAt).
  async function prepareNext() {
    if (fade || preparing || preparedFor === trackSerial || !state?.queue?.length) return;
    if (!options.seamless && !options.crossfade) return;
    preparedFor = trackSerial;
    const n = PlayerData.following(state.queue, state.at, continueQueue, state.repeat);
    if (!n) return;
    const token = {};
    preparing = token;
    try {
      const entry = state.queue[n.r];
      const read = await freshEntry(entry);
      if (preparing !== token || !state?.queue) return;
      const i = state.queue.indexOf(entry);
      if (i < 0) return; // removed meanwhile
      state.queue[i] = read;
      const t = PlayerData.firstPlayable(read, n.t);
      if (t == null) return; // nothing to stream in it: playAt skips it when it gets there
      const candidate = { release: read, t };
      if (!comesNext(candidate)) return;
      const el = spare();
      el.volume = state.volume ?? 1;
      el.src = read.tracks[t].file;
      prepared = { ...candidate, el };
      if (read !== entry) {
        markPosition();
        save(); // the queue panel shows the release as read
      }
    } catch {
      // left to playAt
    } finally {
      if (preparing === token) preparing = null;
    }
  }

  // The prepared track becomes the current one, at once or with a crossfade of `fadeSeconds`.
  async function startPrepared(fadeSeconds = 0) {
    const p = prepared;
    prepared = null;
    const r = state.queue.indexOf(p.release);
    const old = audio;
    audio = p.el;
    delete audio.dataset.retried;
    state.at = { r, t: p.t };
    state.error = null;
    audio.volume = fadeSeconds ? 0 : state.volume ?? 1;
    if (audio.currentTime) audio.currentTime = 0;
    trackStarted(0);
    const playing = startPlaying();
    if (fadeSeconds) startFade(old, fadeSeconds);
    else unload(old);
    await playing;
  }

  // The crossfade: computed from the clock at each step, so a late step (the Player tab is in the
  // background) makes it coarser, never longer.
  function startFade(old, seconds) {
    const start = performance.now();
    const step = () => {
      const progress = (performance.now() - start) / (seconds * 1000);
      if (progress >= 1) return finishFade();
      const { from, to } = PlayerData.fadeVolumes(progress, state?.volume ?? 1);
      old.volume = from;
      audio.volume = to;
    };
    fade = { old, timer: setInterval(step, 50) };
    step();
  }
  function finishFade() {
    if (!fade) return;
    clearInterval(fade.timer);
    unload(fade.old);
    fade = null;
    audio.volume = state?.volume ?? 1;
  }

  // The prepared track is used when it's the one asked for from the start (Next, a click in the
  // queue), so that change is instant too.
  function preparedIs(at) {
    return Boolean(prepared) && state.queue[at.r] === prepared.release && PlayerData.firstPlayable(prepared.release, at.t) === prepared.t;
  }

  async function playAt(at, pos = 0) {
    finishFade();
    if (pos === 0 && preparedIs(at)) return startPrepared();
    dropPrepared(); // not what plays now: prepared again near this track's end
    state.at = at;
    state.error = null;
    const seen = layout;
    let r = await fresh(at.r);
    if (seen !== layout) return playAt(state.at, pos); // shuffled meanwhile: state.at moved with it
    let t = PlayerData.firstPlayable(r, at.t);
    if (t == null) {
      const after = afterFailure({ r: at.r, t: r.tracks.length - 1 });
      if (!after) return stopAtEnd("Nothing in this release can be streamed.");
      return playAt(after);
    }
    state.at = { r: at.r, t };
    audio.src = r.tracks[t].file;
    audio.currentTime = pos;
    audio.volume = state.volume ?? 1;
    trackStarted(pos);
    await startPlaying();
  }

  // What comes after a track that can't be played: never that one again for repeat one, and with
  // repeat all round to the start only once until something plays, so a queue that's offline or
  // can't be streamed doesn't make requests for ever.
  function afterFailure(from) {
    const at = PlayerData.next(state.queue, from, continueQueue);
    if (at || state.repeat !== "all" || wrapped) return at;
    wrapped = true;
    return PlayerData.following(state.queue, from, continueQueue, "all");
  }

  // A new queue: with shuffle on, the track asked for plays first and the rest is shuffled behind
  // it, without holding up the answer.
  async function playNew(at) {
    shuffleRun += 1;
    const { queue } = state;
    try {
      await playAt(at);
    } finally {
      if (state?.shuffle && state.queue === queue) shuffleQueue().catch(() => {});
    }
  }

  async function shuffleQueue() {
    const run = ++shuffleRun;
    const read = await PlayerData.readAll(state.queue, async (r) => {
      if (run !== shuffleRun) return null;
      const got = await readRelease(r.url, r.key);
      fileTimes.set(got.key, Date.now());
      return got;
    });
    if (run !== shuffleRun || !state?.queue?.length) return; // off, stopped or a new queue
    // The queue may have changed while reading: shuffle what's in it now, read where it could be.
    const byKey = new Map(read.filter(PlayerData.isRead).map((r) => [r.key, r]));
    const current = state.queue.map((r) => (!PlayerData.isRead(r) && r.pick == null && byKey.has(r.key) ? PlayerData.withWas(byKey.get(r.key), r.was) : r));
    await reorder(PlayerData.shuffleTracks(current, state.at));
  }

  // The same track goes on playing; what was loaded ahead may not come next any more.
  function reorder({ queue, at }) {
    Object.assign(state, { queue, at });
    layout += 1;
    dropPrepared();
    return save();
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
      await playNew({ r: 0, t: track });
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
      await playNew({ r: at, t: 0 });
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
        await playNew({ r: 0, t: 0 });
      }
      return { added, skipped };
    },
    async toggle() {
      if (!state?.queue?.length) return;
      if (audio.paused) return commands.resume();
      finishFade();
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
      finishFade();
      audio.pause();
    },
    async next() {
      // Repeat one doesn't hold Next on the track.
      const at = state && PlayerData.following(state.queue, state.at, true, state.repeat === "all" ? "all" : null);
      if (at) await playAt(at);
    },
    async prev() {
      if (!state) return;
      if (audio.currentTime > 3) {
        finishFade();
        audio.currentTime = 0;
        return;
      }
      const at = PlayerData.previous(state.queue, state.at);
      await playAt(at ?? state.at);
    },
    async seek({ pos }) {
      if (!state) return;
      if (!audio.src) return playAt(state.at, pos);
      finishFade();
      audio.currentTime = Math.max(0, pos);
    },
    async volume({ volume }) {
      const v = Math.min(1, Math.max(0, volume));
      if (!fade) audio.volume = v; // during a crossfade its next step uses the new volume
      if (prepared) prepared.el.volume = v;
      if (state) {
        state.volume = v;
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
    async shuffle({ on } = {}) {
      if (!state?.queue?.length) return;
      const want = on ?? !state.shuffle;
      if (!want) {
        shuffleRun += 1;
        state.shuffle = false;
        return reorder(PlayerData.unshuffleTracks(state.queue, state.at));
      }
      if (state.shuffle && state.queue.some((r) => r.was)) return; // done already
      state.shuffle = true;
      await save(); // the button lights while the releases are read
      await shuffleQueue();
    },
    async repeat() {
      if (!state) return;
      state.repeat = PlayerData.nextRepeat(state.repeat);
      // What's loaded ahead may not come next now, or there's something to load where there was
      // nothing.
      if (!prepared || !comesNext(prepared)) dropPrepared();
      await save();
    },
    async stop() {
      shuffleRun += 1;
      finishFade();
      dropPrepared();
      audio.pause();
      audio.removeAttribute("src");
      state = null;
      await save();
      window.close();
    },
  };

  // The listeners are on both elements; only the current one's events count (`on`), except an
  // error in the spare while it holds the prepared track, which drops it.
  const on = (type, fn) => {
    for (const el of elements) el.addEventListener(type, (event) => (event.target === audio ? fn(event) : undefined));
  };
  for (const el of elements) {
    el.addEventListener("error", () => {
      if (prepared?.el !== el || el === audio) return;
      const tried = preparedFor;
      dropPrepared();
      preparedFor = tried; // once per track, or a broken file is loaded over and over to the end
    });
  }

  // Near the end of a track: the next one is prepared, and a crossfade starts when it's due.
  function nearTheEnd() {
    const left = audio.duration - audio.currentTime;
    if (!state || fade || !Number.isFinite(left)) return;
    if (prepared && !comesNext(prepared)) dropPrepared(); // the queue changed
    const current = release();
    const nextLength = prepared?.release.tracks[prepared.t]?.d ?? 0;
    const itself = prepared?.release === current && prepared?.t === state.at.t; // repeated: no crossfade
    const seconds = itself ? 0 : PlayerData.crossfadeLength(options, trackLength(), nextLength, prepared?.release === current);
    if (!PlayerData.shouldPrepare(left, options.crossfade ? options.crossfadeSeconds ?? PlayerData.CROSSFADE_DEFAULT : 0)) return;
    if (!prepared) return void prepareNext();
    if (seconds && left <= seconds && !audio.paused) startPrepared(seconds);
  }

  for (const type of ["play", "pause", "seeked", "loadedmetadata", "waiting", "playing"]) {
    on(type, () => {
      markPosition();
      if (type === "play" || type === "pause") showMetadata();
      save();
    });
  }
  on("pause", () => {
    // stream_end: paused after more than 30 seconds, beyond what was reported as streamed.
    if (!stat || stat.id !== track()?.id || !(audio.currentTime > 30) || !(stat.duration < audio.currentTime || stat.duration == null)) return;
    stat.duration = audio.currentTime;
    sendStat("stream_end");
  });
  on("timeupdate", () => {
    sendStatPhases();
    nearTheEnd();
    const step = audio.currentTime - listen.last;
    listen.last = audio.currentTime;
    if (step > 0 && step < 2) listen.seconds += step; // a jump (seek) isn't listening
    const key = release()?.key;
    if (!listen.counted && key && PlayerData.playedEnough(listen.seconds, audio.duration)) {
      listen.counted = true;
      countPlay(key, release());
    }
    if (!scrobble.sent && Scrobble.shouldScrobble(listen.seconds, trackLength(), scrobblePercent)) {
      scrobble.sent = true;
      sendScrobble("scrobble:add");
    }
  });
  on("playing", () => {
    if (scrobble.announced) return;
    scrobble.announced = true;
    sendScrobble("scrobble:nowPlaying");
  });
  on("ended", async () => {
    if (prepared && comesNext(prepared)) return startPrepared();
    const at = PlayerData.following(state.queue, state.at, continueQueue, state.repeat);
    if (at) await playAt(at);
    else await stopAtEnd();
  });
  on("error", async () => {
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
    const at = afterFailure(state.at);
    if (at) await playAt(at);
    else await stopAtEnd("Couldn't play this track.");
  });
  on("playing", () => {
    delete audio.dataset.retried;
    wrapped = false;
  });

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
      return browser.tabs.getCurrent().then((tab) => ({ tabId: tab?.id, windowId: tab?.windowId, shown }));
    }
    if (message?.type !== "player:do") return undefined;
    const run = commands[message.command];
    if (!run) return Promise.resolve({ error: "unknown command" });
    wrapped = false; // asked for by you: repeat all may go round again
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
    options = { ...all.player };
    scrobbling = all.scrobbling?.enabled === true;
    scrobblePercent = all.scrobbling?.percent ?? 50;
    Toolkit.watch((next) => {
      continueQueue = next.player?.continueQueue !== false;
      options = { ...next.player };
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

  // Ready once the tab has been drawn in front: from then on Firefox lets it play, so the
  // background can switch back to your tab at once. Until then its audio waits, with no error: a
  // Player tab that Firefox restored in the background at startup was never shown, so the
  // background shows it first (`shown`, in "player:where"; player-host.js). Visible, then a
  // frame: a hidden tab may still get one frame as it loads (seen 2026-12-18).
  const sendReady = () => browser.runtime.sendMessage({ type: "player:ready" }).catch(() => {});
  function markShown() {
    if (shown) return;
    shown = true;
    sendReady();
  }
  if (!browser.tabs?.getCurrent) sendReady(); // Chrome's offscreen document: plays unseen
  else if (document.visibilityState === "visible") requestAnimationFrame(markShown);
  else {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") requestAnimationFrame(markShown);
    });
  }
})();
