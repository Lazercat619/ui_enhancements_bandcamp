// Collection toolkit view (docs/plan-collection-cache.md). On your own collection page,
// logged in, the collection (visible and hidden items) is cached in storage.local and drawn by
// the toolkit in place of Bandcamp's grid: all of it at once, searchable and sortable, with
// Albums/Tracks checkboxes and a hidden-items filter. Turned on in the hub.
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
    filters: { text: "", sort: "bought", albums: true, tracks: true, hidden: "all" },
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
    return li;
  }

  // Text sorts compare keys made once per item. Intl.Collator and localeCompare are very slow
  // when called from a content script in Firefox: sorting 4,639 items by title took 45 s
  // (5 ms in the page itself), measured 2026-12-07.
  const sortKey = (text) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  const SORTS = {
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

  function applyView() {
    if (!ui || !state.cache) return;
    const f = state.filters;
    const showHidden = state.settings.showHidden;
    const needle = f.text.toLowerCase();
    matched = [...entries].sort(SORTS[f.sort] ?? SORTS.bought).filter(({ item, text }) =>
      (item.type === "t" ? f.tracks : f.albums) &&
      (showHidden ? (f.hidden === "all" || (f.hidden === "hidden") === item.h) : !item.h) &&
      (!needle || text.includes(needle)));
    drawn = 0;
    ui.grid.replaceChildren();
    drawMore();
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
    for (const [value, text] of [["bought", "Date bought, newest"], ["boughtOld", "Date bought, oldest"], ["artist", "Artist"], ["title", "Title"]]) {
      const o = el("option", null, text);
      o.value = value;
      sort.append(o);
    }
    sort.value = state.filters.sort;
    sort.addEventListener("change", () => { state.filters.sort = sort.value; saveFilters(); applyView(); });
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

    const count = el("span", "bct-cv-count");
    count.setAttribute("aria-live", "polite");
    controls.append(search, sortLabel, kinds, hiddenFilter, count);

    const message = el("p", "bct-cv-message");
    message.hidden = true;
    const empty = el("p", "bct-cv-muted bct-cv-empty", "Nothing matches.");
    empty.hidden = true;
    const grid = el("ol", "bct-cv-grid");

    // Reaching this marker below the grid draws the next items.
    const more = el("div", "bct-cv-more");
    new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) drawMore(); }, { rootMargin: "1500px 0px" }).observe(more);

    box.append(bar, controls, message, empty, grid, more);
    container.prepend(box);
    ui = { root: box, status, progress, refresh, count, message, empty, grid, hiddenFilter };
  }

  function showMessage(text) {
    ui.message.textContent = text;
    ui.message.hidden = !text;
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
    const stored = await browser.storage.local.get([cacheKey(), STATE_KEY]);
    state.cache = stored[cacheKey()] ?? null;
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
