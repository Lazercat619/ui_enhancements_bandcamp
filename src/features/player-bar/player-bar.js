// Persistent player (docs/plan-player.md), page side: the slim bar at the bottom of every
// Bandcamp page, and play buttons on album and track pages. The bar is only a remote control:
// it shows what the Player tab plays (storage.local "player:state") and sends it commands
// through the background ("player:command"), so the music keeps playing from page to page.
// Desktop only: on Firefox for Android nothing is added. The player setting, in the hub.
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

  // The play/pause icon is drawn, not a text glyph: a font's ▶ sits off centre in a round button.
  const ICONS = { play: "M8 5v14l11-7z", pause: "M6 5h4v14H6zM14 5h4v14h-4z" };
  function setIcon(b, name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICONS[name]);
    svg.append(path);
    b.replaceChildren(svg);
  }

  // ---- The bar ----

  const CSS = `
    :host { all: initial; }
    .bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 2147483000; height: 48px; display: flex; align-items: center; gap: 10px;
      padding: 0 12px; box-sizing: border-box; font: 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif;
      background: rgba(250, 250, 250, 0.97); color: #222; border-top: 1px solid #ddd; box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.08); }
    @media (prefers-color-scheme: dark) {
      .bar, .queue { background: rgba(28, 28, 30, 0.97); color: #eee; border-color: #444; }
      .sub, .time { color: #aaa !important; }
      button { color: #eee !important; }
      .queue li:hover { background: rgba(255, 255, 255, 0.08) !important; }
    }
    img { width: 36px; height: 36px; object-fit: cover; border-radius: 2px; flex: none; background: #ccc; }
    .info { min-width: 0; width: 220px; flex: none; }
    .title, .sub { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: inherit; text-decoration: none; }
    .title { font-weight: 600; }
    .title:hover, .sub:hover { text-decoration: underline; }
    .sub { color: #666; font-size: 12px; }
    button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 50%;
      font-size: 15px; color: #222; flex: none; }
    button:hover { background: rgba(127, 127, 127, 0.18); }
    button:focus-visible { outline: 2px solid #1da0c3; }
    .play { width: 36px; height: 36px; font-size: 18px; background: rgba(127, 127, 127, 0.15); }
    .play svg { width: 20px; height: 20px; fill: currentColor; display: block; }
    .seek { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 120px; }
    .seek input { flex: 1; }
    .time { font-variant-numeric: tabular-nums; color: #666; font-size: 12px; flex: none; }
    .vol { width: 80px; flex: none; }
    .msg { color: #c0392b; font-size: 12px; max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    input[type=range] { accent-color: #1da0c3; }
    .queue { position: fixed; right: 12px; bottom: 56px; z-index: 2147483000; width: 360px; max-height: 60vh; overflow: auto; box-sizing: border-box;
      background: #fff; color: #222; border: 1px solid #ddd; border-radius: 6px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2); padding: 8px 0;
      font: 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .queue h3 { font-size: 12px; margin: 8px 12px 4px; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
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
    const info = el("div", "info");
    const title = el("a", "title");
    const sub = el("a", "sub");
    info.append(title, sub);
    const prev = button("", "Previous", "⏮", () => send("prev"));
    const play = button("play", "Play", null, () => send("toggle"));
    setIcon(play, "play");
    const next = button("", "Next", "⏭", () => send("next"));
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
    bar.append(art, info, prev, play, next, seek, msg, vol, queueButton, close);
    const queue = el("div", "queue");
    queue.hidden = true;
    shadow.append(style, bar, queue);
    // Space plays or pauses while the bar has focus.
    bar.addEventListener("keydown", (event) => {
      if (event.key === " " && event.target.tagName !== "INPUT") {
        event.preventDefault();
        send("toggle");
      }
    });
    (document.body ?? root).append(host);
    ui = { host, bar, art, title, sub, play, range, elapsed, total, msg, vol, queue, isDragging: () => dragging };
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
    setIcon(ui.play, state.playing ? "pause" : "play");
    ui.play.title = state.playing ? "Pause" : "Play";
    ui.play.setAttribute("aria-label", ui.play.title);
    ui.vol.value = String(state.volume ?? 1);
    ui.msg.textContent = state.error ? `⚠ ${state.error}` : "";
    ui.range.max = String(Math.max(1, Math.round(t?.d ?? 0)));
    ui.total.textContent = PlayerData.time(t?.d);
    updatePosition();
    if (!ui.queue.hidden) drawQueue();
    clearInterval(tick);
    tick = state.playing ? setInterval(updatePosition, 500) : null;
  }

  function updatePosition() {
    showPageTime();
    if (!ui || ui.isDragging()) return;
    const { t } = current();
    const pos = Math.min(PlayerData.positionNow(state), t?.d || Infinity);
    ui.range.value = String(Math.round(pos));
    ui.elapsed.textContent = PlayerData.time(pos);
  }

  function drawQueue() {
    if (!ui || ui.queue.hidden || !state) return;
    const parts = [];
    state.queue.forEach((r, ri) => {
      const head = el("h3");
      head.append(el("span", null, `${r.artist} · ${r.title}`), button("", `Remove ${r.title} from the queue`, "✕", () => send("remove", { r: ri })));
      const list = el("ol");
      r.tracks.forEach((t, ti) => {
        const li = el("li", ri === state.at.r && ti === state.at.t ? "now" : t.file === null ? "off" : "");
        li.append(el("span", "n", String(t.n)), el("span", "t", t.title), el("span", "d", PlayerData.time(t.d)));
        if (t.file === null) li.title = "The artist doesn't allow streaming this track";
        else li.addEventListener("click", () => send("jump", { r: ri, t: ti }));
        list.append(li);
      });
      parts.push(head, list);
    });
    ui.queue.replaceChildren(...parts);
  }

  // ---- Play buttons on album and track pages ----

  function pageRelease() {
    const node = document.querySelector("script[data-tralbum]");
    if (!node) return null;
    try {
      return PlayerData.releaseFromTralbum(JSON.parse(node.dataset.tralbum), location.href);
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
    if (where) {
      const row = el("div", "bct-pb bct-pb-row");
      const kind = release.key.startsWith("t") ? "Track" : "Album";
      row.append(button("bct-pb-add", `Add this ${kind.toLowerCase()} to the end of the player's queue`, `+ Add ${kind} to Queue`, () => send("enqueue", { release: pageRelease() })));
      where.after(row);
    }
    showPagePlaying();
  }

  // ---- Bandcamp's own play buttons play in the bar ----
  // While the player is on, the big play button and the track list's play buttons on album and
  // track pages play through the bar instead of Bandcamp's page player, so the music carries on
  // from page to page. Caught before Bandcamp's own handlers.

  function trackIndexOfRow(row, release) {
    const n = Number((row?.getAttribute("rel") || "").match(/tracknum=(\d+)/)?.[1]);
    return release.tracks.findIndex((t) => t.n === n);
  }

  // Is this page's release, and which of its tracks, playing in the bar?
  function pagePlaying(release) {
    const r = state?.queue?.[state.at?.r];
    return r && release && r.key === release.key ? state.at.t : -1;
  }

  // Show the bar's play state on Bandcamp's buttons (their "playing" look is a class).
  function showPagePlaying() {
    const release = enabled ? pageRelease() : null;
    const t = release ? pagePlaying(release) : -1;
    const playing = Boolean(state?.playing) && t >= 0;
    document.querySelector(".inline_player .playbutton")?.classList.toggle("playing", playing);
    for (const row of document.querySelectorAll("#track_table tr.track_row_view")) {
      const mine = playing && trackIndexOfRow(row, release) === t;
      row.querySelector(".play_status")?.classList.toggle("playing", mine);
      row.classList.toggle("current_track", t >= 0 && trackIndexOfRow(row, release) === t);
    }
    showPageTime(release, t);
    // "+ Add … to Queue" only when there is a queue and this release isn't in it yet.
    const row = document.querySelector(".bct-pb-row");
    if (row) row.hidden = !release || !state?.queue?.length || state.queue.some((r) => r.key === release.key);
  }

  // Bandcamp's player beside the big button (title, time, progress bar) follows the bar while
  // this page's release is the one in it.
  function showPageTime(release = enabled ? pageRelease() : null, t = release ? pagePlaying(release) : -1) {
    const box = document.querySelector(".inline_player");
    if (!box || !release || t < 0) return;
    const track = release.tracks[t];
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
    const now = pagePlaying(release);
    if (big) {
      if (now >= 0) send("toggle");
      else send("play", { release, track: 0 });
      return;
    }
    const index = trackIndexOfRow(row, release);
    if (index < 0 || !release.tracks[index].file) return;
    if (now === index) send("toggle");
    else send("play", { release, track: index });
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
    if (!release || pagePlaying(release) < 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "click") return; // swallow Bandcamp's mousedown, act on the click
    if (prev) send("prev");
    else if (next) send("next");
    else {
      const box = bar.getBoundingClientRect();
      const d = release.tracks[pagePlaying(release)]?.d || 0;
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
    else playUrl(url);
  }

  // The wishlist tab: a cover plays that item's featured track only (the one Bandcamp's own
  // player plays), and Previous / Next go to the items before and after it on the wishlist, one
  // featured track each. Again on the item playing: pause or resume.
  function wishlistItem(li) {
    const url = li.querySelector("a.item-link")?.href;
    if (!url) return null;
    const type = li.dataset.tralbumtype;
    const text = (selector) => li.querySelector(selector)?.textContent.replace(/\s+/g, " ").trim() ?? "";
    return {
      url,
      key: (type === "a" || type === "t") && li.dataset.tralbumid ? `${type}${li.dataset.tralbumid}` : null,
      title: text(".collection-item-title"),
      artist: text(".collection-item-artist").replace(/^by\s+/i, ""),
      art: li.querySelector("img.collection-item-art")?.src || null,
      pick: li.dataset.trackid || null,
    };
  }
  // A list of releases from another script (the new releases tab): { list, at } as for playList.
  document.addEventListener("bct-player-list", (event) => {
    const { list, at } = event.detail ?? {};
    if (enabled && list?.[at]) playList(list, at);
  });
  function playList(list, at) {
    const r = state?.queue?.[state.at?.r];
    if (r && r.url && samePage(r.url, list[at].url) && String(r.pick ?? "") === String(list[at].pick ?? "")) {
      send("toggle");
      return;
    }
    send("playList", { list, at });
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
  // A round play button on each cover (on hover): plays the release in the bar; the rest of the cover still
  // opens its page. The table adds its own buttons (class bct-pb-cover, data-url) in its cover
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
      art.append(coverButton(url, li.querySelector(".title")?.textContent.trim() || "this release"));
    }
    showCoversPlaying();
  }

  function samePage(a, b) {
    try {
      const x = new URL(a);
      const y = new URL(b);
      return x.host === y.host && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "");
    } catch {
      return false;
    }
  }

  // The cover of the release playing in the bar shows a pause icon, and in the feed's track lists the
  // track in the bar is marked (bold, by feed-layout.css).
  function showCoversPlaying() {
    const r = state?.queue?.[state.at?.r];
    const current = enabled && r ? r.tracks?.[state.at.t] : null;
    for (const list of document.querySelectorAll(".bct-feed-list[data-url]")) {
      const mine = Boolean(current && samePage(r.url, list.dataset.url));
      list.classList.toggle("bct-has-playing", mine);
      for (const row of list.children) row.classList.toggle("bct-playing", mine && row.dataset.trackId === String(current.id));
    }
    for (const b of document.querySelectorAll(".bct-pb-cover")) {
      const mine = Boolean(r && state.playing && samePage(r.url, b.dataset.url));
      if (b.classList.contains("bct-pb-playing") !== mine) b.classList.toggle("bct-pb-playing", mine); // only real changes: the grid is watched
    }
  }

  document.addEventListener("click", (event) => {
    const b = event.target.closest?.(".bct-pb-cover");
    if (!b || b.hasAttribute("data-own-list")) return; // the discography table plays its own way
    event.preventDefault();
    event.stopImmediatePropagation();
    if (enabled && b.dataset.url) playUrl(b.dataset.url);
  }, true);

  document.addEventListener("bct-player-covers", () => showCoversPlaying());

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
  // `track` (an index) or `trackId`, that track: in the release already playing, it jumps there.
  function playUrl(url, { track = null, trackId = null } = {}) {
    const r = state?.queue?.[state.at?.r];
    const same = r && r.url && samePage(r.url, url);
    if (same) {
      const index = track ?? (trackId != null ? r.tracks.findIndex((t) => String(t.id) === String(trackId)) : -1);
      if (index == null || index < 0 || index === state.at.t) send("toggle");
      else send("jump", { r: state.at.r, t: index });
      return;
    }
    send("play", { url, track: track ?? 0, trackId });
  }
  // For other scripts in this page: the collection toolkit view, the feed's track lists.
  document.addEventListener("bct-player-play", (event) => {
    const d = event.detail;
    if (d?.url && enabled) playUrl(d.url, { track: d.track ?? null, trackId: d.trackId ?? null });
  });

  // The music feed: a story's play button (on its cover) plays that release in the bar, from the
  // track Bandcamp would have played, instead of the feed's own player.
  function routeFeedPlay(event) {
    if (!enabled || (event.button ?? 0) !== 0) return;
    const art = event.target.closest?.("li.story .tralbum-art-container.track_play_auxiliary");
    if (!art) return;
    const story = art.closest("li.story");
    const link = story.querySelector(".item-link")?.href;
    if (!link) return;
    const url = new URL(link);
    url.search = "";
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") playUrl(url.href, { trackId: art.dataset.trackid ?? story.querySelector(".story-innards")?.dataset.trackid ?? null });
  }
  for (const type of ["mousedown", "pointerdown", "click"]) document.addEventListener(type, routeFeedPlay, true);

  // Another player on the page (Bandcamp's, or a video) pauses the bar.
  document.addEventListener("play", (event) => {
    if (enabled && state?.playing && event.target instanceof HTMLMediaElement) send("pause");
  }, true);

  // ---- State and settings ----

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !(KEY in changes)) return;
    const was = state?.playing;
    state = changes[KEY].newValue ?? null;
    if (enabled && state?.playing && !was) for (const media of document.querySelectorAll("audio, video")) media.pause();
    draw();
    showPagePlaying();
    showCoversPlaying();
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
      }
      else {
        for (const b of document.querySelectorAll(".bct-pb")) b.remove();
        showPagePlaying();
      }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
    else ready();
  });
})();
