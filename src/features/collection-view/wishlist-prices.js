// Prices on the wishlist tab of your profile page, while the collection toolkit view is on: a
// line under each item in Bandcamp's own wishlist grid, worded as in the new releases tab
// ("£7 or more", "Name your price", "Free"…). From the release details the extension keeps
// (background/releases.js, 30 days, shared with the other features), asked for as items come
// into view, one at a time; a network request is followed by a pause.
(() => {
  const root = document.documentElement;
  const PAUSE = 500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const on = () => root.hasAttribute("data-bct-cview");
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

  function start() {
    const list = document.getElementById("wishlist-items");
    if (!list) return;
    watchItems(list);
    // Bandcamp adds more items as you scroll.
    new MutationObserver(() => watchItems(list)).observe(list, { childList: true, subtree: true });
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

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
