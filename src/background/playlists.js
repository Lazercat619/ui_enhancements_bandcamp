// Editing your Bandcamp playlists (docs/plan-playlists.md) through Bandcamp's Subsonic server,
// the one its Fan settings offer to apps like Feishin. Bandcamp's website shows playlists but
// can't edit them; Subsonic's playlist methods can. This background service alone holds the
// Subsonic login and talks to the server; pages ask it with "playlist:*" messages.
//
// What Bandcamp's server does (checked live 2026-12-09, and by plex_toolkit's ADR-0029 on
// 2026-12-06):
// - https://bandcamp.com/api/subsonic/rest/<method>.view, the ".view" needed (getPlaylist
//   without it answers {"error": true, "error_message": "bad version"}, Bandcamp's answer for a
//   method it doesn't know). Sent as a POST form; f=json.
// - Login: only Subsonic's salted token (t = md5(password + s)); anything else, and a wrong
//   token, is an HTTP 500 with an empty body. The Bandcamp login cookie isn't accepted.
// - **Its bug: a parameter sent more than once keeps only its last value.** Standard Subsonic
//   clients repeat songId, so saving a reordered playlist cuts it to one track (83 tracks to 1 in
//   plex_toolkit). Every list goes out as name[] (songId[]=…&songId[]=…), which keeps the whole
//   list in order (209 tracks checked), and every save is read back and compared.
// - createPlaylist with playlistId and songId[] replaces the whole track list (how reordering
//   and removing are done); with no songId[] it empties the playlist, so an empty list is never
//   sent for an existing playlist. updatePlaylist sets name and comment (ignores public) and
//   appends songIdToAdd[]. New playlists are private. Duplicates are accepted.
// - Ids are Bandcamp's own: pl:<playlist id>, a:<album id>, t:<track id>. getAlbum and getSong
//   answer only for releases in your collection (not found, code 70, otherwise), which is how
//   "owned tracks only" is checked.
//
// The login (username and password generated on Bandcamp's settings page): read with your
// Bandcamp login from POST api/subsonic_credentials/1/current (no crumb), kept in
// storage.session (memory only, gone when Firefox closes; content scripts can't read it), read
// again when missing or when the server refuses it. Generated only when the hub's switch is
// turned on and you have none (generate replaces an existing login, which would break your
// other Subsonic apps), with the crumb from the settings page sent as the X-BC-Crumb header.
// Logged out, Bandcamp answers AccessError.
//
// Backups: before each edit the extension makes, the playlist as it was goes to storage.local
// "playlistBackup:<playlist id>", replacing that playlist's previous one (one per playlist). The
// hub lists them and restores one ("playlist:restore"). User data: never cleared with the caches.
(() => {
  const API = "https://bandcamp.com/api/subsonic/rest/";
  const CREDENTIALS = "https://bandcamp.com/api/subsonic_credentials/1/";
  const SETTINGS_PAGE = "https://bandcamp.com/settings?pane=fan";
  const VERSION = "1.16.1";
  const CLIENT = "ui-enhancements-bandcamp";
  const LOGIN_KEY = "subsonicLogin"; // storage.session
  const BACKUP = "playlistBackup:";
  const GAP = 250; // ms between two requests to Bandcamp

  function fail(message, code = null) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  // ---- Pure helpers (unit-tested) ----------------------------------------------------------

  // The crumbs of a Bandcamp page (<meta id="js-crumbs-data" data-crumbs="{…}">), or {}.
  function crumbsOf(html) {
    const match = /<meta[^>]*id="js-crumbs-data"[^>]*data-crumbs="([^"]*)"/.exec(html) ?? /data-crumbs="([^"]*)"[^>]*id="js-crumbs-data"/.exec(html);
    if (!match) return {};
    try {
      return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
    } catch {
      return {};
    }
  }

  // The request's form: its parameters ([name, value] pairs, lists already under "name[]"),
  // then the login.
  function form(params, login, salt) {
    const body = new URLSearchParams();
    for (const [name, value] of params) body.append(name, String(value));
    body.append("u", login.username);
    body.append("t", Md5.hex(login.password + salt));
    body.append("s", salt);
    body.append("v", VERSION);
    body.append("c", CLIENT);
    body.append("f", "json");
    return body;
  }

  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

  // What an edit changes, for the backup's note: "before removing 2 tracks, reordering and
  // renaming". before: the track ids now; after: the ones to save.
  function describeEdit(before, after, { renamed = false, described = false } = {}) {
    const parts = [];
    const count = (list) => list.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map());
    const was = count(before);
    const will = count(after);
    let removed = 0;
    let added = 0;
    for (const [id, n] of was) removed += Math.max(0, n - (will.get(id) ?? 0));
    for (const [id, n] of will) added += Math.max(0, n - (was.get(id) ?? 0));
    if (removed) parts.push(`removing ${plural(removed, "track")}`);
    if (added) parts.push(`adding ${plural(added, "track")}`);
    // Reordered: the tracks in both lists aren't in the same order in each.
    const kept = (list, other) => {
      const left = count(other);
      const out = [];
      for (const id of list) {
        const n = left.get(id) ?? 0;
        if (n > 0) {
          left.set(id, n - 1);
          out.push(id);
        }
      }
      return out;
    };
    if (kept(before, after).join() !== kept(after, before).join()) parts.push("reordering");
    if (renamed) parts.push("renaming");
    if (described) parts.push("changing the description");
    if (!parts.length) return "before saving";
    return `before ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}`;
  }

  // What Bandcamp stored differently from what was sent: a list of problems, empty if none.
  function differences(sent, saved) {
    const problems = [];
    const ids = saved.songs.map((s) => s.id);
    if (sent.songIds && ids.join() !== sent.songIds.join()) {
      problems.push(ids.length !== sent.songIds.length ? `it has ${plural(ids.length, "track")} where ${sent.songIds.length.toLocaleString()} were sent` : "its tracks are in another order");
    }
    if (sent.name != null && saved.playlist.name !== sent.name) problems.push("its name differs");
    if (sent.comment != null && (saved.playlist.comment ?? "") !== sent.comment) problems.push("its description differs");
    return problems;
  }

  // ---- Requests ----------------------------------------------------------------------------

  // One request at a time, GAP apart: user actions are few, but a queue saved as a playlist
  // resolves its releases one by one.
  let lane = Promise.resolve();
  let lastAt = 0;
  function inLane(task) {
    const run = lane.then(async () => {
      const wait = lastAt + GAP - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        return await task();
      } finally {
        lastAt = Date.now();
      }
    });
    lane = run.catch(() => {});
    return run;
  }

  // Your Subsonic login from Bandcamp's settings: { has, username, password }. Throws "logged-out".
  async function readCurrent() {
    const response = await inLane(() => fetch(CREDENTIALS + "current", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}",
    }));
    if (!response.ok) throw fail(`Bandcamp's settings answered HTTP ${response.status}`);
    const data = await response.json().catch(() => null);
    if (data?.__api_special__) {
      if (/AccessError/.test(data.error_type ?? "")) throw fail("You're not logged in to Bandcamp in this browser.", "logged-out");
      throw fail(`Bandcamp refused (${data.error_type ?? "unknown error"})`);
    }
    if (!data || typeof data !== "object") throw fail("Bandcamp's settings didn't answer as expected (did they change?)");
    const has = Boolean(data.has_credentials && data.username && data.password);
    return { has, username: has ? String(data.username) : null, password: has ? String(data.password) : null };
  }

  // Makes a Subsonic login, as the settings page's Generate button does. Only called after
  // readCurrent said there's none: on an account with one, it would replace it.
  async function generateLogin() {
    const page = await inLane(() => fetch(SETTINGS_PAGE, { credentials: "include" }));
    if (!page.ok) throw fail(`Bandcamp's settings page answered HTTP ${page.status}`);
    const crumb = crumbsOf(await page.text())["api/subsonic_credentials/1/generate"];
    if (!crumb) throw fail("Bandcamp's settings page has no Subsonic section for this account (or it changed).");
    const response = await inLane(() => fetch(CREDENTIALS + "generate", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-BC-Crumb": crumb }, body: "{}",
    }));
    const data = await response.json().catch(() => null);
    if (!data?.username || !data?.password) {
      throw fail(`Bandcamp didn't make a Subsonic login (${data?.error_type ?? data?.error_message ?? `HTTP ${response.status}`}).`);
    }
    return { username: String(data.username), password: String(data.password) };
  }

  const remember = (login) => browser.storage.session.set({ [LOGIN_KEY]: { username: login.username, password: login.password } });
  const forget = () => browser.storage.session.remove(LOGIN_KEY);

  async function login({ fresh = false } = {}) {
    if (!fresh) {
      const { [LOGIN_KEY]: kept } = await browser.storage.session.get(LOGIN_KEY);
      if (kept?.username && kept?.password) return kept;
    }
    const current = await readCurrent();
    if (!current.has) {
      await forget();
      throw fail("You have no Subsonic login on Bandcamp: make one in the extension's settings (Edit playlists).", "no-login");
    }
    await remember(current);
    return current;
  }

  // One Subsonic call: the subsonic-response object of an "ok" answer. A refused login (HTTP 500)
  // is tried once more with the login read again (it may have been regenerated on Bandcamp).
  async function call(method, params = [], again = true) {
    const who = await login();
    const salt = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const response = await inLane(() => fetch(`${API}${method}.view`, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form(params, who, salt),
    }));
    if (response.status === 500) {
      if (again) {
        await forget();
        await login({ fresh: true });
        return call(method, params, false);
      }
      throw fail("Bandcamp's Subsonic server refused the login: check it in the extension's settings (Edit playlists).", "no-login");
    }
    if (!response.ok) throw fail(`Bandcamp's Subsonic server answered HTTP ${response.status}`);
    const data = await response.json().catch(() => null);
    if (data?.error === true) throw fail(`Bandcamp's Subsonic server doesn't offer ${method} (did it change?)`);
    const body = data?.["subsonic-response"];
    if (!body) throw fail("Bandcamp's Subsonic server didn't answer as expected (did it change?)");
    if (body.status !== "ok") {
      if (body.error?.code === 70) throw fail("Bandcamp's Subsonic server has no such item.", "not-found");
      throw fail(`Bandcamp's Subsonic server failed: ${body.error?.message ?? "no reason given"}`);
    }
    return body;
  }

  // ---- Playlists -----------------------------------------------------------------------------

  const songOf = (e) => ({ id: String(e.id), title: e.title ?? "", artist: e.artist ?? "", album: e.album ?? "", albumId: e.albumId ?? null, duration: e.duration ?? 0, coverArt: e.coverArt ?? null });
  const playlistOf = (p) => ({
    id: String(p.id), name: p.name ?? "", comment: p.comment ?? "", songCount: p.songCount ?? 0, duration: p.duration ?? 0,
    changed: p.changed ?? "", created: p.created ?? "", public: Boolean(p.public), coverArt: p.coverArt ?? null,
  });
  const validId = (id) => /^pl:\d+$/.test(String(id ?? ""));
  const validSongs = (ids) => Array.isArray(ids) && ids.every((id) => /^t:\d+$/.test(String(id)));

  async function list() {
    const body = await call("getPlaylists");
    return { playlists: (body.playlists?.playlist ?? []).map(playlistOf) };
  }

  async function read(id) {
    if (!validId(id)) throw fail("not a playlist id");
    const body = await call("getPlaylist", [["id", id]]);
    const raw = body.playlist;
    if (!raw?.id) throw fail("Bandcamp's Subsonic server didn't answer the playlist (did it change?)");
    return { playlist: playlistOf(raw), songs: (raw.entry ?? []).map(songOf) };
  }

  async function backUp(current, kind, note) {
    const p = current.playlist;
    await browser.storage.local.set({
      [BACKUP + p.id]: {
        id: p.id, name: p.name, comment: p.comment, changed: p.changed, at: Date.now(), kind, note,
        tracks: current.songs.map((s) => ({ id: s.id, title: s.title, artist: s.artist, album: s.album })),
      },
    });
  }

  function checkSaved(sent, saved) {
    const problems = differences(sent, saved);
    if (problems.length) {
      throw fail(`Bandcamp saved the playlist differently: ${problems.join("; ")}. Check it; the playlist as it was before is in the extension's settings (Edit playlists → Backups).`);
    }
  }

  // Ops that change a playlist run one at a time (their requests already do).
  let ops = Promise.resolve();
  function exclusive(task) {
    const run = ops.then(task);
    ops = run.catch(() => {});
    return run;
  }

  // Saves the playlist page's editor: { id, name, comment, songIds, changed (when the page read
  // it) } → the playlist as Bandcamp has it now.
  function save({ id, name, comment = "", songIds, changed }) {
    return exclusive(async () => {
      name = String(name ?? "").trim();
      comment = String(comment ?? "");
      if (!name) throw fail("A playlist needs a name.");
      if (!validSongs(songIds)) throw fail("bad track list");
      if (!songIds.length) throw fail("A playlist needs at least one track (Delete playlist removes it).");
      const current = await read(id);
      if (changed && current.playlist.changed !== changed) {
        throw fail(`“${current.playlist.name}” was changed elsewhere (in Bandcamp's app or another tab) since this page read it: reload the page, then make your changes again.`, "conflict");
      }
      const before = current.songs.map((s) => s.id);
      const tracks = before.join() !== songIds.join();
      const details = current.playlist.name !== name || current.playlist.comment !== comment;
      if (!tracks && !details) return current;
      await backUp(current, "edit", describeEdit(before, songIds, { renamed: current.playlist.name !== name, described: current.playlist.comment !== comment }));
      if (tracks) await call("createPlaylist", [["playlistId", id], ...songIds.map((s) => ["songId[]", s])]);
      if (details) await call("updatePlaylist", [["playlistId", id], ["name", name], ["comment", comment]]);
      const saved = await read(id);
      checkSaved({ songIds, name, comment }, saved);
      return saved;
    });
  }

  // A new playlist (private): { name, comment, songIds (may be empty) } → it, as saved.
  function create({ name, comment = "", songIds = [] }) {
    return exclusive(async () => {
      name = String(name ?? "").trim();
      if (!name) throw fail("A playlist needs a name.");
      if (!validSongs(songIds)) throw fail("bad track list");
      const body = await call("createPlaylist", [["name", name], ...songIds.map((s) => ["songId[]", s])]);
      const id = body.playlist?.id;
      if (!validId(id)) throw fail("Bandcamp's Subsonic server didn't answer the new playlist (did it change?)");
      if (comment) await call("updatePlaylist", [["playlistId", id], ["name", name], ["comment", String(comment)]]);
      const saved = await read(id);
      checkSaved({ songIds, name, comment: comment ? String(comment) : null }, saved);
      return saved;
    });
  }

  // Adds tracks to the end: { id, songIds, duplicates: "ask" | "add" | "skip" } → { added,
  // playlist } or, with "ask" and some already in it, { duplicates: n, total, name } (nothing
  // changed: the page asks, then sends "add" or "skip").
  function add({ id, songIds, duplicates = "ask" }) {
    return exclusive(async () => {
      if (!validSongs(songIds) || !songIds.length) throw fail("no tracks to add");
      const current = await read(id);
      const have = new Set(current.songs.map((s) => s.id));
      const already = songIds.filter((s) => have.has(s));
      if (already.length && duplicates === "ask") return { duplicates: already.length, total: songIds.length, name: current.playlist.name };
      const adding = duplicates === "skip" ? songIds.filter((s) => !have.has(s)) : songIds;
      if (!adding.length) return { added: 0, playlist: current.playlist };
      const before = current.songs.map((s) => s.id);
      await backUp(current, "add", describeEdit(before, [...before, ...adding]));
      await call("updatePlaylist", [["playlistId", id], ...adding.map((s) => ["songIdToAdd[]", s])]);
      const saved = await read(id);
      checkSaved({ songIds: [...before, ...adding] }, saved);
      return { added: adding.length, playlist: saved.playlist };
    });
  }

  // Deletes a playlist (its backup kept): { id, changed }.
  // An empty playlist isn't backed up (asked 2026-12-09: nothing to restore): checked here, on
  // the playlist as read now, whatever the page thought. keepBackup false (the profile's
  // Playlists tab, asked 2026-12-09): no backup, and the playlist's backup, if any, is removed
  // once it's gone.
  function remove({ id, changed, keepBackup = true }) {
    return exclusive(async () => {
      const current = await read(id);
      if (changed && current.playlist.changed !== changed) {
        throw fail(`“${current.playlist.name}” was changed elsewhere since this page read it: reload the page first.`, "conflict");
      }
      if (keepBackup && current.songs.length) await backUp(current, "deleted", "deleted");
      await call("deletePlaylist", [["id", id]]);
      try {
        await read(id);
      } catch (err) {
        if (err.code !== "not-found") throw err;
        if (!keepBackup) await browser.storage.local.remove(BACKUP + id);
        return { ok: true };
      }
      throw fail("Bandcamp still has the playlist after deleting it.");
    });
  }

  // A release's tracks you own, as song ids: { key ("a123" / "t456"), trackIds (only these, in
  // this order), pick (one track: an id, or "featured"), url (its page, for "featured") } →
  // { owned, songIds }. Not in your collection: { owned: false, songIds: [] }, or with the hub's
  // "tracks you don't own" setting on, { owned: false, songIds } from unowned().
  async function resolve({ key, trackIds = null, pick = null, url = null }) {
    if (!/^[at]\d+$/.test(key ?? "")) return { owned: false, songIds: [] };
    try {
      if (key[0] === "t") {
        await call("getSong", [["id", `t:${key.slice(1)}`]]);
        return { owned: true, songIds: [`t:${key.slice(1)}`] };
      }
      const body = await call("getAlbum", [["id", `a:${key.slice(1)}`]]);
      const songs = (body.album?.song ?? []).map((s) => String(s.id));
      let wanted = null;
      if (Array.isArray(trackIds)) wanted = trackIds.map((t) => `t:${t}`);
      else if (pick === "featured" && url) {
        // A custom domain the extension can't read makes the fetch throw: then the first song.
        const page = await inLane(() => fetch(url, { credentials: "include" })).catch(() => null);
        const featured = page?.ok ? PlayerData.releaseFromHtml(await page.text(), url)?.featured : null;
        wanted = [featured != null ? `t:${featured}` : songs[0]].filter(Boolean);
      } else if (pick != null && pick !== "featured") wanted = [`t:${pick}`];
      const mine = new Set(songs);
      return { owned: true, songIds: wanted ? wanted.filter((s) => mine.has(s)) : songs };
    } catch (err) {
      if (err.code !== "not-found") throw err;
      if (!(await Toolkit.load()).playlists.anyTrack) return { owned: false, songIds: [] };
      return { owned: false, songIds: await unowned({ key, trackIds, pick, url }) };
    }
  }

  // A release you don't own, as song ids, without Subsonic (it answers only for your collection):
  // the ids given, else from its page (url).
  async function unowned({ key, trackIds, pick, url }) {
    if (key[0] === "t") return [`t:${key.slice(1)}`];
    if (Array.isArray(trackIds)) return trackIds.map((t) => `t:${t}`);
    if (pick != null && pick !== "featured") return [`t:${pick}`];
    if (!url) return [];
    const page = await inLane(() => fetch(url, { credentials: "include" })).catch(() => null);
    const release = page?.ok ? PlayerData.releaseFromHtml(await page.text(), url) : null;
    if (!release) return [];
    const ids = pick === "featured" ? [release.featured ?? release.tracks[0]?.id] : release.tracks.map((t) => t.id);
    return ids.filter((id) => id != null).map((id) => `t:${id}`);
  }

  // ---- Backups -------------------------------------------------------------------------------

  // Puts a backup back: on the playlist if it still exists (its state now is backed up first,
  // so restoring again undoes it), else as a new private playlist (the backup is then removed:
  // the playlist is back). → { id, recreated }.
  function restore({ id }) {
    return exclusive(async () => {
      if (!validId(id)) throw fail("not a playlist id");
      const { [BACKUP + id]: backup } = await browser.storage.local.get(BACKUP + id);
      if (!backup) throw fail("There's no backup of this playlist.");
      const songIds = (backup.tracks ?? []).map((t) => t.id);
      if (!songIds.length) throw fail("The backup has no tracks.");
      let current = null;
      try {
        current = await read(id);
      } catch (err) {
        if (err.code !== "not-found") throw err;
      }
      if (current) {
        const when = new Date(backup.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        await backUp(current, "restore", `before restoring the backup from ${when}`);
        await call("createPlaylist", [["playlistId", id], ...songIds.map((s) => ["songId[]", s])]);
        await call("updatePlaylist", [["playlistId", id], ["name", backup.name], ["comment", backup.comment ?? ""]]);
        checkSaved({ songIds, name: backup.name, comment: backup.comment ?? "" }, await read(id));
        return { id, recreated: false };
      }
      const body = await call("createPlaylist", [["name", backup.name], ...songIds.map((s) => ["songId[]", s])]);
      const newId = body.playlist?.id;
      if (!validId(newId)) throw fail("Bandcamp's Subsonic server didn't answer the new playlist (did it change?)");
      if (backup.comment) await call("updatePlaylist", [["playlistId", newId], ["name", backup.name], ["comment", backup.comment]]);
      checkSaved({ songIds, name: backup.name, comment: backup.comment || null }, await read(newId));
      await browser.storage.local.remove(BACKUP + id);
      return { id: newId, recreated: true };
    });
  }

  // ---- Setting up (the hub's switch) ---------------------------------------------------------

  // { generate } → { state: "ready" | "none" | "logged-out", generated }. With generate, a login
  // is made when Bandcamp says (twice, just before) there's none.
  async function setup({ generate = false } = {}) {
    try {
      let current = await readCurrent();
      if (!current.has && generate) {
        current = await readCurrent();
        if (!current.has) {
          const made = await generateLogin();
          await remember(made);
          return { state: "ready", generated: true };
        }
      }
      if (!current.has) {
        await forget();
        return { state: "none" };
      }
      await remember(current);
      return { state: "ready", generated: false };
    } catch (err) {
      if (err.code === "logged-out") return { state: "logged-out" };
      throw err;
    }
  }

  // Known failures answer { error, code } (code: "conflict", "no-login", "logged-out",
  // "not-found" or null) rather than throwing, so pages can tell them apart.
  const answer = (task) => task.then((value) => value, (err) => ({ error: err.message, code: err.code ?? null }));

  Platform.onMessage((message) => {
    switch (message?.type) {
      case "playlist:setup": return answer(setup(message));
      case "playlist:list": return answer(list());
      case "playlist:get": return answer(read(message.id));
      case "playlist:save": return answer(save(message));
      case "playlist:create": return answer(create(message));
      case "playlist:add": return answer(add(message));
      case "playlist:delete": return answer(remove(message));
      case "playlist:resolve": return answer(resolve(message));
      case "playlist:restore": return answer(restore(message));
    }
  });

  globalThis.Playlists = { crumbsOf, form, describeEdit, differences }; // for tests
})();
