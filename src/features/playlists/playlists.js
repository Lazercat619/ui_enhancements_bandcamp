// Edit playlists (docs/plan-playlists.md), on Bandcamp's pages:
// - html[data-bct-playlists] while the feature is on: the collection view and the player bar
//   show their Add to playlist and Save as playlist buttons then (their own CSS and code), and
//   send "bct-playlist-add" events, which open the menu here (playlist-menu.js).
// - Album and track pages of releases you own (Bandcamp shows "You own this", #purchased-msg):
//   "+ Add Album to Playlist" (or Track) under the player, right below the player bar's "+ Add
//   Album to Queue" when it's there (kept there: either script can draw first), and on an album an
//   "add to playlist" link at the end of each track's row (that track), in the page's link color:
//   in Bandcamp's last column (td.download-col, 83px), where it shows "buy track" on releases you
//   don't own and nothing on yours. With the hub's anyTrack setting on, on every release. (A
//   column of its own made the table wider than its fixed columns allow, over the cover art:
//   measured 2026-12-09.) Track ids from the page's data-tralbum. No link on tracks not out yet
//   (unreleased_track, on preorders: asked 2026-12-21), and no button under the player while
//   none is out. The rows of an album's Bonus tracks list (album-page.js) get the link too, the
//   track added by its id (2026-12-21).
// - Your profile's Playlists tab: "＋ New playlist" on the right of Bandcamp's search field (in
//   its shadow DOM) when the tab shows one, else above the list (asked 2026-12-21; the list itself is a
//   component with its own shadow DOM), which makes an empty private playlist and stays on the
//   tab (asked 2026-12-09; it opened the new playlist's page before), the list read again; and
//   in each card's "…" menu (inside that shadow DOM), "Copy playlist" (asks the copy's name) and
//   "Delete playlist" (asks first; an empty playlist goes at once). Deleting keeps no backup and
//   removes the playlist's backup if it has one (asked 2026-12-09), here and in the editor. The page reloads after either, since
//   Bandcamp's list keeps its own copy, and the notice is shown again after the reload.
// - After an add or a new playlist from the Add to playlist menu (from the collection view on
//   your profile), the Playlists tab reads its list again, so its cards show the new track
//   counts: Bandcamp's tab reads the list once, when the page opens, and not on switching tabs.
// The editor on your playlist pages is playlist-editor.js.
(() => {
  if (window.top !== window) return;
  const root = document.documentElement;
  const { el, button, send, problem, plural, dialog, notice, webPlaylists } = PlaylistMenu;
  let enabled = false;
  let anyTrack = false; // the hub's "tracks you don't own" setting: buttons on every release

  // ---- From other features ----

  // detail: { items, anchor (a rectangle), what, defaultName } (playlist-menu.js open()).
  document.addEventListener("bct-playlist-add", (event) => {
    if (!enabled) return;
    const { items, anchor, what, defaultName } = event.detail ?? {};
    PlaylistMenu.open({ anchor, items, what, defaultName });
  });

  // ---- Album and track pages ----

  function tralbum() {
    try {
      return JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null");
    } catch {
      return null;
    }
  }

  // Bandcamp shows #purchased-msg ("You own this") only on releases you own.
  const owned = () => Boolean(document.getElementById("purchased-msg")?.getClientRects().length);

  // The "add to playlist" link of one track row; color: the title link whose color it takes.
  function trackLink(key, id, name, defaultName, colorFrom) {
    const link = button("bct-pl-track", "add to playlist", (event) => {
      event.preventDefault();
      event.stopPropagation();
      PlaylistMenu.open({ anchor: link, items: [{ key, trackIds: [id], title: name }], what: `“${name}”`, defaultName });
    }, `Add “${name}” to one of your playlists`);
    link.setAttribute("aria-label", link.title);
    const color = colorFrom && getComputedStyle(colorFrom).color;
    if (color) link.style.color = color;
    return link;
  }

  function releaseButtons() {
    const data = tralbum();
    if (!data?.id || !document.querySelector(".trackView #name-section")) return;
    // Yours: the page data says so from the start (is_purchased); "You own this" is drawn later.
    const mine = data.is_purchased === true || owned();
    if (!mine && !anyTrack) {
      for (const old of document.querySelectorAll(".bct-pl-row, .bct-pl-track")) old.remove();
      return;
    }
    const isTrack = data.item_type === "track";
    const key = `${isTrack ? "t" : "a"}${data.id}`;
    const title = data.current?.title ?? "";
    const player = document.querySelector(".inline_player");
    // No release button until a track is out (a preorder with nothing to stream yet).
    const released = (data.trackinfo ?? []).some((t) => !t.unreleased_track);
    if (!released) document.querySelector(".bct-pl-row")?.remove();
    if (player && released) {
      let row = document.querySelector(".bct-pl-row");
      if (!row) {
        row = el("div", "bct-pl-row");
        const add = button("bct-pl-add", `+ Add ${isTrack ? "Track" : "Album"} to Playlist`, () => {
          // Read at the click: the page can say it's yours after the button is drawn. Not yours:
          // Subsonic can't list the album's tracks, so the page's go with it.
          const now = tralbum() ?? data;
          const allIds = now.is_purchased === true || owned() || isTrack ? null : (now.trackinfo ?? []).map((t) => t.track_id ?? t.id).filter((id) => id != null);
          PlaylistMenu.open({ anchor: add, items: [{ key, title, ...(allIds ? { trackIds: allIds } : {}) }], what: isTrack ? "this track" : "this album", defaultName: title });
        }, `Add this ${isTrack ? "track" : "album"} to one of your playlists`);
        row.append(add);
      }
      // Right after the player, or after the player bar's "+ Add Album to Queue" row.
      const after = player.nextElementSibling?.classList.contains("bct-pb-row") ? player.nextElementSibling : player;
      if (after.nextElementSibling !== row) after.after(row);
    }
    if (isTrack) return;
    const tracks = data.trackinfo ?? [];
    const rows = [...document.querySelectorAll("#track_table tr.track_row_view")];
    for (const [i, row] of rows.entries()) {
      const place = row.querySelector(".title-col .title");
      const cell = row.querySelector("td.download-col");
      if (!place || !cell || row.querySelector(".bct-pl-track")) continue;
      // By the title link, else the row's place (rel="tracknum=N" is the place, not the track's
      // number, which can skip: player-bar.js trackIndexOfRow).
      const href = place.querySelector("a")?.getAttribute("href");
      const track = (href && tracks.find((t) => t.title_link === href)) || tracks[i];
      const id = track?.track_id ?? track?.id;
      // Not out yet (a preorder's tracks): nothing to stream.
      if (id == null || track.unreleased_track) continue;
      // The artist's link color, as the track's title link shows it.
      cell.append(trackLink(key, id, track.title, title, place.querySelector("a")));
    }
    // The Bonus tracks list (album-page.js): rows with no download column, titles with no link.
    const colorFrom = document.querySelector("#track_table .title-col .title a");
    for (const row of document.querySelectorAll(".bct-album-bonus tr.track_row_view[data-track-id]")) {
      if (row.querySelector(".bct-pl-track")) continue;
      const name = row.querySelector(".track-title")?.textContent.trim() ?? "";
      let cell = row.querySelector("td.download-col");
      if (!cell) {
        cell = el("td", "download-col");
        row.append(cell);
      }
      cell.append(trackLink(key, row.dataset.trackId, name, title, colorFrom));
    }
  }

  // ---- Your profile's Playlists tab ----

  function pageContext() {
    try {
      return JSON.parse(document.querySelector("collection-playlists-tab")?.getAttribute("page-context") || "null");
    } catch {
      return null;
    }
  }

  function newPlaylistButton() {
    const items = document.getElementById("playlist-items");
    const context = pageContext();
    if (!items || !context?.pageFan?.isCurrentUserPageFan) return;
    if (newRow) return placeNewRow();
    const row = el("div", "bct-pl-newrow");
    newRow = row;
    const start = () => {
      const name = el("input", "bct-pl-input");
      name.placeholder = "Name of the new playlist";
      name.setAttribute("aria-label", "Name of the new playlist");
      const status = el("span", "bct-pl-muted");
      const create = button("bct-pl-button bct-pl-primary", "Create", async () => {
        if (!name.value.trim()) return name.focus();
        create.disabled = name.disabled = true;
        status.textContent = "Making it…";
        const made = await send("playlist:create", { name: name.value.trim(), songIds: [] });
        if (made?.error) {
          create.disabled = name.disabled = false;
          status.replaceChildren(problem(made));
          return;
        }
        draw();
        notice(`Made “${made.playlist.name}”, an empty private playlist. Add to it with Add to playlist on your albums, or Edit it on its page.`);
        document.dispatchEvent(new CustomEvent("bct-playlists-changed"));
      });
      name.addEventListener("keydown", (event) => { if (event.key === "Enter") create.click(); if (event.key === "Escape") draw(); });
      row.replaceChildren(name, create, button("bct-pl-button", "Cancel", draw), status);
      name.focus();
    };
    const draw = () => row.replaceChildren(button("bct-pl-button", "＋ New playlist", start, "Make a new, private playlist (Edit it on its page to add tracks, or use Add to playlist on your albums)"));
    draw();
    placeNewRow();
  }

  // The row sits on the right of Bandcamp's search field (div.card-grid-filters in the tab's
  // shadow DOM, drawn only past one page of playlists, and maybe later than the page) when
  // there is one, else above #playlist-items. The same element moves, so a half-typed name stays.
  // Page CSS doesn't reach the shadow DOM: one style element there, mirroring playlists.css.
  // The form is as wide as Bandcamp's search box (its .input-container: max-width 400px,
  // checked 2026-12-21), so the button sits right beside it (asked 2026-12-21).
  // Its button and name field are as tall as the search box (36px, checked 2026-12-21).
  const SHADOW_CSS = `
    .card-grid-filters:has(.bct-pl-newrow) { display: flex; align-items: center; gap: 8px; }
    .card-grid-filters:has(.bct-pl-newrow) > form { flex: 0 1 400px; min-width: 0; }
    .bct-pl-newrow { flex: none; margin: 0; display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
      font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #222; }
    .bct-pl-newrow .bct-pl-input { width: 280px; max-width: 100%; }
    .bct-pl-newrow :is(.bct-pl-button, .bct-pl-input) { box-sizing: border-box; height: 36px; }
    .bct-pl-button { font: inherit; font-size: 13px; cursor: pointer; padding: 5px 12px; border-radius: 4px;
      border: 1px solid #bbb; background: #fff; color: #222; text-decoration: none !important; }
    .bct-pl-button:hover:not(:disabled) { background: #f0f0f0; }
    .bct-pl-button:disabled { opacity: 0.5; cursor: default; }
    .bct-pl-primary { background: #1da0c3; border-color: #1da0c3; color: #fff; }
    .bct-pl-primary:hover:not(:disabled) { background: #1689a8; }
    .bct-pl-input { font: inherit; box-sizing: border-box; padding: 5px 8px; border: 1px solid #bbb; border-radius: 4px; background: #fff; color: #222; }
    .bct-pl-muted { color: #666; }
    .bct-pl-problem { color: #b3261e; }`;
  let newRow = null;

  function placeNewRow() {
    const row = newRow;
    if (!row) return;
    const shadow = document.querySelector("collection-playlists-tab")?.shadowRoot;
    const filters = shadow?.querySelector(".card-grid-filters");
    if (filters) {
      if (!shadow.querySelector("style.bct-pl-shadowstyle")) {
        const style = document.createElement("style");
        style.className = "bct-pl-shadowstyle";
        style.textContent = SHADOW_CSS;
        shadow.append(style);
      }
      if (row.parentNode !== filters || row !== filters.lastElementChild) filters.append(row);
      return;
    }
    const items = document.getElementById("playlist-items");
    if (items && (!row.isConnected || row.nextElementSibling !== items)) items.before(row);
  }

  // ---- The cards' "…" menus on your Playlists tab: Copy playlist, Delete playlist ----

  // Bandcamp's menu (checked 2026-12-09): in the shadow root of <collection-playlists-tab>, a
  // card's button.context-menu-trigger (aria-controls) opens ul.pop-up-menu[role=menu]
  // (aria-labelledby = the button's id) with "Copy link" and "Make public". Our items reuse its
  // button classes, so they look like its own. The card's link (a.stretch-link) gives the
  // playlist's address, matched to its id in Bandcamp's list of your playlists.
  const COPY_ICON = [["rect", { x: "6.75", y: "6.75", width: "10.5", height: "10.5", rx: "1.5" }],
    ["path", { d: "M13.25 6.5V4.25a1.5 1.5 0 0 0-1.5-1.5h-7.5a1.5 1.5 0 0 0-1.5 1.5v7.5a1.5 1.5 0 0 0 1.5 1.5H6.5" }]];
  const DELETE_ICON = [["path", { d: "M3.5 5.5h13M8 5.5V3.75h4V5.5M5.25 5.5l.75 11h8l.75-11M8.25 8.5v5.5M11.75 8.5v5.5" }]];
  // A 20×20 outline icon like Bandcamp's menu icons, from [tag, attributes] shapes.
  function icon(shapes) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    const set = (node, attrs) => { for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); };
    set(svg, { width: "20", height: "20", viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", "stroke-width": "1.5", class: "icon", "aria-hidden": "true" });
    for (const [tag, attrs] of shapes) {
      const shape = document.createElementNS(NS, tag);
      set(shape, attrs);
      svg.append(shape);
    }
    return svg;
  }
  const AFTER_RELOAD = "bct-pl-notice";
  let tabObserver = null;
  let observedShadow = null;
  let addresses = null; // Promise of Map(page path → playlist id), read once a page

  const pathOf = (url) => {
    try {
      return decodeURIComponent(new URL(url, location.href).pathname).replace(/\/$/, "");
    } catch {
      return null;
    }
  };

  async function playlistIdFor(link) {
    const context = pageContext();
    const read = () => webPlaylists(context.pageFan.pageFanId).then((items) => new Map(items.map((p) => [pathOf(p.itemUrl), `pl:${p.itemId}`])));
    addresses ??= read();
    let found = (await addresses.catch(() => new Map())).get(pathOf(link));
    if (!found) {
      addresses = read(); // made or renamed since: read again once
      found = (await addresses.catch(() => new Map())).get(pathOf(link));
    }
    return found ?? null;
  }

  function cardMenus() {
    const tab = document.querySelector("collection-playlists-tab");
    const shadow = tab?.shadowRoot;
    if (!shadow || !pageContext()?.pageFan?.isCurrentUserPageFan) return;
    if (observedShadow !== shadow) { // the first time, and after refreshTab() made a new one
      tabObserver?.disconnect();
      observedShadow = shadow;
      tabObserver = new MutationObserver(() => { if (enabled) { fillMenus(shadow); placeNewRow(); } });
      tabObserver.observe(shadow, { childList: true, subtree: true });
    }
    fillMenus(shadow);
  }

  function fillMenus(shadow) {
    for (const menu of shadow.querySelectorAll("ul.pop-up-menu[role=menu]")) {
      if (menu.querySelector(".bct-pl-carditem")) continue;
      const trigger = shadow.getElementById(menu.getAttribute("aria-labelledby") ?? "");
      const card = trigger?.closest(".card-item");
      const link = card?.querySelector("a.stretch-link")?.href;
      if (!link || !card.classList.contains("playlist-card")) continue;
      const title = card.querySelector(".title")?.textContent.trim() ?? "";
      // Bandcamp's own item, to copy its classes (it has "sm" on some, not others).
      const model = menu.querySelector("button[role=menuitem]");
      const item = (label, shapes, act) => {
        const li = document.createElement("li");
        li.setAttribute("role", "none");
        li.className = "bct-pl-carditem";
        const b = document.createElement("button");
        b.type = "button";
        b.className = model?.className.replace(/\b(share-button|playlist-public-private-button)\b/g, "").trim() || "g-button no-outline icon-left";
        b.setAttribute("role", "menuitem");
        b.append(icon(shapes), label);
        b.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (trigger.getAttribute("aria-expanded") === "true") trigger.click(); // close Bandcamp's menu
          act({ link, title });
        });
        li.append(b);
        return li;
      };
      menu.append(item("Copy playlist", COPY_ICON, copyPlaylist), item("Delete playlist", DELETE_ICON, deletePlaylist));
    }
  }

  // The playlist behind a card: { id, playlist, songs } read now from Subsonic, or an answer with
  // an error (shown in a notice).
  async function readCard(link) {
    const id = await playlistIdFor(link);
    if (!id) return { error: "Couldn't find that playlist in Bandcamp's list of your playlists. Reload the page and try again." };
    const answer = await send("playlist:get", { id });
    return answer?.error ? answer : { id, ...answer };
  }

  // Waits for Bandcamp to draw covers (playlist-menu.js coversMade), for your profile's playlists.
  const coversMade = (ids = null, ms = 20000) => {
    const fanId = pageContext()?.pageFan?.pageFanId;
    return fanId ? PlaylistMenu.coversMade(fanId, ids, ms) : Promise.resolve(null);
  };

  function reloadWith(text) {
    try {
      sessionStorage.setItem(AFTER_RELOAD, text);
    } catch {
      // Private storage blocked: the reload shows the change anyway.
    }
    location.reload();
  }

  async function copyPlaylist({ link, title }) {
    notice("Reading the playlist…", 0);
    const source = await readCard(link);
    document.querySelector(".bct-pl-notice")?.remove();
    if (source.error) return notice([problem(source)]);
    const { playlist, songs } = source;
    await dialog({
      title: "Copy playlist",
      text: `Enter the name for the new playlist:`,
      value: `${playlist.name || title} (copy)`,
      ok: "Make the copy",
      work: async (name, status) => {
        status("Making the copy…");
        const made = await send("playlist:create", { name, comment: playlist.comment ?? "", songIds: songs.map((s) => s.id) });
        if (made?.error) return made;
        if (songs.length) {
          status("Made. Waiting for Bandcamp to draw its thumbnail…");
          await coversMade([made.playlist.id]);
        }
        reloadWith(`Made “${made.playlist.name}”, a copy of “${playlist.name}” with ${plural(songs.length, "track")}.`);
        return made;
      },
    });
  }

  async function deletePlaylist({ link, title }) {
    notice("Reading the playlist…", 0);
    const target = await readCard(link);
    document.querySelector(".bct-pl-notice")?.remove();
    if (target.error) return notice([problem(target)]);
    const { id, playlist, songs } = target;
    const name = playlist.name || title;
    // An empty playlist goes without asking, and without a backup (asked 2026-12-09).
    if (!songs.length) {
      notice(`Deleting “${name}”…`, 0);
      const done = await send("playlist:delete", { id, changed: playlist.changed, keepBackup: false });
      if (done?.error) return notice([problem(done)]);
      reloadWith(`Deleted “${name}” (it was empty).`);
      return;
    }
    await dialog({
      title: "Delete playlist",
      text: `Are you sure you want to delete “${name}” (${plural(songs.length, "track")})?`,
      ok: "Delete",
      danger: true,
      work: async (_, status) => {
        status("Deleting…");
        const done = await send("playlist:delete", { id, changed: playlist.changed, keepBackup: false });
        if (done?.error) return done;
        reloadWith(`Deleted “${name}”.`);
        return done;
      },
    });
  }

  // Bandcamp's Playlists tab (a web component) reads the list when it's added to the page, so a
  // fresh copy of the element, with the same attributes, reads it again (checked 2026-12-09: one
  // more api/fan_collection/1/playlists request, every card drawn again). The tab's count
  // ("playlists 37", and its num-playlists attribute) from the same list. Read at once (the new
  // counts), and again when Bandcamp has drawn the covers it was still drawing (coversMade), so
  // new and changed playlists don't keep a blank cover.
  let refreshing = null;
  async function refreshTab() {
    const context = pageContext();
    if (!document.querySelector("collection-playlists-tab") || !context?.pageFan?.isCurrentUserPageFan) return;
    let items = null;
    try {
      items = await webPlaylists(context.pageFan.pageFanId);
    } catch {
      // The tab reads its list anyway; the count stays.
    }
    redrawTab(items?.length ?? null);
    if (items?.some((p) => p.imageState === "pending")) {
      const later = await coversMade();
      if (later) redrawTab(later.length);
    }
  }

  function redrawTab(count) {
    const old = document.querySelector("collection-playlists-tab");
    if (!old) return;
    const fresh = document.createElement("collection-playlists-tab");
    for (const { name, value } of old.attributes) fresh.setAttribute(name, value);
    if (count != null) {
      fresh.setAttribute("num-playlists", String(count));
      const shown = document.querySelector("li[data-tab=playlists] .count");
      if (shown) shown.textContent = String(count);
    }
    addresses = null;
    old.replaceWith(fresh);
  }
  document.addEventListener("bct-playlists-changed", () => {
    if (!enabled || !document.querySelector("collection-playlists-tab")) return;
    refreshing = (refreshing ?? Promise.resolve()).then(refreshTab).catch(() => {}).finally(() => { refreshing = null; });
  });

  function noticeAfterReload() {
    let text = null;
    try {
      text = sessionStorage.getItem(AFTER_RELOAD);
      sessionStorage.removeItem(AFTER_RELOAD);
    } catch {
      return;
    }
    if (text) notice(text);
  }

  // ---- On and off ----

  let queued = false;
  new MutationObserver(() => {
    if (!enabled || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (enabled) arrange();
    });
  }).observe(root, { childList: true, subtree: true });

  function arrange() {
    releaseButtons();
    newPlaylistButton();
    cardMenus();
  }

  function apply(settings) {
    enabled = Boolean(settings.enabled);
    anyTrack = Boolean(settings.anyTrack);
    root.toggleAttribute("data-bct-playlists", enabled);
    // For the player bar's Save as playlist: offered for a queue of releases you don't own too.
    root.toggleAttribute("data-bct-playlists-any", enabled && anyTrack);
    if (!enabled) {
      PlaylistMenu.close();
      for (const old of document.querySelectorAll(".bct-pl-row, .bct-pl-track, .bct-pl-newrow, .bct-pl-notice")) old.remove();
      for (const old of document.querySelector("collection-playlists-tab")?.shadowRoot?.querySelectorAll(".bct-pl-carditem, .bct-pl-newrow, .bct-pl-shadowstyle") ?? []) old.remove();
      newRow?.remove();
      newRow = null;
      return;
    }
    noticeAfterReload();
    arrange();
  }

  Toolkit.follow("playlists", (settings) => {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => apply(settings), { once: true });
    else apply(settings);
  });

})();
