// Feed filters (docs/plan-feed-filters.md): on your feed (bandcamp.com/<you>/feed), a bar above
// the stories to show only the kinds you want (new releases, fans' purchases,
// listening suggestions, …), name your price only, no preorders, no single tracks (nor albums
// of one track: their details read, one at a time, while that's on), none you've listened to; a
// Listened box in the top-left corner of each release's cover; a
// price label on each release; the stories as wide as the bar, with the sidebar hidden. Filtering only hides stories
// (data-bct-ff-hidden), so turning a filter off shows them again at once; stories Bandcamp adds
// while you scroll are filtered as they arrive. Prices come from the page's first stories and
// Bandcamp's own "load more" answers (feed-filters-main.js), with no extra request, and so do
// the accounts (artist, label) that "Hide disliked" matches (shared/disliked.js): only new
// releases and listening suggestions are hidden by it (decided 2026-12-09).
// Choices are the feedFilters settings, also in the hub.
(() => {
  if (!/^\/[^/]+\/feed\/?$/.test(location.pathname)) return;
  const root = document.documentElement;

  // Kinds of story, from the class Bandcamp gives each <li class="story nr">; tip: the box's tooltip.
  const KINDS = [
    { id: "nr", label: "New releases", types: ["nr"],
      tip: "New albums and tracks from the artists and labels you follow." },
    // Fans' purchases, new followers (nf: "… is now following you") and "also bought" (np: a fan
    // who shares your purchases bought something), one choice: nf since 2026-12-09, np too since
    // 2026-12-09 (its own "Also bought" box removed).
    { id: "fp", label: "Fan activity", types: ["fp", "bp", "nf", "np"],
      tip: "What fans you follow bought (albums, tracks, whole discographies), what fans who share your purchases also bought, and fans who started following you." },
    { id: "df", label: "Listening suggestions", types: ["df"] },
    { id: "other", label: "Other", types: [] },
  ];
  const KIND_OF = new Map(KINDS.flatMap((k) => k.types.map((t) => [t, k.id])));
  const RELEASE_TYPES = new Set(["nr", "fp", "fw", "df", "np"]);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // ---- Reading a story ----

  function storyType(li) {
    return [...li.classList].find((c) => c !== "story" && /^[a-z]{2}$/.test(c)) ?? "";
  }
  const kindOf = (li) => KIND_OF.get(storyType(li)) ?? "other";
  const keyOf = (li) => li.dataset.storyTralbumKey || "";

  // Prices by release key ("a123"), from the page's first stories and later answers; and the
  // accounts behind each release (its artist's or seller's band id, its label's id).
  const prices = new Map();
  const accounts = new Map();
  function addPrices(entries) {
    for (const e of entries) {
      if (/^[at]\d+$/.test(e.key ?? "") && (e.band || e.label)) accounts.set(e.key, [e.band, e.label]);
      if (!/^[at]\d+$/.test(e.key ?? "") || typeof e.price !== "number") continue;
      prices.set(e.key, {
        min: e.price, set: Boolean(e.set), free: false, currency: e.currency ?? null,
        preorder: Boolean(e.preorder), purchasable: e.purchasable !== false, digital: true,
      });
    }
  }
  function readInitialPrices() {
    try {
      const data = JSON.parse(document.getElementById("stories-vm")?.dataset.initialValues || "{}");
      addPrices((data.stories ?? []).map((e) => ({
        type: e.story_type, key: `${e.tralbum_type}${e.tralbum_id}`, price: e.price, set: e.is_set_price,
        currency: e.currency, preorder: e.is_preorder, purchasable: e.is_purchasable,
        band: e.band_id ?? null, label: e.label_id ?? null,
      })));
    } catch {
      // no prices for the first stories
    }
  }
  document.addEventListener("bct-feed-stories", (event) => {
    try {
      addPrices(JSON.parse(event.detail));
    } catch {
      return;
    }
    if (settings?.enabled) apply();
  });

  // ---- Filtering ----

  let settings = null;
  let ui = null;

  // Disliked artists and labels (shared/disliked.js), and the kinds of story they hide.
  const DISLIKE_TYPES = new Set(["nr", "df"]);
  let disliked = {};
  let dislikedLoaded = false;
  async function loadDisliked() {
    if (dislikedLoaded) return;
    dislikedLoaded = true;
    disliked = await Disliked.load();
    Disliked.watch((list) => {
      disliked = list;
      if (settings?.hideDisliked) apply();
    });
    if (settings?.hideDisliked) apply();
  }

  // Listened, as in the discography table and on profiles (shared/marks.js): your own mark when
  // you set one, otherwise ticked for releases you own and have played in the extension's player.
  const listened = { marks: {}, plays: {}, owned: new Set(), loaded: false };
  function isListened(key) {
    const mark = listened.marks[key]?.l;
    return mark === undefined ? Boolean(listened.owned.has(key) && listened.plays[key]?.n) : mark;
  }
  async function loadListened() {
    if (listened.loaded) return;
    listened.loaded = true;
    let me = null;
    try { me = JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}").identities?.fan?.id ?? null; } catch { /* no page data */ }
    const { plays, library } = await browser.storage.local.get(["plays", "library"]);
    listened.plays = plays ?? {};
    if (me && library?.fanId === me) listened.owned = new Set(library.owned ?? []);
    listened.marks = await Marks.load();
    // Marked in another tab (or the player counting a play): the feed follows.
    Marks.watch((marks) => {
      listened.marks = marks;
      paintBoxes();
      if (settings?.hideListened) apply();
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.plays) listened.plays = changes.plays.newValue ?? {};
      const lib = changes.library?.newValue;
      if (me && lib?.fanId === me) listened.owned = new Set(lib.owned ?? []);
      if (changes.plays || lib) paintBoxes();
      if ((changes.plays || lib) && settings?.hideListened) apply();
    });
    paintBoxes();
    if (settings?.hideListened) apply();
  }

  // ---- Single tracks ----
  // A track's story is one by its key (t…). An album of one track is known from its details
  // (background/releases.js, stored as "release:<key>": the feed layout's track lists read them
  // too): those stored are read at the start; with Hide tracks on, the albums not known yet are
  // asked for, one at a time, a pause after each network request. Until known, an album shows.
  const trackCount = new Map(); // album key → number of tracks
  const looked = new Set(); // album keys looked for in storage
  const asked = new Set();
  const askQueue = [];
  let asking = false;
  function albumStories() {
    return [...document.querySelectorAll("#story-list > li.story")].filter((li) => /^a\d+$/.test(keyOf(li)) && RELEASE_TYPES.has(storyType(li)));
  }
  async function readStoredCounts() {
    const keys = [...new Set(albumStories().map(keyOf))].filter((k) => !trackCount.has(k) && !looked.has(k));
    if (!keys.length) return;
    for (const k of keys) looked.add(k);
    const stored = await browser.storage.local.get(keys.map((k) => `release:${k}`));
    let found = false;
    for (const k of keys) {
      const tracks = stored[`release:${k}`]?.tracks;
      if (Array.isArray(tracks)) {
        trackCount.set(k, tracks.length);
        found = true;
      }
    }
    // Used now: kept another six months (background/releases.js).
    const used = keys.filter((k) => stored[`release:${k}`]);
    if (used.length) browser.runtime.sendMessage({ type: "release:seen", keys: used }).catch(() => {});
    if (found && settings?.hideTracks) apply();
  }
  function askCounts() {
    if (!settings?.hideTracks) return;
    for (const li of albumStories()) {
      const key = keyOf(li);
      if (trackCount.has(key) || asked.has(key)) continue;
      asked.add(key);
      askQueue.push({ key, bandId: li.querySelector("[data-collect-band]")?.dataset.collectBand ?? "" });
    }
    drainCounts();
  }
  async function drainCounts() {
    if (asking) return;
    asking = true;
    while (askQueue.length && settings?.enabled && settings.hideTracks) {
      const job = askQueue.shift();
      let network = false;
      try {
        if (!trackCount.has(job.key) && job.bandId) {
          const answer = await browser.runtime.sendMessage({ type: "release:get", key: job.key, bandId: job.bandId });
          if (answer?.error) throw new Error(answer.error);
          network = answer.network;
          if (Array.isArray(answer.entry?.tracks)) trackCount.set(job.key, answer.entry.tracks.length);
          apply();
        }
      } catch {
        // left shown
      }
      if (network && askQueue.length) await new Promise((r) => setTimeout(r, 500));
    }
    asking = false;
  }
  // Details read elsewhere (the track lists, another tab): their counts too.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let found = false;
    for (const [name, change] of Object.entries(changes)) {
      if (!name.startsWith("release:a") || !Array.isArray(change.newValue?.tracks)) continue;
      trackCount.set(name.slice(8), change.newValue.tracks.length);
      found = true;
    }
    if (found && settings?.hideTracks) apply();
  });
  const isSingleTrack = (key) => key.startsWith("t") || trackCount.get(key) === 1;
  // New stories (or the filter turned on): their stored counts, then, with the filter on, the rest.
  let counting = Promise.resolve();
  function countSoon() {
    counting = counting.then(readStoredCounts).then(askCounts).catch(() => {});
  }

  // The Listened box on a release's cover: the same mark as the filter's (and the discography
  // table's). Unticking one that's ticked for you is remembered (l: false), as there.
  function addBox(li) {
    const key = keyOf(li);
    const art = li.querySelector(".tralbum-art-container");
    if (!key || !RELEASE_TYPES.has(storyType(li)) || !art || art.querySelector(".bct-ff-listened")) return;
    const box = el("input", "bct-ff-listened");
    box.type = "checkbox";
    box.dataset.key = key;
    const title = li.querySelector(".collection-item-title")?.textContent.trim() ?? "";
    box.setAttribute("aria-label", `Listened: ${title}`);
    // Its own click only: not the cover's, which plays (Bandcamp's player; the extension's
    // ignores clicks on the box).
    for (const type of ["mousedown", "pointerdown", "click"]) box.addEventListener(type, (event) => event.stopPropagation());
    box.addEventListener("change", () => {
      const owned = Boolean(listened.owned.has(key) && listened.plays[key]?.n);
      Marks.set(key, "l", box.checked, { keepFalse: owned }).catch(() => paintBox(box));
    });
    paintBox(box);
    art.append(box);
  }
  function paintBox(box) {
    const key = box.dataset.key;
    box.checked = listened.loaded && isListened(key);
    box.title = !box.checked ? "Mark as listened"
      : listened.marks[key]?.l === undefined ? "Listened: you own this and have played it in the extension's player (click to untick)"
      : "Listened (click to untick)";
  }
  const paintBoxes = () => document.querySelectorAll("#story-list .bct-ff-listened").forEach(paintBox);

  function hiddenBy(li) {
    const s = settings;
    const kind = kindOf(li);
    if (s.kindsOff.includes(kind)) return true;
    const key = keyOf(li);
    const release = RELEASE_TYPES.has(storyType(li)) && key;
    if (s.nyp || s.hidePreorders) {
      const price = release ? prices.get(key) : null;
      if (s.nyp && !(price && price.purchasable && !price.set && !price.min)) return true;
      if (s.hidePreorders && price?.preorder) return true;
    }
    if (s.hideListened && release && isListened(key)) return true;
    if (s.hideTracks && release && isSingleTrack(key)) return true;
    if (s.hideDisliked && release && DISLIKE_TYPES.has(storyType(li)) && Disliked.has(disliked, ...(accounts.get(key) ?? []))) return true;
    return false;
  }

  function showPrice(li) {
    const details = li.querySelector(".tralbum-details");
    if (!details) return;
    let label = details.querySelector(".bct-ff-price");
    const price = settings.prices ? prices.get(keyOf(li)) : null;
    if (!price) {
      label?.remove();
      return;
    }
    if (!label) {
      label = el("div", "bct-ff-price");
      (details.querySelector(".collection-item-artist") ?? details.lastElementChild)?.after(label);
    }
    label.textContent = ReleaseFormat.priceLabel(price);
  }

  function apply() {
    if (!settings?.enabled) return;
    const stories = [...document.querySelectorAll("#story-list > li.story")];
    const perKind = new Map();
    let shown = 0;
    for (const li of stories) {
      const kind = kindOf(li);
      perKind.set(kind, (perKind.get(kind) ?? 0) + 1);
      const hide = hiddenBy(li);
      li.toggleAttribute("data-bct-ff-hidden", hide);
      if (!hide) shown++;
      showPrice(li);
      addBox(li);
    }
    if (ui) showCounts(stories.length, shown, perKind);
    if (albumStories().some((li) => !looked.has(keyOf(li)) || (settings.hideTracks && !trackCount.has(keyOf(li)) && !asked.has(keyOf(li))))) countSoon();
  }

  // ---- The bar ----

  function save(changes) {
    Object.assign(settings, changes);
    apply();
    Toolkit.update("feedFilters", changes);
  }

  function checkbox(label, checked, onChange, title) {
    const wrap = el("label");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.addEventListener("change", () => onChange(input.checked, input));
    wrap.append(input, ` ${label}`);
    if (title) wrap.title = title;
    return { wrap, input };
  }

  function buildBar() {
    const list = document.getElementById("story-list");
    if (!list) return false;
    for (const old of document.querySelectorAll(".bct-ff")) old.remove(); // from an earlier version
    const bar = el("section", "bct-ff");
    bar.setAttribute("aria-label", "Feed filters");

    const kindsRow = el("div", "bct-ff-row");
    const kindBoxes = new Map();
    const kindCounts = new Map();
    for (const kind of KINDS) {
      const { wrap, input } = checkbox(kind.label, !settings.kindsOff.includes(kind.id), (on) => {
        save({ kindsOff: on ? settings.kindsOff.filter((k) => k !== kind.id) : [...settings.kindsOff, kind.id] });
      }, kind.tip);
      const n = el("span", "bct-ff-n");
      wrap.append(" ", n);
      kindBoxes.set(kind.id, { wrap, input });
      kindCounts.set(kind.id, n);
      kindsRow.append(wrap);
    }

    const itemRow = el("div", "bct-ff-row");
    const nyp = checkbox("NYP only", settings.nyp, (on) => save({ nyp: on }),
      "Only show 'name your price' albums");
    const pre = checkbox("Hide preorders", settings.hidePreorders, (on) => save({ hidePreorders: on }),
      "Show album pre-order announcements.");
    const singles = checkbox("Hide singles", settings.hideTracks, (on) => save({ hideTracks: on }),
      "Hides singles and albums with only one track.");
    const heard = checkbox("Hide listened", settings.hideListened, (on) => save({ hideListened: on }),
      "Hides releases from albums you marked as listened to.");
    const disliking = checkbox("Hide disliked", Boolean(settings.hideDisliked), (on) => save({ hideDisliked: on }),
      "Hides releases from artists or labels you marked as disliked.");
    const count = el("span", "bct-ff-count");
    count.setAttribute("aria-live", "polite");
    const all = el("button", "bct-ff-button", "Show all");
    all.type = "button";
    all.addEventListener("click", () => {
      save({ kindsOff: [], nyp: false, hidePreorders: false, hideListened: false, hideTracks: false, hideDisliked: false });
      refreshBar();
    });
    kindsRow.append(nyp.wrap, pre.wrap, singles.wrap, heard.wrap, disliking.wrap);
    itemRow.append(count, all);

    bar.append(kindsRow, itemRow);
    // Above both the stories and the sidebar, so it's wide enough for two rows; else above the stories.
    const wide = document.getElementById("dash-container");
    if (wide?.contains(list)) wide.prepend(bar);
    else list.before(bar);
    ui = { bar, kindBoxes, kindCounts, nyp, pre, singles, heard, disliking, count, all };
    return true;
  }

  function refreshBar() {
    if (!ui) return;
    for (const [id, { input }] of ui.kindBoxes) input.checked = !settings.kindsOff.includes(id);
    ui.nyp.input.checked = settings.nyp;
    ui.pre.input.checked = settings.hidePreorders;
    ui.heard.input.checked = Boolean(settings.hideListened);
    ui.singles.input.checked = Boolean(settings.hideTracks);
    ui.disliking.input.checked = Boolean(settings.hideDisliked);
    apply();
  }

  function showCounts(total, shown, perKind) {
    for (const [id, n] of ui.kindCounts) {
      const count = perKind.get(id) ?? 0;
      n.textContent = count ? `(${count})` : "";
      // "Other" only when there's something in it.
      if (id === "other") ui.kindBoxes.get(id).wrap.hidden = !count && !settings.kindsOff.includes("other");
    }
    ui.count.textContent = shown === total
      ? `${total.toLocaleString()} stories`
      : `showing ${shown.toLocaleString()} of ${total.toLocaleString()}, ${(total - shown).toLocaleString()} stories hidden by filters`;
    ui.all.hidden = shown === total; // "Show all" only when a filter hides something
  }

  // ---- Start, and turning it on and off ----

  let observer = null;
  function start() {
    readInitialPrices();
    loadListened().catch((err) => console.warn("Feed filters: couldn't read your Listened marks:", err));
    loadDisliked().catch((err) => console.warn("Feed filters: couldn't read your disliked artists:", err));
    if (!buildBar()) return false;
    let pending = false;
    observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; apply(); });
    });
    observer.observe(document.getElementById("story-list"), { childList: true });
    apply();
    return true;
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    ui?.bar.remove();
    ui = null;
    for (const li of document.querySelectorAll("li.story[data-bct-ff-hidden]")) li.removeAttribute("data-bct-ff-hidden");
    for (const label of document.querySelectorAll(".bct-ff-price, .bct-ff-listened")) label.remove();
  }

  Toolkit.follow("feedFilters", (next) => {
    settings = { ...next, kindsOff: [...(next.kindsOff ?? [])] };
    // While on, the sidebar is hidden and the stories use the bar's full width.
    root.toggleAttribute("data-bct-ff", Boolean(settings.enabled));
    if (!settings.enabled) {
      stop();
      return;
    }
    if (ui) {
      refreshBar();
      return;
    }
    const go = () => {
      if (!start()) {
        // The story list may not be there yet.
        const wait = new MutationObserver(() => { if (document.getElementById("story-list") && start()) wait.disconnect(); });
        wait.observe(document.documentElement, { childList: true, subtree: true });
      }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  });
})();
