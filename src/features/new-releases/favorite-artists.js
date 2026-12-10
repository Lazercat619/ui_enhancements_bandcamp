// Favorite artists: a ☆ on the corner of each artist's and label's picture in the "following"
// tab of your own profile page; a click marks or unmarks it. The new releases tab can then show only releases from
// your favorites. Kept in storage.local "favoriteArtists" = { "<band id>": { name, url, at } }
// (at: when marked; url: the artist's address, since 2026-12-10). The star on the artist's own
// pages (artist-star.js) adds label too, which this list doesn't show.
// Bandcamp draws each followed artist as li#follow-grid-item-band_<band id> (checked
// 2026-12-08 in its fan/follow/followeer_item template).
(() => {
  const KEY = "favoriteArtists";
  // Bandcamp's items, and the search's matches (following-search.js: data-bct-band).
  const ITEM = 'li[id^="follow-grid-item-band_"], [data-bct-band]';
  let favorites = {};
  let enabled = false;
  let list = null; // #following-bands-container

  // The artist's address (https://name.bandcamp.com or their own domain), from the item's link.
  function addressOf(li) {
    try {
      return new URL(li.querySelector("a[href]")?.href ?? "").origin;
    } catch {
      return "";
    }
  }
  const bandIdOf = (li) => li.dataset.bctBand ?? li.id.slice("follow-grid-item-band_".length);

  function paint(li) {
    const id = bandIdOf(li);
    let star = li.querySelector(".bct-fa-star");
    if (!star) {
      star = document.createElement("button");
      star.type = "button";
      star.className = "bct-fa-star";
      // On the picture's bottom-right corner (a 70 px square in Bandcamp's styles).
      (li.querySelector(".fan-image") ?? li).append(star);
    }
    const name = li.querySelector(".fan-username")?.textContent.trim() || "this artist";
    const on = Boolean(favorites[id]);
    // Drawn by the stylesheet (a mask, by aria-pressed), not a text glyph: a font's ★ sits off
    // centre in a round button (as artist-star.js).
    star.textContent = "";
    star.setAttribute("aria-pressed", String(on));
    star.setAttribute("aria-label", `Favorite artist: ${name}`);
    star.title = on ? "Unmark as favorite" : "Mark as a favorite";
  }

  function paintAll() {
    if (!list) return;
    for (const li of list.querySelectorAll(ITEM)) paint(li);
  }

  async function toggle(li) {
    const id = bandIdOf(li);
    const { [KEY]: stored = {} } = await browser.storage.local.get(KEY);
    if (stored[id]) delete stored[id];
    else stored[id] = { name: li.querySelector(".fan-username")?.textContent.trim() ?? "", url: addressOf(li), at: Date.now() };
    favorites = stored;
    paint(li);
    await browser.storage.local.set({ [KEY]: stored });
  }

  function pageData() {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    } catch {
      return {};
    }
  }

  async function start() {
    if (list || !pageData().fan_data?.is_own_page) return;
    list = document.getElementById("following-bands-container");
    if (!list) return;
    ({ [KEY]: favorites = {} } = await browser.storage.local.get(KEY));
    paintAll();
    // Bandcamp adds artists as you scroll or click "view all".
    new MutationObserver((records) => {
      if (enabled && records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && !n.classList?.contains("bct-fa-star")))) paintAll();
    }).observe(list, { childList: true, subtree: true });
    list.addEventListener("click", (event) => {
      const star = event.target.closest?.(".bct-fa-star");
      if (!star || !enabled) return;
      event.preventDefault();
      event.stopPropagation();
      toggle(star.closest(ITEM));
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[KEY]) return;
      favorites = changes[KEY].newValue ?? {};
      paintAll();
    });
  }

  Toolkit.follow("newReleasesTab", (settings) => {
    enabled = Boolean(settings.enabled);
    document.documentElement.toggleAttribute("data-bct-fav-artists", enabled);
    if (!enabled) return;
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  });
})();
