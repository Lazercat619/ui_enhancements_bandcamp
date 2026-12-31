// Persistent player (docs/plan-player.md), the parts without the browser: reading a release's
// tracks from its page, and moving through the queue. Used by the Player tab (player/player.js)
// and the bars; unit-tested. Defines globalThis.PlayerData.
//
// A release in the queue: { key: "a123", url, title, artist, art (cover URL), tracks: [{ n,
// title, d (seconds), id, file (stream address, or null if the artist turned streaming off),
// link (track page), artist (only when the track's differs from the release's: a compilation),
// plays (the artist's stream count so far), license (track_license_id), free (true: has a free
// download, so not limited) }],
// owned (yours), label (true when the release is on a label's account: its page has an artists
// tab; scrobbling splits "Artist - Title" only there), cap (the artist's stream limit, only when
// it applies to you), stats: { band, from } (for Bandcamp's play stats) }. Stream addresses
// expire, so the Player tab reads them again when it needs them; the stored queue keeps them only
// as a hint.
// The playing position: at = { r: index in the queue, t: index in that release's tracks }.
(() => {
  if (globalThis.PlayerData) return;

  function unescape(text) {
    return text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }

  // From a release page's HTML (its data-tralbum and data-embed), or null.
  function releaseFromHtml(html, pageUrl) {
    const match = html.match(/data-tralbum="([^"]*)"/);
    if (!match) return null;
    const data = JSON.parse(unescape(match[1]));
    // A label's page has an artists tab in its nav (an artist's doesn't).
    const nav = html.match(/id="band-navbar"[\s\S]*?<\/ol>/)?.[0] ?? "";
    return releaseFromTralbum(data, pageUrl, { label: /href="\/artists"/.test(nav) });
  }

  // { artist } when a track names its own artist, other than the release's; else nothing.
  function trackArtist(own, releaseArtist) {
    const name = typeof own === "string" ? own.trim() : "";
    return name && name !== String(releaseArtist ?? "").trim() ? { artist: name } : {};
  }

  function releaseFromTralbum(data, pageUrl, { label = false } = {}) {
    const type = data.item_type === "track" ? "t" : "a";
    const origin = new URL(data.url || pageUrl).origin;
    const tracks = (data.trackinfo ?? []).map((t, i) => ({
      n: t.track_num ?? i + 1,
      title: t.title ?? `Track ${i + 1}`,
      d: typeof t.duration === "number" ? t.duration : 0,
      id: t.track_id ?? t.id ?? null,
      file: t.file?.["mp3-128"] ?? null,
      link: t.title_link ? new URL(t.title_link, origin).href : null,
      ...trackArtist(t.artist, data.artist), // a compilation's (for scrobbling, shared/scrobble.js)
      ...(typeof t.play_count === "number" ? { plays: t.play_count } : {}),
      ...(t.track_license_id != null ? { license: t.track_license_id } : {}),
      ...(t.has_free_download ? { free: true } : {}), // not limited
    }));
    // Stream limits (asked 2026-12-18): only when on, and not for a release you own.
    const limit = data.play_cap_data?.streaming_limits_enabled && data.is_purchased !== true ? data.play_cap_data.streaming_limit : null;
    const band = data.current?.band_id ?? data.band_id;
    return {
      key: `${type}${data.id}`,
      url: data.url || pageUrl,
      featured: data.featured_track_id ?? null, // the track Bandcamp's own player starts with
      title: data.current?.title ?? tracks[0]?.title ?? "",
      artist: data.artist ?? "",
      art: data.art_id ? `https://f4.bcbits.com/img/a${String(data.art_id).padStart(10, "0")}_2.jpg` : null,
      tracks,
      ...(data.is_purchased === true ? { owned: true } : {}), // yours, for the login that read the page
      ...(label ? { label: true } : {}), // on a label's account (see scrobble.js splitTitle)
      ...(typeof limit === "number" ? { cap: limit } : {}),
      ...(band != null ? { stats: { band, from: data.playing_from ?? null } } : {}),
    };
  }

  // Stream limits and Bandcamp's play stats (asked 2026-12-18), as Bandcamp's page player does them.
  // Is this track's next play the one that reaches the artist's limit?
  const nearCap = (release, track) => Boolean(release?.cap) && !track?.free && (track?.plays ?? 0) + 1 >= release.cap;

  // The stat phases newly due at playback position `pos` of a track `duration` long (seconds),
  // given the ones already `sent` (a Set or an object): partial, thirty, complete, in that order.
  function statPhases(pos, duration, sent) {
    const done = (p) => (sent instanceof Set ? sent.has(p) : Boolean(sent?.[p]));
    const due = [];
    if (!done("partial") && duration > 0 && pos > duration * 0.1) due.push("partial");
    if (!done("thirty") && pos > 30) due.push("thirty");
    if (!done("complete") && duration > 0 && pos > duration * 0.9) due.push("complete");
    return due;
  }

  // The stat_record parameters, without the empty ones; null when they can't be made.
  function statParams(release, track, phase, ref, streamDuration = null) {
    if (!release?.stats || track?.id == null) return null;
    const params = {
      kind: "track play", track_id: track.id, track_license_id: track.license ?? null, from: release.stats.from,
      from_url: release.url, stream_duration: streamDuration, phase, reference_num: ref, band_id: release.stats.band,
    };
    return Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== ""));
  }

  // Where a play is counted toward the limit: the artist's own address, or Bandcamp's for a
  // custom domain.
  function captureUrl(releaseUrl) {
    try {
      const url = new URL(releaseUrl);
      if (url.hostname === "bandcamp.com" || url.hostname.endsWith(".bandcamp.com")) return `${url.origin}/capture_play`;
    } catch {
      // fall through
    }
    return "https://bandcamp.com/capture_play";
  }

  // A release whose page can't be read: the artist made it private, or removed it, while it's
  // still in your collection (its page answers 404 even to you; seen 2026-12-09). Bandcamp's own
  // player reads it from POST /api/player/2/player_data_web { item_type: "album" | "track",
  // item_id } (your login; 50 tracks a page, then next_cursor), each track with a streamUrl:
  // { tracklist: { itemType, itemId, title, imageId, attribution: { name }, tracks: [{ id, title,
  // artistName, duration, url, streamUrl, isStreamingDisabled, album: { url } }], nextCursor } }.
  // From its answer (the tracklist, its pages' tracks together), or null.
  function releaseFromPlayerData(tracklist, key, pageUrl) {
    const list = tracklist?.tracks ?? [];
    if (!list.length) return null;
    const tracks = list.map((t, i) => ({
      n: i + 1,
      title: t.title ?? `Track ${i + 1}`,
      d: typeof t.duration === "number" ? t.duration : 0,
      id: t.id ?? null,
      file: t.isStreamingDisabled ? null : t.streamUrl ?? null,
      link: t.url ?? null,
      ...trackArtist(t.artistName, tracklist.attribution?.name ?? list[0].artistName),
    }));
    const art = tracklist.imageId ?? list[0].artId;
    return {
      key,
      url: pageUrl || list[0].album?.url || list[0].url || "",
      featured: null,
      title: tracklist.title ?? tracks[0].title,
      artist: tracklist.attribution?.name ?? list[0].artistName ?? "",
      art: art ? `https://f4.bcbits.com/img/a${String(art).padStart(10, "0")}_2.jpg` : null,
      tracks,
    };
  }

  // Reads it (see above) for a key ("a123" / "t456"), or null. `fetch` is the caller's.
  async function readTracklist(key, pageUrl, fetchImpl = fetch) {
    const m = /^([at])(\d+)$/.exec(key ?? "");
    if (!m) return null;
    const body = { item_type: m[1] === "t" ? "track" : "album", item_id: Number(m[2]) };
    let tracklist = null;
    for (let page = 0; page < 20; page += 1) {
      const response = await fetchImpl("https://bandcamp.com/api/player/2/player_data_web", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tracklist?.nextCursor != null ? { ...body, next_cursor: tracklist.nextCursor } : body),
      });
      if (!response.ok) return null;
      const got = (await response.json())?.tracklist;
      if (!got) break;
      tracklist = tracklist ? { ...got, tracks: [...tracklist.tracks, ...(got.tracks ?? [])] } : got;
      if (got.nextCursor == null) break;
    }
    return releaseFromPlayerData(tracklist, key, pageUrl);
  }

  // An album you own, with its bonus tracks: they're on no page, not even for you, only in
  // Bandcamp's player data for your login (readTracklist; an album with 1 public track and 20
  // bonus tracks: 1 on its page, 21 there, checked 2026-12-14). Any other release, or player data
  // with no more tracks than the page, as it is.
  // Each album's player data is read once per OWNED_TTL and kept (in this page's memory, the
  // request itself while it runs), so playing more of its tracks, or queueing it again, doesn't
  // wait for the same request each time. A failed read isn't kept: the next one tries again.
  // The stream addresses kept with it are only hints, read again when needed (see the top).
  const OWNED_TTL = 30 * 60 * 1000;
  const ownedMemos = new WeakMap(); // fetchImpl → Map(key → { at, full: Promise })
  async function withOwnedTracks(release, fetchImpl = fetch, now = Date.now()) {
    if (!release?.owned || !release.key?.startsWith("a")) return release;
    let memo = ownedMemos.get(fetchImpl);
    if (!memo) ownedMemos.set(fetchImpl, (memo = new Map()));
    let read = memo.get(release.key);
    if (!read || now - read.at > OWNED_TTL) {
      read = { at: now, full: readTracklist(release.key, release.url, fetchImpl).catch(() => null) };
      memo.set(release.key, read);
    }
    const full = await read.full;
    if (!full && memo.get(release.key) === read) memo.delete(release.key);
    // Copies: the kept tracks are shared by every call, and a queue's tracks may be changed.
    return full && full.tracks.length > release.tracks.length ? { ...release, tracks: full.tracks.map((t) => ({ ...t })) } : release;
  }

  // An artist's home page (a subdomain of bandcamp.com, or the artist's own domain, at "/") as
  // their discography (<artist>/music), for the Discover page's artist pictures (player-bar.js);
  // null for anything else: a fan's profile (bandcamp.com/<name>), Bandcamp Daily, a release, any
  // other page or address.
  function artistMusicUrl(href) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(url.protocol) || url.pathname !== "/") return null;
    const host = url.hostname.toLowerCase();
    if (host === "bandcamp.com" || host === "www.bandcamp.com" || host === "daily.bandcamp.com") return null;
    url.pathname = "/music";
    url.search = "";
    url.hash = "";
    return url.href;
  }

  const playable = (release, t) => Boolean(release?.tracks?.[t]?.file);

  // Shuffled (shuffleTracks), a release's tracks are entries of their own: whose release is this
  // entry's? null when it isn't one of them.
  const splitFrom = (entry) => (entry?.was?.t != null ? entry.was.o : null);

  // The next track to play after `at`, skipping tracks that can't be streamed; across releases
  // when `continueQueue`. null at the end.
  function next(queue, at, continueQueue = true) {
    let { r, t } = at;
    for (;;) {
      t += 1;
      if (t >= (queue[r]?.tracks.length ?? 0)) {
        // Shuffled, with continueQueue off: on through the rest of the release's own tracks.
        const own = continueQueue ? null : splitFrom(queue[r]);
        if (own != null) {
          const i = queue.findIndex((x, n) => n > r && splitFrom(x) === own && playable(x, 0));
          return i < 0 ? null : { r: i, t: 0 };
        }
        if (!continueQueue || r + 1 >= queue.length) return null;
        r += 1;
        t = 0;
        if (!queue[r].tracks.length) continue;
        // a release whose stream addresses aren't read yet counts as playable: the Player tab
        // reads it when it gets there.
        if (!queue[r].tracks.some((x) => "file" in x) || playable(queue[r], t)) return { r, t };
        t -= 1;
        continue;
      }
      if (playable(queue[r], t)) return { r, t };
    }
  }

  // The previous playable track, within the release, or across releases; null at the start.
  function previous(queue, at) {
    let { r, t } = at;
    for (;;) {
      t -= 1;
      if (t < 0) {
        if (r === 0) return null;
        r -= 1;
        t = queue[r].tracks.length;
        continue;
      }
      // As in next(): a release not read yet counts as playable.
      if (playable(queue[r], t) || !queue[r].tracks.some((x) => "file" in x)) return { r, t };
    }
  }

  // The first playable track of a release at or after `t`, or null.
  function firstPlayable(release, t = 0) {
    for (let i = t; i < (release?.tracks.length ?? 0); i++) if (playable(release, i)) return i;
    return null;
  }

  // A list of releases to play one track of each (the wishlist and the new releases tab: each
  // item's featured track), { url, key, title, artist, art, pick: track id or "featured" (the
  // release's own featured track, known once its page is read) }, as queue entries not read yet:
  // the Player tab reads each when it gets there and keeps only that track (onlyPicked).
  function pickedStub(item) {
    return withFrom({
      key: item.key ?? null, url: item.url, title: item.title ?? "", artist: item.artist ?? "", art: item.art ?? null,
      pick: item.pick != null ? String(item.pick) : null,
      tracks: [{ n: 1, title: item.trackTitle || item.title || "", id: item.pick ?? null, d: 0 }],
    }, item.from);
  }
  // A queue entry's `from`: where it was queued, when that says it isn't yours ("feed",
  // "discography", "new-releases": the queue panel offers Save as playlist only for a queue not
  // all from there, asked 2026-12-09; "unowned": an album page of a release you don't own,
  // 2026-12-11). Kept when the entry is read (onlyPicked's `from`).
  const withFrom = (entry, from) => (from ? { ...entry, from } : entry);
  function onlyPicked(release, pick, from = null) {
    if (pick == null) return withFrom(release, from);
    return withFrom(picked(release, pick), from);
  }
  // `was`: a shuffled entry's place in the original order (shuffleTracks), kept when it's read.
  const withWas = (entry, was) => (was ? { ...entry, was } : entry);
  // A queue entry read again from its `release`.
  const reread = (old, release) => withWas(onlyPicked(release, old.pick, old.from), old.was);
  function picked(release, pick) {
    const id = pick === "featured" ? release.featured : pick;
    const found = id != null ? release.tracks.filter((t) => String(t.id) === String(id)) : [];
    // Not found: the first track that can be streamed (or the first track).
    const fallback = release.tracks.filter((t) => t.file).slice(0, 1);
    return { ...release, pick: String(pick), tracks: found.length ? found : fallback.length ? fallback : release.tracks.slice(0, 1) };
  }

  // Same release page? (Host and path; a trailing slash or a query doesn't count.)
  function samePage(a, b) {
    try {
      const x = new URL(a);
      const y = new URL(b);
      return x.host === y.host && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "");
    } catch {
      return false;
    }
  }

  // Not read yet: a stub (pickedStub) whose tracks have no stream addresses, not even null ones.
  const isRead = (release) => Boolean(release?.tracks?.some((t) => "file" in t));

  // A queue entry for something to add (docs/plan-queue-albums.md): a release already read (an
  // album page's, with its tracks) goes in as it is; anything else becomes a stub, whole release
  // when its pick is null.
  const entryFor = (item) => (isRead(item) ? item : pickedStub(item));

  // Is `entry` the release `item` names? By key when both have one, else by page address.
  // A single track's release (key t…, or a /track/ address), not an album.
  function isTrackRelease(x) {
    return Boolean(x?.key?.startsWith("t") || /\/track\//.test(x?.url ?? ""));
  }

  function sameRelease(entry, item) {
    // Two different tracks of one release (a shuffled queue holds each track on its own).
    const track = (x) => (x?.pick != null && x.pick !== "featured" ? String(x.pick) : null);
    if (track(entry) && track(item) && track(entry) !== track(item)) return false;
    if (entry?.key && item?.key) return entry.key === item.key;
    return Boolean(entry?.url && item?.url && samePage(entry.url, item.url));
  }

  // Repeat (the bar's button): off -> all (the queue) -> one (the track) -> off.
  const nextRepeat = (repeat) => (repeat === "all" ? "one" : repeat === "one" ? null : "all");

  // What plays by itself after `at`: with "one" the same track; else next(), and with "all" round
  // to the first track again at the end (with continueQueue off: of the release playing). null:
  // stop.
  function following(queue, at, continueQueue = true, repeat = null) {
    if (!queue?.length || !at) return null;
    if (repeat === "one") return { r: at.r, t: at.t };
    const found = next(queue, at, continueQueue);
    if (found || repeat !== "all") return found;
    const own = splitFrom(queue[at.r]);
    for (const [r, release] of queue.entries()) {
      if (!continueQueue && r !== at.r && (own == null || splitFrom(release) !== own)) continue;
      if (!release?.tracks.length) continue;
      // Not next() from t -1: that skips an unread first entry, which counts as playable.
      if (!release.tracks.some((x) => "file" in x)) return { r, t: 0 };
      const t = firstPlayable(release);
      if (t != null) return { r, t };
    }
    return null;
  }

  // Shuffle (asked 2026-12-09): every track of the queue in random order, each its own entry (a
  // release with only that track, pick = its id, as a track queued from the feed), the track
  // playing first (it keeps playing). Releases whose tracks aren't read yet (isRead false, pick
  // null) can't be split: they stay whole, after the shuffled tracks. Each entry gets `was`, what
  // unshuffleTracks needs to put the order back, rather than the state keeping a second queue:
  // { o: its entry's place, t: the track's, n: the entry's track count, pick: the entry's pick }
  // (a whole one only { o }). Returns { queue (a new array), at }. Fisher–Yates; `random` is the
  // caller's (tests pass their own).
  function shuffleTracks(queue, at, random = Math.random) {
    // Shuffled already: from the original order, or `was` would record the shuffled one.
    if (queue?.some((r) => r.was)) ({ queue, at } = unshuffleTracks(queue, at));
    const singles = [];
    const whole = [];
    let now = null;
    (queue ?? []).forEach((r, ri) => {
      if (!isRead(r) && r.pick == null) {
        const entry = { ...r, was: { o: ri } };
        if (ri === at?.r) now = entry;
        else whole.push(entry);
        return;
      }
      r.tracks.forEach((t, ti) => {
        const entry = { ...r, pick: t.id != null ? String(t.id) : r.pick, tracks: [t], was: { o: ri, t: ti, n: r.tracks.length, pick: r.pick ?? null } };
        if (ri === at?.r && ti === at?.t) now = entry;
        else singles.push(entry);
      });
    });
    for (let i = singles.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [singles[i], singles[j]] = [singles[j], singles[i]];
    }
    if (!now) return { queue: [...singles, ...whole], at: { r: 0, t: 0 } };
    return { queue: [now, ...singles, ...whole], at: { r: 0, t: now.was.t == null ? at.t : 0 } };
  }

  // The order from before shuffleTracks; the track playing stays the one playing. A release with
  // tracks removed since stays as its remaining tracks, one each: merged, the next read of its
  // page would bring the removed ones back and move the places. Entries added since (no `was`) go
  // at the end. Returns { queue (a new array), at }.
  function unshuffleTracks(queue, at) {
    const playing = queue?.[at?.r];
    const groups = new Map();
    const added = [];
    for (const entry of queue ?? []) {
      if (!entry.was) added.push(entry);
      else if (groups.has(entry.was.o)) groups.get(entry.was.o).push(entry);
      else groups.set(entry.was.o, [entry]);
    }
    const out = [];
    let now = null;
    const keep = (entry) => {
      if (entry === playing) now = { r: out.length, t: at.t };
      const { was, ...rest } = entry;
      out.push(was ? rest : entry);
    };
    for (const o of [...groups.keys()].sort((a, b) => a - b)) {
      const items = groups.get(o).sort((a, b) => a.was.t - b.was.t);
      const { was: { t, n, pick }, ...first } = items[0];
      if (t == null || items.length !== n) {
        items.forEach(keep);
        continue;
      }
      if (items.includes(playing)) now = { r: out.length, t: items.indexOf(playing) };
      out.push({ ...first, pick, tracks: items.flatMap((x) => x.tracks) });
    }
    added.forEach(keep);
    return { queue: out, at: now ?? { r: 0, t: 0 } };
  }

  // Before shuffling: each whole release not read yet, read with `read(entry)` (→ a release or
  // null), `lanes` at a time. One that can't be read stays as it was. Returns a new queue.
  async function readAll(queue, read, lanes = 4) {
    const out = [...(queue ?? [])];
    const todo = out.map((r, i) => (!isRead(r) && r.pick == null ? i : -1)).filter((i) => i >= 0);
    const work = async () => {
      for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
        const got = await Promise.resolve().then(() => read(out[i])).catch(() => null);
        if (got?.tracks?.length) out[i] = withWas(withFrom(got, out[i].from), out[i].was);
      }
    };
    await Promise.all(Array.from({ length: Math.min(lanes, todo.length) }, work));
    return out;
  }

  // `entries` (queue entries, entryFor) added to the end of `queue`, without the ones already in
  // it or repeated in `entries`. Returns { queue (a new array), added, skipped }.
  function appendNew(queue, entries) {
    const out = [...(queue ?? [])];
    let added = 0;
    let skipped = 0;
    for (const entry of entries) {
      if (out.some((x) => sameRelease(x, entry))) skipped += 1;
      else {
        out.push(entry);
        added += 1;
      }
    }
    return { queue: out, added, skipped };
  }

  // What a play button does while the player has a queue (docs/plan-queue-albums.md, "Play
  // while a queue is playing"). `clicked`: { key, url, track (index in the release's tracks),
  // trackId, pick (one-track lists: a track id, or "featured") }. Returns "toggle" (it's the
  // release playing now, at the same track or none given), "replace" (clear the queue and play
  // it), { jump: { r, t } } (it's in the queue: play it there), or "ask" (the queue has more than
  // one release and this isn't one of them). A whole album asked for (no pick) isn't "in the
  // queue" when only one of its tracks is (a featured track from the feed or the wishlist): it's
  // played as a release not queued. (A single track's release is whole either way.)
  function playDecision(queue, at, clicked) {
    if (!queue?.some((x) => x.was)) return decide(queue, at, clicked);
    // Shuffled: decided on the original order (the album playing is still that album, and one
    // release queued is still one), then a jump goes to where that track is now.
    const back = unshuffleTracks(queue, at);
    const decision = decide(back.queue, back.at, clicked);
    if (!decision.jump) return decision;
    const { tracks } = back.queue[decision.jump.r];
    const whole = queue.findIndex((x) => x.tracks === tracks);
    if (whole >= 0) return { jump: { r: whole, t: decision.jump.t } };
    const track = tracks[decision.jump.t] ?? tracks[0];
    const r = queue.findIndex((x) => x.tracks.includes(track));
    return { jump: { r, t: queue[r].tracks.indexOf(track) } };
  }
  function decide(queue, at, clicked) {
    if (!queue?.length) return "replace";
    const partOf = (x) => x.pick != null && clicked.pick == null && !isTrackRelease(x) && !isTrackRelease(clicked);
    // clicked.only: that one track and nothing more (the feed's cover with its track lists off,
    // asked 2026-12-09): the release queued whole isn't it, or playing it would go on through
    // the whole release.
    const whole = (x) => clicked.only && clicked.pick != null && x.pick == null && !isTrackRelease(x);
    const r = queue.findIndex((x) => sameRelease(x, clicked) && !partOf(x) && !whole(x));
    if (r < 0) return queue.length > 1 ? "ask" : "replace";
    const release = queue[r];
    let t = null;
    if (release.pick != null) t = 0; // one track of it is queued: that one
    else if (clicked.track != null) t = clicked.track;
    else if (isRead(release)) {
      const id = clicked.trackId ?? (clicked.pick === "featured" ? release.featured : clicked.pick);
      if (id != null) {
        const found = release.tracks.findIndex((x) => String(x.id) === String(id));
        if (found >= 0) t = found;
      }
    }
    if (r === at?.r) return t == null || t === at.t ? "toggle" : { jump: { r, t } };
    return { jump: { r, t: t ?? 0 } };
  }

  // Where the position is now: the stored position moves on with the clock while playing.
  function positionNow(state, now = Date.now()) {
    if (!state) return 0;
    const pos = state.pos ?? 0;
    return state.playing && state.posAt ? pos + (now - state.posAt) / 1000 : pos;
  }

  function time(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  // Play counts, storage.local "plays": { "a123": { n: plays, at: last played (ms) } }, a play
  // being one track of the release listened to long enough (the Player tab counts them; the
  // collection toolkit view sorts by them). Long enough: 30 seconds, or half of a shorter track.
  const PLAYS_KEY = "plays";
  const playedEnough = (seconds, duration) => seconds >= Math.min(30, duration > 0 ? duration / 2 : 30);
  // With `release` (the queue entry played), its title, artist, address and picture are kept too
  // (t, a, u, art), to name it in the Recently played list; a missing one leaves what was there.
  function addPlay(plays, key, now = Date.now(), release = null) {
    const was = plays?.[key];
    const names = Object.entries({ t: release?.title, a: release?.artist, u: release?.url, art: release?.art }).filter(([, v]) => v);
    return { ...plays, [key]: { ...was, ...Object.fromEntries(names), n: (was?.n ?? 0) + 1, at: now } };
  }

  // Seamless playback and crossfade (docs/plan-seamless-playback.md). The Player tab loads the next
  // track in a second <audio> once the one playing has PREPARE_AHEAD seconds (plus the crossfade)
  // left. `prepared`: { release (the queue entry object itself), t }; it's still what comes next
  // only while that same entry is next in the queue, so any change to the queue (remove, shuffle,
  // a new queue: new objects) makes it not match, and the track change is made as without it.
  const PREPARE_AHEAD = 30;
  const CROSSFADE_DEFAULT = 4; // seconds, as in settings.js (player.crossfadeSeconds)
  const shouldPrepare = (timeLeft, fadeSeconds = 0) => Number.isFinite(timeLeft) && timeLeft <= PREPARE_AHEAD + fadeSeconds;
  function preparedMatches(queue, at, continueQueue, prepared, repeat = null) {
    if (!prepared || !queue?.length || !at) return false;
    const n = following(queue, at, continueQueue, repeat);
    return Boolean(n) && queue[n.r] === prepared.release && firstPlayable(queue[n.r], n.t) === prepared.t;
  }
  // The crossfade's length in seconds for one track change, 0 for none: when it's off, between
  // tracks of the same release with crossfadeSkipAlbum, or when either track is shorter than
  // twice the period (or its length isn't known).
  function crossfadeLength(options, currentLength, nextLength, sameRelease) {
    if (!options?.crossfade) return 0;
    const seconds = Math.min(12, Math.max(1, Math.round(Number(options.crossfadeSeconds)) || CROSSFADE_DEFAULT));
    if (options.crossfadeSkipAlbum && sameRelease) return 0;
    if (!(currentLength >= 2 * seconds) || !(nextLength >= 2 * seconds)) return 0;
    return seconds;
  }
  // Equal-power volumes at `progress` (0 to 1) through a crossfade: the loudness doesn't dip in
  // the middle as with straight lines.
  function fadeVolumes(progress, volume = 1) {
    const p = Math.min(1, Math.max(0, progress));
    const round = (x) => Math.min(1, Math.max(0, Math.round(x * 1e6) / 1e6));
    return { from: round(Math.cos((p * Math.PI) / 2) * volume), to: round(Math.sin((p * Math.PI) / 2) * volume) };
  }

  // Does a key event's composedPath() include something that uses Space itself? The player bar
  // leaves Space to it. Not plain links: Space on one only scrolls the page.
  const SPACE_USERS = "input, textarea, select, button, summary, audio, video, iframe, embed, object, " +
    ["button", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "combobox", "listbox",
      "textbox", "searchbox", "slider", "spinbutton", "treeitem"].map((role) => `[role="${role}"]`).join(", ");
  // The path also holds shadow roots, the document and the window, which have no matches().
  const usesSpace = (path) => path.some((node) => Boolean(node.isContentEditable || node.matches?.(SPACE_USERS)));

  globalThis.PlayerData = {
    PREPARE_AHEAD, CROSSFADE_DEFAULT, shouldPrepare, preparedMatches, crossfadeLength, fadeVolumes,
    releaseFromHtml, releaseFromTralbum, releaseFromPlayerData, readTracklist, withOwnedTracks, artistMusicUrl, next, previous, firstPlayable, positionNow, time, pickedStub, onlyPicked, PLAYS_KEY, playedEnough, addPlay,
    nearCap, statPhases, statParams, captureUrl,
    samePage, sameRelease, isRead, entryFor, appendNew, shuffleTracks, unshuffleTracks, readAll, playDecision, withFrom, withWas, reread, nextRepeat, following, usesSpace,
  };
})();
