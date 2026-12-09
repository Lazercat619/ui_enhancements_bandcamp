// Edit playlists (docs/plan-playlists.md): the editor on your own playlist pages
// (bandcamp.com/<you>/playlist/<name>). Bandcamp's page (a Vue app, checked 2026-12-09) carries
// its data in #PlaylistPage[data-blob]: appData { playlistId, title, description, isPrivate,
// creatorId, tracklist } and pageContext.identity.fanId (you); the playlist is yours when the two
// ids match. Its only control is .playlist-public-private-button ("Make public"/"Make private").
//
// "✎ Edit playlist" after that button opens the editor over the page: name, description, the
// tracks (read whole from the Subsonic server, "playlist:get"), each with a drag handle (or
// Alt+↑/↓), ⤒ ⤓ to move it to the start or end, ✕ to remove it; Save, Cancel and Delete
// playlist. Save sends the whole list at once and the background reads it back
// (background/playlists.js, which also keeps a backup of the playlist as it was); then the page
// opens again at the playlist's address (it changes with the name). Bandcamp's page keeps its own
// copy of the playlist, so it isn't changed in place.
//
// The picture: when a save changes the playlist's columns of covers, Bandcamp draws a new one a
// moment later, and a page loaded before that has none (its data says imageState "pending",
// seen 2026-12-09), until it's loaded again. So a save waits for the new picture before opening
// the page again (at most 20 s), and a page of yours that loads with its picture pending (an
// edit in the app, a save that waited too little) waits for it and loads again, once.
(() => {
  if (window.top !== window) return;
  if (location.hostname !== "bandcamp.com" || !/^\/[^/]+\/playlist\//.test(location.pathname)) return;
  const root = document.documentElement;
  const { el, button, send, problem, plural, coversMade, playlistAddress } = PlaylistMenu;
  const PENDING = "bct-pl-pending"; // sessionStorage: the playlist id, once its page reloaded for a pending picture
  let enabled = false;

  function pageData() {
    try {
      return JSON.parse(document.getElementById("PlaylistPage")?.dataset.blob || "null");
    } catch {
      return null;
    }
  }
  const mine = (data) => Boolean(data?.appData?.creatorId) && data.appData.creatorId === data.pageContext?.identity?.fanId;

  // Above Bandcamp's "Share playlist" (button.share-button, on public playlists; asked
  // 2026-12-09), else after its "Make public" (private playlists have no share button). Kept
  // there as Bandcamp's page redraws (making it public adds the share button). The spacing is
  // the page's own (.tracklist-meta spaces its children 24px apart).
  function editButton() {
    const data = pageData();
    if (!mine(data)) return;
    const share = document.querySelector(".tracklist-meta .share-button");
    const visibility = document.querySelector(".playlist-public-private-button");
    if (!share && !visibility) return;
    let edit = document.querySelector(".bct-pl-edit");
    if (!edit) edit = button("bct-pl-edit", "✎ Edit playlist", () => openEditor(data), "Rename it, reorder or remove tracks, change the description, or delete it");
    if (share) {
      if (share.previousElementSibling !== edit) share.before(edit);
    } else if (visibility.nextElementSibling !== edit) visibility.after(edit);
  }

  // ---- The editor ----

  let ed = null; // { overlay, box, id, playlist, songs (in order, each with a uid), before }

  const art = (cover) => (/^ca:\d+$/.test(cover ?? "") ? `https://f4.bcbits.com/img/a${cover.slice(3)}_3.jpg` : null);
  const ids = (songs) => songs.map((s) => s.id);
  const dirty = () => Boolean(ed?.songs) && (ids(ed.songs).join() !== ed.before.join()
    || ed.name.value.trim() !== ed.playlist.name || ed.comment.value !== ed.playlist.comment);

  async function openEditor(data) {
    if (ed) return;
    const overlay = el("div", "bct-pl-overlay");
    const box = el("div", "bct-pl-editor");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", "Edit playlist");
    overlay.append(box);
    document.body.append(overlay);
    ed = { overlay, box, id: `pl:${data.appData.playlistId}`, fanId: data.pageContext.identity.fanId, username: data.pageContext.identity.fanUsername };
    overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) closeEditor(); });
    box.addEventListener("keydown", onKey);
    box.append(el("p", "bct-pl-muted", "Reading the playlist…"));
    const answer = await send("playlist:get", { id: ed.id });
    if (!ed) return;
    if (answer?.error) {
      box.replaceChildren(problem(answer), button("bct-pl-button", "Close", () => closeEditor()));
      return;
    }
    ed.playlist = answer.playlist;
    let uid = 0;
    ed.songs = answer.songs.map((s) => ({ ...s, uid: uid++ }));
    ed.before = ids(ed.songs);
    build();
  }

  function build() {
    const { box } = ed;
    const head = el("div", "bct-pl-editor-head");
    head.append(el("h2", null, "Edit playlist"), button("bct-pl-x", "✕", () => closeEditor(), "Close"));
    const name = el("input", "bct-pl-input");
    name.value = ed.playlist.name;
    name.maxLength = 200;
    const nameLabel = el("label", "bct-pl-field", "Name");
    nameLabel.append(name);
    const comment = el("textarea", "bct-pl-input");
    comment.rows = 2;
    comment.value = ed.playlist.comment;
    const commentLabel = el("label", "bct-pl-field", "Description");
    commentLabel.append(comment);
    const summary = el("p", "bct-pl-summary");
    const hint = el("p", "bct-pl-muted", "Drag ⋮⋮ to move a track (or Alt+↑ / Alt+↓), ⤒ ⤓ to move it to the start or end, ✕ to remove it.");
    const list = el("ol", "bct-pl-tracks");
    list.addEventListener("click", onListClick);
    list.addEventListener("pointerdown", onPointerDown);
    const foot = el("div", "bct-pl-editor-foot");
    const status = el("span", "bct-pl-status");
    status.setAttribute("aria-live", "polite");
    const del = button("bct-pl-button bct-pl-danger", "Delete playlist", askDelete);
    const cancel = button("bct-pl-button", "Cancel", () => closeEditor());
    const save = button("bct-pl-button bct-pl-primary", "Save", saveEditor);
    foot.append(del, status, cancel, save);
    box.replaceChildren(head, nameLabel, commentLabel, summary, hint, list, foot);
    Object.assign(ed, { name, comment, summary, list, foot, status, del, cancel, save });
    for (const input of [name, comment]) input.addEventListener("input", showState);
    drawTracks();
    name.focus();
  }

  function trackRow(song, i) {
    const li = el("li", "bct-pl-trackrow");
    li.dataset.uid = String(song.uid);
    li.tabIndex = 0;
    const handle = el("span", "bct-pl-handle", "⋮⋮");
    handle.title = "Drag to move";
    handle.setAttribute("aria-hidden", "true");
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    const src = art(song.coverArt);
    if (src) img.src = src;
    const text = el("div", "bct-pl-tracktext");
    text.append(el("div", "bct-pl-tracktitle", song.title), el("div", "bct-pl-muted", [song.artist, song.album].filter(Boolean).join(" · ")));
    const tools = el("span", "bct-pl-tracktools");
    for (const [action, label, hint] of [["top", "⤒", "Move to the start"], ["bottom", "⤓", "Move to the end"], ["remove", "✕", "Remove from the playlist"]]) {
      const b = el("button", "bct-pl-tool", label);
      b.type = "button";
      b.dataset.action = action;
      b.title = hint;
      b.setAttribute("aria-label", `${hint}: ${song.title}`);
      tools.append(b);
    }
    li.append(handle, el("span", "bct-pl-n", String(i + 1)), img, text, el("span", "bct-pl-d", length(song.duration)), tools);
    return li;
  }

  // m:ss or h:mm:ss (as the player's).
  function length(seconds) {
    const s = Math.max(0, Math.round(seconds || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  function drawTracks() {
    ed.list.replaceChildren(...ed.songs.map(trackRow));
    showState();
  }

  function renumber() {
    [...ed.list.children].forEach((li, i) => { li.querySelector(".bct-pl-n").textContent = String(i + 1); });
  }

  function showState() {
    if (!ed?.songs) return;
    const total = ed.songs.reduce((sum, s) => sum + (s.duration || 0), 0);
    ed.summary.textContent = `${plural(ed.songs.length, "track")}, ${length(total)}`;
    const changed = dirty();
    const empty = !ed.songs.length;
    ed.save.disabled = !changed || empty || !ed.name.value.trim();
    ed.status.textContent = empty ? "A playlist needs at least one track (Delete playlist removes it)." : !ed.name.value.trim() ? "A playlist needs a name." : changed ? "Not saved yet." : "";
  }

  const indexOf = (li) => ed.songs.findIndex((s) => String(s.uid) === li.dataset.uid);

  function move(from, to) {
    if (from < 0 || to < 0 || to >= ed.songs.length || from === to) return;
    const [song] = ed.songs.splice(from, 1);
    ed.songs.splice(to, 0, song);
    const li = ed.list.children[from];
    const ref = ed.list.children[to < from ? to : to + 1] ?? null;
    ed.list.insertBefore(li, ref);
    renumber();
    showState();
  }

  function onListClick(event) {
    const tool = event.target.closest(".bct-pl-tool");
    if (!tool) return;
    const li = tool.closest("li");
    const i = indexOf(li);
    if (tool.dataset.action === "top") move(i, 0);
    else if (tool.dataset.action === "bottom") move(i, ed.songs.length - 1);
    else if (tool.dataset.action === "remove") {
      const next = li.nextElementSibling ?? li.previousElementSibling;
      ed.songs.splice(i, 1);
      li.remove();
      renumber();
      showState();
      next?.focus();
    }
  }

  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (drag) cancelDrag();
      else closeEditor();
      return;
    }
    const li = event.target.closest?.(".bct-pl-trackrow");
    if (!li || event.target !== li) return;
    const i = indexOf(li);
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      move(i, event.key === "ArrowUp" ? i - 1 : i + 1);
      li.focus();
    } else if (!event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      (event.key === "ArrowUp" ? li.previousElementSibling : li.nextElementSibling)?.focus();
    } else if (event.key === "Delete") {
      event.preventDefault();
      li.querySelector('[data-action="remove"]').click();
    }
  }

  // ---- Dragging (pointer events: mouse, pen and touch) ----

  let drag = null; // { li, from, startOrder, pointerId, timer, y }

  function onPointerDown(event) {
    const handle = event.target.closest(".bct-pl-handle");
    if (!handle || event.button !== 0) return;
    event.preventDefault();
    const li = handle.closest("li");
    drag = { li, from: indexOf(li), startOrder: [...ed.songs], pointerId: event.pointerId, y: event.clientY };
    li.classList.add("bct-pl-dragging");
    ed.list.setPointerCapture(event.pointerId);
    ed.list.addEventListener("pointermove", onPointerMove);
    ed.list.addEventListener("pointerup", endDrag);
    ed.list.addEventListener("pointercancel", cancelDrag);
    // Near the list's top or bottom edge, it scrolls while the pointer stays there.
    drag.timer = setInterval(edgeScroll, 30);
  }

  function onPointerMove(event) {
    if (!drag) return;
    drag.y = event.clientY;
    place();
  }

  // Puts the dragged row where the pointer is: before the first row whose middle is below it.
  function place() {
    const rows = [...ed.list.children].filter((li) => li !== drag.li);
    const before = rows.find((li) => {
      const box = li.getBoundingClientRect();
      return drag.y < box.top + box.height / 2;
    }) ?? null;
    if (drag.li.nextElementSibling !== before) ed.list.insertBefore(drag.li, before);
  }

  function edgeScroll() {
    if (!drag) return;
    const box = ed.list.getBoundingClientRect();
    const edge = 48;
    const step = drag.y < box.top + edge ? -14 : drag.y > box.bottom - edge ? 14 : 0;
    if (step) {
      ed.list.scrollTop += step;
      place();
    }
  }

  function stopDragging() {
    clearInterval(drag.timer);
    drag.li.classList.remove("bct-pl-dragging");
    ed.list.removeEventListener("pointermove", onPointerMove);
    ed.list.removeEventListener("pointerup", endDrag);
    ed.list.removeEventListener("pointercancel", cancelDrag);
    try { ed.list.releasePointerCapture(drag.pointerId); } catch {}
  }

  function endDrag() {
    if (!drag) return;
    stopDragging();
    const byUid = new Map(ed.songs.map((s) => [String(s.uid), s]));
    ed.songs = [...ed.list.children].map((li) => byUid.get(li.dataset.uid));
    const li = drag.li;
    drag = null;
    renumber();
    showState();
    li.focus();
  }

  function cancelDrag() {
    if (!drag) return;
    stopDragging();
    ed.songs = drag.startOrder;
    drag = null;
    drawTracks();
  }

  // ---- Save, delete, close ----

  function lock(on) {
    for (const control of [ed.name, ed.comment, ed.del, ed.cancel, ed.save]) control.disabled = on;
    ed.list.classList.toggle("bct-pl-locked", on);
  }

  async function saveEditor() {
    if (!dirty()) return;
    lock(true);
    ed.status.textContent = "Saving…";
    const answer = await send("playlist:save", {
      id: ed.id, name: ed.name.value.trim(), comment: ed.comment.value, songIds: ids(ed.songs), changed: ed.playlist.changed,
    });
    if (answer?.error) {
      lock(false);
      showState();
      ed.status.replaceChildren(problem(answer));
      if (answer.code === "conflict") ed.status.append(" ", button("bct-pl-link", "Reload the page", () => location.reload()));
      return;
    }
    const done = ed;
    ed = null; // no "leave the page?" question now
    if (ids(done.songs).join() !== done.before.join()) {
      done.status.textContent = "Saved. Waiting for Bandcamp to draw its thumbnail…";
      await coversMade(done.fanId, [done.id]);
    }
    done.status.textContent = "Saved. Opening it again…";
    const address = done.name.value.trim() !== done.playlist.name ? await playlistAddress(done.fanId, done.id) : null;
    if (address && address !== location.href) location.href = address;
    else location.reload();
  }

  // Deletes, then goes to your Playlists tab; `line` shows how it goes. Answers false on a
  // problem (shown in `line`). No backup is kept, and the playlist's backup, if any, is removed,
  // as from the Playlists tab (asked 2026-12-09).
  async function deletePlaylist(line) {
    line.textContent = "Deleting…";
    const answer = await send("playlist:delete", { id: ed.id, changed: ed.playlist.changed, keepBackup: false });
    if (answer?.error) {
      line.replaceChildren(problem(answer));
      return false;
    }
    const username = ed.username;
    ed = null;
    location.href = `https://bandcamp.com/${username}/playlists`;
    return true;
  }

  // A playlist with tracks: asks first. An empty one (as the editor read it) goes at once (asked
  // 2026-12-09).
  async function askDelete() {
    if (!ed.before.length) {
      for (const b of [ed.del, ed.cancel, ed.save]) b.disabled = true;
      if (!(await deletePlaylist(ed.status))) ed.del.disabled = ed.cancel.disabled = false; // Save stays off: empty
      return;
    }
    const text = el("span", "bct-pl-confirm", "Are you sure you want to delete this playlist?");
    const yes = button("bct-pl-button bct-pl-danger", "Delete", async () => {
      yes.disabled = no.disabled = true;
      if (!(await deletePlaylist(text))) no.disabled = false;
    });
    const no = button("bct-pl-button", "Keep it", () => {
      ed.foot.replaceChildren(ed.del, ed.status, ed.cancel, ed.save);
      ed.del.focus();
    });
    ed.foot.replaceChildren(text, no, yes);
    no.focus();
  }

  function closeEditor(force = false) {
    if (!ed) return;
    if (!force && dirty() && !confirm("Discard your changes to this playlist?")) return;
    if (drag) cancelDrag();
    ed.overlay.remove();
    ed = null;
    document.querySelector(".bct-pl-edit")?.focus();
  }

  window.addEventListener("beforeunload", (event) => {
    if (enabled && dirty()) event.preventDefault();
  });

  // ---- The picture, while Bandcamp draws it ----

  async function pictureWhenDrawn() {
    const data = pageData();
    if (!mine(data) || data.appData.imageState !== "pending") {
      sessionStorage.removeItem(PENDING);
      return;
    }
    const id = `pl:${data.appData.playlistId}`;
    if (sessionStorage.getItem(PENDING) === id) return; // reloaded for it once already
    const items = await coversMade(data.pageContext.identity.fanId, [id], 60000);
    const entry = items?.find((p) => `pl:${p.itemId}` === id);
    if (!entry || entry.imageState === "pending" || !enabled || ed) return;
    sessionStorage.setItem(PENDING, id);
    location.reload();
  }

  // ---- On and off ----

  let queued = false;
  new MutationObserver(() => {
    if (!enabled || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (enabled) editButton();
    });
  }).observe(root, { childList: true, subtree: true });

  let checked = false;
  function apply(settings) {
    enabled = Boolean(settings.enabled);
    if (!enabled) {
      closeEditor(true);
      document.querySelector(".bct-pl-edit")?.remove();
      return;
    }
    editButton();
    if (!checked) {
      checked = true;
      pictureWhenDrawn();
    }
  }

  Toolkit.follow("playlists", (settings) => {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => apply(settings), { once: true });
    else apply(settings);
  });
})();
