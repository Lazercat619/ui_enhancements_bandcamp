// Discover filters (docs/plan-discover.md): on bandcamp.com/discover, a bar above the results
// to hide releases you've listened to, by artists and labels you dislike (shared/disliked.js),
// single tracks (and albums of one track), and all but name your price; and a Listened box in
// the top-left corner of each cover (asked for 2026-12-09), as on the feed. Filtering only hides
// results (data-bct-dc-hidden), so turning a filter off shows them again at once. Each result's
// data comes from Bandcamp's own requests (discover-filters-main.js), with no extra request;
// the rules are DiscoverRules.hiddenBy. Bandcamp's own choices (genre, sort…) aren't touched.
// Choices are the discoverFilters settings, also in the hub.
// The page (checked 2026-12-09): a Vue app; each result is
// li.results-grid-item[data-test="results-grid-item-<itemId>"] in one list, "View more results"
// (.load-more-button) adds 24 more to it.
(() => {
  if (!/^\/discover(\/|$)/.test(location.pathname)) return;
  const root = document.documentElement;
  const ITEM = "li.results-grid-item";
  const FILTERS = ["hideListened", "hideDisliked", "hideTracks", "nyp"];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Results by item id, from the page's requests.
  const items = new Map();
  let latestBatch = [];
  let loadingFilteredBatch = false;
  document.addEventListener("bct-discover-results", (event) => {
    try {
      const batch = JSON.parse(event.detail);
      latestBatch = batch.map((item) => String(item.id));
      loadingFilteredBatch = false;
      for (const item of batch) items.set(item.id, item);
    } catch {
      return;
    }
    if (settings?.enabled) applySoon();
  });
  const idOf = (li) => /results-grid-item-(\d+)/.exec(li.dataset.test ?? "")?.[1] ?? "";

  let settings = null;
  let ui = null;
  let disliked = {};

  // Listened, as on the feed (feed-filters.js): your own mark when you set one, otherwise
  // listened for releases you own and have played in the extension's player.
  const listened = { marks: {}, plays: {}, owned: new Set(), loaded: false };
  function isListened(key) {
    const mark = listened.marks[key]?.l;
    return mark === undefined ? Boolean(listened.owned.has(key) && listened.plays[key]?.n) : mark;
  }
  function fanId() {
    try {
      return JSON.parse(document.getElementById("DiscoverApp")?.dataset.blob || "{}").pageContext?.identity?.fanId ?? null;
    } catch {
      return null;
    }
  }
  let started = false;
  async function loadData() {
    if (started) return;
    started = true;
    const me = fanId();
    const { plays, library } = await browser.storage.local.get(["plays", "library"]);
    listened.plays = plays ?? {};
    if (me && library?.fanId === me) listened.owned = new Set(library.owned ?? []);
    listened.marks = await Marks.load();
    listened.loaded = true;
    disliked = await Disliked.load();
    Marks.watch((marks) => {
      listened.marks = marks;
      applySoon();
    });
    Disliked.watch((list) => {
      disliked = list;
      applySoon();
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.plays) listened.plays = changes.plays.newValue ?? {};
      const lib = changes.library?.newValue;
      if (me && lib?.fanId === me) listened.owned = new Set(lib.owned ?? []);
      if (changes.plays || lib) applySoon();
    });
    applySoon();
  }

  // ---- Filtering ----

  function apply() {
    if (!settings?.enabled) return;
    placeBar();
    const ctx = { isListened: (key) => listened.loaded && isListened(key), disliked };
    let total = 0;
    let hidden = 0;
    let unknown = 0;
    for (const li of document.querySelectorAll(ITEM)) {
      total++;
      const item = items.get(idOf(li));
      if (!item) unknown++;
      const hide = Boolean(DiscoverRules.hiddenBy(item, settings, ctx));
      li.toggleAttribute("data-bct-dc-hidden", hide);
      addBox(li, item);
      addPrice(li, item);
      if (hide) hidden++;
    }
    if (ui) showCount(total, hidden, unknown);
  }

  // Price comes from Discover's own result data (amount is in cents).
  function addPrice(li, item) {
    let label = li.querySelector(".bct-dc-price");
    if (!item || item.type !== "a" || item.amount == null) {
      label?.remove();
      return;
    }
    const artist = [...li.querySelectorAll("a, span, div, p")]
      .filter((node) => /^by\s+/i.test(node.textContent.trim()))
      .sort((a, b) => a.textContent.trim().length - b.textContent.trim().length)[0];
    const title = li.querySelector(".title");
    if (!artist && !title) return;
    if (!label) {
      label = el("div", "bct-dc-price");
    }
    // Only a real change: the page is watched (observer → applySoon), and moving the label or
    // setting its text, even to the same place or text, is a change, so apply() would run again
    // every frame.
    const anchor = artist || title;
    if (anchor.nextElementSibling !== label) anchor.after(label);
    const text = ReleaseFormat.priceLabel({ min: item.amount / 100, set: item.set, currency: item.currency, free: false, purchasable: true, digital: true }, { short: true });
    if (label.textContent !== text) label.textContent = text;
  }
  let pending = false;
  function applySoon() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      apply();
    });
  }

  // ---- The Listened box on each cover ----
  // The same mark as the filter's, the feed's and the discography table's (shared/marks.js).
  // Unticking one that's ticked for you (owned and played) is remembered (l: false), as there.
  // Vue may reuse a result's <li> for another release (a new genre): the box follows its key.
  function addBox(li, item) {
    const art = li.querySelector(".image-container");
    let box = art?.querySelector(".bct-dc-listened");
    if (!art || !item || !/^[at]$/.test(item.type)) {
      box?.remove();
      return;
    }
    const key = `${item.type}${item.id}`;
    if (!box) {
      box = el("input", "bct-dc-listened");
      box.type = "checkbox";
      // Its own click only: not the card's link (which covers the card) or the play button.
      for (const type of ["mousedown", "pointerdown", "pointerup", "mouseup", "click"]) box.addEventListener(type, (event) => event.stopPropagation());
      box.addEventListener("change", () => {
        const k = box.dataset.key;
        const owned = Boolean(listened.owned.has(k) && listened.plays[k]?.n);
        Marks.set(k, "l", box.checked, { keepFalse: owned }).catch(() => paintBox(box));
      });
      art.append(box);
    }
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      const title = li.querySelector(".title")?.textContent.trim() ?? "";
      box.setAttribute("aria-label", `Listened: ${title}`);
    }
    paintBox(box);
  }
  function paintBox(box) {
    const key = box.dataset.key;
    box.checked = listened.loaded && isListened(key);
    box.title = !box.checked ? "Mark as listened"
      : listened.marks[key]?.l === undefined ? "Listened: you own this and have played it in the extension's player (click to untick)"
      : "Listened (click to untick)";
  }

  // ---- The bar ----

  function save(changes) {
    Object.assign(settings, changes);
    refreshBar();
    Toolkit.update("discoverFilters", changes);
  }

  function checkbox(name, label, title) {
    const wrap = el("label");
    const input = el("input");
    input.type = "checkbox";
    input.addEventListener("change", () => save({ [name]: input.checked }));
    wrap.append(input, ` ${label}`);
    if (title) wrap.title = title;
    return { wrap, input };
  }

  function buildBar() {
    const bar = el("section", "bct-dc");
    bar.setAttribute("aria-label", "Discover filters");
    const row = el("div", "bct-dc-row");
    const boxes = {
      hideListened: checkbox("hideListened", "Hide listened",
        "Hides releases from albums you marked as listened to."),
      hideDisliked: checkbox("hideDisliked", "Hide disliked",
        "Hides releases from artists or labels you marked as disliked."),
      hideTracks: checkbox("hideTracks", "Hide singles", "Hides singles and albums with only one track."),
      nyp: checkbox("nyp", "NYP only", "Releases with $0 minimum price."),
    };
    const count = el("span", "bct-dc-count");
    count.setAttribute("aria-live", "polite");
    const all = el("button", "bct-dc-button", "Show all");
    all.type = "button";
    all.addEventListener("click", () => save(Object.fromEntries(FILTERS.map((f) => [f, false]))));
    row.append(...FILTERS.map((f) => boxes[f].wrap), count, all);
    bar.append(row);
    ui = { bar, boxes, count, all };
    refreshBar();
  }

  // Just above the results list. Vue may draw the list again (a new genre, a new sort): the bar
  // follows it there.
  function placeBar() {
    const list = document.querySelector(ITEM)?.parentElement;
    if (!ui || !list || ui.bar.nextElementSibling === list) return;
    list.before(ui.bar);
  }

  function refreshBar() {
    if (!ui) return;
    for (const f of FILTERS) ui.boxes[f].input.checked = Boolean(settings[f]);
    apply();
  }

  function showCount(total, hidden, unknown) {
    const parts = [hidden
      ? `showing ${(total - hidden).toLocaleString()} of ${total.toLocaleString()}, ${hidden.toLocaleString()} hidden by filters`
      : `${total.toLocaleString()} results`];
    // Results drawn before the filters started (the feature turned on in an open tab) have no
    // data: they show until the page is reloaded.
    if (unknown && FILTERS.some((f) => settings[f])) parts.push(`${unknown.toLocaleString()} not filtered (reload the page to filter them)`);
    ui.count.textContent = parts.join("; ");
    ui.all.hidden = !FILTERS.some((f) => settings[f]);
  }

  // ---- Staying under Bandcamp's own bars ----
  // Scrolled down, Bandcamp pins its filters' summary at the top (section.breadcrumbs-bar,
  // fixed, 48 px), and its menu bar (header.menu-bar) slides back above it when scrolling up
  // (checked 2026-12-09). The bar sticks 6 px under the lowest of them, as Bandcamp's own
  // sticky player column does (top: 54px).
  const PINNED = "header.menu-bar, section.breadcrumbs-bar";
  function pinnedBottom() {
    let bottom = 0;
    for (const node of document.querySelectorAll(PINNED)) {
      if (getComputedStyle(node).position !== "fixed") continue;
      const r = node.getBoundingClientRect();
      if (r.height && r.bottom > 0 && r.top < 200) bottom = Math.max(bottom, r.bottom);
    }
    return bottom ? Math.round(bottom) + 6 : 0;
  }
  let lastTop = null;
  function placeUnderPinned() {
    if (!ui) return;
    const top = pinnedBottom();
    if (top === lastTop) return;
    lastTop = top;
    root.style.setProperty("--bct-dc-top", `${top}px`);
  }
  let pinFrame = 0;
  const pinSoon = () => { if (!pinFrame) pinFrame = requestAnimationFrame(() => { pinFrame = 0; placeUnderPinned(); }); };
  // The menu bar slides (a transition): measured again as it moves.
  const loadPastHiddenBatch = () => {
    if (!settings?.nyp || loadingFilteredBatch || !latestBatch.length) return;
    const allHidden = latestBatch.every((id) => document.querySelector(`${ITEM}[data-test="results-grid-item-${id}"]`)?.hasAttribute("data-bct-dc-hidden"));
    if (!allHidden) return;
    const more = document.querySelector("button.load-more-button:not(:disabled)");
    if (!more) return;
    loadingFilteredBatch = true;
    latestBatch = [];
    more.click();
  };
  const onScroll = () => { pinSoon(); setTimeout(pinSoon, 250); loadPastHiddenBatch(); };
  const onWheel = (event) => { if (event.deltaY > 0) loadPastHiddenBatch(); };

  // ---- Start, and turning it on and off ----

  let observer = null;
  function start() {
    loadData().catch((err) => console.warn("Discover filters: couldn't read your marks or disliked artists:", err));
    buildBar();
    // Results come and go anywhere in the app (more results, another genre): watch it all, once
    // per frame.
    observer = new MutationObserver(applySoon);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("resize", pinSoon);
    apply();
    pinSoon();
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("resize", pinSoon);
    root.style.removeProperty("--bct-dc-top");
    lastTop = null;
    ui?.bar.remove();
    ui = null;
    for (const li of document.querySelectorAll(`${ITEM}[data-bct-dc-hidden]`)) li.removeAttribute("data-bct-dc-hidden");
    for (const box of document.querySelectorAll(".bct-dc-listened")) box.remove();
  }

  // The cover size (the hub's slider): Bandcamp's grid rule with another smallest width. At
  // Bandcamp's own size (the default) its grid is left alone.
  function setCoverSize() {
    const size = settings.enabled && settings.coverSize !== Toolkit.FEATURES.discoverFilters.coverSize ? settings.coverSize : null;
    root.toggleAttribute("data-bct-dc-size", size != null);
    if (size != null) root.style.setProperty("--bct-dc-size", `${size}px`);
    else root.style.removeProperty("--bct-dc-size");
  }

  Toolkit.follow("discoverFilters", (next) => {
    settings = { ...next };
    root.toggleAttribute("data-bct-discover", Boolean(settings.enabled));
    setCoverSize();
    if (!settings.enabled) {
      stop();
      return;
    }
    if (ui) {
      refreshBar();
      return;
    }
    if (document.body) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });
  });
})();
