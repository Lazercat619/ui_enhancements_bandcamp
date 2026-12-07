// Collection toolkit view (docs/plan-collection-cache.md). On your own collection page,
// logged in, the collection (visible and hidden items) is cached in storage.local and drawn by
// the toolkit in place of Bandcamp's grid: all of it at once, searchable and sortable, with
// Albums/Tracks checkboxes and a hidden-items filter. Turned on in the hub.
//
// Custom order (order.js): the "Custom order" sort, and an Arrange mode to change it by dragging
// or with Move to top / bottom / position, for one item or several selected; export and import
// as a file. Saved as storage.local "order:<fanId>" = { keys, updated }.
//
// Cache: storage.local "collection:<fanId>" = { fanId, fetched, pageCounts, items }.
// Items, newest purchase first: { k: "a123", type: "a"|"t", t: title, a: artist, u: url,
// art: art id, b: bought (ms), h: true if hidden, s: sale item key }.
// Fetched with the page's own login, in batches of 500, paging from each item's token
// (Bandcamp's last_token overlaps on collection_items; see the plan's API notes).
(() => {
  const root = document.documentElement;
  const STATE_KEY = "collectionViewState"; // remembered sort and filters
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function pageData() {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    } catch {
      return {};
    }
  }

  // ---- Fetching ------------------------------------------------------------------------------

  function toItem(raw) {
    return {
      k: `${raw.tralbum_type}${raw.tralbum_id}`,
      type: raw.tralbum_type === "t" ? "t" : "a",
      t: raw.item_title ?? raw.album_title ?? "",
      a: raw.band_name ?? "",
      u: raw.item_url ?? "",
      art: raw.item_art_id ?? null,
      b: raw.purchased ? Date.parse(raw.purchased) : null,
      h: Boolean(raw.hidden),
      s: raw.sale_item_type && raw.sale_item_id ? `${raw.sale_item_type}${raw.sale_item_id}` : null,
    };
  }

  async function fetchAll(kind, fanId, onBatch) {
    let token = `${Math.floor(Date.now() / 1000)}::a::`;
    const items = [];
    for (;;) {
      const response = await Platform.pageFetch(`https://bandcamp.com/api/fancollection/1/${kind}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fan_id: fanId, older_than_token: token, count: 500 }),
      });
      const data = await response.json();
      if (data.error) throw new Error(data.error_message || `${kind} refused`);
      const batch = data.items ?? [];
      items.push(...batch.map(toItem));
      onBatch(batch.length);
      const next = batch.at(-1)?.token;
      if (!data.more_available || !batch.length || !next) return items;
      token = next;
      await sleep(1000);
    }
  }

  // ---- State ------------------------------------------------------------------------------------

  const state = {
    settings: null,
    layout: null, // collectionLayout settings: grid or list and sizes
    fanId: null,
    pageCounts: null,
    cache: null,
    fetching: false,
    filters: { text: "", sort: "custom", albums: true, tracks: true, hidden: "all" },
    savedOrder: null, // keys as saved, or null: never arranged
    order: [], // the order shown: CollectionOrder.merge(savedOrder, cache)
    arranging: false,
    selected: new Set(),
  };
  let ui = null;

  // ---- Drawing ------------------------------------------------------------------------------------

  function artUrl(id, large) {
    return id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_${large ? 2 : 9}.jpg` : "";
  }

  function itemElement(item, large) {
    const li = el("li", `bct-cv-item${item.h ? " bct-cv-hidden" : ""}`);
    const link = el("a");
    link.href = item.u;
    const cover = el("div", "bct-cv-cover");
    if (item.art) {
      const img = el("img");
      img.src = artUrl(item.art, large);
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      cover.append(img);
    }
    const text = el("div", "bct-cv-text");
    text.append(el("div", "bct-cv-title", item.t), el("div", "bct-cv-artist", item.a));
    if (item.h) text.append(el("span", "bct-cv-mark", "hidden"));
    if (item.type === "t") text.append(el("span", "bct-cv-mark", "track"));
    link.append(cover, text);
    li.append(link);
    li.dataset.key = item.k;
    // Arrange mode: a checkbox to select, and move buttons. Hidden by CSS otherwise.
    const tools = el("div", "bct-cv-tools");
    const pick = el("input", "bct-cv-pick");
    pick.type = "checkbox";
    pick.setAttribute("aria-label", `Select ${item.t}`);
    tools.append(pick);
    for (const [action, label, hint] of [["top", "⤒", "Move to top"], ["position", "#", "Move to position…"], ["bottom", "⤓", "Move to bottom"]]) {
      const button = el("button", "bct-cv-move", label);
      button.type = "button";
      button.dataset.action = action;
      button.title = hint;
      button.setAttribute("aria-label", `${hint}: ${item.t}`);
      tools.append(button);
    }
    li.append(tools);
    return li;
  }

  // Text sorts compare keys made once per item. Intl.Collator and localeCompare are very slow
  // when called from a content script in Firefox: sorting 4,639 items by title took 45 s
  // (5 ms in the page itself), measured 2026-12-07.
  const sortKey = (text) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  const position = new Map(); // key → index in state.order
  const SORTS = {
    custom: (a, b) => (position.get(a.item.k) ?? 1e9) - (position.get(b.item.k) ?? 1e9),
    bought: (a, b) => (b.item.b ?? 0) - (a.item.b ?? 0) || a.order - b.order,
    boughtOld: (a, b) => (a.item.b ?? 0) - (b.item.b ?? 0) || a.order - b.order,
    artist: (a, b) => cmp(a.artistKey, b.artistKey) || cmp(a.titleKey, b.titleKey) || a.order - b.order,
    title: (a, b) => cmp(a.titleKey, b.titleKey) || a.order - b.order,
  };

  let entries = []; // { item, li, order, text }

  function drawAll() {
    const large = state.layout.view !== "list" && state.layout.gridSize > 180;
    entries = state.cache.items.map((item, order) => ({
      item, order, li: itemElement(item, large), text: `${item.t} ${item.a}`.toLowerCase(),
      titleKey: sortKey(item.t), artistKey: sortKey(item.a),
    }));
    state.order = CollectionOrder.merge(state.savedOrder, state.cache.items.map((i) => i.k));
    applyView();
  }

  // Sorting and filtering run over the whole collection, but only the first CHUNK matches are
  // drawn, and more as you scroll near the end. Moving all 4,639 items took the browser 6 to
  // 46 seconds after each sort (measured 2026-12-07); a few hundred take a moment.
  const CHUNK = 150;
  let matched = [];
  let drawn = 0;

  function drawMore() {
    if (drawn >= matched.length) return;
    const fragment = document.createDocumentFragment();
    for (const e of matched.slice(drawn, drawn + CHUNK)) fragment.append(e.li);
    drawn = Math.min(drawn + CHUNK, matched.length);
    ui.grid.append(fragment);
  }

  // keep: after a move, rearrange the items already drawn instead of starting again from the top,
  // so the page doesn't jump.
  function applyView({ keep = false } = {}) {
    if (!ui || !state.cache) return;
    const f = state.filters;
    position.clear();
    state.order.forEach((key, i) => position.set(key, i));
    const showHidden = state.settings.showHidden;
    const needle = f.text.toLowerCase();
    matched = [...entries].sort(SORTS[f.sort] ?? SORTS.bought).filter(({ item, text }) =>
      (item.type === "t" ? f.tracks : f.albums) &&
      (showHidden ? (f.hidden === "all" || (f.hidden === "hidden") === item.h) : !item.h) &&
      (!needle || text.includes(needle)));
    if (keep && drawn) {
      const list = matched.slice(0, Math.min(drawn, matched.length));
      drawn = list.length;
      const kids = ui.grid.children;
      list.forEach((e, i) => { if (kids[i] !== e.li) ui.grid.insertBefore(e.li, kids[i] ?? null); });
      while (kids.length > list.length) kids[kids.length - 1].remove();
    } else {
      drawn = 0;
      ui.grid.replaceChildren();
      drawMore();
    }
    for (const e of matched.slice(0, drawn)) e.li.querySelector(".bct-cv-pick").checked = state.selected.has(e.item.k);
    showSelection();
    const total = showHidden ? entries.length : entries.filter((e) => !e.item.h).length;
    ui.count.textContent = `${matched.length.toLocaleString()} of ${total.toLocaleString()}`;
    ui.empty.hidden = matched.length > 0;
    ui.hiddenFilter.hidden = !showHidden;
  }

  function ago(ms) {
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
  }

  function showStatus(text) {
    if (text != null) {
      ui.status.textContent = text;
      return;
    }
    if (!state.cache) return;
    const hidden = state.cache.items.filter((i) => i.h).length;
    ui.status.textContent = `${state.cache.items.length.toLocaleString()} items${hidden ? ` (${hidden.toLocaleString()} hidden)` : ""} · updated ${ago(state.cache.fetched)}`;
  }

  function layoutAttributes() {
    const view = state.layout.enabled ? state.layout.view : "grid";
    const size = view === "list" ? state.layout.listSize : state.layout.enabled ? state.layout.gridSize : 180;
    ui.root.dataset.view = view;
    ui.root.style.setProperty("--bct-cv-size", `${size}px`);
  }

  // ---- Controls --------------------------------------------------------------------------------

  function saveFilters() {
    const { sort, albums, tracks, hidden } = state.filters;
    browser.storage.local.set({ [STATE_KEY]: { sort, albums, tracks, hidden } });
  }

  function buildUi(container) {
    const box = el("section", "bct-cv");
    box.setAttribute("aria-label", "Collection, toolkit view");

    const bar = el("div", "bct-cv-bar");
    const title = el("strong", null, "Toolkit view");
    const status = el("span", "bct-cv-status");
    status.setAttribute("aria-live", "polite");
    const refresh = el("button", "bct-cv-button", "Refresh now");
    refresh.type = "button";
    refresh.addEventListener("click", () => refreshCache(true));
    const progress = el("progress", "bct-cv-progress");
    progress.hidden = true;
    const hubNote = el("span", "bct-cv-muted", "Switch views in the extension's hub (toolbar button).");
    bar.append(title, status, progress, refresh, hubNote);

    const controls = el("div", "bct-cv-controls");
    const search = el("input", "bct-cv-search");
    search.type = "search";
    search.placeholder = "Search your collection…";
    search.setAttribute("aria-label", "Search your collection");
    search.addEventListener("input", () => { state.filters.text = search.value.trim(); applyView(); });

    const sortLabel = el("label", null, "Sort ");
    const sort = el("select");
    sort.name = "sort";
    for (const [value, text] of [["custom", "Custom order"], ["bought", "Date bought, newest"], ["boughtOld", "Date bought, oldest"], ["artist", "Artist"], ["title", "Title"]]) {
      const o = el("option", null, text);
      o.value = value;
      sort.append(o);
    }
    sort.value = state.filters.sort;
    sort.addEventListener("change", () => {
      state.filters.sort = sort.value;
      if (sort.value !== "custom" && state.arranging) setArranging(false);
      saveFilters();
      applyView();
    });
    sortLabel.append(sort);

    const kinds = el("span", "bct-cv-kinds");
    const boxes = {};
    for (const [name, label] of [["albums", "Albums"], ["tracks", "Tracks"]]) {
      const wrap = el("label");
      const input = el("input");
      input.type = "checkbox";
      input.checked = state.filters[name];
      input.addEventListener("change", () => {
        // The view is never empty because of these: the last ticked one stays ticked.
        if (!input.checked && !boxes[name === "albums" ? "tracks" : "albums"].checked) {
          input.checked = true;
          return;
        }
        state.filters[name] = input.checked;
        saveFilters();
        applyView();
      });
      boxes[name] = input;
      wrap.append(input, ` ${label}`);
      kinds.append(wrap);
    }

    const hiddenFilter = el("label", null, "Show ");
    const hidden = el("select");
    hidden.name = "hidden";
    for (const [value, text] of [["all", "All items"], ["visible", "Visible only"], ["hidden", "Hidden only"]]) {
      const o = el("option", null, text);
      o.value = value;
      hidden.append(o);
    }
    hidden.value = state.filters.hidden;
    hidden.addEventListener("change", () => { state.filters.hidden = hidden.value; saveFilters(); applyView(); });
    hiddenFilter.append(hidden);

    const arrange = el("button", "bct-cv-button bct-cv-arrange", "Arrange");
    arrange.type = "button";
    arrange.setAttribute("aria-pressed", "false");
    arrange.addEventListener("click", () => setArranging(!state.arranging));

    const count = el("span", "bct-cv-count");
    count.setAttribute("aria-live", "polite");
    controls.append(search, sortLabel, kinds, hiddenFilter, arrange, count);

    // Shown while arranging: what's selected, moves for the selection, file export and import.
    const arrangeBar = el("div", "bct-cv-arrangebar");
    const help = el("span", "bct-cv-muted", "Drag items (the mouse wheel and Page Up/Down scroll meanwhile; Esc cancels), or use ⤒ # ⤓ on an item. Tick several to move them together.");
    const selection = el("span", "bct-cv-selection");
    const selectionMoves = el("span", "bct-cv-selmoves");
    for (const [action, text] of [["top", "Move to top"], ["position", "Move to position…"], ["bottom", "Move to bottom"], ["clear", "Clear selection"]]) {
      const button = el("button", "bct-cv-button", text);
      button.type = "button";
      button.addEventListener("click", () => action === "clear" ? clearSelection() : moveCommand(action, [...state.selected]));
      selectionMoves.append(button);
    }
    const files = el("span", "bct-cv-files");
    const exportButton = el("button", "bct-cv-button", "Export order");
    exportButton.type = "button";
    exportButton.addEventListener("click", exportOrder);
    const importButton = el("button", "bct-cv-button", "Import order…");
    importButton.type = "button";
    const importInput = el("input");
    importInput.type = "file";
    importInput.accept = ".json,application/json";
    importInput.hidden = true;
    importButton.addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", () => {
      const file = importInput.files?.[0];
      importInput.value = "";
      if (file) importOrder(file);
    });
    const reset = el("button", "bct-cv-button", "Reset to date bought");
    reset.type = "button";
    reset.addEventListener("click", resetOrder);
    files.append(exportButton, importButton, importInput, reset);
    arrangeBar.append(help, selection, selectionMoves, files);

    const message = el("p", "bct-cv-message");
    message.hidden = true;
    const empty = el("p", "bct-cv-muted bct-cv-empty", "Nothing matches.");
    empty.hidden = true;
    const grid = el("ol", "bct-cv-grid");

    // Reaching this marker below the grid draws the next items.
    const more = el("div", "bct-cv-more");
    new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) drawMore(); }, { rootMargin: "1500px 0px" }).observe(more);

    grid.addEventListener("click", onGridClick);
    grid.addEventListener("change", onGridChange);
    grid.addEventListener("pointerdown", onPointerDown);
    // No native drag of links and covers while arranging: the toolkit's own drag replaces it.
    grid.addEventListener("dragstart", (event) => { if (state.arranging) event.preventDefault(); });

    box.append(bar, controls, arrangeBar, message, empty, grid, more);
    container.prepend(box);
    ui = { root: box, status, progress, refresh, count, message, empty, grid, hiddenFilter, arrange, sort, selection, selectionMoves };
  }

  function showMessage(text) {
    ui.message.textContent = text;
    ui.message.hidden = !text;
  }

  // ---- Arranging --------------------------------------------------------------------------------

  const orderKey = () => `order:${state.fanId}`;

  function setArranging(on) {
    state.arranging = on;
    ui.root.classList.toggle("bct-cv-arranging", on);
    ui.arrange.setAttribute("aria-pressed", String(on));
    ui.arrange.textContent = on ? "Done arranging" : "Arrange";
    if (on && state.filters.sort !== "custom") {
      state.filters.sort = ui.sort.value = "custom";
      saveFilters();
      applyView();
    }
    if (!on) clearSelection();
  }

  function showSelection() {
    if (!ui) return;
    const n = state.selected.size;
    ui.selection.textContent = n ? `${n.toLocaleString()} selected` : "";
    ui.selectionMoves.hidden = !n;
  }

  function clearSelection() {
    state.selected.clear();
    for (const box of ui.grid.querySelectorAll(".bct-cv-pick:checked")) box.checked = false;
    showSelection();
  }

  async function saveOrder(keys, note) {
    state.order = keys;
    state.savedOrder = keys;
    applyView({ keep: true });
    await browser.storage.local.set({ [orderKey()]: { keys, updated: Date.now() } });
    if (note) showMessage(note);
  }

  // The keys to move when acting on `key`: the whole selection if it's part of it.
  const movingWith = (key) => (state.selected.has(key) ? [...state.selected] : [key]);

  function moveCommand(action, keys) {
    if (!keys.length) return;
    const O = CollectionOrder;
    const what = keys.length === 1 ? "1 item" : `${keys.length.toLocaleString()} items`;
    if (action === "top") return saveOrder(O.moveTo(state.order, keys, 0), `Moved ${what} to the top.`);
    if (action === "bottom") return saveOrder(O.moveTo(state.order, keys, Infinity), `Moved ${what} to the bottom.`);
    if (action === "position") {
      const answer = prompt(`Move ${what} to which position in your whole order? (1 to ${state.order.length.toLocaleString()})`);
      const n = Number.parseInt(answer ?? "", 10);
      if (!Number.isFinite(n) || n < 1) return;
      return saveOrder(O.moveTo(state.order, keys, n - 1), `Moved ${what} to position ${n.toLocaleString()}.`);
    }
  }

  function onGridClick(event) {
    const button = event.target.closest(".bct-cv-move");
    if (button) {
      event.preventDefault();
      moveCommand(button.dataset.action, movingWith(button.closest("li").dataset.key));
      return;
    }
    // While arranging, a click on an item selects it instead of opening it (not after a drag).
    if (state.arranging && event.target.closest("a")) {
      if (Date.now() - dragEndedAt < 300) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      const box = event.target.closest("li").querySelector(".bct-cv-pick");
      box.checked = !box.checked;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function onGridChange(event) {
    if (!event.target.matches(".bct-cv-pick")) return;
    const key = event.target.closest("li").dataset.key;
    if (event.target.checked) state.selected.add(key); else state.selected.delete(key);
    showSelection();
  }

  // Dragging, with pointer events rather than the browser's drag and drop: during a native drag
  // Firefox ignores the mouse wheel and the keyboard, while this way the wheel, Page Up/Down and
  // the arrow keys keep scrolling. Holding the item near the top or bottom edge scrolls too.
  // Drop on the left half of an item to go before it, the right half to go after. Esc cancels.
  // Mouse and pen only: on touch screens a swipe scrolls, and ⤒ # ⤓ move items.
  const DRAG_START = 6; // px the pointer moves before a press becomes a drag
  const EDGE = 110; // px from the window's edge where scrolling starts
  let press = null; // { li, x, y, id } between pointerdown and the start of a drag
  let drag = null; // { keys, ghost, x, y, target, side, frame }
  let dragEndedAt = 0;
  let dropMark = null;

  function clearDropMark() {
    dropMark?.classList.remove("bct-cv-drop-before", "bct-cv-drop-after");
    dropMark = null;
  }

  function onPointerDown(event) {
    if (!state.arranging || event.button !== 0 || event.pointerType === "touch") return;
    const li = event.target.closest("li.bct-cv-item");
    if (!li || event.target.closest(".bct-cv-tools")) return;
    event.preventDefault(); // no text selection
    press = { li, x: event.clientX, y: event.clientY, id: event.pointerId };
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", cancelDrag, true);
  }

  function onPointerMove(event) {
    if (press && event.pointerId !== press.id) return;
    if (!drag) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START) return;
      startDrag(press.li);
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.ghost.style.transform = `translate(${drag.x + 12}px, ${drag.y + 12}px)`;
    markTarget();
  }

  function startDrag(li) {
    const keys = movingWith(li.dataset.key);
    const ghost = el("div", "bct-cv-ghost");
    const img = li.querySelector(".bct-cv-cover img");
    if (img) ghost.append(img.cloneNode());
    if (keys.length > 1) ghost.append(el("span", "bct-cv-ghost-count", keys.length.toLocaleString()));
    document.body.append(ghost);
    drag = { keys, ghost, x: press.x, y: press.y, target: null, side: null, frame: 0 };
    for (const key of keys) ui.grid.querySelector(`li[data-key="${key}"]`)?.classList.add("bct-cv-dragging");
    root.classList.add("bct-cv-dragging-now");
    document.addEventListener("keydown", onDragKey, true);
    addEventListener("scroll", markTarget, { passive: true });
    drag.frame = requestAnimationFrame(edgeScroll);
  }

  // The item under the pointer, also after the page scrolls under a still pointer.
  function markTarget() {
    if (!drag) return;
    const li = document.elementFromPoint(drag.x, drag.y)?.closest("li.bct-cv-item");
    const target = li && ui.grid.contains(li) && !drag.keys.includes(li.dataset.key) ? li : null;
    if (dropMark !== target) clearDropMark();
    drag.target = target;
    if (!target) return;
    const box = target.getBoundingClientRect();
    drag.side = drag.x < box.left + box.width / 2 ? "before" : "after";
    dropMark = target;
    target.classList.toggle("bct-cv-drop-before", drag.side === "before");
    target.classList.toggle("bct-cv-drop-after", drag.side === "after");
  }

  function edgeScroll() {
    if (!drag) return;
    const top = EDGE - drag.y;
    const bottom = drag.y - (innerHeight - EDGE);
    const speed = top > 0 ? -top : bottom > 0 ? bottom : 0;
    if (speed) scrollBy(0, Math.round((Math.min(speed, EDGE) / EDGE) * 28));
    drag.frame = requestAnimationFrame(edgeScroll);
  }

  function onDragKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelDrag();
    }
  }

  function onPointerUp(event) {
    if (press && event.pointerId !== press.id) return;
    const done = drag;
    cancelDrag();
    if (!done) return; // a click, not a drag
    dragEndedAt = Date.now();
    if (!done.target) return;
    const O = CollectionOrder;
    const key = done.target.dataset.key;
    saveOrder(done.side === "before" ? O.moveBefore(state.order, done.keys, key) : O.moveAfter(state.order, done.keys, key), "");
  }

  function cancelDrag() {
    document.removeEventListener("pointermove", onPointerMove, true);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("pointercancel", cancelDrag, true);
    press = null;
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.ghost.remove();
    for (const li of ui.grid.querySelectorAll(".bct-cv-dragging")) li.classList.remove("bct-cv-dragging");
    root.classList.remove("bct-cv-dragging-now");
    document.removeEventListener("keydown", onDragKey, true);
    removeEventListener("scroll", markTarget);
    clearDropMark();
    dragEndedAt = Date.now();
    drag = null;
  }

  // ---- Export and import ----

  function exportOrder() {
    const text = CollectionOrder.exportFile({ fanId: state.fanId, keys: state.order });
    const link = el("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    link.download = `bandcamp-collection-order-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    showMessage(`Exported the order of ${state.order.length.toLocaleString()} items.`);
  }

  async function importOrder(file) {
    let parsed;
    try {
      parsed = CollectionOrder.parseFile(await file.text());
    } catch (err) {
      showMessage(`Couldn't import: ${err.message}.`);
      return;
    }
    if (parsed.fanId && parsed.fanId !== state.fanId && !confirm("This order was exported from a different Bandcamp account. Import it anyway?")) return;
    const known = new Set(state.cache.items.map((i) => i.k));
    const matching = parsed.keys.filter((key) => known.has(key)).length;
    const keys = CollectionOrder.merge(parsed.keys, state.cache.items.map((i) => i.k));
    const notes = [`Imported the order: ${matching.toLocaleString()} items placed`];
    if (parsed.keys.length > matching) notes.push(`${(parsed.keys.length - matching).toLocaleString()} not in your collection skipped`);
    if (keys.length > matching) notes.push(`${(keys.length - matching).toLocaleString()} not in the file put on top`);
    await saveOrder(keys, `${notes.join(", ")}.`);
  }

  async function resetOrder() {
    if (!confirm("Forget your custom order and go back to date bought, newest first?")) return;
    state.savedOrder = null;
    await browser.storage.local.remove(orderKey());
    state.order = CollectionOrder.merge(null, state.cache.items.map((i) => i.k));
    applyView();
    showMessage("Custom order reset to date bought.");
  }

  // ---- Cache ------------------------------------------------------------------------------------

  const cacheKey = () => `collection:${state.fanId}`;

  // Fetches everything again when the page's counts differ from those at the last fetch (a
  // purchase, an item hidden or removed), or when asked to. The old cache shows meanwhile.
  async function refreshCache(force) {
    if (state.fetching) return;
    const same = state.cache && JSON.stringify(state.cache.pageCounts) === JSON.stringify(state.pageCounts);
    if (!force && same) return;
    state.fetching = true;
    ui.refresh.disabled = true;
    ui.progress.hidden = false;
    const expected = (state.pageCounts.visible ?? 0) + (state.pageCounts.hidden ?? 0);
    ui.progress.max = expected || 1;
    let loaded = 0;
    const onBatch = (n) => {
      loaded += n;
      ui.progress.value = Math.min(loaded, ui.progress.max);
      showStatus(`Caching your collection… ${loaded.toLocaleString()} of about ${expected.toLocaleString()}`);
    };
    try {
      const visible = await fetchAll("collection_items", state.fanId, onBatch);
      const hidden = await fetchAll("hidden_items", state.fanId, onBatch).catch(() => []);
      const seen = new Set();
      const items = [...visible, ...hidden.map((i) => ({ ...i, h: true }))]
        .filter((i) => !seen.has(i.k) && seen.add(i.k))
        .sort((a, b) => (b.b ?? 0) - (a.b ?? 0));
      state.cache = { fanId: state.fanId, fetched: Date.now(), pageCounts: state.pageCounts, items };
      await browser.storage.local.set({ [cacheKey()]: state.cache });
      showMessage("");
      render();
    } catch (err) {
      showMessage(`Couldn't cache your collection: ${err.message}. ${state.cache ? "Showing the last cached copy." : "Bandcamp's grid is shown instead."}`);
    } finally {
      state.fetching = false;
      ui.refresh.disabled = false;
      ui.progress.hidden = true;
      showStatus();
    }
  }

  // ---- Start ------------------------------------------------------------------------------------

  let started = false;
  async function start() {
    const container = document.getElementById("collection-grid");
    const blob = pageData();
    // Only your own collection, logged in.
    if (!container || !blob.fan_data?.is_own_page || !blob.fan_data?.fan_id) return;
    started = true;
    state.fanId = blob.fan_data.fan_id;
    state.pageCounts = { visible: blob.collection_data?.item_count ?? null, hidden: blob.hidden_data?.item_count ?? null };
    const stored = await browser.storage.local.get([cacheKey(), STATE_KEY, orderKey()]);
    state.cache = stored[cacheKey()] ?? null;
    state.savedOrder = stored[orderKey()]?.keys ?? null;
    // The order changed in another tab (or by an import there): follow it.
    browser.storage.onChanged.addListener((changes, area) => {
      const change = changes[orderKey()];
      if (area !== "local" || !change || !state.cache) return;
      const keys = change.newValue?.keys ?? null;
      if (JSON.stringify(keys) === JSON.stringify(state.savedOrder)) return;
      state.savedOrder = keys;
      state.order = CollectionOrder.merge(keys, state.cache.items.map((i) => i.k));
      applyView({ keep: true });
    });
    Object.assign(state.filters, stored[STATE_KEY] ?? {});
    buildUi(container);
    render();
    if (state.cache) showStatus();
    else showStatus("Not cached yet.");
    refreshCache(false);
  }

  function render() {
    if (!ui) return;
    // data-bct-cview: the toolkit's bar shows; -ready: a cache exists, so it replaces Bandcamp's grid.
    root.toggleAttribute("data-bct-cview", Boolean(state.settings.enabled));
    root.toggleAttribute("data-bct-cview-ready", Boolean(state.settings.enabled && state.cache));
    layoutAttributes();
    if (state.cache) drawAll();
  }

  Toolkit.load().then((all) => { state.layout = all.collectionLayout; });
  Toolkit.watch((all) => {
    state.layout = all.collectionLayout;
    if (ui) render();
  });
  Toolkit.follow("collectionView", (settings) => {
    state.settings = settings;
    if (!settings.enabled) {
      root.removeAttribute("data-bct-cview");
      root.removeAttribute("data-bct-cview-ready");
      return;
    }
    const go = async () => {
      if (!state.layout) state.layout = (await Toolkit.load()).collectionLayout;
      if (started) render();
      else start();
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  });
})();
