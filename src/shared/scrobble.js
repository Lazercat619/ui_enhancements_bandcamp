// Scrobbling to Last.fm from the persistent player (docs/plan-scrobbling.md): when a play counts,
// what is sent, signing Last.fm's requests, and the queue of scrobbles waiting to be sent. Used
// by the Player tab (player/player.js: when), the background (background/scrobble.js: sending)
// and the hub (connecting an account); unit-tested. Needs shared/md5.js and
// shared/lastfm-keys.js for requests. Defines globalThis.Scrobble.
//
// A play: { artist, track, album?, albumArtist?, trackNumber?, duration?, timestamp } (seconds
// since 1970, UTC, when the track started), named as Last.fm's track.scrobble parameters.
(() => {
  if (globalThis.Scrobble) return;

  const API = "https://ws.audioscrobbler.com/2.0/";
  const AUTH = "https://www.last.fm/api/auth/";
  // Asked for when you connect (optional, so nobody else gets a prompt on update): the API's
  // address, and in Firefox the built-in data consent's optional category for sending what you
  // listen to on Bandcamp to Last.fm (manifest data_collection_permissions.optional).
  const ORIGINS = ["https://ws.audioscrobbler.com/*"];
  const DATA_COLLECTION = ["websiteActivity"];
  const SESSION_KEY = "lastfmSession"; // storage.local { key, name }: never logged, never synced
  const QUEUE_KEY = "scrobbleQueue"; // storage.local [play]: not sent yet
  const STATUS_KEY = "lastfmStatus"; // storage.local { error, kind, at, sent }: for the hub

  // Last.fm's rules (https://www.last.fm/api/scrobbling, checked 2026-12-14): a track longer than
  // 30 s, listened to for half its length or 4 minutes, whichever comes first. The share of the
  // track is the hub's setting (scrobbling.percent, 10 to 100, 50 by default); the 4 minutes and
  // 30 s stay, as in Web Scrobbler. Seeks don't count as listening (player.js counts the
  // seconds). Play counts have their own rule (PlayerData.playedEnough).
  const MIN_LENGTH = 30;
  const MAX_WAIT = 240;
  const shouldScrobble = (listened, duration, percent = 50) =>
    duration > MIN_LENGTH && listened >= Math.min((duration * percent) / 100, MAX_WAIT);

  // A play from the player's queue entry (PlayerData) and track. A compilation's track has its own
  // artist (Bandcamp's trackinfo `artist`): it's the track's artist, the release's the album
  // artist. A label's release often names the artist in the title instead ("Bassosula - Lake"
  // by "dream schemes audio"): split at the first " - " into artist and track (the owner's
  // choice, 2026-12-14, replacing "never split"), see splitTitle; only on a label's
  // account (release.label) since 2026-12-17: an artist's own "Sunlit Winter Taiga - Stage 1"
  // isn't "Artist - Title". A single track (key t…) has
  // no album. Null when there's nothing to name it by.
  function playOf(release, track, startedAt, duration) {
    const split = splitTitle(release, track);
    const artist = (split?.artist || track?.artist || release?.artist || "").trim();
    const title = (split?.title || track?.title || "").trim();
    if (!artist || !title) return null;
    const play = { artist, track: title };
    const album = String(release.key ?? "").startsWith("a") ? (release.title || "").trim() : "";
    if (album) {
      play.album = album;
      if (release.artist && release.artist.trim() !== artist) play.albumArtist = release.artist.trim();
      if (track.n > 0) play.trackNumber = track.n;
    }
    if (duration > 0 && Number.isFinite(duration)) play.duration = Math.round(duration);
    play.timestamp = Math.floor(startedAt / 1000);
    return play;
  }

  // "Artist - Title" in a track's title: { artist, title }, or null to send the title as it is.
  // Split when the title starts with the track's own artist, or, with no track artist, when
  // the release is on a label's account (release.label) and every track is named that way (so
  // "Love - Hate" on an ordinary album stays). Label only: the owner, 2026-12-17, after an
  // artist's album (Nansei 12 remake, "Matsu Kago's Theme - Pinecone Riot - Boss 1") got a
  // different bogus artist on each track.
  const SEP = " - ";
  function partsOf(title) {
    const text = String(title ?? "").trim();
    const at = text.indexOf(SEP);
    if (at <= 0) return null;
    const artist = text.slice(0, at).trim();
    const rest = text.slice(at + SEP.length).trim();
    return artist && rest ? { artist, title: rest } : null;
  }
  function splitTitle(release, track) {
    const parts = partsOf(track?.title);
    if (!parts) return null;
    const own = (track?.artist || "").trim();
    if (own) return parts.artist.toLowerCase() === own.toLowerCase() ? { artist: own, title: parts.title } : null;
    if (!release?.label) return null;
    const tracks = (release?.tracks ?? []).filter((t) => t?.title);
    return tracks.every((t) => partsOf(t.title)) ? parts : null;
  }

  // ---- Requests -------------------------------------------------------------------------------

  // Last.fm's signature: md5 of every parameter but format and callback, sorted by name, each name
  // followed by its value, then the shared secret (https://www.last.fm/api/authspec, section 8).
  function sign(params, secret) {
    const text = Object.keys(params).filter((k) => k !== "format" && k !== "callback").sort()
      .map((k) => k + params[k]).join("");
    return Md5.hex(text + secret);
  }

  // A method's parameters with the API key, the session key (sk) if any, the signature and
  // format=json, as strings.
  function signed(method, params, keys, sk = null) {
    const all = { method, api_key: keys.apiKey };
    for (const [k, v] of Object.entries(params ?? {})) if (v != null && v !== "") all[k] = String(v);
    if (sk) all.sk = sk;
    all.api_sig = sign(all, keys.secret);
    all.format = "json";
    return all;
  }

  // Last.fm's error codes (https://www.last.fm/api/errorcodes): what to do with the request.
  // session: the user's session was revoked (forget it, connect again); key: this extension's
  // API key was refused (suspended, or the owner's Pro lapsed: keep the scrobbles, say so);
  // retry: Last.fm or the network is down, or asks to slow down; drop: Last.fm will never accept
  // this request as it is (bad parameters).
  function errorKind(code) {
    if (code === 9) return "session";
    if (code === 10 || code === 13 || code === 26) return "key";
    if (code === 0 || code === 8 || code === 11 || code === 16 || code === 29 || code < 0) return "retry";
    return "drop";
  }

  class LastfmError extends Error {
    constructor(code, message) {
      super(message || `Last.fm error ${code}`);
      this.code = code;
      this.kind = errorKind(code);
    }
  }

  // Calls a method; the answer's JSON, or throws a LastfmError (code 0: no answer; a negative
  // code: an HTTP status without Last.fm's own error). auth.* by GET, the rest by POST.
  async function call(method, params = {}, { sk = null, keys = globalThis.LastfmKeys, fetchImpl = fetch } = {}) {
    const query = new URLSearchParams(signed(method, params, keys, sk));
    const get = method.startsWith("auth.");
    let response;
    try {
      response = get ? await fetchImpl(`${API}?${query}`) : await fetchImpl(API, { method: "POST", body: query });
    } catch (err) {
      throw new LastfmError(0, `Couldn't reach Last.fm (${err.message})`);
    }
    const data = await response.json().catch(() => null);
    if (data?.error) throw new LastfmError(Number(data.error), data.message);
    if (!response.ok || !data) throw new LastfmError(-(response.status || 1), `Last.fm answered HTTP ${response.status}`);
    return data;
  }

  const available = (keys = globalThis.LastfmKeys) => Boolean(keys?.apiKey && keys?.secret);
  const authUrl = (token, keys = globalThis.LastfmKeys) => `${AUTH}?api_key=${encodeURIComponent(keys.apiKey)}&token=${encodeURIComponent(token)}`;

  // ---- The queue ------------------------------------------------------------------------------

  // Scrobbles that couldn't be sent yet wait in storage.local, oldest first, and go 50 to a
  // request (Last.fm's limit). They're kept for a day (the owner's choice, 2026-12-14; Last.fm
  // itself takes them for 14 days), and the queue keeps at most MAX_QUEUE, the newest.
  const BATCH = 50;
  const MAX_AGE = 24 * 60 * 60;
  const MAX_QUEUE = 2000;
  const samePlay = (a, b) => a.timestamp === b.timestamp && a.artist === b.artist && a.track === b.track;

  function prune(queue, now = Date.now()) {
    const oldest = Math.floor(now / 1000) - MAX_AGE;
    return (queue ?? []).filter((p) => p?.timestamp > oldest).slice(-MAX_QUEUE);
  }
  function enqueue(queue, play, now = Date.now()) {
    const list = (queue ?? []).filter((p) => !samePlay(p, play));
    return prune([...list, play], now);
  }
  // A batch's parameters: artist[0], track[0], timestamp[0]…
  function batchParams(plays) {
    const out = {};
    plays.forEach((play, i) => {
      for (const [k, v] of Object.entries(play)) if (v != null && v !== "") out[`${k}[${i}]`] = String(v);
    });
    return out;
  }
  // Now playing takes the same parameters without the timestamp.
  function nowPlayingParams(play) {
    const { timestamp, ...rest } = play;
    return rest;
  }

  globalThis.Scrobble = {
    API, ORIGINS, DATA_COLLECTION, SESSION_KEY, QUEUE_KEY, STATUS_KEY, BATCH, MAX_AGE, MAX_QUEUE,
    shouldScrobble, playOf, sign, signed, errorKind, LastfmError, call, available, authUrl,
    prune, enqueue, batchParams, nowPlayingParams,
  };
})();
