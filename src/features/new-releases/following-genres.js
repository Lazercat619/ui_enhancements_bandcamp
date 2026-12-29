// The "following" tab's genres: a search box that finds them by name, and all at once: once the list of followed genres is known (read
// when you first open the genres sub-tab or click its "view all", then stored), it's shown in place of
// Bandcamp's list and its "view all N genres" button, until the page's count of genres differs
// or, for yours, a day has passed (another fan's: until cleared in the hub or unused for the
// hub's setting, background/cache-expiry.js). Kept in storage.local "followedgenres:<fan id>" (yours) or
// "otherfollowedgenres:<fan id>" (another fan's).
// Bandcamp's request for the list (fancollection following_genres, checked 2026-12-08) leaves
// out the first genre, which its page carries in its first batch (item_cache.following_genres,
// following_genres_data.last_token): the list starts from that batch, as Bandcamp's does.
(() => {
  const API = "https://bandcamp.com/api/fancollection/1/following_genres";
  const CACHE_VERSION = 1;
  const MAX_AGE = 24 * 60 * 60 * 1000;
  let box = null; // #following-genres-container
  let results = null;
  let loading = null;
  let all = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function pageData() {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    } catch {
      return {};
    }
  }

  function cacheInfo() {
    const data = pageData();
    const fanId = data.fan_data?.fan_id;
    return {
      data,
      fanId,
      count: data.following_genres_data?.item_count ?? null,
      key: `${data.fan_data?.is_own_page ? "followedgenres" : "otherfollowedgenres"}:${fanId}`,
    };
  }

  // Only what's drawn.
  const slim = ({ discover_id, display_name, name, tag_page_url, art_ids }) => ({ discover_id, display_name: display_name ?? name, tag_page_url, art_ids });

  async function loadAll() {
    const { data, fanId, count } = cacheInfo();
    const first = data.following_genres_data ?? {};
    const byId = new Map();
    // The page's first batch, in its order.
    const cache = data.item_cache?.following_genres ?? {};
    const order = [...(first.sequence ?? []), ...(first.pending_sequence ?? [])].map(String);
    for (const id of order) if (cache[id]) byId.set(String(cache[id].discover_id), slim(cache[id]));
    for (const item of Object.values(cache)) if (!byId.has(String(item.discover_id))) byId.set(String(item.discover_id), slim(item));
    let token = first.last_token ?? "";
    for (let batch = 0; batch < 40 && (count == null || byId.size < count); batch++) {
      const response = await Platform.pageFetch(API, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fan_id: fanId, older_than_token: token, count: 500 }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const answer = await response.json();
      const found = answer.followeers ?? [];
      for (const item of found) byId.set(String(item.discover_id), slim(item));
      if (!answer.more_available || !found.length || !answer.last_token || answer.last_token === token) break;
      token = answer.last_token;
    }
    return [...byId.values()];
  }

  async function cached() {
    const { count, key } = cacheInfo();
    const { [key]: stored } = await browser.storage.local.get(key);
    const young = key.startsWith("other") || Date.now() - stored?.fetched < MAX_AGE;
    const usable = stored?.v === CACHE_VERSION && count != null && stored.count === count && young;
    // Another fan's list is other data: using it is a use (background/cache-expiry.js).
    if (usable && key.startsWith("other")) browser.runtime.sendMessage({ type: "cache:used", keys: [key] }).catch(() => {});
    return usable ? stored.list : null;
  }

  async function loadAndStore() {
    if (all) return all;
    loading ??= (async () => {
      const { count, key } = cacheInfo();
      const list = await loadAll();
      await browser.storage.local.set({ [key]: { v: CACHE_VERSION, fetched: Date.now(), count, list, ...(key.startsWith("other") ? { username: location.pathname.split("/")[1] ?? "" } : {}) } });
      return list;
    })().catch(() => {
      loading = null;
      return null;
    });
    return loading;
  }

  const art = (id) => `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_42.jpg`;

  // One genre as Bandcamp draws it (fan/following/grid_item_genre), without its follow button.
  function itemElement(g) {
    const ids = g.art_ids ?? [];
    const li = el("div", `followeer followeer-item-container${ids.length ? "" : " no-image"}`);
    li.setAttribute("role", "listitem");
    li.dataset.bctGenre = String(g.discover_id);
    const image = el("div", "genre-image");
    const link = el("a");
    if (g.tag_page_url) link.href = g.tag_page_url;
    const img = (id, className) => {
      const node = el("img", className);
      node.src = art(id);
      node.alt = "";
      node.loading = "lazy";
      return node;
    };
    if (ids.length === 4) link.append(...ids.map((id) => img(id, "quarter")));
    else if (ids.length >= 2) link.append(img(ids[0], "half"), img(ids[1], null));
    else if (ids.length === 1) link.append(img(ids[0], "whole"));
    image.append(link);
    const info = el("div", "genre-info");
    const inner = el("div", "genre-info-inner");
    const name = el("a", "genre-name", g.display_name ?? "");
    if (g.tag_page_url) name.href = g.tag_page_url;
    inner.append(name);
    info.append(inner);
    // Unfollow, under the name: your own profile only.
    if (pageData().fan_data?.is_own_page) {
      const unfollow = el("button", "bct-fg-unfollow", "Unfollow");
      unfollow.type = "button";
      unfollow.setAttribute("aria-label", `Unfollow ${g.display_name ?? "this genre"}`);
      unfollow.addEventListener("click", () => unfollowGenre(g, li, unfollow));
      info.append(unfollow);
    }
    li.append(image, info);
    return li;
  }

  // As Bandcamp's own unfollow button in this tab does (checked 2026-12-08 in its script):
  // POST api/genrepreferences/1/fan_follow_genre { action, discover_id } as JSON, with the
  // page's crumb for it; a refused crumb comes back with a fresh one, tried once more.
  const ENDPOINT = "api/genrepreferences/1/fan_follow_genre";
  async function sendUnfollow(discoverId) {
    let crumb = Wishlist.crumbsIn()[ENDPOINT];
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await Platform.pageFetch(`https://bandcamp.com/${ENDPOINT}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify({ action: "unfollow", discover_id: discoverId, ...(crumb ? { crumb } : {}) }),
      });
      const answer = await response.json().catch(() => ({}));
      if (answer.ok) return;
      if (answer.error === "invalid_crumb" && answer.crumb) {
        crumb = answer.crumb;
        continue;
      }
      throw new Error(answer.error_message || answer.error || "Bandcamp didn't accept it");
    }
    throw new Error("Bandcamp didn't accept it");
  }

  async function unfollowGenre(g, item, button) {
    button.disabled = true;
    button.textContent = "Unfollowing…";
    try {
      await sendUnfollow(g.discover_id);
    } catch (err) {
      button.disabled = false;
      button.textContent = "Unfollow";
      button.title = `Couldn't unfollow: ${err.message}`;
      return;
    }
    // Gone here, from Bandcamp's own (hidden) list and its count, and from the stored list,
    // whose count follows the page's.
    item.remove();
    all = all.filter((x) => x.discover_id !== g.discover_id);
    document.getElementById(`follow-grid-item-genre_${g.discover_id}`)?.remove();
    const count = document.querySelector("#following-tabs li[data-tab='following-genres'] span.count");
    if (count && /^\d+$/.test(count.textContent.trim())) count.textContent = String(Number(count.textContent.trim()) - 1);
    const { key } = cacheInfo();
    const { [key]: stored } = await browser.storage.local.get(key);
    if (stored) {
      await browser.storage.local.set({ [key]: { ...stored, count: stored.count - 1, list: stored.list.filter((x) => x.discover_id !== g.discover_id) } });
    }
    showAll();
  }

  // Accents and case ignored, as in the artists' search (following-search.js).
  const fold = (text) => String(text ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

  // Bandcamp's own script adds its items to a list in this box; any that land in this one
  // (not ours: no data-bct-*) go back to Bandcamp's list, which is hidden meanwhile.
  function keepOwn(list) {
    new MutationObserver(() => {
      const home = box.querySelector("ol.followeer-grid");
      for (const node of [...list.children]) {
        if (node.dataset?.bctBand || node.dataset?.bctGenre) continue;
        if (home) home.append(node); else node.remove();
      }
    }).observe(list, { childList: true });
  }

  // A search box above the genres, and the list that replaces Bandcamp's.
  let bar = null;
  function build() {
    if (bar) return;
    bar = el("div", "bct-fs-bar");
    const input = el("input", "bct-fs-search");
    input.type = "search";
    input.placeholder = "Search genres…";
    input.setAttribute("aria-label", "Search the genres followed");
    const status = el("span", "bct-fs-status");
    status.setAttribute("aria-live", "polite");
    bar.append(SearchClear.wrap(input), status);
    // Not a list element (see following-search.js): Bandcamp's script adds its items to the box's list.
    results = el("div", "bct-fs-results bct-fg-results");
    results.setAttribute("role", "list");
    keepOwn(results);
    (box.querySelector(".inner") ?? box).prepend(bar, results);
    let timer = null;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(search, 150);
    });
    Object.assign(bar, { input, status });
    placeManage();
    // Bandcamp may draw the button later, anywhere on the page (it isn't in the genres' box).
    let queued = false; // once a frame at most: the lists change by the hundred
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; placeManage(); alignVisibility(); }); // the list's changes too
    }).observe(document.body, { childList: true, subtree: true });
  }

  // Bandcamp's genre visibility control ("Genres you follow are: [public]", which it places over
  // the top of the list) and its "manage genres" button (your own profile): both moved to the
  // search row's right end, the button under the control. Both only show on your own page, so
  // their markup couldn't be checked: they're found by their text, anywhere on the page, and
  // moved, not copied (their own click and change handling comes with them).
  function textElement(pattern, skip = null) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (pattern.test(node.nodeValue) && !skip?.contains(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    return walker.nextNode()?.parentElement ?? null;
  }

  let side = null; // the column at the search row's right end
  let manage = null;
  let visibility = null;
  function placeManage() {
    if (!bar) return;
    // Already in place: nothing to look for (this runs as the page changes).
    if (manage?.isConnected && visibility?.isConnected && side?.contains(manage) && side.contains(visibility)) return;
    if (!side) {
      side = el("div", "bct-fg-side");
      bar.append(side);
      // Lined up with the "new releases" tab above, as the window and the row change.
      new ResizeObserver(alignSide).observe(bar);
      document.querySelector('li[data-tab="following-genres"]')?.addEventListener("click", () => requestAnimationFrame(alignSide));
    }
    if (!visibility?.isConnected) {
      const label = textElement(/^\s*genres you follow are:?\s*$/i, side);
      // The label's box holds its menu too ("public"); without one, the label's own parent.
      visibility = label ? label.closest("[class*='visibility']") ?? label.parentElement : null;
      if (visibility && !side.contains(visibility)) {
        visibility.classList.add("bct-fg-visibility");
        side.prepend(visibility);
      }
    }
    if (!manage?.isConnected || !side.contains(manage)) {
      const text = textElement(/^\s*manage genres\s*$/i, side);
      const found = text ? text.closest("button, a, [role='button']") ?? text : manage;
      if (found) {
        manage = found;
        manage.classList.add("bct-fg-manage");
        // With its box: Bandcamp's click handler only answers to ".preference-container .open-prefs".
        const holder = manage.closest(".preference-container");
        holder?.classList.add("bct-fg-manage-box");
        side.append(holder ?? manage);
      }
    }
    alignSide();
  }

  // The column starts where the "new releases" tab's text does (new-releases.js draws that tab;
  // its place depends on the widths of the tabs before it). Without it: the row's right end.
  function alignSide() {
    if (!side) return;
    const tab = document.querySelector("li.bct-nr-tab .tab-title");
    const target = tab?.getBoundingClientRect();
    if (!target?.width) {
      side.style.marginLeft = "";
      side.classList.remove("bct-fg-side-aligned");
      return;
    }
    side.classList.add("bct-fg-side-aligned");
    side.style.marginLeft = "0px";
    const natural = side.getBoundingClientRect().left;
    side.style.marginLeft = `${Math.max(0, Math.round(target.left - natural))}px`;
    alignVisibility();
  }

  // "Genres you follow are: public" ends where the rightmost genre shown does (asked 2026-12-09):
  // moved sideways from its place in the column (position: relative, so "manage genres" and the
  // row stay put), never past the row's left end. Measured again as the list, the row and the
  // window change.
  function alignVisibility() {
    if (!visibility || !side?.contains(visibility) || !box) return;
    const rights = [...box.querySelectorAll(".followeer")].filter((n) => n.getClientRects().length).map((n) => n.getBoundingClientRect().right);
    visibility.style.removeProperty("left");
    if (!rights.length) return visibility.style.removeProperty("position");
    const place = visibility.getBoundingClientRect();
    const shift = Math.round(Math.max(Math.max(...rights) - place.right, bar.getBoundingClientRect().left - place.left));
    visibility.style.setProperty("position", "relative", "important");
    if (shift) visibility.style.setProperty("left", `${shift}px`, "important");
  }

  // Everyone, or the matches of the box, in place of Bandcamp's list and its "view all".
  function showAll() {
    const needle = fold(bar.input.value);
    const list = needle ? all.filter((g) => fold(g.display_name).includes(needle)) : all;
    results.replaceChildren(...list.map(itemElement));
    box.classList.add("bct-fs-searching");
    bar.status.textContent = needle ? `${list.length.toLocaleString()} of ${all.length.toLocaleString()}` : `${all.length.toLocaleString()} genres`;
  }

  async function search() {
    if (all) {
      showAll();
      return;
    }
    if (!fold(bar.input.value)) return; // Bandcamp's list stays until the whole list is known
    bar.status.textContent = "Loading the genres followed…";
    const list = await loadAndStore();
    if (!list) {
      bar.status.textContent = "Couldn't load the list of genres.";
      return;
    }
    all = list;
    showAll();
  }

  function hide() {
    box?.classList.remove("bct-fs-searching");
    results?.replaceChildren();
    if (bar) {
      bar.input.value = "";
      bar.status.textContent = "";
    }
  }

  async function start() {
    box ??= document.getElementById("following-genres-container");
    if (!box || !pageData().fan_data?.fan_id) return;
    build();
    if (all) {
      showAll();
      return;
    }
    const known = await cached().catch(() => null);
    if (known) {
      all = known;
      showAll();
      return;
    }
    // Not stored yet: read it when the genres are looked at, then show them all.
    if (box.dataset.bctWatched) return;
    box.dataset.bctWatched = "1";
    const later = () => loadAndStore().then((list) => {
      if (!list) return;
      all = list;
      showAll();
    });
    document.querySelector('li[data-tab="following-genres"]')?.addEventListener("click", later, { once: true });
    box.querySelector(".show-more")?.addEventListener("click", later, { once: true });
  }

  Toolkit.follow("newReleasesTab", (settings) => {
    if (!settings.enabled) {
      hide();
      return;
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  });
})();
