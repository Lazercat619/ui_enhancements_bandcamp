// Prices on the wishlist tab of your profile page, while the collection toolkit view is on: a
// line under each item in Bandcamp's own wishlist grid, worded as in the new releases tab
// ("£7 or more", "Name your price", "Free"…). From the release details the extension keeps
// (background/releases.js, kept until cleared in the hub, shared with the other features), asked for as items come
// into view, one at a time; a network request is followed by a pause.
(() => {
  const root = document.documentElement;
  const PAUSE = 500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Not while the toolkit view shows the wishlist (collection-view.js, data-bct-wview-ready):
  // Bandcamp's grid is hidden then, and the view has the prices.
  // Only on your own wishlist: another fan's isn't read until you ask (Scan), so its prices aren't
  // either.
  const own = () => {
    try {
      return Boolean(JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}").fan_data?.is_own_page);
    } catch {
      return false;
    }
  };
  const on = () => root.hasAttribute("data-bct-cview") && !root.hasAttribute("data-bct-wview-ready");
  const ask = (message) => browser.runtime.sendMessage(message).then((answer) => {
    if (answer?.error) throw new Error(answer.error);
    return answer;
  });

  // Band IDs of the first items, from the page's data (later batches come without them).
  let bandIds = null;
  function bandIdOf(key) {
    if (!bandIds) {
      bandIds = {};
      try {
        const data = JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
        for (const item of Object.values(data.item_cache?.wishlist ?? {})) {
          if (item?.band_id) bandIds[`${item.tralbum_type}${item.tralbum_id}`] = String(item.band_id);
        }
      } catch {
        // no page data
      }
    }
    return bandIds[key] ?? "";
  }

  const keyOf = (li) => {
    const type = li.dataset.tralbumtype;
    const id = li.dataset.tralbumid;
    return (type === "a" || type === "t") && /^\d+$/.test(id ?? "") ? `${type}${id}` : null;
  };

  const queue = [];
  let running = false;

  async function run() {
    if (running) return;
    running = true;
    while (queue.length) {
      const li = queue.shift();
      const key = keyOf(li);
      let network = false;
      let price = null;
      try {
        let bandId = bandIdOf(key);
        let answer;
        try {
          // Without a band ID: answered from storage when the details are already kept.
          answer = await ask({ type: "release:get", key, bandId });
        } catch (err) {
          const url = li.querySelector("a.item-link")?.href ?? li.querySelector("a[href]")?.href;
          if (bandId || !url) throw err;
          bandId = (await ask({ type: "release:bandId", url })).bandId;
          answer = await ask({ type: "release:get", key, bandId });
          network = true;
        }
        network ||= answer.network;
        price = answer.entry.price ?? null;
      } catch {
        // left without a price
      }
      show(li, price);
      if (network && queue.length) await sleep(PAUSE);
    }
    running = false;
  }

  function show(li, price) {
    const text = ReleaseFormat.priceLabel(price);
    if (!text || li.querySelector(".bct-wl-price")) return;
    const line = document.createElement("div");
    line.className = "bct-wl-price";
    line.textContent = text;
    const place = li.querySelector(".collection-title-details") ?? li.querySelector(".collection-item-details-container");
    if (place) place.after(line);
    else li.append(line);
  }

  const watcher = new IntersectionObserver((seen) => {
    if (!on()) return; // asked again once the view is on and they scroll back into view
    for (const entry of seen) {
      if (!entry.isIntersecting) continue;
      watcher.unobserve(entry.target);
      if (keyOf(entry.target)) {
        queue.push(entry.target);
        run();
      }
    }
  }, { rootMargin: "300px 0px" });

  const watched = new WeakSet();
  function watchItems(list) {
    for (const li of list.querySelectorAll("li.collection-item-container")) {
      if (watched.has(li)) continue;
      watched.add(li);
      watcher.observe(li);
    }
  }

  // Bandcamp's "Your wishlist is: [public]" menu (your own page) sits at the right of a box of
  // its own width; with the toolkit view on, it's moved onto the toolkit bar's row ("N items ·
  // updated …", Refresh), at the bar's right end, as the window and the list change.
  let home = null; // where Bandcamp put the menu
  function alignVisibility(list) {
    const menu = document.querySelector(".wishlist-visibility-container");
    if (!menu) return;
    // The toolkit's own wishlist (collection-view.js), not Bandcamp's grid with prices.
    const bar = document.querySelector("#wishlist-grid .bct-cv-bar");
    if (root.hasAttribute("data-bct-wview-ready") && bar) {
      if (menu.parentElement !== bar) {
        home ??= { parent: menu.parentElement, next: menu.nextSibling };
        menu.classList.add("bct-wl-visibility");
        bar.append(menu);
      }
    } else if (home && menu.parentElement !== home.parent && home.parent.isConnected) {
      menu.classList.remove("bct-wl-visibility");
      home.parent.insertBefore(menu, home.next?.parentNode === home.parent ? home.next : null);
    }
  }

  function start() {
    const list = document.getElementById("wishlist-items");
    if (!list || !own()) return;
    let aligning = false; // once a frame at most
    const align = () => {
      if (aligning) return;
      aligning = true;
      requestAnimationFrame(() => { aligning = false; alignVisibility(list); });
    };
    new ResizeObserver(align).observe(list);
    document.querySelector('li[data-tab="wishlist"]')?.addEventListener("click", align);
    new MutationObserver(align).observe(root, { attributes: true, attributeFilter: ["data-bct-cview", "data-bct-wview-ready"] });
    new MutationObserver(align).observe(document.body, { childList: true, subtree: true }); // the bar is built later
    align();
    watchItems(list);
    // Bandcamp adds more items as you scroll.
    new MutationObserver(() => { watchItems(list); align(); }).observe(list, { childList: true, subtree: true });
    // The view turned on: look again at the items not priced yet.
    new MutationObserver(() => {
      if (!on()) return;
      for (const li of list.querySelectorAll("li.collection-item-container")) {
        if (li.querySelector(".bct-wl-price") || queue.includes(li)) continue;
        watcher.unobserve(li);
        watcher.observe(li);
      }
    }).observe(root, { attributes: true, attributeFilter: ["data-bct-cview"] });
  }

  // A wishlist item's title (Bandcamp's link opens a new tab) opens the release in this tab, while
  // the view is on. Ctrl / Shift / middle click still open a new one.
  document.addEventListener("click", (event) => {
    if (!on() || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.("#wishlist-items a.item-link[href]");
    if (link?.target === "_blank") link.removeAttribute("target");
  }, true);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
