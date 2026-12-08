// New releases tab (docs/plan-new-releases-tab.md): on your own profile page, logged in, a
// "new releases" tab after Bandcamp's, listing the releases of artists you follow, newest
// first, with Albums / Tracks / Name your price only checkboxes, an artist filter and New marks.
// The list comes from your feed page (one request, the 40 Bandcamp shows there) and is kept in
// storage.local "newReleases:<fanId>" = { fetched, opened, items: { key: item } } for some days
// (hub setting), so it grows past 40. Visiting the feed page adds its releases too, for free.
// Scrolling to the bottom looks further back: it walks the feed's older stories (the request
// Bandcamp's feed uses to load more, 20 stories each) and keeps the "nr" ones, new releases
// from artists you follow. The feed is mostly other stories, so this takes a few requests per
// release; store.back remembers how far back it has looked.
(() => {
  const root = document.documentElement;
  const STATE_KEY = "newReleasesState"; // remembered checkboxes
  const REFRESH_AFTER = 60 * 60 * 1000;
  const OLDER_PAGES = 10; // feed pages per look further back
  const OLDER_ENOUGH = 6; // or stop once this many releases were added
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Loading the list and looking further back both change state.store.items: one at a time.
  let busy = Promise.resolve();
  const inTurn = (job) => (busy = busy.then(job, job));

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

  function releasesIn(doc) {
    const items = [];
    for (const li of doc.querySelectorAll("li.new-release[data-item-json]")) {
      try {
        items.push(NewReleasesData.fromJson(JSON.parse(li.dataset.itemJson)));
      } catch {
        // skip an entry Bandcamp changed
      }
    }
    return items.filter(Boolean);
  }

  const state = {
    settings: null,
    fanId: null,
    store: null, // { fetched, opened, items }
    newSince: null, // releases first seen after this are marked New
    filters: { albums: true, tracks: true, nyp: false, artist: "" },
    owned: new Set(),
    wishlist: new Set(),
    open: false,
    fetching: false,
    lookingBack: false,
    wishlistKnown: false,
  };
  let ui = null;
  const storeKey = () => `newReleases:${state.fanId}`;

  async function save() {
    await browser.storage.local.set({ [storeKey()]: state.store });
  }

  async function addReleases(fetched) {
    const now = Date.now();
    state.store.items = NewReleasesData.merge(state.store.items, fetched, now, state.settings.keepDays);
    state.store.fetched = now;
    await save();
  }

  // ---- On the feed page: keep what it shows, no request needed ----

  async function harvestFeed(fanId) {
    state.fanId = fanId;
    state.store = (await browser.storage.local.get(storeKey()))[storeKey()] ?? { fetched: 0, opened: null, items: {} };
    const found = releasesIn(document);
    if (found.length) await addReleases(found);
  }

  // ---- Fetching from the feed page ----

  function refresh(force) {
    if (state.fetching) return busy;
    if (!force && Date.now() - (state.store.fetched ?? 0) < REFRESH_AFTER) return busy;
    state.fetching = true;
    return inTurn(() => load());
  }

  async function load() {
    showStatus("Loading new releases from your feed…");
    ui.refresh.disabled = true;
    try {
      const user = location.pathname.split("/")[1];
      const response = await Platform.pageFetch(`https://bandcamp.com/${encodeURIComponent(user)}/feed`, { credentials: "include" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const found = releasesIn(doc);
      if (!found.length) throw new Error("no new releases on your feed page");
      await addReleases(found);
      showMessage("");
    } catch (err) {
      showMessage(`Couldn't load new releases: ${err.message}.`);
    } finally {
      state.fetching = false;
      ui.refresh.disabled = false;
      draw();
      if (bottomInView()) lookFurtherBack();
    }
  }

  // ---- Further back: the feed's older stories ----

  const dayMs = 24 * 60 * 60 * 1000;
  const limit = () => Date.now() - state.settings.keepDays * dayMs;

  // Where to start: where the last look stopped, or the oldest release listed.
  function backFrom() {
    if (state.store.back?.at) return state.store.back.at;
    const dates = Object.values(state.store.items).map((i) => i.pub).filter(Boolean);
    return dates.length ? Math.min(...dates) : Date.now();
  }

  // The bottom of the list is on screen (or close): the observer only reports changes, so this
  // is checked again after loading, when the row may have been in view all along.
  function bottomInView() {
    const box = ui?.moreRow.getBoundingClientRect();
    return Boolean(box && box.height && box.top < innerHeight + 400);
  }

  function lookFurtherBack() {
    if (state.lookingBack || !state.open || state.store.back?.end) return;
    state.lookingBack = true;
    showMore();
    inTurn(() => lookBack());
  }

  async function lookBack() {
    // Only from a loaded list: with none, "the oldest release" would be today.
    if (!state.open || !state.store.fetched || backFrom() <= limit()) {
      state.lookingBack = false;
      showMore();
      return;
    }
    let added = 0;
    try {
      for (let page = 0; page < OLDER_PAGES && added < OLDER_ENOUGH; page++) {
        const before = Object.keys(state.store.items).length;
        const response = await Platform.pageFetch("https://bandcamp.com/fan_dash_feed_updates", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
          // As text: the page's fetch (content.fetch) drops a URLSearchParams body from here.
          body: new URLSearchParams({ fan_id: state.fanId, older_than: String(Math.floor(backFrom() / 1000)) }).toString(),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const entries = data?.stories?.entries ?? [];
        if (!data?.ok || !entries.length) {
          state.store.back = { at: backFrom(), end: true };
          break;
        }
        const found = entries.filter((e) => e.story_type === "nr").map(NewReleasesData.fromJson);
        state.store.items = NewReleasesData.merge(state.store.items, found, Date.now(), state.settings.keepDays);
        const oldest = (data.stories.oldest_story_date ?? 0) * 1000;
        state.store.back = { at: oldest || backFrom() - dayMs, end: false };
        added += Object.keys(state.store.items).length - before;
        await save();
        draw();
        if (backFrom() <= limit()) break;
        await sleep(1000);
      }
    } catch (err) {
      showMessage(`Couldn't look further back: ${err.message}.`);
    } finally {
      state.lookingBack = false;
      draw();
    }
  }

  // The line under the list: looking back, how far it has looked, or why it stopped.
  function showMore() {
    if (!ui) return;
    const at = backFrom();
    const day = ReleaseFormat.date(at);
    let text;
    if (state.lookingBack) text = `Looking further back… ${day}`;
    else if (state.store.back?.end) text = "That's the start of your feed.";
    else if (at <= limit()) text = `Showing ${state.settings.keepDays} days, the limit set in the hub.`;
    else text = `Looked back to ${day}. Scroll down to look further.`;
    ui.more.textContent = text;
    ui.moreButton.hidden = state.lookingBack || Boolean(state.store.back?.end) || at <= limit();
  }

  // ---- Owned and wishlisted, from what the extension already knows ----

  const send = (message) => browser.runtime.sendMessage(message).then((answer) => {
    if (answer?.error) throw new Error(answer.error);
    return answer;
  });

  // Your whole wishlist, fresh each time the tab opens (usually one request: 500 per batch).
  // Hearts show once it's known; until then (or if it fails) they're left out.
  async function loadWishlist() {
    const keys = [];
    let token = null;
    for (;;) {
      const page = await send({ type: "library:page", kind: "wishlist_items", fanId: state.fanId, token });
      keys.push(...page.keys);
      if (!page.more) break;
      token = page.token;
      await sleep(1000);
    }
    state.wishlist = new Set(keys);
    state.wishlistKnown = true;
    draw();
  }

  // Adds to the wishlist, or removes when it's already there; the heart changes at once and
  // changes back if Bandcamp refuses.
  async function toggleWishlist(item, heart) {
    const on = !state.wishlist.has(item.k);
    const show = (value) => {
      if (value) state.wishlist.add(item.k); else state.wishlist.delete(item.k);
      paintHeart(heart, item);
    };
    show(on);
    heart.disabled = true;
    try {
      const { bandId } = await Wishlist.set({ fanId: state.fanId, key: item.k, bandId: item.bid, url: item.u, on });
      if (bandId && !item.bid) {
        item.bid = bandId;
        if (state.store.items[item.k]) state.store.items[item.k].bid = bandId;
        save();
      }
      send({ type: "library:wishlisted", key: item.k, on }).catch(() => {});
    } catch (err) {
      show(!on);
      showMessage(`Couldn't ${on ? "add" : "remove"} “${item.t}” ${on ? "to" : "from"} your wishlist: ${err.message}`);
    } finally {
      heart.disabled = false;
    }
  }

  function paintHeart(heart, item) {
    const on = state.wishlist.has(item.k);
    heart.textContent = on ? "♥" : "♡";
    heart.classList.toggle("bct-nr-heart-on", on);
    heart.setAttribute("aria-pressed", String(on));
    heart.title = on ? "On your wishlist: click to remove" : "Add to your wishlist";
    heart.setAttribute("aria-label", `${on ? "Remove from" : "Add to"} wishlist: ${item.t}`);
  }

  async function loadLibrary() {
    const all = await browser.storage.local.get([`collection:${state.fanId}`, "library"]);
    const owned = new Set((all[`collection:${state.fanId}`]?.items ?? []).map((i) => i.k));
    if (all.library?.fanId === state.fanId) {
      for (const key of all.library.owned ?? []) owned.add(key);
      state.wishlist = new Set(all.library.wishlist ?? []);
    }
    state.owned = owned;
  }

  // ---- Drawing ----

  const artUrl = (id) => (id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_2.jpg` : "");

  function shown() {
    const f = state.filters;
    const needle = f.artist.trim().toLowerCase();
    return NewReleasesData.sorted(state.store.items).filter((item) =>
      (item.type === "t" ? f.tracks : f.albums) &&
      (!f.nyp || NewReleasesData.isNameYourPrice(item)) &&
      (!needle || item.a.toLowerCase().includes(needle)));
  }

  const isNew = (item) => state.newSince != null && item.seen > state.newSince;

  function tabLabel() {
    if (!ui) return;
    const list = shown();
    const fresh = list.filter(isNew).length;
    ui.tabCount.textContent = state.store.fetched ? list.length.toLocaleString() : "…";
    ui.tabNew.textContent = fresh ? `· ${fresh} new` : "";
  }

  function discographyUrl(bandUrl) {
    try {
      return new URL("/music", bandUrl).href;
    } catch {
      return bandUrl;
    }
  }

  function releaseElement(item) {
    const li = el("li", "bct-nr-item");
    const link = el("a", "bct-nr-link");
    link.href = item.u;
    link.target = "_blank";
    link.rel = "noopener";
    const cover = el("div", "bct-nr-cover");
    if (item.art) {
      const img = el("img");
      img.src = artUrl(item.art);
      img.alt = "";
      img.loading = "lazy";
      cover.append(img);
    }
    link.append(cover, el("div", "bct-nr-title", item.t));
    // The artist's discography page, in a new tab (the filter box narrows the list instead).
    const artist = el("a", "bct-nr-artist", item.a);
    if (item.bu) {
      artist.href = discographyUrl(item.bu);
      artist.target = "_blank";
      artist.rel = "noopener";
    }
    const meta = el("div", "bct-nr-meta");
    meta.append(item.pub ? ReleaseFormat.date(item.pub) : "");
    const price = el("div", "bct-nr-price", ReleaseFormat.priceLabel(item.price));
    const marks = el("div", "bct-nr-marks");
    if (isNew(item)) marks.append(el("span", "bct-nr-mark bct-nr-new", "New"));
    if (item.type === "t") marks.append(el("span", "bct-nr-mark", "track"));
    if (state.owned.has(item.k)) marks.append(el("span", "bct-nr-mark bct-nr-owned", "✓ owned"));
    // Heart on the cover's bottom-right corner (not for releases you own: Bandcamp won't
    // wishlist those).
    if (state.wishlistKnown && !state.owned.has(item.k)) {
      const heart = el("button", "bct-nr-heart");
      heart.type = "button";
      paintHeart(heart, item);
      heart.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleWishlist(item, heart);
      });
      cover.append(heart);
    }
    li.append(link, artist, meta, price, marks);
    return li;
  }

  function ago(ms) {
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
  }

  function showStatus(text) {
    if (!ui) return;
    if (text != null) {
      ui.status.textContent = text;
      return;
    }
    const total = Object.keys(state.store.items).length;
    ui.status.textContent = state.store.fetched
      ? `${total.toLocaleString()} releases from the last ${state.settings.keepDays} days · updated ${ago(state.store.fetched)}`
      : "Not loaded yet.";
  }

  function showMessage(text) {
    ui.message.textContent = text;
    ui.message.hidden = !text;
  }

  function draw() {
    tabLabel();
    if (!ui || !state.open) return;
    const list = shown();
    ui.grid.replaceChildren(...list.map(releaseElement));
    ui.count.textContent = `${list.length.toLocaleString()} of ${Object.keys(state.store.items).length.toLocaleString()}`;
    ui.empty.hidden = list.length > 0 || state.fetching;
    showStatus();
    showMore();
  }

  // ---- The tab ----

  function saveFilters() {
    const { albums, tracks, nyp } = state.filters;
    browser.storage.local.set({ [STATE_KEY]: { albums, tracks, nyp } });
  }

  let previousTab = null; // Bandcamp's tab that was active before ours

  async function openTab() {
    if (state.open) return;
    state.open = true;
    previousTab = ui.tabs.querySelector("li.active:not(.bct-nr-tab)");
    previousTab?.classList.remove("active");
    ui.tab.classList.add("active");
    root.setAttribute("data-bct-nr", "");
    if (location.hash !== "#new-releases") history.replaceState(history.state, "", "#new-releases");
    // New marks: releases first seen since the last time the tab was opened.
    state.newSince = state.store.opened ?? null;
    state.store.opened = Date.now();
    await save();
    await loadLibrary();
    if (!state.wishlistKnown) loadWishlist().catch(() => {});
    draw();
    refresh(false);
    requestAnimationFrame(() => { if (!state.fetching && bottomInView()) lookFurtherBack(); });
  }

  function closeTab(clicked) {
    if (!state.open) return;
    state.open = false;
    ui.tab.classList.remove("active");
    root.removeAttribute("data-bct-nr");
    // Bandcamp ignores a click on the tab it thinks is still active: show it again ourselves.
    if (clicked === previousTab) previousTab.classList.add("active");
    if (location.hash === "#new-releases") history.replaceState(history.state, "", location.pathname + location.search);
    state.newSince = null;
    tabLabel();
  }

  function buildUi() {
    const tabs = document.getElementById("grid-tabs");
    const grids = document.getElementById("grids");
    if (!tabs || !grids) return false;
    for (const old of document.querySelectorAll(".bct-nr-tab, .bct-nr")) old.remove(); // from an earlier version

    const tab = el("li", "bct-nr-tab");
    tab.tabIndex = 0;
    tab.setAttribute("role", "button");
    const title = el("span", "tab-title", "new releases ");
    const tabCount = el("span", "count", "…");
    const tabNew = el("span", "bct-nr-tabnew");
    title.append(tabCount, " ", tabNew);
    tab.append(title);
    tab.addEventListener("click", (event) => {
      event.stopPropagation();
      openTab();
    });
    tab.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openTab();
      }
    });
    // After Bandcamp's own tabs (the last one may be playlists, followers or following).
    const last = [...tabs.children].filter((li) => li.dataset.tab).at(-1);
    (last ?? tabs.lastElementChild)?.after(tab);
    tabs.addEventListener("click", (event) => {
      const li = event.target.closest("li");
      if (li && li !== tab) closeTab(li);
    }, true);

    const box = el("section", "bct-nr");
    box.setAttribute("aria-label", "New releases from artists you follow");
    const bar = el("div", "bct-nr-bar");
    const status = el("span", "bct-nr-status");
    const refreshButton = el("button", "bct-nr-button", "Refresh");
    refreshButton.type = "button";
    refreshButton.addEventListener("click", () => refresh(true));
    bar.append(el("strong", null, "New releases from artists you follow"), status, refreshButton);

    const controls = el("div", "bct-nr-controls");
    const boxes = {};
    for (const [name, label] of [["albums", "Albums"], ["tracks", "Tracks"], ["nyp", "Name your price only"]]) {
      const wrap = el("label");
      const input = el("input");
      input.type = "checkbox";
      input.name = name;
      input.checked = state.filters[name];
      input.addEventListener("change", () => {
        // Albums and Tracks: the last ticked one stays ticked.
        if (name !== "nyp" && !input.checked && !boxes[name === "albums" ? "tracks" : "albums"].checked) {
          input.checked = true;
          return;
        }
        state.filters[name] = input.checked;
        saveFilters();
        draw();
      });
      boxes[name] = input;
      wrap.append(input, ` ${label}`);
      controls.append(wrap);
    }
    const artist = el("input", "bct-nr-artistfilter");
    artist.type = "search";
    artist.placeholder = "Filter by artist…";
    artist.setAttribute("aria-label", "Filter by artist");
    artist.addEventListener("input", () => { state.filters.artist = artist.value; draw(); });
    const count = el("span", "bct-nr-count");
    count.setAttribute("aria-live", "polite");
    controls.append(artist, count);

    const message = el("p", "bct-nr-message");
    message.hidden = true;
    const empty = el("p", "bct-nr-empty", "Nothing matches.");
    empty.hidden = true;
    const grid = el("ol", "bct-nr-grid");
    const ui0 = {};
    // Reaching the bottom looks further back; the button does the same.
    const moreRow = el("div", "bct-nr-morerow");
    const more = el("span", "bct-nr-more");
    more.setAttribute("aria-live", "polite");
    const moreButton = el("button", "bct-nr-button", "Look further back");
    moreButton.type = "button";
    moreButton.addEventListener("click", () => lookFurtherBack());
    moreRow.append(more, moreButton);
    ui0.moreRow = moreRow;
    new IntersectionObserver((seen) => {
      if (seen.some((x) => x.isIntersecting)) lookFurtherBack();
    }, { rootMargin: "400px 0px" }).observe(moreRow);
    box.append(bar, controls, message, empty, grid, moreRow);
    grids.append(box);
    ui = { tabs, tab, tabCount, tabNew, status, refresh: refreshButton, count, message, empty, grid, artist, more, moreButton, ...ui0 };
    return true;
  }

  // ---- Start ----

  let started = false;
  async function start() {
    const blob = pageData();
    const me = blob.identities?.fan; // the logged-in fan, on any bandcamp.com page
    const parts = location.pathname.split("/").filter(Boolean);
    if (!me?.id || parts[0]?.toLowerCase() !== String(me.username ?? "").toLowerCase()) return;
    const fanId = me.id;
    if (parts[1] === "feed") {
      started = true;
      await harvestFeed(fanId);
      return;
    }
    // Your profile page: bandcamp.com/<you>, or one of its tabs' addresses.
    const profile = parts.length === 1 || ["wishlist", "followers", "following", "playlists"].includes(parts[1]);
    if (!profile || !blob.fan_data?.is_own_page) return;
    state.fanId = fanId;
    const stored = await browser.storage.local.get([storeKey(), STATE_KEY]);
    state.store = stored[storeKey()] ?? { fetched: 0, opened: null, items: {} };
    Object.assign(state.filters, stored[STATE_KEY] ?? {});
    if (!buildUi()) return;
    started = true;
    state.newSince = state.store.opened ?? null;
    tabLabel();
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[storeKey()] && !state.open) {
        state.store = changes[storeKey()].newValue ?? state.store;
        tabLabel();
      }
    });
    if (location.hash === "#new-releases") openTab();
  }

  Toolkit.follow("newReleasesTab", (settings) => {
    state.settings = settings;
    if (!settings.enabled) {
      if (ui) {
        closeTab(null);
        ui.tab.hidden = true;
      }
      return;
    }
    if (ui) {
      ui.tab.hidden = false;
      draw();
      return;
    }
    if (started) return;
    const go = () => start();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  });
})();
