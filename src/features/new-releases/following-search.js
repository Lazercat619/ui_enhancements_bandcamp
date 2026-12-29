// Search in the "following" tab's artists & labels: a box above the list that finds artists and
// labels by name among everyone followed, not only the ones Bandcamp has drawn so far (it adds
// 20 at a time as you scroll). The whole list comes from Bandcamp's own request for it
// (fancollection following_bands, 500 a batch, checked 2026-12-08), when you first type, and is
// kept in storage.local ("following:<fan id>" for yours, "otherfollowing:<fan id>" for another
// fan's) until the page's count of artists & labels differs, or for yours a day has passed (an
// unfollow and a follow leave the count as it was); another fan's is kept until cleared in the
// hub or unused for the hub's setting (background/cache-expiry.js). Matches are drawn with
// Bandcamp's item classes in place of its list, and get the
// favorite star (favorite-artists.js). Once the list is known (stored and current when the page
// opens, or loaded by a search), everyone is shown at once in place of Bandcamp's list and its
// "view all" button; before that, an empty box leaves Bandcamp's list as it is.
(() => {
  const API = "https://bandcamp.com/api/fancollection/1/following_bands";
  const CACHE_VERSION = 1;
  const MAX_AGE = 24 * 60 * 60 * 1000;
  let enabled = false;
  let box = null; // #following-bands-container
  let ui = null;
  let all = null; // the followed artists, once loaded
  let loading = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  // Accents and case ignored, as in the collection toolkit view's sorts.
  const fold = (text) => String(text ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

  function pageData() {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    } catch {
      return {};
    }
  }

  async function loadAll(fanId) {
    const list = [];
    let token = `${Math.floor(Date.now() / 1000)}:0`;
    for (let batch = 0; batch < 40; batch++) {
      const response = await Platform.pageFetch(API, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fan_id: fanId, older_than_token: token, count: 500 }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const found = data.followeers ?? [];
      list.push(...found);
      if (!data.more_available || !found.length || !data.last_token) break;
      token = data.last_token;
    }
    // Only what's drawn, to keep the stored copy small.
    return list.map(({ band_id, name, image_id, art_id, url_hints, location }) => ({ band_id, name, image_id, art_id, url_hints, location }));
  }

  function cacheInfo() {
    const data = pageData();
    const fanId = data.fan_data?.fan_id;
    return {
      fanId,
      count: data.following_bands_data?.item_count ?? null,
      key: `${data.fan_data?.is_own_page ? "following" : "otherfollowing"}:${fanId}`,
    };
  }
  const withKeys = (list) => list.map((a) => ({ ...a, key: fold(a.name) }));

  // The stored list when its count matches the page's and (yours) it's under a day old, else null.
  async function cached() {
    const { count, key } = cacheInfo();
    const { [key]: stored } = await browser.storage.local.get(key);
    const young = key.startsWith("other") || Date.now() - stored?.fetched < MAX_AGE;
    const usable = stored?.v === CACHE_VERSION && count != null && stored.count === count && young;
    // Another fan's list is other data: using it is a use (background/cache-expiry.js).
    if (usable && key.startsWith("other")) browser.runtime.sendMessage({ type: "cache:used", keys: [key] }).catch(() => {});
    return usable ? withKeys(stored.list) : null;
  }

  // The stored list, or the list from Bandcamp, then stored.
  async function followed() {
    const known = await cached();
    if (known) return known;
    const { fanId, count, key } = cacheInfo();
    const list = await loadAll(fanId);
    await browser.storage.local.set({ [key]: { v: CACHE_VERSION, fetched: Date.now(), count, list, ...(key.startsWith("other") ? { username: location.pathname.split("/")[1] ?? "" } : {}) } });
    return withKeys(list);
  }

  function bandUrl(a) {
    if (a.url_hints?.custom_domain) return `https://${a.url_hints.custom_domain}/music`;
    if (a.url_hints?.subdomain) return `https://${a.url_hints.subdomain}.bandcamp.com/music`;
    return null;
  }
  function pictureUrl(a) {
    if (a.image_id) return `https://f4.bcbits.com/img/${String(a.image_id).padStart(10, "0")}_3.jpg`;
    if (a.art_id) return `https://f4.bcbits.com/img/a${String(a.art_id).padStart(10, "0")}_3.jpg`;
    return null;
  }

  // One artist as Bandcamp draws it (fan/follow/followeer_item), without its follow button.
  function itemElement(a) {
    const li = el("div", `followeer followeer-item-container bct-fs-item${pictureUrl(a) ? "" : " no-image"}`);
    li.setAttribute("role", "listitem");
    li.dataset.bctBand = String(a.band_id);
    const url = bandUrl(a);
    const image = el("div", "fan-image");
    const imageLink = el("a");
    if (url) imageLink.href = url;
    const src = pictureUrl(a);
    if (src) {
      const img = el("img");
      img.src = src;
      img.alt = "";
      img.loading = "lazy";
      imageLink.append(img);
    }
    image.append(imageLink);
    const info = el("div", "fan-info");
    const inner = el("div", "fan-info-inner");
    const name = el("a", "fan-username", a.name);
    if (url) name.href = url;
    inner.append(name, el("div", "fan-location", a.location ?? ""));
    info.append(inner);
    li.append(image, info);
    return li;
  }

  // Once the whole list is known (stored, or loaded by a search), it's shown in place of
  // Bandcamp's, all at once (no "view all" button), and the box narrows it.
  function showAll() {
    box.classList.add("bct-fs-searching");
    ui.results.replaceChildren(...all.map(itemElement));
    ui.status.textContent = `${all.length.toLocaleString()} artists & labels`;
  }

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

  async function search() {
    const needle = fold(ui.input.value);
    if (!needle) {
      if (all) {
        showAll();
        return;
      }
      box.classList.remove("bct-fs-searching");
      ui.results.replaceChildren();
      ui.status.textContent = "";
      return;
    }
    box.classList.add("bct-fs-searching");
    if (!all) {
      ui.status.textContent = "Loading everyone you follow…";
      try {
        loading ??= followed();
        all = await loading;
      } catch (err) {
        loading = null;
        ui.status.textContent = `Couldn't load the list: ${err.message}.`;
        return;
      }
      if (fold(ui.input.value) !== needle) return search(); // typed on meanwhile
    }
    const matches = all.filter((a) => a.key.includes(needle));
    ui.results.replaceChildren(...matches.map(itemElement));
    ui.status.textContent = `${matches.length.toLocaleString()} of ${all.length.toLocaleString()}`;
  }

  function build() {
    const inner = box.querySelector(".inner") ?? box;
    const bar = el("div", "bct-fs-bar");
    const input = el("input", "bct-fs-search");
    input.type = "search";
    input.placeholder = "Search artists & labels…";
    input.setAttribute("aria-label", "Search the artists and labels followed");
    const status = el("span", "bct-fs-status");
    status.setAttribute("aria-live", "polite");
    bar.append(SearchClear.wrap(input), status);
    // Not a list element nor Bandcamp's followeer-grid class: its own script adds its items to
    // the box's list, and mixed in here they'd show with their follow buttons among ours.
    const results = el("div", "bct-fs-results");
    results.setAttribute("role", "list");
    keepOwn(results);
    inner.prepend(bar, results);
    // Bandcamp's native list: point artist names at the discography, including as items load.
    // Whether they open in this tab is the player's "same tab" option (same-tab-links.js).
    const fixNames = (root) => {
      for (const link of root.querySelectorAll?.("a.fan-username") ?? []) {
        if (!link.href) continue;
        try { link.href = `${new URL(link.href).origin}/music`; } catch {}
      }
    };
    fixNames(box);
    new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => {
      if (node.nodeType === Node.ELEMENT_NODE) fixNames(node.matches?.("a.fan-username") ? node.parentElement : node);
    }))).observe(box, { childList: true, subtree: true });
    let timer = null;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(search, 150);
    });
    ui = { bar, input, status, results };
  }

  async function start() {
    if (ui) {
      if (all && !fold(ui.input.value)) showAll(); // switched on again
      return;
    }
    box = document.getElementById("following-bands-container");
    if (!box || !pageData().fan_data?.fan_id) return;
    build();
    // Already stored and current: everyone at once, without Bandcamp's "view all".
    const known = await cached().catch(() => null);
    if (known && !all) {
      all = known;
      if (!fold(ui.input.value)) showAll();
    }
  }

  Toolkit.follow("newReleasesTab", (settings) => {
    enabled = Boolean(settings.enabled);
    document.documentElement.toggleAttribute("data-bct-following-search", enabled);
    if (!enabled) {
      if (ui) {
        ui.input.value = "";
        box.classList.remove("bct-fs-searching");
        ui.results.replaceChildren();
        ui.status.textContent = "";
      }
      return;
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  });
})();
