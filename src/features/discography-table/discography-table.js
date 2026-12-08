// Artist discography table (docs/plan-discography-details.md). On an artist's music page
// (<artist>.bandcamp.com/music, or any page with Bandcamp's #music-grid) a switch above the
// releases chooses Bandcamp's layout or a sortable, filterable table. Release details come from
// the Scan button (background/releases.js); owned and wishlisted from your library; Listened and
// favorites from shared/marks.js. Styles in discography-table.css, scoped by data-bct-dtable.
(() => {
  const root = document.documentElement;
  const F = globalThis.ReleaseFormat;
  const PRICE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  const STATE_KEY = "discographyTableState"; // remembered sort

  const send = (message) => browser.runtime.sendMessage(message).then((answer) => {
    if (answer?.error) throw new Error(answer.error);
    return answer;
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // ---- The releases on the page --------------------------------------------------------------

  const KEY_PREFIX = { album: "a", track: "t" };

  function artUrl(artId) {
    return artId ? `https://f4.bcbits.com/img/a${String(artId).padStart(10, "0")}_2.jpg` : "";
  }

  // Bandcamp draws the first releases in the page and adds the rest from data-client-items.
  function readReleases(grid) {
    const rows = [];
    const seen = new Set();
    const add = (row) => {
      if (!row.key || seen.has(row.key)) return;
      seen.add(row.key);
      row.order = rows.length;
      rows.push(row);
    };
    for (const li of grid.querySelectorAll("li[data-item-id]")) {
      const [type, id] = li.dataset.itemId.split("-");
      const titleEl = li.querySelector(".title")?.cloneNode(true);
      const artist = titleEl?.querySelector(".artist-override")?.textContent.trim() ?? "";
      titleEl?.querySelector(".artist-override")?.remove();
      const img = li.querySelector("img");
      add({
        key: KEY_PREFIX[type] && /^\d+$/.test(id) ? KEY_PREFIX[type] + id : null,
        title: titleEl?.textContent.trim() ?? "",
        artist,
        url: li.querySelector("a")?.href ?? "",
        cover: img?.dataset.original || (img?.src?.includes("/img/0.gif") ? "" : img?.src) || "",
        bandId: li.dataset.bandId,
      });
    }
    let clientItems = [];
    try { clientItems = JSON.parse(grid.dataset.clientItems || "[]"); } catch {}
    for (const item of clientItems) {
      add({
        key: KEY_PREFIX[item.type] ? KEY_PREFIX[item.type] + item.id : null,
        title: item.title ?? "",
        artist: item.artist ?? "",
        url: item.page_url ? new URL(item.page_url, location.href).href : "",
        cover: artUrl(item.art_id),
        bandId: String(item.band_id ?? ""),
      });
    }
    return rows;
  }

  function pageData() {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    } catch {
      return {};
    }
  }
  function pageCrumbs(doc = document) {
    try {
      return JSON.parse(doc.querySelector("#js-crumbs-data")?.dataset.crumbs || "{}");
    } catch {
      return {};
    }
  }

  // ---- Physical format icons -----------------------------------------------------------------

  const SVG = "http://www.w3.org/2000/svg";
  const ICONS = {
    vinyl: [["circle", { cx: 8, cy: 8, r: 7, fill: "currentColor" }], ["circle", { cx: 8, cy: 8, r: 2.2, fill: "#fff" }]],
    cd: [["circle", { cx: 8, cy: 8, r: 6.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }], ["circle", { cx: 8, cy: 8, r: 2.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }]],
    cassette: [["rect", { x: 1, y: 3.5, width: 14, height: 9, rx: 1.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }], ["circle", { cx: 5.5, cy: 7.5, r: 1.6, fill: "currentColor" }], ["circle", { cx: 10.5, cy: 7.5, r: 1.6, fill: "currentColor" }]],
    other: [["rect", { x: 2, y: 4, width: 12, height: 10, rx: 1, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }], ["path", { d: "M2 7h12M8 4v3", stroke: "currentColor", "stroke-width": 1.5, fill: "none" }]],
  };
  const KIND_NAMES = { cassette: "Cassette", vinyl: "Vinyl", cd: "CD", other: "Other physical" };

  function icon(kind, soldOut) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    for (const [tag, attrs] of ICONS[kind]) {
      const shape = document.createElementNS(SVG, tag);
      for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
      svg.append(shape);
    }
    if (soldOut) {
      const line = document.createElementNS(SVG, "path");
      line.setAttribute("d", "M1 15L15 1");
      line.setAttribute("stroke", "currentColor");
      line.setAttribute("stroke-width", "1.5");
      svg.append(line);
    }
    return svg;
  }

  function physicalCell(cell, entry) {
    if (!entry) return cell.append("–");
    if (entry.physical === null) return cell.append(el("span", "bct-muted", "…"));
    const kinds = new Map();
    for (const item of entry.physical) {
      if (!kinds.has(item.kind)) kinds.set(item.kind, []);
      kinds.get(item.kind).push(item);
    }
    for (const kind of ["cassette", "vinyl", "cd", "other"]) {
      const items = kinds.get(kind);
      if (!items) continue;
      const soldOut = items.every((i) => i.left === 0);
      const lines = items.map((i) => [i.title, F.money(i.price, i.currency), i.left === 0 ? "sold out" : i.left != null ? `${i.left} left` : "", i.ships && i.ships > Date.now() ? `ships ${F.date(i.ships)}` : ""].filter(Boolean).join(" · "));
      const wrap = el("span", `bct-phys${soldOut ? " bct-soldout" : ""}`);
      wrap.tabIndex = 0;
      wrap.title = lines.join("\n");
      wrap.setAttribute("aria-label", `${KIND_NAMES[kind]}${soldOut ? ", sold out" : ""}: ${lines.join("; ")}`);
      wrap.append(icon(kind, soldOut));
      cell.append(wrap);
    }
  }

  // ---- Columns -----------------------------------------------------------------------------------
  // sort(row) gives a value (null = unknown, always last); dir is the first click's direction.

  const isSingle = (row) => (row.entry ? row.entry.type === "t" || row.entry.tracks.length === 1 : row.key[0] === "t" ? true : null);
  const totalSeconds = (row) => (row.entry ? row.entry.tracks.reduce((sum, t) => sum + (t.d || 0), 0) : null);

  const COLUMNS = [
    { id: "cover", label: "", always: true },
    { id: "title", label: "Title", always: true, dir: 1, sort: (r) => r.title.toLowerCase() },
    { id: "type", label: "Type", dir: 1, sort: (r) => (isSingle(r) == null ? null : isSingle(r) ? 0 : 1) },
    { id: "tracks", label: "Tracks", dir: 1, sort: (r) => r.entry?.tracks.length ?? null },
    { id: "duration", label: "Duration", dir: 1, sort: totalSeconds },
    { id: "price", label: "Price", dir: 1, sort: (r) => F.priceRank(r.entry?.price) },
    { id: "released", label: "Released", dir: -1, sort: (r) => r.entry?.release ?? null },
    { id: "physical", label: "Physical", dir: -1, sort: (r) => (r.entry?.physical ? (r.entry.physical.some((i) => i.left !== 0) ? 2 : r.entry.physical.length ? 1 : 0) : null) },
    { id: "owned", label: "Owned", dir: -1, sort: (r) => (state.library ? (state.library.owned.has(r.key) ? 1 : 0) : null) },
    { id: "wishlist", label: "Wishlist", dir: -1, sort: (r) => (state.library ? (state.library.wishlist.has(r.key) ? 1 : 0) : null) },
    { id: "listened", label: "Listened", dir: -1, sort: (r) => (state.marks[r.key]?.l ? 1 : 0) },
    { id: "favorite", label: "Favorite", dir: -1, sort: (r) => (state.marks[r.key]?.f ? 1 : 0) },
  ];
  const SETTING = (id) => `col${id[0].toUpperCase()}${id.slice(1)}`; // "tracks" -> colTracks

  // ---- State ---------------------------------------------------------------------------------------

  const state = {
    settings: null,
    rows: [],
    marks: {},
    library: null, // { owned: Set, wishlist: Set } once known
    libraryState: "", // "", "refreshing", "logged-out", "failed"
    libraryProgress: 0,
    libraryError: "",
    fanId: null,
    sort: { col: null, dir: 1 },
    filters: { text: "", type: "", owned: "", listened: "", favorites: false, wishlisted: false, cheap: false, physical: false },
    scanning: null,
  };

  // ---- Cells ---------------------------------------------------------------------------------------

  function fillCell(row, id, cell) {
    cell.replaceChildren();
    const entry = row.entry;
    switch (id) {
      case "cover": {
        if (row.cover) {
          const img = el("img");
          img.src = row.cover;
          img.alt = "";
          img.loading = "lazy";
          cell.append(img);
        }
        break;
      }
      case "title": {
        const link = el("a", "bct-dt-title", row.title || entry?.title || "");
        link.href = row.url;
        cell.append(link);
        const artist = row.artist || (entry?.artist && entry.artist !== state.bandName ? entry.artist : "");
        if (artist) cell.append(el("div", "bct-dt-artist", artist));
        break;
      }
      case "type": {
        const single = isSingle(row);
        cell.append(single == null ? "–" : single ? "Single" : "Album");
        break;
      }
      case "tracks": cell.append(entry ? String(entry.tracks.length) : "–"); break;
      case "duration": cell.append(entry ? F.longDuration(totalSeconds(row)) : "–"); break;
      case "price": cell.append(entry ? F.priceLabel(entry.price) : "–"); break;
      case "released": cell.append(entry?.release ? F.date(entry.release) : "–"); break;
      case "physical": physicalCell(cell, entry); break;
      case "owned": {
        if (state.library) cell.append(state.library.owned.has(row.key) ? el("span", "bct-owned", "✓ Owned") : "");
        else if (state.libraryState === "refreshing") cell.append(el("span", "bct-muted", "…"));
        break;
      }
      case "wishlist": {
        if (!state.library || state.library.owned.has(row.key)) break;
        const on = state.library.wishlist.has(row.key);
        const heart = el("button", `bct-heart${on ? " bct-on" : ""}`, on ? "♥" : "♡");
        heart.type = "button";
        heart.setAttribute("aria-pressed", String(on));
        heart.setAttribute("aria-label", `${on ? "Remove from" : "Add to"} your wishlist: ${row.title}`);
        heart.title = on ? "On your wishlist (click to remove)" : "Add to your wishlist";
        heart.addEventListener("click", () => toggleWishlist(row));
        cell.append(heart);
        break;
      }
      case "listened": {
        const box = el("input");
        box.type = "checkbox";
        box.checked = Boolean(state.marks[row.key]?.l);
        box.setAttribute("aria-label", `Listened: ${row.title}`);
        box.addEventListener("change", () => Marks.set(row.key, "l", box.checked));
        cell.append(box);
        break;
      }
      case "favorite": {
        const on = Boolean(state.marks[row.key]?.f);
        const star = el("button", `bct-star${on ? " bct-on" : ""}`, on ? "★" : "☆");
        star.type = "button";
        star.setAttribute("aria-pressed", String(on));
        star.setAttribute("aria-label", `Favorite: ${row.title}`);
        star.addEventListener("click", () => Marks.set(row.key, "f", !state.marks[row.key]?.f));
        cell.append(star);
        break;
      }
    }
  }

  function columns() {
    return COLUMNS.filter((c) => c.always || state.settings[SETTING(c.id)] !== false);
  }

  function updateRow(row) {
    if (!row.tr) return;
    for (const c of columns()) fillCell(row, c.id, row.cells[c.id]);
  }
  function updateColumn(id) {
    if (!columns().some((c) => c.id === id)) return;
    for (const row of state.rows) if (row.tr) fillCell(row, id, row.cells[id]);
  }

  // ---- Table ----------------------------------------------------------------------------------------

  let ui = null;

  function buildTable() {
    const table = el("table", "bct-dt-table");
    const thead = el("thead");
    const head = el("tr");
    for (const c of columns()) {
      const th = el("th", `bct-col-${c.id}`);
      th.scope = "col";
      if (c.sort) {
        const button = el("button", "bct-sort", c.label);
        button.type = "button";
        button.addEventListener("click", () => sortBy(c.id));
        th.append(button);
        th.dataset.col = c.id;
      } else {
        th.append(el("span", "bct-visually-hidden", c.id === "cover" ? "Cover" : c.label));
      }
      head.append(th);
    }
    thead.append(head);
    const tbody = el("tbody");
    for (const row of state.rows) {
      row.tr = el("tr");
      row.cells = {};
      for (const c of columns()) {
        const td = el("td", `bct-col-${c.id}`);
        row.cells[c.id] = td;
        row.tr.append(td);
      }
      updateRow(row);
    }
    table.append(thead, tbody);
    ui.tableWrap.replaceChildren(table);
    ui.tbody = tbody;
    ui.thead = head;
    applyView();
  }

  function sortBy(id) {
    const column = COLUMNS.find((c) => c.id === id);
    state.sort = state.sort.col === id ? { col: id, dir: -state.sort.dir } : { col: id, dir: column.dir };
    browser.storage.local.set({ [STATE_KEY]: { sort: state.sort } });
    applyView();
  }

  function matches(row) {
    const f = state.filters;
    if (f.text) {
      const text = `${row.title} ${row.artist} ${row.entry?.artist ?? ""}`.toLowerCase();
      if (!text.includes(f.text.toLowerCase())) return false;
    }
    if (f.type) {
      const single = isSingle(row);
      if (single == null || (f.type === "single") !== single) return false;
    }
    if (f.owned && state.library && (f.owned === "owned") !== state.library.owned.has(row.key)) return false;
    if (f.listened && (f.listened === "listened") !== Boolean(state.marks[row.key]?.l)) return false;
    if (f.favorites && !state.marks[row.key]?.f) return false;
    if (f.wishlisted && !state.library?.wishlist.has(row.key)) return false;
    if (f.cheap) {
      const p = row.entry?.price;
      if (!p || !(p.free || (!p.set && !p.min && p.purchasable))) return false;
    }
    if (f.physical && !row.entry?.physical?.some((i) => i.left !== 0)) return false;
    return true;
  }

  // Sorts and filters the rows in place; equal values keep the artist's order, unknown ones last.
  function applyView() {
    if (!ui?.tbody) return;
    let rows = [...state.rows];
    const column = COLUMNS.find((c) => c.id === state.sort.col && c.sort);
    if (column) {
      const dir = state.sort.dir;
      rows.sort((a, b) => {
        const x = column.sort(a), y = column.sort(b);
        if (x == null || y == null) return x == null && y == null ? a.order - b.order : x == null ? 1 : -1;
        if (x < y) return -dir;
        if (x > y) return dir;
        return a.order - b.order;
      });
    }
    let shown = 0;
    for (const row of rows) {
      const visible = matches(row);
      row.tr.hidden = !visible;
      if (visible) shown++;
      ui.tbody.append(row.tr);
    }
    ui.count.textContent = `${shown} of ${state.rows.length}`;
    for (const th of ui.thead.children) {
      if (!th.dataset.col) continue;
      const active = th.dataset.col === state.sort.col;
      th.setAttribute("aria-sort", active ? (state.sort.dir > 0 ? "ascending" : "descending") : "none");
    }
    ui.scanInfo.textContent = scanSummary();
  }

  // ---- Scanning ---------------------------------------------------------------------------------------

  function needsScan(row) {
    const e = row.entry;
    return !e || e.v !== 2 || Date.now() - e.fetched > PRICE_MAX_AGE || e.physical === null;
  }
  function scanSummary() {
    if (state.scanning) return "";
    const missing = state.rows.filter(needsScan).length;
    return missing ? `${missing} not scanned yet` : "All scanned";
  }

  async function scan(force) {
    if (state.scanning) return;
    const order = [...ui.tbody.children].map((tr) => state.rows.find((r) => r.tr === tr)).filter(Boolean);
    const todo = force ? order : order.filter(needsScan);
    if (!todo.length) return showMessage("Every release is already scanned.");
    const run = { stop: false };
    state.scanning = run;
    ui.root.classList.add("bct-scanning");
    ui.progress.max = todo.length;
    const failed = [];
    for (const [i, row] of todo.entries()) {
      if (run.stop) break;
      ui.progress.value = i;
      ui.progressText.textContent = `${i + 1} of ${todo.length} · ${row.title}`;
      let network = false;
      try {
        const answer = await send({ type: "release:get", key: row.key, bandId: row.bandId, url: row.url, physical: true, force });
        row.entry = answer.entry;
        network = answer.network;
        updateRow(row);
      } catch (err) {
        failed.push(`${row.title} (${err.message})`);
      }
      if (network && i < todo.length - 1 && !run.stop) await sleep(state.settings.delay);
    }
    ui.progress.value = ui.progress.max;
    state.scanning = null;
    ui.root.classList.remove("bct-scanning");
    ui.progressText.textContent = run.stop ? "Stopped." : "Done.";
    applyView();
    if (failed.length) showMessage(`Couldn't read ${failed.length}: ${failed.join("; ")}`);
  }

  // ---- Wishlist heart ------------------------------------------------------------------------------

  // Adds or removes on Bandcamp, as its own wishlist button does (tested 2026-12-07): the request
  // must come from the page; adding uses this page's crumb; removing needs the release page's.
  async function wishlistRequest(row, on) {
    const endpoint = on ? "collect_item_cb" : "uncollect_item_cb";
    const releaseCrumbs = async () => {
      const response = await Platform.pageFetch(row.url, { credentials: "include" });
      return pageCrumbs(new DOMParser().parseFromString(await response.text(), "text/html"));
    };
    let crumbs = on ? pageCrumbs() : await releaseCrumbs();
    const body = new URLSearchParams({
      fan_id: state.fanId, item_id: row.key.slice(1), item_type: row.key[0] === "a" ? "album" : "track", band_id: row.bandId,
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      if (crumbs[endpoint]) body.set("crumb", crumbs[endpoint]);
      const response = await Platform.pageFetch(`${location.origin}/${endpoint}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
        body: body.toString(),
      });
      const answer = await response.json().catch(() => ({}));
      if (answer.ok === true) return;
      if (answer.error === "invalid_crumb" && answer.crumb) {
        crumbs = { ...crumbs, [endpoint]: answer.crumb };
        continue;
      }
      if (attempt === 0 && /crumb/i.test(JSON.stringify(answer))) {
        crumbs = await releaseCrumbs();
        continue;
      }
      throw new Error(answer.error_message || "Bandcamp didn't accept it");
    }
    throw new Error("Bandcamp didn't accept it");
  }

  async function toggleWishlist(row) {
    const list = state.library.wishlist;
    const on = !list.has(row.key);
    const apply = (value) => {
      if (value) list.add(row.key); else list.delete(row.key);
      updateRow(row);
    };
    apply(on);
    try {
      await wishlistRequest(row, on);
      await send({ type: "library:wishlisted", key: row.key, on });
    } catch (err) {
      apply(!on);
      showMessage(`Couldn't ${on ? "add" : "remove"} “${row.title}” ${on ? "to" : "from"} your wishlist: ${err.message}`);
    }
  }

  // ---- Toolbar -----------------------------------------------------------------------------------------

  function showMessage(text) {
    ui.message.textContent = text;
    ui.message.hidden = !text;
  }

  function select(name, label, options) {
    const wrap = el("label", "bct-dt-select");
    wrap.append(`${label} `);
    const s = el("select");
    s.name = name;
    for (const [value, text] of options) {
      const o = el("option", null, text);
      o.value = value;
      s.append(o);
    }
    s.addEventListener("change", () => { state.filters[name] = s.value; applyView(); });
    wrap.append(s);
    return wrap;
  }
  function check(name, label) {
    const wrap = el("label", "bct-dt-check");
    const box = el("input");
    box.type = "checkbox";
    box.addEventListener("change", () => { state.filters[name] = box.checked; applyView(); });
    wrap.append(box, ` ${label}`);
    return wrap;
  }
  function button(label, onClick, className = "") {
    const b = el("button", className, label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function buildUi(grid) {
    const box = el("div", "bct-dt");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Discography table");

    const switcher = el("div", "bct-dt-switch");
    switcher.setAttribute("role", "group");
    switcher.setAttribute("aria-label", "Layout");
    const toBandcamp = button("Bandcamp layout", () => setView("bandcamp"));
    const toTable = button("Table", () => setView("table"));
    switcher.append(toBandcamp, toTable);

    const scanBar = el("div", "bct-dt-scan");
    const progress = el("progress");
    progress.value = 0;
    const progressText = el("span", "bct-dt-progress-text");
    progressText.setAttribute("aria-live", "polite");
    scanBar.append(
      button("Scan releases", () => scan(false), "bct-primary bct-idle-only"),
      button("Rescan all", () => scan(true), "bct-idle-only"),
      button("Stop", () => { if (state.scanning) state.scanning.stop = true; }, "bct-scanning-only"),
      progress, progressText,
    );
    const scanInfo = el("span", "bct-muted bct-dt-scaninfo");
    scanBar.append(scanInfo);
    const top = el("div", "bct-dt-top");
    top.append(switcher, scanBar);

    const filters = el("div", "bct-dt-filters");
    const text = el("input", "bct-dt-text");
    text.type = "search";
    text.placeholder = "Filter titles…";
    text.setAttribute("aria-label", "Filter titles");
    text.addEventListener("input", () => { state.filters.text = text.value.trim(); applyView(); });
    const count = el("span", "bct-dt-count");
    count.setAttribute("aria-live", "polite");
    filters.append(
      text,
      select("type", "Type", [["", "All"], ["single", "Singles"], ["album", "Albums"]]),
      select("owned", "Owned", [["", "All"], ["owned", "Owned"], ["not", "Not owned"]]),
      select("listened", "Listened", [["", "All"], ["listened", "Listened"], ["not", "Not listened"]]),
      check("favorites", "Favorites"),
      check("wishlisted", "Wishlisted"),
      check("cheap", "Free or name your price"),
      check("physical", "Physical available"),
      count,
    );
    const message = el("p", "bct-dt-message");
    message.setAttribute("role", "status");
    message.hidden = true;
    const library = el("p", "bct-muted bct-dt-library");
    const tableWrap = el("div", "bct-dt-wrap");

    box.append(top, filters, message, library, tableWrap);
    // A table left by an earlier version of the extension (after an update): replace it.
    for (const old of document.querySelectorAll(".bct-dt")) old.remove();
    grid.before(box);
    ui = { root: box, toBandcamp, toTable, progress, progressText, scanInfo, count, message, library, tableWrap, tbody: null, thead: null };
  }

  function setView(view) {
    Toolkit.update("discographyTable", { view });
  }

  function showLibraryState() {
    ui.library.textContent =
      state.libraryState === "refreshing" ? `Checking your collection and wishlist…${state.libraryProgress ? ` ${state.libraryProgress.toLocaleString()} items so far` : ""}` :
      state.libraryState === "logged-out" ? "Log in to Bandcamp to see what you own and your wishlist." :
      state.libraryState === "failed" ? `Couldn't check your collection and wishlist (${state.libraryError}). Reload the page to try again.` : "";
    ui.library.hidden = !ui.library.textContent;
  }

  // ---- Data that changes elsewhere --------------------------------------------------------------------

  function useLibrary(library) {
    if (!library || library.fanId !== state.fanId) return;
    state.library = { owned: new Set(library.owned), wishlist: new Set(library.wishlist) };
    state.libraryState = "";
    showLibraryState();
    updateColumn("owned");
    updateColumn("wishlist");
    applyView();
  }

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !ui) return;
    if (changes.library) useLibrary(changes.library.newValue);
    let changed = false;
    for (const [name, change] of Object.entries(changes)) {
      if (!name.startsWith("release:")) continue;
      const row = state.rows.find((r) => `release:${r.key}` === name);
      if (row && change.newValue) {
        row.entry = change.newValue;
        updateRow(row);
        changed = true;
      }
    }
    if (changed && !state.scanning) applyView();
  });
  Marks.watch((marks) => {
    state.marks = marks;
    if (!ui) return;
    updateColumn("listened");
    updateColumn("favorite");
    applyView();
  });

  // ---- Start -------------------------------------------------------------------------------------------

  async function start(grid) {
    state.rows = readReleases(grid).filter((r) => r.key);
    if (!state.rows.length) return;
    const blob = pageData();
    state.fanId = blob.identities?.fan?.id ?? null;
    try { state.bandName = JSON.parse(document.querySelector("[data-band]")?.dataset.band || "{}").name ?? ""; } catch { state.bandName = ""; }
    buildUi(grid);

    const keys = state.rows.map((r) => `release:${r.key}`);
    const stored = await browser.storage.local.get([...keys, "library", STATE_KEY]);
    for (const row of state.rows) row.entry = stored[`release:${row.key}`] ?? null;
    if (stored[STATE_KEY]?.sort) state.sort = stored[STATE_KEY].sort;
    state.marks = await Marks.load();
    if (stored.library?.fanId === state.fanId && state.fanId) {
      state.library = { owned: new Set(stored.library.owned), wishlist: new Set(stored.library.wishlist) };
    }
    render();
    const answer = await send({ type: "library:state", fanId: state.fanId }).catch(() => ({ state: "" }));
    if (answer.state === "logged-out") state.libraryState = "logged-out";
    else if (answer.state === "busy" && !state.library) state.libraryState = "refreshing"; // another tab; its result arrives by storage
    showLibraryState();
    if (answer.state === "stale") refreshLibrary();
  }

  // Your collection (visible and hidden) and wishlist, one batch of 500 per request, 1 s apart.
  async function refreshLibrary() {
    if (!state.library) state.libraryState = "refreshing";
    const lists = { owned: [], wishlist: [] };
    let hiddenIncluded = true;
    let loaded = 0;
    try {
      for (const [kind, list] of [["collection_items", "owned"], ["hidden_items", "owned"], ["wishlist_items", "wishlist"]]) {
        let token = null;
        for (;;) {
          let page;
          try {
            page = await send({ type: "library:page", kind, fanId: state.fanId, token });
          } catch (err) {
            if (kind !== "hidden_items") throw err;
            hiddenIncluded = false; // needs the owner's login
            break;
          }
          lists[list].push(...page.keys);
          loaded += page.keys.length;
          if (!state.library) {
            state.libraryProgress = loaded;
            showLibraryState();
          }
          send({ type: "library:progress", fanId: state.fanId }).catch(() => {});
          if (!page.more) break;
          token = page.token;
          await sleep(1000);
        }
      }
      await send({ type: "library:save", fanId: state.fanId, hiddenIncluded, ...lists });
    } catch (err) {
      state.libraryState = state.library ? "" : "failed";
      state.libraryError = err.message;
      showLibraryState();
    }
  }

  function render() {
    if (!ui) return;
    const table = state.settings.view === "table";
    root.setAttribute("data-bct-dtable", table ? "table" : "bandcamp");
    ui.toTable.setAttribute("aria-pressed", String(table));
    ui.toBandcamp.setAttribute("aria-pressed", String(!table));
    if (table) buildTable();
  }

  let started = false;
  function startWhenReady() {
    if (started) return render();
    const grid = document.querySelector("ol#music-grid");
    if (!grid) return;
    started = true;
    start(grid);
  }

  Toolkit.follow("discographyTable", (settings) => {
    state.settings = settings;
    if (!settings.enabled) {
      root.removeAttribute("data-bct-dtable");
      return;
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startWhenReady, { once: true });
    else startWhenReady();
  });
})();
