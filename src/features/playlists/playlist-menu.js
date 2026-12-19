// Edit playlists (docs/plan-playlists.md), shared by its page scripts: the "Add to playlist"
// menu, a short notice at the bottom of the window, and the messages to the background
// (background/playlists.js). Defines globalThis.PlaylistMenu.
//
// The menu lists your playlists (most recently changed first, with a filter past 8) and "New
// playlist…". Picking one reads the tracks to add, one release at a time ("playlist:resolve":
// only tracks in your collection; the others are left out and counted), then adds them to the
// end ("playlist:add"), or makes the new playlist with them ("playlist:create"). Tracks already
// in that playlist: it asks whether to add them again or skip them.
(() => {
  if (globalThis.PlaylistMenu) return;

  const send = (type, args = {}) => browser.runtime.sendMessage({ type, ...args }).catch((err) => ({ error: err.message }));
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(className, text, onClick, title) {
    const b = el("button", className, text);
    b.type = "button";
    if (title) b.title = title;
    b.addEventListener("click", onClick);
    return b;
  }

  // What to show for a failed answer: its message, and for a missing login or being logged out,
  // a way to fix it.
  function problem(answer) {
    const box = el("span", "bct-pl-problem", answer?.error ?? "Something went wrong.");
    if (answer?.code === "no-login") {
      box.append(" ", button("bct-pl-link", "Open the extension's settings", () => send("open:hub")));
    }
    return box;
  }

  // ---- Notice ----

  let noticeTimer = null;
  function notice(content, ms = 7000) {
    let box = document.querySelector(".bct-pl-notice");
    if (!box) {
      box = el("div", "bct-pl-notice");
      box.setAttribute("role", "status");
      document.body.append(box);
    }
    box.replaceChildren(...(Array.isArray(content) ? content : [content]));
    const close = button("bct-pl-x", "✕", () => box.remove(), "Close");
    close.setAttribute("aria-label", "Close");
    box.append(close);
    clearTimeout(noticeTimer);
    if (ms) noticeTimer = setTimeout(() => box.remove(), ms);
  }

  // ---- The menu ----

  let menu = null;
  let busy = false;

  function close() {
    if (busy) return;
    menu?.remove();
    menu = null;
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", onKey, true);
  }
  const outside = (event) => { if (menu && !event.composedPath().includes(menu)) close(); };
  const onKey = (event) => { if (event.key === "Escape") close(); };

  function place(anchor) {
    const box = typeof anchor?.getBoundingClientRect === "function" ? anchor.getBoundingClientRect() : anchor ?? { left: 20, right: 20, top: 20, bottom: 20 };
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
    const below = box.bottom + 6;
    // Not under the player bar (60px, html[data-bct-player] while it's shown).
    const floor = innerHeight - (document.documentElement.hasAttribute("data-bct-player") ? 68 : 8);
    menu.style.top = `${below + height > floor ? Math.max(8, box.top - height - 6) : below}px`;
  }

  // Opens the menu by `anchor` (an element, or a rectangle) to add `items`: [{ key ("a123" /
  // "t456"), trackIds (only these tracks), pick, url, title }]. what: "this album", "“Title”",
  // "3 albums"…; defaultName: the new playlist's suggested name.
  async function open({ anchor, items, what = "this", defaultName = "" }) {
    if (busy) return;
    close();
    if (!items?.length) return;
    menu = el("div", "bct-pl-menu");
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", `Add ${what} to a playlist`);
    const head = el("div", "bct-pl-menu-head");
    head.append(el("span", null, `Add ${what} to:`), button("bct-pl-x", "✕", () => close(), "Close"));
    const body = el("div", "bct-pl-menu-body");
    body.append(el("p", "bct-pl-muted", "Reading your playlists…"));
    menu.append(head, body);
    document.body.append(menu);
    place(anchor);
    setTimeout(() => {
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("keydown", onKey, true);
    });

    const answer = await send("playlist:list");
    if (!menu) return;
    if (answer?.error) {
      body.replaceChildren(problem(answer));
      place(anchor);
      return;
    }
    const playlists = [...answer.playlists].sort((a, b) => (Date.parse(b.changed) || 0) - (Date.parse(a.changed) || 0));
    const list = el("ul", "bct-pl-list");
    const draw = (filter = "") => {
      const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = playlists.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)));
      list.replaceChildren(...shown.map((p) => {
        const li = el("li");
        const pick = button("bct-pl-pick", null, () => run({ id: p.id, name: p.name }, items, body), `Add to the end of “${p.name}”`);
        pick.append(el("span", "bct-pl-name", p.name), el("span", "bct-pl-muted", plural(p.songCount, "track")));
        li.append(pick);
        return li;
      }));
      if (!shown.length) list.append(el("li", "bct-pl-muted", playlists.length ? "No playlist matches." : "You have no playlists yet."));
    };
    draw();
    const parts = [];
    if (playlists.length > 8) {
      const filter = el("input", "bct-pl-filter");
      filter.type = "search";
      filter.placeholder = "Filter playlists";
      filter.setAttribute("aria-label", "Filter playlists");
      filter.addEventListener("input", () => draw(filter.value));
      parts.push(filter);
    }
    const make = el("div", "bct-pl-new");
    const start = button("bct-pl-pick bct-pl-newbutton", "＋ New playlist…", () => {
      const name = el("input", "bct-pl-filter");
      name.value = defaultName;
      name.placeholder = "Name";
      name.setAttribute("aria-label", "New playlist's name");
      const go = () => { if (name.value.trim()) run({ create: name.value.trim() }, items, body); };
      name.addEventListener("keydown", (event) => { if (event.key === "Enter") go(); });
      make.replaceChildren(name, button("bct-pl-button bct-pl-primary", "Create", go));
      name.focus();
      name.select();
    });
    make.append(start);
    parts.push(list, make);
    body.replaceChildren(...parts);
    place(anchor);
    (parts[0].matches("input") ? parts[0] : list.querySelector("button"))?.focus();
  }

  // The song ids of `items`, release by release: { songIds, notOwned (releases not in your
  // collection), total }.
  async function songIdsFor(items, progress) {
    const songIds = [];
    let notOwned = 0;
    for (const [i, item] of items.entries()) {
      if (items.length > 1) progress(`Reading ${(i + 1).toLocaleString()} of ${plural(items.length, "release")}…`);
      const answer = await send("playlist:resolve", { key: item.key, trackIds: item.trackIds ?? null, pick: item.pick ?? null, url: item.url ?? null });
      if (answer?.error) throw answer;
      if (!answer.owned && !answer.songIds.length) notOwned += 1; // kept when the hub allows any track
      songIds.push(...answer.songIds);
    }
    return { songIds, notOwned };
  }

  async function run(target, items, body) {
    busy = true;
    const status = el("p", "bct-pl-muted", "Reading the tracks…");
    body.replaceChildren(status);
    const left = (n) => (n ? ` ${plural(n, "release")} you don't own ${n === 1 ? "was" : "were"} left out.` : "");
    try {
      const { songIds, notOwned } = await songIdsFor(items, (text) => { status.textContent = text; });
      if (!songIds.length) throw { error: items.length === 1 ? "That isn't in your collection: only tracks you own can go in a playlist." : "None of these are in your collection: only tracks you own can go in a playlist." };
      if (target.create) {
        status.textContent = `Making “${target.create}”…`;
        const made = await send("playlist:create", { name: target.create, songIds });
        if (made?.error) throw made;
        finish(`Made “${made.playlist.name}” with ${plural(songIds.length, "track")}.${left(notOwned)}`);
        return;
      }
      status.textContent = `Adding to “${target.name}”…`;
      let added = await send("playlist:add", { id: target.id, songIds, duplicates: "ask" });
      if (added?.error) throw added;
      if (added.duplicates) {
        const choice = await askDuplicates(body, added);
        if (!choice) {
          busy = false;
          close();
          return;
        }
        body.replaceChildren(status);
        added = await send("playlist:add", { id: target.id, songIds, duplicates: choice });
        if (added?.error) throw added;
      }
      finish(added.added
        ? `Added ${plural(added.added, "track")} to “${target.name}”.${left(notOwned)}`
        : `Nothing added: ${songIds.length === 1 ? "it was" : "they were all"} already in “${target.name}”.`);
    } catch (answer) {
      busy = false;
      body.replaceChildren(problem(answer?.error ? answer : { error: String(answer?.message ?? answer) }));
    }
  }

  // A playlist was made or changed: the profile's Playlists tab, if on this page, reads its
  // list again (playlists.js).
  function finish(text) {
    busy = false;
    close();
    notice(text);
    document.dispatchEvent(new CustomEvent("bct-playlists-changed"));
  }

  // Some tracks are in the playlist already: add them again, skip them, or cancel.
  function askDuplicates(body, { duplicates, total, name }) {
    return new Promise((resolve) => {
      const text = total === 1 ? `It's already in “${name}”.` : `${duplicates.toLocaleString()} of these ${total.toLocaleString()} tracks are already in “${name}”.`;
      const row = el("div", "bct-pl-buttons");
      row.append(
        button("bct-pl-button bct-pl-primary", total === 1 ? "Add it again" : "Add them again", () => resolve("add")),
        ...(duplicates < total ? [button("bct-pl-button", "Skip those", () => resolve("skip"))] : []),
        button("bct-pl-button", "Cancel", () => resolve(null)),
      );
      body.replaceChildren(el("p", null, text), row);
      row.querySelector("button").focus();
    });
  }

  // ---- A dialog: a question, and a name to type or a choice ----

  // dialog({ title, text, value (shows a name field), ok, danger, work }) → the name typed (or
  // true), or null when cancelled. work(value, setStatus) runs with the dialog still open
  // (buttons locked); it returns an answer, and one with an error is shown in the dialog,
  // which stays open to try again.
  function dialog({ title, text, value = null, ok = "OK", danger = false, work = null }) {
    return new Promise((resolve) => {
      const overlay = el("div", "bct-pl-overlay");
      const box = el("div", "bct-pl-editor bct-pl-dialog");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      box.setAttribute("aria-label", title);
      const head = el("div", "bct-pl-editor-head");
      head.append(el("h2", null, title));
      const parts = [head];
      if (text) parts.push(el("p", null, text));
      let input = null;
      if (value != null) {
        input = el("input", "bct-pl-input");
        input.value = value;
        input.setAttribute("aria-label", "Name");
        parts.push(input);
      }
      const status = el("span", "bct-pl-status");
      const end = (result) => {
        overlay.remove();
        document.removeEventListener("keydown", onKey, true);
        resolve(result);
      };
      const cancel = button("bct-pl-button", "Cancel", () => end(null));
      const go = button(`bct-pl-button ${danger ? "bct-pl-danger" : "bct-pl-primary"}`, ok, async () => {
        const result = input ? input.value.trim() : true;
        if (input && !result) return input.focus();
        if (!work) return end(result);
        go.disabled = cancel.disabled = true;
        if (input) input.disabled = true;
        const answer = await work(result, (line) => { status.textContent = line; });
        if (answer?.error) {
          go.disabled = cancel.disabled = false;
          if (input) input.disabled = false;
          status.replaceChildren(problem(answer));
          return;
        }
        end(result);
      });
      const onKey = (event) => {
        if (go.disabled) return;
        if (event.key === "Escape") { event.stopPropagation(); end(null); }
        if (event.key === "Enter" && input && event.target === input) go.click();
      };
      document.addEventListener("keydown", onKey, true);
      const foot = el("div", "bct-pl-editor-foot");
      foot.append(status, cancel, go);
      parts.push(foot);
      box.append(...parts);
      overlay.append(box);
      overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay && !go.disabled) end(null); });
      document.body.append(overlay);
      if (input) { input.focus(); input.select(); } else go.focus();
    });
  }

  // ---- Playlists' page addresses ----

  // Bandcamp's list of a fan's playlists, the one the profile's Playlists tab reads (POST
  // api/fan_collection/1/playlists, most recently changed first; 100 a page, then nextCursor;
  // checked 2026-12-09): [{ itemId, itemUrl, title, … }]. From bandcamp.com pages.
  async function webPlaylists(fanId) {
    const items = [];
    let cursor = null;
    for (let page = 0; page < 20; page += 1) {
      const response = await Platform.pageFetch("https://bandcamp.com/api/fan_collection/1/playlists", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page_fan_id: fanId, page_size: 100, ...(cursor ? { next_cursor: cursor } : {}) }),
      });
      const data = await response.json();
      items.push(...(data.items ?? []));
      cursor = data.nextCursor;
      if (!cursor) break;
    }
    return items;
  }

  // Bandcamp draws a playlist's cover (the columns of its covers) a moment after it's made or
  // its tracks change: its entry in the list says imageState "pending" (imageId null), then an
  // imageId again (about 1.5 s, measured 2026-12-09; a reorder that changes the columns gets a
  // new image id, one that doesn't keeps the old). Waits until none of `ids` (or, with no ids,
  // none at all) is pending, or `ms` have passed; answers the list, or null when it can't be read.
  async function coversMade(fanId, ids = null, ms = 20000) {
    const end = Date.now() + ms;
    for (;;) {
      let items;
      try {
        items = await webPlaylists(fanId);
      } catch {
        return null;
      }
      const waiting = items.some((p) => p.imageState === "pending" && (!ids || ids.includes(`pl:${p.itemId}`)));
      if (!waiting || Date.now() > end) return items;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  // A playlist's page address (it changes with the name), or null.
  async function playlistAddress(fanId, id) {
    try {
      return (await webPlaylists(fanId)).find((p) => `pl:${p.itemId}` === id)?.itemUrl ?? null;
    } catch {
      return null;
    }
  }

  globalThis.PlaylistMenu = { open, close, notice, problem, send, el, button, plural, dialog, webPlaylists, coversMade, playlistAddress };
})();
