// Persistent player (docs/plan-player.md), page side: the slim bar at the bottom of every
// Bandcamp page, and play buttons on album and track pages. The bar is only a remote control:
// it shows what the Player tab plays (storage.local "player:state") and sends it commands
// through the background ("player:command"), so the music keeps playing from page to page.
// Desktop only: on Firefox for Android the background doesn't load it (content-scripts.js,
// desktopOnly); the user agent check is a second guard, which a tab asking for the desktop site
// gets past. The player setting, in the hub.
(() => {
  if (window.top !== window) return;
  if (/Android/i.test(navigator.userAgent)) return;
  const KEY = "player:state";
  const root = document.documentElement;
  let enabled = false;
  let state = null;
  let ui = null;
  let tick = null;

  const send = (command, args = {}) =>
    browser.runtime.sendMessage({ type: "player:command", command, ...args }).then((answer) => {
      if (answer?.error) showError(answer.error);
      return answer;
    }, (err) => showError(err.message));

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(className, label, text, onClick) {
    const b = el("button", className, text);
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  }

  // The play, pause, previous and next icons are drawn, not text glyphs: a font's ▶ or ⏮ sits off centre.
  const ICONS = { play: "M8 5v14l11-7z", pause: "M6 5h4v14H6zM14 5h4v14h-4z",
    prev: "M6 6h2v12H6zM18 6v12l-8.5-6z", next: "M16 6h2v12h-2zM6 6v12l8.5-6z" };
  // Shuffle and repeat are line drawings, as in Bandcamp's app; repeat one has a small 1 inside.
  const LOOP = "M10 16.5H8a6 6 0 0 1 0-12h8a6 6 0 0 1 0 12h-2M17 13.5l-3 3 3 3";
  const LINES = { shuffle: "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5", repeat: LOOP, repeatOne: `${LOOP}M10.5 9L12.5 7.5v6` };
  function setIcon(b, name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICONS[name] ?? LINES[name]);
    if (name in LINES) svg.classList.add("line");
    svg.append(path);
    b.replaceChildren(svg);
  }

  // ---- The bar ----

  const CSS = `
    :host { all: initial; }
    .bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 2147483000; height: 60px; display: flex; align-items: center; gap: 10px;
      padding: 0 12px; box-sizing: border-box; font: 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif;
      background: rgba(250, 250, 250, 0.97); color: #222; border-top: 1px solid #ddd; box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.08); }
    @media (prefers-color-scheme: dark) {
      .bar, .queue { background: rgba(28, 28, 30, 0.97); color: #eee; border-color: #444; }
      .sub, .time { color: #aaa !important; }
      .buy, .bar .heart { color: #4cc3e6 !important; }
      .bar .heart.on { color: #f0884a !important; }
      button { color: #eee !important; }
      .queue li:hover { background: rgba(255, 255, 255, 0.08) !important; }
    }
    .art { flex: none; display: block; line-height: 0; }
    img { width: 44px; height: 44px; object-fit: cover; border-radius: 2px; flex: none; background: #ccc; }
    /* The title and artist: a fixed 240px, so the play controls don't move from track to track;
       the seek bar takes the rest (2026-12-14, the user). */
    .info { min-width: 0; width: 240px; flex: 0 1 240px; }
    .title, .sub { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: inherit; text-decoration: none; }
    .title { font-weight: 600; }
    .title:hover, .sub:hover, .buy:hover, .heart:hover { text-decoration: underline; }
    .sub { color: #666; font-size: 12px; }
    /* "buy now · ♥ in wishlist" on a third line, under the artist, as on Bandcamp's own bar
       (2026-12-14, the user: the bar 60px tall for it). */
    .links { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; color: #888; }
    .bar .links[hidden], .bar .links [hidden] { display: none; }
    .buy { color: #1a8fb0; text-decoration: none; }
    .bar .heart { all: unset; cursor: pointer; color: #1a8fb0 !important; font-size: 12px; }
    .bar .heart.on { color: #d9692b !important; }
    .bar .heart:disabled { cursor: progress; opacity: 0.6; }
    .bar .heart:focus-visible { outline: 2px solid #1da0c3; }
    button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 50%;
      font-size: 15px; color: #222; flex: none; }
    button:hover { background: rgba(127, 127, 127, 0.18); }
    button:focus-visible { outline: 2px solid #1da0c3; }
    .play { width: 36px; height: 36px; font-size: 18px; background: rgba(127, 127, 127, 0.15); }
    .play svg, .skip svg { width: 20px; height: 20px; fill: currentColor; display: block; }
    .seek { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 180px; }
    .seek input { flex: 1; min-width: 0; } /* else its own width spills over the volume when narrow */
    .time { font-variant-numeric: tabular-nums; color: #666; font-size: 12px; flex: none; }
    .vol { width: 80px; flex: none; }
    .msg { color: #c0392b; font-size: 12px; max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mode svg { width: 18px; height: 18px; display: block; }
    svg.line { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .bar .mode.on { color: #1da0c3 !important; } /* over dark mode's button colour */
    input[type=range] { accent-color: #1da0c3; }
    .queue { position: fixed; right: 12px; bottom: 68px; z-index: 2147483000; width: max-content; min-width: 360px; max-width: min(560px, calc(100vw - 24px)); max-height: 60vh; overflow: auto; box-sizing: border-box;
      background: #fff; color: #222; border: 1px solid #ddd; border-radius: 6px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2); padding: 8px 0;
      font: 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .queue h3 { font-size: 12px; margin: 8px 12px 4px; display: flex; justify-content: space-between; align-items: center; gap: 6px; min-height: 22px; } /* 22px: with or without its button */
    .queue h3 span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .queue h3 button { width: 22px; height: 22px; font-size: 13px; }
    .queue ol { list-style: none; margin: 0; padding: 0; }
    .queue li { display: flex; gap: 8px; padding: 3px 12px; cursor: pointer; }
    .queue li:hover { background: rgba(0, 0, 0, 0.05); }
    .queue li.now { font-weight: 600; color: #1da0c3; }
    .queue li.off { opacity: 0.45; cursor: default; }
    .queue .n { width: 20px; text-align: right; color: #888; flex: none; }
    .queue .t { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .queue .d { color: #888; flex: none; font-variant-numeric: tabular-nums; }
    .queue li.wait .t { color: #888; font-style: italic; }
    /* A shuffled release on its own: its usual rows, each with a ✕. */
    .queue li.one { align-items: center; padding-top: 1px; padding-bottom: 1px; }
    .queue li.one button { width: 22px; height: 22px; font-size: 13px; flex: none; }
    .queue li.single { align-items: center; gap: 0; }
    .queue li.single .a { width: var(--artist-w, auto); flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .queue li.single .sep { flex: none; padding: 0 6px; color: #888; }
    .queue li.single .n { width: var(--num-w, auto); box-sizing: content-box; padding-right: 8px; font-variant-numeric: tabular-nums; }
    .queue li.single .d { padding-left: 8px; width: var(--dur-w, auto); box-sizing: content-box; text-align: right; }
    .queue li.single button { width: 22px; height: 22px; font-size: 13px; flex: none;
      margin-left: calc(4px + (var(--x-w, 22px) - 22px) / 2); margin-right: calc((var(--x-w, 22px) - 22px) / 2); }
    /* The column titles over the one-track rows: slim, grey, not a row you can click. */
    .queue li.cols { cursor: default; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #888;
      padding-top: 0; padding-bottom: 2px; margin-bottom: 2px; border-bottom: 1px solid rgba(127, 127, 127, 0.25); }
    .queue li.cols:hover { background: none !important; }
    .queue li.cols .sep { visibility: hidden; }
    .queue li.single .x { width: var(--x-w, auto); margin-left: 4px; flex: none; text-align: center; }
    .queue .tools { display: flex; justify-content: flex-end; gap: 6px; padding: 0 12px 4px; }
    .queue .tools button { width: auto; height: auto; padding: 3px 10px; border-radius: 4px; border: 1px solid #bbb; font-size: 12px; }
    .ask { position: fixed; left: 50%; bottom: 68px; transform: translateX(-50%); z-index: 2147483001; box-sizing: border-box; max-width: calc(100vw - 24px);
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 12px;
      background: #fff; color: #222; border: 1px solid #ddd; border-radius: 6px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
      font: 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .ask p { margin: 0; }
    .ask button { width: auto; height: auto; padding: 5px 10px; border-radius: 4px; border: 1px solid #bbb; font-size: 13px; }
    .ask button.primary { background: #1da0c3; border-color: #1da0c3; color: #fff !important; }
    @media (prefers-color-scheme: dark) {
      .ask { background: #2a2a2d; color: #eee; border-color: #444; }
      .ask button { border-color: #666; }
    }
  `;

  function build() {
    const host = el("div");
    host.id = "bct-player-bar";
    const shadow = host.attachShadow({ mode: "open" });
    const style = el("style", null, CSS);
    const bar = el("div", "bar");
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Player");
    const art = el("img");
    art.alt = "";
    const artLink = el("a", "art");
    artLink.append(art);
    const info = el("div", "info");
    const title = el("a", "title");
    const sub = el("a", "sub");
    // "buy now" (or "you own this") and the wishlist heart, as on Bandcamp's own bar.
    const links = el("span", "links");
    const buy = el("a", "buy");
    const heart = button("heart", "Add to your wishlist", "", toggleWishlist);
    const heartSep = el("span", null, " · ");
    links.append(buy, heartSep, heart);
    info.append(title, sub, links);
    // The cover, title and artist scroll to the item playing when it's on this page.
    for (const link of [artLink, title, sub]) link.addEventListener("click", scrollToPlaying);
    const shuffle = button("mode", "Shuffle", null, () => send("shuffle"));
    setIcon(shuffle, "shuffle");
    const repeat = button("mode", "Repeat: off", null, () => send("repeat"));
    const prev = button("skip", "Previous", null, () => send("prev"));
    setIcon(prev, "prev");
    const play = button("play", "Play", null, () => send("toggle"));
    setIcon(play, "play");
    const next = button("skip", "Next", null, () => send("next"));
    setIcon(next, "next");
    const seek = el("div", "seek");
    const elapsed = el("span", "time", "0:00");
    const range = el("input");
    range.type = "range";
    range.min = "0";
    range.step = "1";
    range.setAttribute("aria-label", "Position");
    const total = el("span", "time", "0:00");
    let dragging = false;
    range.addEventListener("input", () => { dragging = true; elapsed.textContent = PlayerData.time(Number(range.value)); });
    range.addEventListener("change", () => { dragging = false; send("seek", { pos: Number(range.value) }); });
    seek.append(elapsed, range, total);
    const msg = el("span", "msg");
    const vol = el("input", "vol");
    vol.type = "range";
    vol.min = "0";
    vol.max = "1";
    vol.step = "0.05";
    vol.setAttribute("aria-label", "Volume");
    vol.addEventListener("input", () => send("volume", { volume: Number(vol.value) }));
    const queueButton = button("", "Queue", "☰", () => { queue.hidden = !queue.hidden; drawQueue(); });
    const close = button("", "Close the player (stops the music)", "✕", () => send("stop"));
    bar.append(artLink, info, shuffle, prev, play, next, repeat, seek, msg, vol, queueButton, close);
    const queue = el("div", "queue");
    queue.hidden = true;
    shadow.append(style, bar, queue);
    (document.body ?? root).append(host);
    ui = { host, bar, art, artLink, title, sub, links, buy, heartSep, heart, shuffle, repeat, play, range, elapsed, total, msg, vol, queue, isDragging: () => dragging };
  }

  function showError(text) {
    if (ui) ui.msg.textContent = text ? `⚠ ${text}` : "";
  }

  function current() {
    const r = state?.queue?.[state.at?.r];
    return { r, t: r?.tracks?.[state.at.t] };
  }

  function draw() {
    const show = enabled && state?.queue?.length;
    root.toggleAttribute("data-bct-player", Boolean(show));
    if (!show) {
      ui?.host.remove();
      ui = null;
      clearInterval(tick);
      tick = null;
      return;
    }
    if (!ui || !ui.host.isConnected) build();
    const { r, t } = current();
    if (r?.art) ui.art.src = r.art; else ui.art.removeAttribute("src");
    ui.title.textContent = t?.title ?? r?.title ?? "";
    ui.title.href = t?.link ?? r?.url ?? "#";
    ui.sub.textContent = [r?.artist, r && r.tracks.length > 1 ? r.title : null].filter(Boolean).join(" · ");
    ui.sub.href = r?.url ?? "#";
    ui.artLink.href = r?.url ?? "#";
    drawLinks();
    loadWishlist();
    setIcon(ui.play, state.playing ? "pause" : "play");
    ui.play.title = state.playing ? "Pause" : "Play";
    ui.play.setAttribute("aria-label", ui.play.title);
    drawModes();
    ui.vol.value = String(state.volume ?? 1);
    ui.msg.textContent = state.error ? `⚠ ${state.error}` : "";
    ui.range.max = String(Math.max(1, Math.round(t?.d ?? 0)));
    ui.total.textContent = PlayerData.time(t?.d);
    updatePosition();
    if (!ui.queue.hidden) drawQueue();
    clearInterval(tick);
    tick = state.playing ? setInterval(updatePosition, 500) : null;
  }

  function drawModes() {
    ui.shuffle.classList.toggle("on", Boolean(state.shuffle));
    ui.shuffle.setAttribute("aria-pressed", String(Boolean(state.shuffle)));
    const repeat = state.repeat ?? null;
    ui.repeat.classList.toggle("on", Boolean(repeat));
    ui.repeat.title = `Repeat: ${repeat ?? "off"}`;
    ui.repeat.setAttribute("aria-label", ui.repeat.title);
    setIcon(ui.repeat, repeat === "one" ? "repeatOne" : "repeat");
  }

  function updatePosition() {
    showPageTime();
    if (!ui || ui.isDragging()) return;
    const { t } = current();
    const pos = Math.min(PlayerData.positionNow(state), t?.d || Infinity);
    ui.range.value = String(Math.round(pos));
    ui.elapsed.textContent = PlayerData.time(pos);
  }

  // Edit playlists on (html[data-bct-playlists], features/playlists/): "Save as playlist" at the
  // top of the queue. The playlists feature opens its menu ("bct-playlist-add"), which reads each
  // release's tracks you own: whole releases as they are, one-track entries as that track.
  function queueItems() {
    return (state?.queue ?? []).filter((r) => r.key).map((r) => {
      if (r.pick == null) return { key: r.key, url: r.url, title: r.title };
      const id = PlayerData.isRead(r) || r.pick !== "featured" ? r.tracks[0]?.id : null;
      return id != null ? { key: r.key, url: r.url, title: r.title, trackIds: [id] } : { key: r.key, url: r.url, title: r.title, pick: "featured" };
    });
  }
  function saveQueue(save) {
    const box = save.getBoundingClientRect();
    ui.queue.hidden = true; // it's above the menu's layer
    const day = new Date().toLocaleDateString(undefined, { dateStyle: "medium" });
    document.dispatchEvent(new CustomEvent("bct-playlist-add", {
      detail: { items: queueItems(), anchor: { left: box.left, right: box.right, top: box.top, bottom: box.bottom }, what: "the queue", defaultName: `Queue, ${day}` },
    }));
  }

  function drawQueue() {
    if (!ui || ui.queue.hidden || !state) return;
    const parts = [];
    const tools = el("div", "tools");
    // Not for a queue all from the music feed, discography pages, Discover or the new releases
    // tab: not your releases. Unless the hub allows adding tracks you don't own
    // (html[data-bct-playlists-any], playlists.js; asked 2026-12-19).
    const anyTrack = root.hasAttribute("data-bct-playlists-any");
    if (root.hasAttribute("data-bct-playlists") && state.queue.length && (anyTrack || !state.queue.every((r) => r.from === "feed" || r.from === "discography" || r.from === "discover" || r.from === "unowned" || r.from === "new-releases"))) {
      const save = button("", anyTrack ? "Save the queue as a playlist, or add it to one" : "Save the queue as a playlist, or add it to one (tracks you own)", "Save as playlist", () => saveQueue(save));
      tools.append(save);
    }
    if (tools.childElementCount) parts.push(tools);
    const removeButton = (ri, name) => button("", `Remove ${name} from the queue`, "✕", (event) => {
      event.stopPropagation();
      send("remove", { r: ri });
    });
    const blocked = "The artist doesn't allow streaming this track";
    // Nothing but one-track entries of one release (it was shuffled): its heading once and its
    // usual rows, in queue order. A featured track queued on its own stays a one-track row.
    const first = state.queue[0];
    const oneRelease = Boolean(first?.key) && (state.queue.length > 1 || Boolean(first.was))
      && state.queue.every((r) => r.key === first.key && r.pick != null && r.tracks.length === 1);
    if (oneRelease) {
      const head = el("h3");
      head.append(el("span", null, `${first.artist} · ${first.title}`)); // no ✕: nothing removes them all at once
      const list = el("ol");
      state.queue.forEach((r, ri) => {
        const t = r.tracks[0];
        const read = "file" in t;
        const li = el("li", `one${ri === state.at.r ? " now" : t.file === null ? " off" : ""}`);
        li.title = t.file === null ? blocked : t.title;
        li.append(
          el("span", "n", read && t.n != null ? String(t.n) : ""),
          el("span", "t", t.title),
          el("span", "d", read ? PlayerData.time(t.d) : ""),
          removeButton(ri, t.title),
        );
        if (t.file !== null) li.addEventListener("click", () => send("jump", { r: ri, t: 0 }));
        list.append(li);
      });
      parts.push(head, list);
    }
    let titled = false; // the column titles, once, over the first one-track row
    if (!oneRelease) state.queue.forEach((r, ri) => {
      // One track (shuffled, or a featured track from the feed or a discography page): one row,
      // "<Artist> - <Track Number> <Track Name>" (asked 2026-12-09). The number only once read:
      // a stub's is a placeholder.
      if (r.pick != null && r.tracks.length === 1) {
        const t = r.tracks[0];
        const read = "file" in t;
        const li = el("li", `single${ri === state.at.r ? " now" : ""}${t.file === null ? " off" : ""}`);
        li.title = t.file === null ? blocked : [r.artist, t.title, r.title !== t.title ? r.title : null].filter(Boolean).join(" · ");
        li.append(
          el("span", "a", r.artist),
          el("span", "sep", "-"),
          el("span", "n", read && t.n != null ? String(t.n) : ""),
          el("span", "t", t.title),
          el("span", "d", read ? PlayerData.time(t.d) : ""),
          removeButton(ri, t.title),
        );
        if (t.file !== null) li.addEventListener("click", () => send("jump", { r: ri, t: 0 }));
        const list = el("ol", "single");
        if (!titled) {
          titled = true;
          const cols = el("li", "single cols");
          cols.setAttribute("aria-hidden", "true"); // each row's own text and button labels say it already
          // The dash kept (hidden), so the columns line up with the rows'.
          cols.append(el("span", "a", "Artist"), el("span", "sep", "-"), el("span", "n", "#"), el("span", "t", "Track"), el("span", "d", "Duration"), el("span", "x", "Remove"));
          list.append(cols);
        }
        list.append(li);
        parts.push(list);
        return;
      }
      const head = el("h3");
      head.append(el("span", null, `${r.artist} · ${r.title}`), button("", `Remove ${r.title} from the queue`, "✕", () => send("remove", { r: ri })));
      const list = el("ol");
      // A whole release added from the collection or a cover: its tracks are read when it plays.
      if (!PlayerData.isRead(r) && r.pick == null) {
        const li = el("li", ri === state.at.r ? "now wait" : "wait");
        li.append(el("span", "n", ""), el("span", "t", "Tracks load when it plays"));
        li.addEventListener("click", () => send("jump", { r: ri, t: 0 }));
        list.append(li);
        parts.push(head, list);
        return;
      }
      r.tracks.forEach((t, ti) => {
        const li = el("li", ri === state.at.r && ti === state.at.t ? "now" : t.file === null ? "off" : "");
        li.append(el("span", "n", String(t.n)), el("span", "t", t.title), el("span", "d", PlayerData.time(t.d)));
        if (t.file === null) li.title = blocked;
        else li.addEventListener("click", () => send("jump", { r: ri, t: ti }));
        list.append(li);
      });
      parts.push(head, list);
    });
    ui.queue.replaceChildren(...parts);
    alignSingles();
  }

  // One-track rows: the artist column as wide as its longest name (at most 200px) and the number
  // column as wide as its longest number, so every track name starts at the same place; the
  // duration and remove columns as wide as their widest too, the column titles included.
  // In pixels: the playing row is bold, so a width in ch would differ on it. Then the panel, as
  // wide as its content, is widened by its scrollbar, which that width doesn't count (else the
  // longest track name is cut); never past the panel's max-width.
  function alignSingles() {
    const q = ui.queue;
    q.style.width = "";
    const names = [...q.querySelectorAll("li.single .a")];
    if (names.length) {
      for (const name of ["--artist-w", "--num-w", "--dur-w", "--x-w"]) q.style.setProperty(name, "auto");
      const widest = (list) => Math.ceil(Math.max(0, ...list.map((n) => n.getBoundingClientRect().width)));
      const artist = widest(names);
      const number = widest([...q.querySelectorAll("li.single .n")]) - 8; // without its padding
      const duration = widest([...q.querySelectorAll("li.single .d")]) - 8; // the title's included
      const remove = Math.max(22, widest([...q.querySelectorAll("li.single .x")])); // the title's, or the buttons' 22px
      q.style.setProperty("--artist-w", `${Math.min(200, artist)}px`);
      q.style.setProperty("--num-w", `${number}px`);
      q.style.setProperty("--dur-w", `${duration}px`);
      q.style.setProperty("--x-w", `${remove}px`);
    }
    const bar = q.offsetWidth - q.clientWidth - 2; // 2: the borders
    if (bar > 0) q.style.width = `${q.offsetWidth + bar}px`;
  }

  // ---- Play buttons on album and track pages ----

  function pageRelease() {
    const node = document.querySelector("script[data-tralbum]");
    if (!node) return null;
    try {
      const release = PlayerData.releaseFromTralbum(JSON.parse(node.dataset.tralbum), location.href, {
        label: Boolean(document.querySelector('#band-navbar a[href="/artists"]')), // a label's page has an artists tab
      });
      // Bandcamp shows #purchased-msg ("You own this") only on releases you own. Not yours: the
      // queue panel doesn't offer Save as playlist for a queue all of these (asked 2026-12-11).
      const owned = Boolean(document.getElementById("purchased-msg")?.getClientRects().length);
      return release && !owned ? { ...release, from: "unowned" } : release;
    } catch {
      return null;
    }
  }

  function addPlayButtons() {
    if (!enabled) return;
    const release = pageRelease();
    if (!release || !release.tracks.some((t) => t.file)) return;
    for (const old of document.querySelectorAll(".bct-pb")) old.remove(); // from an earlier version
    const where = document.querySelector(".inline_player");
    // "+ Add Album to Queue", owned or not (asked 2026-12-29); showPagePlaying hides it when not needed.
    if (where) {
      const row = el("div", "bct-pb bct-pb-row");
      const kind = release.key.startsWith("t") ? "Track" : "Album";
      row.append(button("bct-pb-add", `Add this ${kind.toLowerCase()} to the end of the player's queue`, `+ Add ${kind} to Queue`, () => addToQueue(pageRelease())));
      where.after(row);
    }
    showPagePlaying();
  }

  // ---- Play while a queue is playing (docs/plan-queue-albums.md) ----
  // Every play button goes through startPlaying: the release playing now pauses or resumes; one
  // already in the queue plays there; with one release queued (or none) the new one replaces it;
  // with more, a prompt asks whether to clear the queue and play it or add it to the end.

  // Adds `entry` (a release already read, or { url, key, title, artist, art, pick }) to the end of
  // the queue. Resolves with the Player tab's answer: { added, skipped }.
  const addToQueue = (entry) => send("enqueueList", { list: [entry] });

  // `clicked`: what PlayerData.playDecision needs; replace(): plays it as play buttons always
  // have (clearing the queue); entry: what "Add to end of queue" adds.
  function startPlaying(clicked, replace, entry) {
    const decision = PlayerData.playDecision(state?.queue, state?.at, clicked);
    if (decision === "toggle") send("toggle");
    else if (decision === "replace") replace();
    else if (decision.jump) send("jump", decision.jump);
    else ask(replace, entry);
  }

  let closeAsk = () => {};
  function ask(replace, entry) {
    if (!ui) return replace();
    closeAsk();
    const back = document.activeElement;
    const box = el("div", "ask");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Play now or add to the queue");
    const n = PlayerData.unshuffleTracks(state.queue, state.at).queue.length; // releases, shuffled or not
    const kind = state.queue.every((r) => r.key?.startsWith("a")) ? "albums" : "releases";
    const text = el("p", null, `Your queue has ${n.toLocaleString()} ${kind}.`);
    let timer = null;
    const close = (restore) => {
      clearTimeout(timer);
      box.remove();
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onOutside, true);
      closeAsk = () => {};
      if (restore && back?.isConnected) back.focus?.();
    };
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    const onOutside = (event) => { if (!event.composedPath().includes(box)) close(false); };
    const clear = button("primary", "Clear the queue and play this now", "Clear queue and play", () => { close(true); replace(); });
    const add = button("", "Add this to the end of the queue", "Add to end of queue", async () => {
      clear.disabled = add.disabled = true;
      const answer = await addToQueue(entry);
      if (!box.isConnected) return;
      const note = answer?.added ? "Added to the end of the queue." : answer?.skipped ? "Already in the queue." : null;
      if (!note) return close(true);
      text.textContent = note;
      clear.remove();
      add.remove();
      cancel.textContent = "OK";
      cancel.title = "Close";
      cancel.setAttribute("aria-label", "Close");
      cancel.focus();
      timer = setTimeout(() => close(true), 2500);
    });
    const cancel = button("", "Cancel", "Cancel", () => close(true));
    box.append(text, clear, add, cancel);
    ui.host.shadowRoot.append(box);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onOutside, true);
    closeAsk = () => close(false);
    clear.focus();
  }

  // ---- Space plays or pauses, instead of scrolling, while the bar is shown ----
  // On window, bubbling: whatever on the page takes Space first has had its turn. In the bar it
  // always plays or pauses, the sliders and buttons too.

  let swallowSpaceUp = false;
  window.addEventListener("keydown", (event) => {
    if (event.key !== " ") return;
    swallowSpaceUp = false;
    if (!enabled || !ui?.host.isConnected) return;
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented || event.isComposing) return;
    const path = event.composedPath();
    if (!path.includes(ui.bar) && PlayerData.usesSpace(path)) return;
    event.preventDefault();
    swallowSpaceUp = true;
    if (!event.repeat) send("toggle"); // held down: once, and still no scrolling
  });
  // And its release: a focused button may click on keyup though the keydown was prevented.
  window.addEventListener("keyup", (event) => {
    if (event.key !== " " || !swallowSpaceUp) return;
    swallowSpaceUp = false;
    event.preventDefault();
  });

  // ---- Bandcamp's own play buttons play in the bar ----
  // While the player is on, the big play button and the track list's play buttons on album and
  // track pages play through the bar instead of Bandcamp's page player, so the music carries on
  // from page to page. Caught before Bandcamp's own handlers.

  // A track row's track: by its title link, else by the row's place in the list. Not by the
  // row's rel="tracknum=N": that's its place (1, 2, 3…), not the track's number, which can skip
  // (seen 2026-12-09: an album numbered 1–7, 9–15 has rows 1–14).
  function trackIndexOfRow(row, release) {
    const href = row?.querySelector(".title a")?.href;
    const byLink = href ? release.tracks.findIndex((t) => t.link === href) : -1;
    if (byLink >= 0) return byLink;
    const place = [...document.querySelectorAll("#track_table tr.track_row_view")].indexOf(row);
    return place < release.tracks.length ? place : -1;
  }

  // Is this page's release playing in the bar? Its track playing (the queue's: an album you own
  // has bonus tracks the page doesn't list, PlayerData.withOwnedTracks), or null.
  function pagePlaying(release) {
    const r = state?.queue?.[state.at?.r];
    return r && release && r.key === release.key ? r.tracks[state.at.t] ?? null : null;
  }

  // A track row's track id, matched with the playing track (by id, not by place: see above).
  const rowTrackId = (row, release) => release.tracks[trackIndexOfRow(row, release)]?.id ?? null;
  const isTrack = (row, release, track) => track?.id != null && String(rowTrackId(row, release)) === String(track.id);

  // Show the bar's play state on Bandcamp's buttons (their "playing" look is a class). A track's
  // is a class on its row (player-bar.css), not on the button: Bandcamp draws the rows' contents
  // again as its page player starts, after this has run on a page opened while music plays, and
  // the icon went back to play (seen 2027-01-01).
  function showPagePlaying() {
    const release = enabled ? pageRelease() : null;
    const current = release ? pagePlaying(release) : null;
    const playing = Boolean(state?.playing) && Boolean(current);
    document.querySelector(".inline_player .playbutton")?.classList.toggle("playing", playing);
    for (const row of document.querySelectorAll("#track_table tr.track_row_view")) {
      const mine = isTrack(row, release, current);
      row.classList.toggle("bct-row-playing", playing && mine);
      row.classList.toggle("current_track", mine);
    }
    showPageTime(release, current);
    // "+ Add … to Queue" only when there is a queue and this release isn't in it yet.
    const row = document.querySelector(".bct-pb-row");
    if (row) row.hidden = !release || !state?.queue?.length || state.queue.some((r) => r.key === release.key);
  }

  // Bandcamp's player beside the big button (title, time, progress bar) follows the bar while
  // this page's release is the one in it.
  function showPageTime(release = enabled ? pageRelease() : null, track = release ? pagePlaying(release) : null) {
    const box = document.querySelector(".inline_player");
    if (!box || !release || !track) return;
    const d = track?.d || 0;
    const pos = Math.min(PlayerData.positionNow(state), d || Infinity);
    const mmss = (x) => { const v = Math.max(0, Math.floor(x)); return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`; };
    const set = (selector, text) => { const node = box.querySelector(selector); if (node && node.textContent !== text) node.textContent = text; };
    set(".track_info .title", track?.title ?? "");
    set(".time_elapsed", mmss(pos));
    set(".time_total", mmss(d));
    for (const hidden of box.querySelectorAll(".track_info .title-section, .track_info .time")) hidden.classList.remove("hiddenelem");
    const link = box.querySelector(".title_link");
    if (link && track?.link) link.href = track.link;
    const percent = d ? `${Math.min(100, (pos / d) * 100)}%` : "0%";
    const fill = box.querySelector(".progbar_fill");
    if (fill) fill.style.width = percent;
    const thumb = box.querySelector(".thumb");
    if (thumb) thumb.style.left = percent;
  }

  document.addEventListener("click", (event) => {
    if (!enabled || event.button !== 0) return;
    const big = event.target.closest?.(".inline_player .playbutton");
    const row = event.target.closest?.("#track_table .play-col")?.closest("tr.track_row_view");
    if (!big && !row) return;
    const release = pageRelease();
    if (!release || !release.tracks.some((t) => t.file)) return; // nothing to stream: leave it to Bandcamp
    event.preventDefault();
    event.stopImmediatePropagation();
    const index = big ? null : trackIndexOfRow(row, release);
    if (!big && (index < 0 || !release.tracks[index].file)) return;
    // A row by its track's id: the Player tab adds an owned album's bonus tracks, so the page's
    // places aren't the queue's (PlayerData.withOwnedTracks).
    const trackId = index != null ? release.tracks[index].id ?? null : null;
    const clicked = trackId != null ? { key: release.key, url: release.url, trackId } : { key: release.key, url: release.url, track: index };
    startPlaying(clicked, () => send("play", { release, track: index ?? 0, trackId }), release);
  }, true);

  // Bandcamp's previous/next buttons and progress bar beside the big button drive the bar too,
  // while this page's release is in it.
  function routeBandcampControls(event) {
    if (!enabled || (event.button ?? 0) !== 0) return;
    const prev = event.target.closest?.(".inline_player .prev_cell a");
    const next = event.target.closest?.(".inline_player .next_cell a");
    const bar = event.target.closest?.(".inline_player .progbar_empty");
    if (!prev && !next && !bar) return;
    const release = pageRelease();
    if (!release || !pagePlaying(release)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "click") return; // swallow Bandcamp's mousedown, act on the click
    if (prev) send("prev");
    else if (next) send("next");
    else {
      const box = bar.getBoundingClientRect();
      const d = pagePlaying(release)?.d || 0;
      if (d && box.width) send("seek", { pos: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * d });
    }
  }
  for (const type of ["mousedown", "pointerdown", "click"]) document.addEventListener(type, routeBandcampControls, true);

  // Collection pages: Bandcamp's own grid plays a cover in its page player; with the bar on, a
  // click on a cover plays that release in the bar instead: on your own collection the whole
  // release, on another fan's one track, as on the wishlist (data-trackid: the track the fan
  // set as their favorite, else the release's featured one). (The collection toolkit view does
  // the same for its own covers, in collection-view.js.)
  const otherFan = () => {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}").fan_data?.is_own_page === false;
    } catch {
      return false;
    }
  };
  function routeCollectionCover(event) {
    if (!enabled || (event.button ?? 0) !== 0) return;
    const art = event.target.closest?.(".collection-item-art-container a.track_play_auxiliary, .collection-item-art-container .item_link_play");
    if (!art) return;
    const li = art.closest(".collection-item-container");
    const url = li?.querySelector("a.item-link")?.href;
    if (!url || !/^https:\/\/[^/]+\.bandcamp\.com\//.test(url)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "click") return;
    if (li.closest("#wishlist-items")) playWishlist(li);
    else if (otherFan() && li.closest("#collection-items")) playWishlist(li, "#collection-items");
    else playUrl(url, { key: itemKey(li) });
  }
  // A collection grid item's key ("a123" / "t456"): what reads a release made private (its page
  // answers 404) from Bandcamp's player data instead.
  function itemKey(li) {
    const type = li.dataset.tralbumtype;
    return (type === "a" || type === "t") && li.dataset.tralbumid ? `${type}${li.dataset.tralbumid}` : null;
  }

  // The wishlist tab: a cover plays that item's featured track only (the one Bandcamp's own
  // player plays), and Previous / Next go to the items before and after it on the wishlist, one
  // featured track each. Again on the item playing: pause or resume.
  function wishlistItem(li) {
    const url = li.querySelector("a.item-link")?.href;
    if (!url) return null;
    const text = (selector) => li.querySelector(selector)?.textContent.replace(/\s+/g, " ").trim() ?? "";
    return {
      url,
      key: itemKey(li),
      title: text(".collection-item-title"),
      artist: text(".collection-item-artist").replace(/^by\s+/i, ""),
      art: li.querySelector("img.collection-item-art")?.src || null,
      pick: li.dataset.trackid || null,
    };
  }
  // A list of releases from another script (the new releases tab, the discography table, the
  // collection view): { list, at } as for playList; replace: clear the queue and play, without
  // asking (the collection view's Play selected). growTail/growList: as growQueue, for releases
  // the other script loads later (the new releases tab's "look further back").
  document.addEventListener("bct-player-list", (event) => {
    const { list, at, replace = false, growTail = null, growList = null } = event.detail ?? {};
    if (!enabled || !list?.[at]) return;
    playList(list, at, replace);
    if (growTail && growList) growQueue(growTail, growList);
  });
  // The other script's list may have grown (the new releases tab, past a queue's growTail).
  document.addEventListener("bct-player-grow", () => growSoon());
  function playList(list, at, force = false) {
    const play = () => send("playList", { list, at });
    if (force) return play();
    const item = list[at];
    startPlaying({ key: item.key ?? null, url: item.url, pick: item.pick ?? null, only: Boolean(item.only) }, play, item);
  }
  // The wishlist, or another fan's collection grid (container): one track per item.
  function playWishlist(li, container = "#wishlist-items") {
    const items = [...li.closest(container).querySelectorAll("li.collection-item-container")];
    const list = [];
    let at = -1;
    for (const x of items) {
      const item = wishlistItem(x);
      if (!item) continue;
      if (x === li) at = list.length;
      list.push(item);
    }
    if (at >= 0) playList(list, at);
  }
  for (const type of ["mousedown", "pointerdown", "click"]) document.addEventListener(type, routeCollectionCover, true);

  // ---- Play buttons on covers: artists' discography grids, and the discography table ----
  // A round play button on each cover (on hover): plays the release's featured track in the bar
  // (asked 2026-12-09), with the other covers shown (their featured tracks, in order) as the list
  // Previous / Next go through; the rest of the cover still opens its page. The table adds its own buttons (class bct-pb-cover, data-url) in its cover
  // cells, which play the featured track (data-own-list: the table handles the click); Bandcamp's
  // grid gets them here. Shown only while the player is on (CSS).

  function coverButton(url, title) {
    const b = button("bct-pb-cover", `Play “${title}” in the player`, null, () => {});
    b.dataset.url = url;
    return b;
  }

  function addGridButtons() {
    for (const li of document.querySelectorAll("#music-grid li.music-grid-item, .music-grid li.music-grid-item")) {
      const art = li.querySelector(".art");
      const link = li.querySelector("a[href]");
      if (!art || !link || art.querySelector(".bct-pb-cover")) continue;
      const url = new URL(link.getAttribute("href"), location.href).href;
      if (!/\/(album|track)\//.test(url)) continue;
      const b = coverButton(url, li.querySelector(".title")?.textContent.trim() || "this release");
      const [, type, id] = /^(album|track)-(\d+)$/.exec(li.dataset.itemId ?? "") ?? [];
      if (id) b.dataset.key = `${type === "track" ? "t" : "a"}${id}`;
      b.dataset.title = li.querySelector(".title")?.childNodes[0]?.textContent.trim() || "";
      b.dataset.artist = li.querySelector(".title .artist-override")?.textContent.trim() || "";
      b.dataset.art = li.querySelector(".art img")?.dataset.original || li.querySelector(".art img")?.src || "";
      art.append(b);
    }
    showCoversPlaying();
  }

  const samePage = PlayerData.samePage;
  // Is a page item (its key and address) the queue entry's release? Keys when both are known.
  const isRelease = (r, key, url) => (r.key && key ? key === r.key : Boolean(url && r.url && samePage(url, r.url)));

  // Release covers on profile pages (2026-12-22: the pause icon stays on the one playing, after
  // the pointer leaves): Bandcamp's grids, the toolkit view's and the new releases tab's, each
  // with where its items keep their address.
  const PROFILE_COVERS = [
    [".collection-grid li.collection-item-container", "a.item-link", itemKey],
    [".bct-cv-grid > li[data-key]", ":scope > a[href]", (li) => li.dataset.key],
    [".bct-nr-grid > li[data-key]", "a.bct-nr-coverlink", (li) => li.dataset.key],
  ];
  function markProfileCovers() {
    const r = enabled && state?.playing ? state.queue?.[state.at?.r] : null;
    if (!r) {
      for (const li of document.querySelectorAll(".bct-cover-playing")) li.classList.remove("bct-cover-playing");
    } else {
      for (const [items, link, keyOf] of PROFILE_COVERS) {
        for (const li of document.querySelectorAll(items)) {
          const key = keyOf(li);
          const mine = isRelease(r, key, r.key && key ? null : li.querySelector(link)?.href);
          if (li.classList.contains("bct-cover-playing") !== mine) li.classList.toggle("bct-cover-playing", mine);
        }
      }
    }
    // Bandcamp adds items to its own grids on scrolling: mark those too (once per grid; a class
    // change isn't a childList change, so this can't set itself off).
    for (const grid of document.querySelectorAll("ol.collection-grid")) {
      if (grid.bctCoversWatched) continue;
      grid.bctCoversWatched = true;
      new MutationObserver(markProfileCovers).observe(grid, { childList: true });
    }
  }

  // The cover of the release playing in the bar shows a pause icon, and in the feed's track lists the
  // track in the bar is marked (bold, by feed-layout.css).
  function showCoversPlaying() {
    const r = state?.queue?.[state.at?.r];
    const current = enabled && r ? r.tracks?.[state.at.t] : null;
    for (const story of document.querySelectorAll("li.story")) {
      const link = story.querySelector(".item-link")?.href;
      const active = Boolean(enabled && r && state.playing && link && samePage(r.url, link));
      story.classList.toggle("bct-feed-playing", active);
    }
    for (const list of document.querySelectorAll(".bct-feed-list[data-url]")) {
      const mine = Boolean(current && samePage(r.url, list.dataset.url));
      list.classList.toggle("bct-has-playing", mine);
      for (const row of list.children) row.classList.toggle("bct-playing", mine && row.dataset.trackId === String(current.id));
    }
    for (const b of document.querySelectorAll(".bct-pb-cover")) {
      const mine = Boolean(r && state.playing && samePage(r.url, b.dataset.url));
      if (b.classList.contains("bct-pb-playing") !== mine) b.classList.toggle("bct-pb-playing", mine); // only real changes: the grid is watched
    }
    markProfileCovers();
  }

  document.addEventListener("click", (event) => {
    const b = event.target.closest?.(".bct-pb-cover");
    if (!b || b.hasAttribute("data-own-list")) return; // the discography table plays its own way
    event.preventDefault();
    event.stopImmediatePropagation();
    if (enabled && b.dataset.url) playGrid(b);
  }, true);

  function playGrid(clicked) {
    const band = document.querySelector("#band-name-location .title")?.textContent.trim() || "";
    const buttons = [...document.querySelectorAll(".bct-pb-cover[data-url]:not([data-own-list])")]
      .filter((b) => b === clicked || (b.closest("li") ?? b).getClientRects().length); // its grid item shown (the button shows on hover only)
    const list = [];
    let at = -1;
    for (const b of buttons) {
      if (list.some((x) => samePage(x.url, b.dataset.url))) continue;
      if (b === clicked) at = list.length;
      list.push({
        url: b.dataset.url, key: b.dataset.key || null, title: b.dataset.title || "", artist: b.dataset.artist || band,
        art: b.dataset.art && !b.dataset.art.includes("/img/0.gif") ? b.dataset.art : null, pick: "featured", only: true, from: "discography",
      });
    }
    if (at >= 0) playList(list, at);
  }

  // Once per frame however many ask: the discography table asks for each cover it draws, and going
  // through every cover each time froze a page of 1,102 releases for 10 s while music played
  // (measured 2026-12-28).
  let coversQueued = false;
  document.addEventListener("bct-player-covers", () => {
    if (coversQueued) return;
    coversQueued = true;
    requestAnimationFrame(() => {
      coversQueued = false;
      showCoversPlaying();
    });
  });

  function watchGrid() {
    const grid = document.getElementById("music-grid") ?? document.querySelector(".music-grid");
    if (!grid || grid.bctWatched) return;
    grid.bctWatched = true;
    // New items only (Bandcamp adds more as you scroll); not our own buttons' changes.
    new MutationObserver((records) => {
      if (enabled && records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && !n.classList?.contains("bct-pb-cover")))) addGridButtons();
    }).observe(grid, { childList: true, subtree: true });
    addGridButtons();
  }

  // Play a release by its page address: pause or resume if it's the one already playing. With
  // `track` (an index) or `trackId`, that track: in a release already queued, it jumps there.
  // key, title, artist, art: what's known of it, for the queue if it's added to the end.
  function playUrl(url, { track = null, trackId = null, key = null, title = "", artist = "", art = null, from = null } = {}) {
    startPlaying({ key, url, track, trackId }, () => send("play", { url, key, track: track ?? 0, trackId, from }), { url, key, title, artist, art, pick: null, from });
  }
  // The collection view's Add selected to queue, and the covers' add to queue button (queue-button.js):
  // { list } of items to add to the end; the answer ({ added, skipped } or { error }, with the
  // request's `id` if it has one) comes back as "bct-player-enqueued".
  document.addEventListener("bct-player-enqueue-list", async (event) => {
    const list = event.detail?.list;
    const answer = !enabled ? { error: "the player is off" }
      : !list?.length ? { added: 0, skipped: 0 }
      : (await send("enqueueList", { list })) ?? { error: "no answer from the player" };
    document.dispatchEvent(new CustomEvent("bct-player-enqueued", { detail: { id: event.detail?.id ?? null, added: answer.added ?? 0, skipped: answer.skipped ?? 0, error: answer.error ?? null } }));
  });
  // For other scripts in this page: the collection toolkit view, the feed's track lists.
  document.addEventListener("bct-player-play", (event) => {
    const d = event.detail;
    if (d?.url && enabled) playUrl(d.url, { track: d.track ?? null, trackId: d.trackId ?? null, key: d.key ?? null, title: d.title ?? "", artist: d.artist ?? "", art: d.art ?? null, from: d.from ?? null });
  });

  // The music feed: a story's play button (on its cover) plays that release's featured track in
  // the bar (the one Bandcamp's feed player plays), not the whole release, instead of the feed's
  // own player. As on the wishlist, Previous / Next go to the stories shown before and after it,
  // one featured track each (a release in several stories once). With the feed's track lists
  // shown (feedFilters.showTracks), the cover plays the whole release from its first track
  // instead, and Previous / Next go from release to release. (A track in those lists plays the
  // whole release from that track: feed-layout.js.)
  let feedWhole = false;
  Toolkit.follow("feedFilters", (settings) => { feedWhole = Boolean(settings.showTracks); });
  function feedItem(story) {
    const art = story.querySelector(".tralbum-art-container.track_play_auxiliary");
    const link = story.querySelector(".item-link")?.href;
    if (!art || !link) return null;
    const url = new URL(link);
    url.search = "";
    const innards = story.querySelector(".story-innards")?.dataset ?? {};
    const type = innards.tralbumtype;
    const text = (selector) => story.querySelector(selector)?.textContent.replace(/\s+/g, " ").trim() ?? "";
    return {
      url: url.href,
      key: (type === "a" || type === "t") && innards.tralbumid ? `${type}${innards.tralbumid}` : story.dataset.storyTralbumKey || null,
      title: text(".collection-item-title"),
      artist: text(".collection-item-artist").replace(/^by\s+/i, ""),
      art: art.querySelector("img")?.src || null,
      pick: feedWhole ? null : art.dataset.trackid || innards.trackid || "featured",
      only: !feedWhole, // the featured track alone, never the whole release (PlayerData.playDecision)
      from: "feed",
      trackTitle: text(".fav-track-title"),
    };
  }
  // The stories shown, one item each (a release in several stories once); at: `story`'s.
  function feedList(story = null) {
    const list = [];
    const seen = new Set();
    let at = -1;
    for (const li of document.querySelectorAll("li.story")) {
      if (li !== story && !li.getClientRects().length) continue; // hidden (the feed filters)
      const item = feedItem(li);
      if (!item) continue;
      const id = item.key ?? item.url;
      if (seen.has(id)) {
        if (li === story) at = list.findIndex((x) => (x.key ?? x.url) === id);
        continue;
      }
      seen.add(id);
      if (li === story) at = list.length;
      list.push(item);
    }
    return { list, at };
  }
  function playFeed(story) {
    const { list, at } = feedList(story);
    if (at < 0) return;
    // At most 250 stories on each side, so a long feed isn't sent to the player whole.
    const from = Math.max(0, at - 250);
    const sent = list.slice(from, at + 251);
    growQueue(sent.at(-1), () => feedList().list);
    watchFeed();
    playList(sent, at - from);
  }
  let feedWatched = false;
  function watchFeed() {
    const stories = document.getElementById("story-list");
    if (feedWatched || !stories) return;
    feedWatched = true;
    new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && n.matches?.("li.story")))) growSoon();
    }).observe(stories, { childList: true });
  }

  // ---- A list that grows: the music feed, Discover ----
  // Items the page adds later (the feed's stories as you scroll, Discover's results as you scroll
  // or click "View more results") go to the end of the queue a click there started, in page
  // order, as the click would have queued them (asked 2026-12-14). Only while the queue still
  // ends with the last item queued from this page, so a queue since replaced, or added to from
  // elsewhere (or with "Add to end of queue" picked when the click asked), is left alone.
  let grow = null; // { tail: the last item queued from this page, list(): the items shown now }
  let growTimer = 0;
  let growSending = false;
  const sameItem = (a, b) => (a.key && b.key ? a.key === b.key : samePage(a.url, b.url));
  function growQueue(tail, list) {
    grow = tail ? { tail, list } : null;
  }
  // After the page's filters and layout have done the new items.
  function growSoon() {
    clearTimeout(growTimer);
    growTimer = setTimeout(appendGrown, 500);
  }
  async function appendGrown() {
    if (!enabled || !grow || growSending) return;
    const { tail } = grow;
    // In the order from before shuffling: shuffled, the queue's last entry is any one.
    const last = state?.queue && PlayerData.unshuffleTracks(state.queue, state.at).queue.at(-1);
    if (!last || last.from !== tail.from || !sameItem(last, tail)) return;
    const list = grow.list();
    const i = list.findIndex((x) => sameItem(x, tail));
    if (i < 0) return; // not shown any more (another genre on Discover)
    const more = list.slice(i + 1);
    if (!more.length) return;
    grow.tail = more.at(-1);
    growSending = true;
    try {
      await send("enqueueList", { list: more });
    } finally {
      growSending = false;
    }
    // Items added while that was sent (once the queue's change has reached this page).
    setTimeout(appendGrown, 300);
  }
  function routeFeedPlay(event) {
    if (!enabled || (event.button ?? 0) !== 0) return;
    if (event.target.closest?.(".bct-ff-listened")) return; // the Listened box on the cover (feed-filters.js)
    const art = event.target.closest?.("li.story .tralbum-art-container.track_play_auxiliary");
    if (!art) return;
    const story = art.closest("li.story");
    if (!story.querySelector(".item-link")?.href) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") playFeed(story);
  }
  for (const type of ["mousedown", "pointerdown", "click"]) document.addEventListener(type, routeFeedPlay, true);

  // ---- Playlist pages (bandcamp.com/<fan>/playlist/<name>) ----
  // Bandcamp's playlist page (a Vue app, checked 2026-12-09) plays in its own floating player,
  // whose audio isn't in the page (so the "play" listener below never hears it): with the bar on,
  // the big play button beside the playlist's picture and each track's play button (its cover
  // and title, button.play-pause-button[trackindex]) play the playlist in the bar instead, one
  // track of each entry, from the track clicked (the big button: from the first).
  const playlistPage = () => location.hostname === "bandcamp.com" && /^\/[^/]+\/playlist\//.test(location.pathname);
  function playlistData() {
    try {
      return JSON.parse(document.getElementById("PlaylistPage")?.dataset.blob || "null")?.appData?.tracklist ?? null;
    } catch {
      return null;
    }
  }
  // The page's data holds the first 50 tracks; the rest come from the request the page itself
  // uses as you scroll (Player_2.player_data_web, next_cursor), read once and kept.
  let playlistTracks = null;
  async function allPlaylistTracks() {
    if (playlistTracks) return playlistTracks;
    const list = playlistData();
    if (!list) return [];
    return (playlistTracks = await tracklistTracks(list));
  }
  // Every track of a playlist page's tracklist ({ itemType, itemId, tracks, nextCursor }).
  async function tracklistTracks(list) {
    const tracks = [...(list.tracks ?? [])];
    let cursor = list.nextCursor;
    for (let page = 0; cursor && page < 40; page++) {
      const response = await Platform.pageFetch("https://bandcamp.com/api/player/2/player_data_web", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_type: list.itemType ?? "playlist", item_id: list.itemId, next_cursor: cursor }),
      });
      if (!response.ok) break;
      const more = (await response.json())?.tracklist;
      if (!more?.tracks?.length) break;
      tracks.push(...more.tracks);
      cursor = more.nextCursor;
    }
    return tracks;
  }
  // A playlist track as a one-track list item (as the wishlist's): its album with this track
  // picked, or the track's own page for a track without an album.
  function playlistItem(t) {
    const album = t.album?.url && t.album.id ? t.album : null;
    return {
      url: album ? album.url : t.url,
      key: album ? `a${album.id}` : `t${t.id}`,
      title: album ? album.title ?? "" : t.title ?? "",
      artist: t.artistName ?? "",
      art: t.artId ? `https://f4.bcbits.com/img/a${String(t.artId).padStart(10, "0")}_2.jpg` : null,
      pick: String(t.id),
      only: true,
      trackTitle: t.title ?? "",
    };
  }
  // Bandcamp's own playlist player skips a track that's out of free plays, and shows its dialog
  // only when that track is clicked (checked by the owner 2026-12-19). Out of plays: the page's
  // count (as of loading it) or the count our player has had back since, at the artist's limit.
  function playlistLimitReached(t) {
    const limit = t?.playLimit;
    if (!limit?.max || limit.isPlayLimitIgnored || t.isOwned || t.album?.isOwned) return false;
    let plays = limit.totalPlays ?? 0;
    for (const r of state?.queue ?? []) {
      for (const x of r.tracks ?? []) if (String(x.id) === String(t.id) && typeof x.plays === "number") plays = Math.max(plays, x.plays);
    }
    return plays >= limit.max;
  }
  // The playlist app's own dialog for a track (play-limit-main.js; the detail is JSON because
  // Firefox doesn't let the page read a content script's objects).
  function playlistLimitNag(t) {
    document.dispatchEvent(new CustomEvent("bct-playlist-limit-nag", { detail: JSON.stringify(t) }));
  }
  async function playPlaylist(index, tracks = null) {
    tracks ??= await allPlaylistTracks();
    const list = [];
    let at = -1;
    tracks.forEach((t, i) => {
      if (!t?.url || t.isStreamingDisabled || playlistLimitReached(t)) return;
      // A track that can't stream, or is out of plays: the next one.
      if (i === index || (at < 0 && i > index)) at = list.length;
      list.push(playlistItem(t));
    });
    if (at >= 0) playList(list, at);
  }
  let pausingBandcamp = false; // our own click on Bandcamp's pause button: let it through
  function routePlaylistPlay(event) {
    if (!enabled || pausingBandcamp || event.button !== 0 || !playlistPage()) return;
    const b = event.target.closest?.("#PlaylistPage button.play-pause-button");
    if (!b) return;
    const row = b.closest(".track-list-item");
    const big = b.closest(".play-pause-container");
    if (!row && !big) return; // the floating player's own controls: left to Bandcamp
    if (!playlistData()?.tracks?.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const index = row ? Number.parseInt(b.getAttribute("trackindex") ?? "", 10) : 0;
    if (row && Number.isFinite(index)) {
      const tracks = playlistTracks ?? playlistData()?.tracks ?? [];
      if (playlistLimitReached(tracks[index])) return playlistLimitNag(tracks[index]);
    }
    playPlaylist(Number.isFinite(index) ? index : 0);
  }
  document.addEventListener("click", routePlaylistPlay, true);
  // If Bandcamp's floating player plays anyway (its own controls), the bar starting pauses it:
  // its audio isn't in the page, so by its own pause button. The same on Discover.
  function pauseBandcampPlayer() {
    const app = playlistPage() ? "#PlaylistPage" : discoverPage() ? "#DiscoverApp" : null;
    if (!app) return;
    for (const b of document.querySelectorAll(`${app} button.play-pause-button[aria-label="Pause"]`)) {
      pausingBandcamp = true;
      try {
        b.click();
      } finally {
        pausingBandcamp = false;
      }
      return;
    }
  }

  // The track playing in the bar is marked in the list as Bandcamp marks its own (seen
  // 2026-12-09: li.currently-playing): moving equalizer bars in place of its number, its title in
  // blue, and a pause icon on its cover (a play icon while paused, and the bars still). Drawn
  // with the extension's own classes: Bandcamp's rules are scoped to its components (data-v-…
  // hashes that change with its builds). The icons go inside Bandcamp's own cover buttons, so a
  // click on them is a click on the track (play / pause through the bar).
  const NS = "http://www.w3.org/2000/svg";
  function playlistIcon() {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("bct-pl-icon");
    const circle = document.createElementNS(NS, "circle");
    circle.setAttribute("cx", "32");
    circle.setAttribute("cy", "32");
    circle.setAttribute("r", "31");
    const pause = document.createElementNS(NS, "path");
    pause.classList.add("bct-pl-pause");
    pause.setAttribute("d", "M23 19h6.5v26H23zM34.5 19H41v26h-6.5z");
    const play = document.createElementNS(NS, "path");
    play.classList.add("bct-pl-play");
    play.setAttribute("d", "M23.565 31.955V16.356l27.186 15.69-27.186 15.508z");
    svg.append(circle, pause, play);
    return svg;
  }
  function playlistEqualizer() {
    const eq = el("span", "bct-pl-eq");
    eq.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) eq.append(el("span"));
    return eq;
  }
  function showPlaylistPlaying() {
    if (!playlistPage()) return;
    const r = state?.queue?.[state.at?.r];
    const id = enabled && r ? r.tracks?.[state.at.t]?.id ?? (r.pick !== "featured" ? r.pick : null) : null;
    const tracks = playlistTracks ?? playlistData()?.tracks ?? [];
    for (const li of document.querySelectorAll("#PlaylistPage .track-list-item")) {
      const index = Number.parseInt(li.querySelector("button.play-pause-button[trackindex]")?.getAttribute("trackindex") ?? "", 10);
      const mine = id != null && Number.isFinite(index) && String(tracks[index]?.id) === String(id);
      li.classList.toggle("bct-pl-current", mine);
      li.classList.toggle("bct-pl-playing", mine && Boolean(state?.playing));
      if (!mine) continue;
      const number = li.querySelector(".track-number");
      if (number && !number.querySelector(".bct-pl-eq")) number.append(playlistEqualizer());
      for (const spot of li.querySelectorAll(".over-art .play-pause-button, .over-art .play-pause-overlay")) {
        if (!spot.querySelector(".bct-pl-icon")) spot.append(playlistIcon());
      }
    }
  }
  // Bandcamp draws the list after the page loads, adds rows as you scroll, and redraws a row
  // (dropping what was added to it): marked again, once per frame at most.
  let playlistWatched = false;
  function watchPlaylist() {
    if (playlistWatched || !playlistPage()) return;
    const page = document.getElementById("PlaylistPage");
    if (!page) return;
    playlistWatched = true;
    let queued = false;
    new MutationObserver((records) => {
      if (queued || !enabled) return;
      // Only our own additions: nothing to do. (Our marks removed by a redraw: drawn again.)
      const ours = (n) => n.nodeType === 1 && n.matches(".bct-pl-eq, .bct-pl-icon");
      if (records.every((rec) => !rec.removedNodes.length && [...rec.addedNodes].every(ours))) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        showPlaylistPlaying();
      });
    }).observe(page, { childList: true, subtree: true });
    showPlaylistPlaying();
  }

  // ---- Discover (bandcamp.com/discover) ----
  // Discover is a Vue app like the playlist page (checked 2026-12-11), its audio not in the page:
  // each result's play button (li.results-grid-item .play-slot button.play-pause-button[trackid])
  // and the big one of the result shown beside the grid (.static-player, the same trackid) play
  // that result's featured track in Bandcamp's floating player. With the bar on, they play it in
  // the bar instead, and Previous / Next go to the results shown before and after it, one
  // featured track each, as on the wishlist (results hidden by the Discover filters are skipped).
  // The floating player's own controls are left to Bandcamp.
  const discoverPage = () => location.hostname === "bandcamp.com" && /^\/discover(\/|$)/.test(location.pathname);
  const DISCOVER_BUTTON = "#DiscoverApp :is(li.results-grid-item, .static-player) button.play-pause-button[trackid]";
  function discoverItem(li) {
    const button = li.querySelector("button.play-pause-button[trackid]");
    const link = li.querySelector("a.stretch-link")?.href;
    if (!button || !link) return null;
    const url = new URL(link);
    url.search = "";
    const id = /results-grid-item-(\d+)/.exec(li.dataset.test ?? "")?.[1];
    const type = /\/track\//.test(url.pathname) ? "t" : "a";
    const text = (selector) => li.querySelector(selector)?.textContent.replace(/\s+/g, " ").trim() ?? "";
    return {
      url: url.href,
      key: id ? `${type}${id}` : null,
      title: text(".title"),
      artist: text(".attribution-meta").replace(/^by\s+/i, ""),
      art: li.querySelector("img")?.src || null,
      pick: button.getAttribute("trackid"),
      only: true,
      from: "discover",
    };
  }
  // The results shown, one item each; at: `result`'s.
  function discoverList(result = null) {
    const list = [];
    const seen = new Set();
    let at = -1;
    for (const li of document.querySelectorAll("#DiscoverApp li.results-grid-item")) {
      if (li !== result && !li.getClientRects().length) continue; // hidden (the Discover filters)
      const item = discoverItem(li);
      if (!item) continue;
      const id = item.key ?? item.url;
      if (seen.has(id)) {
        if (li === result) at = list.findIndex((x) => (x.key ?? x.url) === id);
        continue;
      }
      seen.add(id);
      if (li === result) at = list.length;
      list.push(item);
    }
    return { list, at };
  }
  function playDiscover(result) {
    const { list, at } = discoverList(result);
    if (at < 0) return;
    const from = Math.max(0, at - 250);
    const sent = list.slice(from, at + 251);
    growQueue(sent.at(-1), () => discoverList().list);
    playList(sent, at - from);
  }
  function routeDiscoverPlay(event) {
    if (!enabled || pausingBandcamp || (event.button ?? 0) !== 0 || !discoverPage()) return;
    const b = event.target.closest?.(DISCOVER_BUTTON);
    if (!b) return;
    // The big button: the result with its track (the first, if several have it).
    const trackId = b.getAttribute("trackid");
    const result = b.closest("li.results-grid-item")
      ?? [...document.querySelectorAll("#DiscoverApp li.results-grid-item button.play-pause-button[trackid]")].find((x) => x.getAttribute("trackid") === trackId)?.closest("li");
    if (!result) return; // not in the grid: left to Bandcamp
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") playDiscover(result);
  }
  for (const type of ["mousedown", "pointerdown", "click"]) document.addEventListener(type, routeDiscoverPlay, true);
  // The track playing in the bar: its result's button and the big one show a pause icon (a play
  // icon while paused), drawn with the playlist page's icon in place of Bandcamp's.
  function showDiscoverPlaying() {
    if (!discoverPage()) return;
    const r = state?.queue?.[state.at?.r];
    const id = enabled && r ? r.tracks?.[state.at.t]?.id ?? (r.pick !== "featured" ? r.pick : null) : null;
    for (const b of document.querySelectorAll(DISCOVER_BUTTON)) {
      const mine = id != null && b.getAttribute("trackid") === String(id);
      if (b.classList.contains("bct-dc-current") !== mine) b.classList.toggle("bct-dc-current", mine);
      const playing = mine && Boolean(state?.playing);
      if (b.classList.contains("bct-dc-playing") !== playing) b.classList.toggle("bct-dc-playing", playing);
      if (mine && !b.querySelector(".bct-pl-icon")) b.append(playlistIcon());
    }
  }
  let discoverWatched = false;
  function watchDiscover() {
    if (!discoverPage()) return;
    const app = document.getElementById("DiscoverApp");
    if (!app) return;
    fixDiscoverLinks(app); // also when the bar is turned on again (watched already)
    if (discoverWatched) return;
    discoverWatched = true;
    // Its own observer: only links added or changed are looked at (fixDiscoverLinks).
    new MutationObserver((records) => {
      if (!enabled) return;
      for (const rec of records) {
        if (rec.type === "attributes") fixDiscoverLink(rec.target);
        else for (const n of rec.addedNodes) if (n.nodeType === 1) fixDiscoverLinks(n);
      }
    }).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
    let queued = false;
    new MutationObserver((records) => {
      // More results (scrolled to, or "View more results"): to the end of the queue.
      const result = (n) => n.nodeType === 1 && (n.matches("li.results-grid-item") || n.querySelector("li.results-grid-item"));
      if (enabled && grow && records.some((rec) => [...rec.addedNodes].some(result))) growSoon();
      if (queued || !enabled) return;
      const ours = (n) => n.nodeType === 1 && n.matches(".bct-pl-icon");
      if (records.every((rec) => rec.type === "childList" && !rec.removedNodes.length && [...rec.addedNodes].every(ours))) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        showDiscoverPlaying();
      });
    }).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ["trackid"] });
    showDiscoverPlaying();
  }

  // Discover's artist pictures go to the artist's discography (<artist>/music) instead of their
  // home page while the bar is on. Only an artist's home page is changed (a subdomain of
  // bandcamp.com, or the artist's own domain, at "/"): a fan's profile (bandcamp.com/<name>),
  // Bandcamp Daily and any other link stay as they are. Whether links open in this tab is the
  // player's "same tab" option (same-tab-links.js), not decided here. The page's own address is
  // kept on the link (data-bct-href) and put back when the bar is turned off
  // (restoreDiscoverLinks).
  const discoverArtistMusic = (link) => (link.querySelector("img") ? PlayerData.artistMusicUrl(link.href) : null);
  function fixDiscoverLink(link) {
    if (!link.matches?.("a[href]")) return;
    const changedByPage = link.hasAttribute("data-bct-href") && link.href !== link.dataset.bctSet;
    // Ours, as we left it: nothing to do (our own changes come back here through the observer).
    if (link.hasAttribute("data-bct-href") && !changedByPage) return;
    const music = discoverArtistMusic(link);
    if (!music) {
      // The page reused a link of ours for something else: it's the page's again.
      if (changedByPage) {
        delete link.dataset.bctHref;
        delete link.dataset.bctSet;
      }
      return;
    }
    link.dataset.bctHref = link.getAttribute("href"); // the page's own (again, if it changed it)
    if (link.href !== music) link.href = music;
    link.dataset.bctSet = link.href;
  }
  function fixDiscoverLinks(node) {
    if (node.matches?.("a[href]")) fixDiscoverLink(node);
    for (const link of node.querySelectorAll?.("a[href]") ?? []) fixDiscoverLink(link);
  }
  function restoreDiscoverLinks() {
    for (const link of document.querySelectorAll("#DiscoverApp a[data-bct-href]")) {
      link.setAttribute("href", link.dataset.bctHref);
      // Before 2026-12-15 the target was changed too, and kept here: put back on pages open since.
      if (link.hasAttribute("data-bct-target")) {
        if (link.dataset.bctTarget) link.target = link.dataset.bctTarget;
        else link.removeAttribute("target");
      }
      delete link.dataset.bctHref;
      delete link.dataset.bctTarget;
      delete link.dataset.bctSet;
    }
  }

  // ---- A profile's Playlists tab: a play button on each playlist's picture ----
  // On hover, the round play button of the discography covers (asked 2026-12-09): plays the
  // playlist in the bar from its first track, as the big button on its page does. The tab
  // (<collection-playlists-tab>) is a component with its own shadow DOM, which the page's
  // stylesheets don't reach: the button's style goes inside, and the click is caught on the
  // button (outside, it looks like a click on the tab). The card (li.playlist-card, checked
  // 2026-12-09) links to the playlist's page (a.stretch-link), whose data holds its first 50
  // tracks and the next page's cursor, as on that page.
  const CARD_STYLE = `.bct-pb-card-pic { position: relative; }
    .bct-pb-cover {
      display: flex; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 3;
      width: 52px; height: 52px; border-radius: 50%; border: 0; padding: 0; box-sizing: border-box;
      align-items: center; justify-content: center; cursor: pointer;
      background: rgba(0, 0, 0, 0.65); color: #fff; opacity: 0; transition: opacity 0.15s;
    }
    .bct-pb-cover::before {
      content: ""; width: 50%; height: 50%; background: currentColor;
      mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M8 5v14l11-7z'/%3E%3C/svg%3E") center / contain no-repeat;
    }
    .playlist-card:hover .bct-pb-cover, .bct-pb-cover:focus-visible, .bct-pb-cover.bct-pb-busy { opacity: 1; }
    .bct-pb-cover:hover { background: rgba(0, 0, 0, 0.85); }
    .bct-pb-cover.bct-pb-busy { cursor: progress; }
    @media (hover: none) { .bct-pb-cover { opacity: 0.85; } }`;

  function addPlaylistCardButtons() {
    for (const host of document.querySelectorAll("collection-playlists-tab")) {
      const shadow = host.shadowRoot;
      if (!shadow) continue;
      if (!shadow.querySelector("style[data-bct-player]")) {
        const style = el("style", null, CARD_STYLE);
        style.dataset.bctPlayer = "";
        shadow.append(style);
      }
      for (const card of shadow.querySelectorAll("li.playlist-card")) {
        const pic = card.querySelector(".image-container");
        const link = card.querySelector("a.stretch-link")?.href;
        if (!pic || !link || pic.querySelector(".bct-pb-cover")) continue;
        const title = card.querySelector(".title")?.textContent.trim() || "this playlist";
        const b = button("bct-pb-cover", `Play “${title}” in the player`, null, (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (enabled) playPlaylistCard(b, link);
        });
        pic.classList.add("bct-pb-card-pic");
        pic.append(b);
      }
    }
  }
  function removePlaylistCardButtons() {
    for (const host of document.querySelectorAll("collection-playlists-tab")) {
      for (const old of host.shadowRoot?.querySelectorAll(".bct-pb-cover, style[data-bct-player]") ?? []) old.remove();
    }
  }
  async function playPlaylistCard(b, link) {
    if (b.classList.contains("bct-pb-busy")) return;
    b.classList.add("bct-pb-busy");
    try {
      const url = new URL(link);
      url.search = "";
      const response = await Platform.pageFetch(url.href, { credentials: "include" });
      if (!response.ok) throw new Error(`Bandcamp answered ${response.status}`);
      const page = new DOMParser().parseFromString(await response.text(), "text/html");
      const list = JSON.parse(page.getElementById("PlaylistPage")?.dataset.blob || "null")?.appData?.tracklist;
      if (!list?.tracks?.length) throw new Error("no tracks to play in this playlist");
      await playPlaylist(0, await tracklistTracks(list));
    } catch (err) {
      showError(`Couldn't read the playlist: ${err.message}`);
    } finally {
      b.classList.remove("bct-pb-busy");
    }
  }
  // The tab is drawn when it's opened, and drawn again (a new element) when its list is read
  // again (playlists.js): looked for as the page changes, once a frame at most.
  let cardsObserver = null;
  const watchedShadows = new WeakSet();
  function scanPlaylistCards() {
    if (!enabled) return;
    addPlaylistCardButtons();
    for (const host of document.querySelectorAll("collection-playlists-tab")) {
      const shadow = host.shadowRoot;
      if (shadow && !watchedShadows.has(shadow)) {
        watchedShadows.add(shadow);
        cardsObserver.observe(shadow, { childList: true, subtree: true });
      }
    }
  }
  function watchPlaylistCards() {
    if (location.hostname !== "bandcamp.com" || cardsObserver) return;
    let queued = false;
    cardsObserver = new MutationObserver(() => {
      if (queued || !enabled) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        scanPlaylistCards();
      });
    });
    cardsObserver.observe(root, { childList: true, subtree: true });
    scanPlaylistCards();
  }

  // Another player on the page (Bandcamp's, or a video) pauses the bar.
  document.addEventListener("play", (event) => {
    if (enabled && state?.playing && event.target instanceof HTMLMediaElement) send("pause");
  }, true);

  // ---- Wishlist heart and "buy now" (docs/plan-player.md, 2026-12-14) ----
  // Under the title, as on Bandcamp's own bar: "buy now" (the release's page; "you own this" when
  // it's yours) and a heart that adds the playing release to your wishlist or removes it. Owned
  // and wishlisted come from the stored library (background/releases.js) when it's yours;
  // otherwise the background reads your wishlist once a session (library:wishlistOnce).
  const wish = { fan: null, asked: false, keys: null, owned: null, busy: false };

  // The logged-in fan from the page's data: null when it says nobody is; undefined on a page
  // that doesn't say (Discover), where the background answers with the fan it knows.
  function pageFan() {
    const node = document.getElementById("pagedata");
    if (!node) return undefined;
    try {
      return JSON.parse(node.dataset.blob || "{}").identities?.fan?.id ?? null;
    } catch {
      return undefined;
    }
  }

  function useLibrary(library) {
    if (!library || String(library.fanId) !== String(wish.fan)) return false;
    wish.keys = new Set(library.wishlist ?? []);
    wish.owned = new Set(library.owned ?? []);
    return true;
  }

  async function loadWishlist() {
    if (wish.asked) return;
    wish.asked = true;
    const fan = pageFan();
    if (fan === null) return; // logged out
    const { library } = await browser.storage.local.get("library");
    wish.fan = fan ?? library?.fanId ?? null;
    if (!useLibrary(library)) {
      const answer = await browser.runtime.sendMessage({ type: "library:wishlistOnce", fanId: wish.fan }).catch(() => null);
      if (answer?.keys && !wish.keys) {
        wish.fan = answer.fanId;
        wish.keys = new Set(answer.keys);
      }
    }
    drawLinks();
  }

  // The keys the heart looks at: the release's, and the playing track's own (a track can be on
  // the wishlist by itself). A click changes the one that's on, else the release's.
  function wishKeys() {
    const { r, t } = current();
    const release = /^[at]\d+$/.test(r?.key ?? "") ? r.key : null;
    const track = t?.id != null && `t${t.id}` !== release ? `t${t.id}` : null;
    return { r, release, track };
  }

  function drawLinks() {
    if (!ui) return;
    const { r, release, track } = wishKeys();
    if (!r?.url) {
      ui.links.hidden = true;
      return;
    }
    const owned = r.owned === true || Boolean(release && wish.owned?.has(release));
    ui.links.hidden = false;
    ui.buy.textContent = owned ? "you own this" : "buy now";
    ui.buy.href = r.url;
    ui.buy.title = owned ? "You own this: open its page" : "Open its page to buy it";
    const showHeart = !owned && Boolean(release) && Boolean(wish.keys);
    ui.heart.hidden = ui.heartSep.hidden = !showHeart;
    if (!showHeart) return;
    const on = wish.keys.has(release) || Boolean(track && wish.keys.has(track));
    ui.heart.textContent = on ? "♥ in wishlist" : "♡ wishlist";
    ui.heart.classList.toggle("on", on);
    const label = on ? "Remove from your wishlist" : "Add to your wishlist";
    ui.heart.title = label;
    ui.heart.setAttribute("aria-label", label);
    ui.heart.disabled = wish.busy;
  }

  // Changes at once, and back if Bandcamp refuses (the reason in the bar's message).
  async function toggleWishlist() {
    const { r, release, track } = wishKeys();
    if (!release || !wish.keys || wish.busy) return;
    const key = wish.keys.has(release) ? release : track && wish.keys.has(track) ? track : release;
    const on = !wish.keys.has(key);
    // new-releases.js moves its heart (the stored library may not exist, so its change event
    // isn't enough).
    const tell = (value, saved) => document.dispatchEvent(new CustomEvent("bct-wishlist-changed", { detail: { key, on: value, saved, fanId: wish.fan } }));
    const show = (value) => {
      if (value) wish.keys.add(key); else wish.keys.delete(key);
      drawLinks();
      tell(value, false);
    };
    wish.busy = true;
    show(on);
    try {
      await Wishlist.set({ fanId: wish.fan, key, bandId: null, url: r.url, on });
      tell(on, true);
      browser.runtime.sendMessage({ type: "library:wishlisted", key, on }).catch(() => {});
    } catch (err) {
      show(!on);
      showError(`Couldn't ${on ? "add it to" : "remove it from"} your wishlist: ${err.message}`);
    } finally {
      wish.busy = false;
      drawLinks();
    }
  }

  // Your wishlist as the new releases tab just read it from Bandcamp: newer than the stored copy.
  document.addEventListener("bct-wishlist-read", (event) => {
    const { fanId, keys } = event.detail ?? {};
    if (!keys || wish.fan == null || String(fanId) !== String(wish.fan)) return;
    wish.keys = new Set(keys);
    drawLinks();
  });

  // Bandcamp's own Wishlist button on an album or track page (li#collect-item) must move the
  // bar's heart too (2026-12-24). Its click swaps the class wishlist / wishlisted at once, and
  // swaps it back if Bandcamp refuses, so watching the class covers both.
  function pageKey() {
    try {
      const { id, type } = JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null")?.current ?? {};
      return id != null && (type === "album" || type === "track") ? `${type[0]}${id}` : null;
    } catch {
      return null;
    }
  }

  let watchedCollect = null;
  // Capture: runs before Bandcamp's handler, so the state read is the one before the click.
  document.addEventListener("click", (event) => {
    if (!enabled) return;
    const item = event.target.closest?.("#collect-item");
    if (!item || item === watchedCollect) return;
    watchedCollect = item;
    let was = item.classList.contains("wishlisted");
    new MutationObserver(() => {
      const on = item.classList.contains("wishlisted");
      if ((!on && !item.classList.contains("wishlist")) || on === was) return;
      was = on;
      const key = pageKey();
      if (!key) return;
      if (wish.keys) {
        if (on) wish.keys.add(key); else wish.keys.delete(key);
      }
      drawLinks();
      browser.runtime.sendMessage({ type: "library:wishlisted", key, on, fanId: pageFan() }).catch(() => {});
    }).observe(item, { attributes: true, attributeFilter: ["class"] });
  }, true);

  // ---- Cover, title and artist: to the item playing on this page (2026-12-14) ----
  // As on Bandcamp's own bar: on the music feed, Discover, your wishlist tab and the new releases
  // tab, a click scrolls the page to the item playing instead of opening its page. When it isn't
  // on the page (or anywhere else) the link opens as before; Ctrl, Shift or the middle button too.
  function playingItemOnPage() {
    const { r, t } = current();
    if (!r) return null;
    const shown = (node) => Boolean(node?.getClientRects().length);
    const same = (key, url) => isRelease(r, key, url);
    if (discoverPage()) {
      const id = t?.id ?? (r.pick !== "featured" ? r.pick : null);
      for (const li of document.querySelectorAll("#DiscoverApp li.results-grid-item")) {
        if (!shown(li)) continue;
        const trackid = li.querySelector("button.play-pause-button[trackid]")?.getAttribute("trackid");
        if (id != null && trackid === String(id)) return li;
        const item = discoverItem(li);
        if (id == null && item && same(item.key, item.url)) return li;
      }
      return null;
    }
    for (const li of document.querySelectorAll("li.story")) {
      const item = shown(li) && feedItem(li);
      if (item && same(item.key, item.url)) return li;
    }
    for (const li of document.querySelectorAll("#wishlist-items li.collection-item-container")) {
      if (shown(li) && same(itemKey(li), li.querySelector("a.item-link")?.href)) return li;
    }
    // Your wishlist in the toolkit view, and the new releases tab: items by key.
    for (const li of document.querySelectorAll(".bct-cv.bct-cv-wish .bct-cv-grid > li[data-key], .bct-nr-grid > li[data-key]")) {
      if (shown(li) && r.key && li.dataset.key === r.key) return li;
    }
    return null;
  }
  function scrollToPlaying(event) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const item = playingItemOnPage();
    if (!item) return;
    event.preventDefault();
    item.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---- State and settings ----

  // The artist's stream limit (asked 2026-12-18): on the release's own page, a track reaching its
  // limit shows Bandcamp's nag dialog (play-limit-main.js) and keeps playing; on a playlist page,
  // tracks out of plays are skipped and clicking one shows the playlist app's dialog (asked
  // 2026-12-19). Once per track start.
  let naggedFor = 0;
  function nagIfCapped() {
    const r = state?.queue?.[state.at?.r];
    const t = r?.tracks?.[state.at?.t];
    if (!enabled || !state?.playing || !state.started || state.started === naggedFor || t?.id == null) return;
    // A playlist page: no dialog as a track starts; out-of-plays tracks are skipped, and the
    // dialog shows when one is clicked (routePlaylistPlay), as Bandcamp's own player does.
    if (playlistPage()) return;
    if (!PlayerData.nearCap(r, t)) return;
    try {
      const info = JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null")?.trackinfo ?? [];
      if (!info.some((x) => String(x.track_id ?? x.id) === String(t.id))) return;
    } catch {
      return;
    }
    naggedFor = state.started;
    document.dispatchEvent(new CustomEvent("bct-play-limit-nag", { detail: String(t.id) }));
  }

  browser.storage.onChanged.addListener((changes, area) => {
    // A heart clicked elsewhere (new releases, the discography table, the toolkit view).
    if (area === "local" && changes.library && wish.fan != null && !wish.busy && useLibrary(changes.library.newValue)) drawLinks();
    if (area !== "local" || !(KEY in changes)) return;
    const was = state?.playing;
    state = changes[KEY].newValue ?? null;
    if (enabled && state?.playing && !was) {
      for (const media of document.querySelectorAll("audio, video")) media.pause();
      pauseBandcampPlayer();
    }
    nagIfCapped();
    draw();
    showPagePlaying();
    showCoversPlaying();
    showPlaylistPlaying();
    showDiscoverPlaying();
  });

  Toolkit.follow("player", async (settings) => {
    enabled = Boolean(settings.enabled);
    // Other features (the collection toolkit view) check this to play through the bar.
    root.toggleAttribute("data-bct-player-on", enabled);
    ({ [KEY]: state = null } = await browser.storage.local.get(KEY));
    const ready = () => {
      draw();
      if (enabled) {
        addPlayButtons();
        watchGrid();
        watchPlaylist();
        watchDiscover();
        watchPlaylistCards();
        scanPlaylistCards();
      }
      else {
        for (const b of document.querySelectorAll(".bct-pb")) b.remove();
        removePlaylistCardButtons();
        restoreDiscoverLinks();
        showPagePlaying();
      }
      showCoversPlaying(); // a page opened while music plays; the player turned off: marks cleared
      showPlaylistPlaying();
      showDiscoverPlaying();
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
    else ready();
  });
})();
