// Another fan's wishlist tab (Bandcamp's own grid, while the collection toolkit view is on),
// logged in: your Listened mark in each cover's top-left corner, the same mark as the toolkit
// view's covers on their collection and the discography table's Listened column
// (shared/marks.js). Ticked for you on releases you own and have played in the extension's
// player, unless you unticked it (l: false), as there. Shown while the view is on (html[data-bct-cview]); styles in collection-view.css.
(() => {
  const state = { me: null, marks: {}, plays: {}, owned: new Set() };

  const keyOf = (li) => {
    const type = li.dataset.tralbumtype;
    const id = li.dataset.tralbumid;
    return (type === "a" || type === "t") && /^\d+$/.test(id ?? "") ? `${type}${id}` : null;
  };
  const playedOwned = (key) => Boolean(state.owned.has(key) && state.plays[key]?.n);
  function isListened(key) {
    const mark = state.marks[key]?.l;
    return mark === undefined ? playedOwned(key) : mark;
  }

  function paint(box) {
    const key = box.dataset.key;
    box.checked = isListened(key);
    box.title = !box.checked ? "Mark as listened"
      : state.marks[key]?.l === undefined ? "Listened: you own this and have played it in the extension's player (click to untick)"
      : "Listened (click to untick)";
  }
  const paintAll = () => document.querySelectorAll("#wishlist-items .bct-wl-listened").forEach(paint);

  function addBoxes(list) {
    for (const li of list.querySelectorAll("li.collection-item-container")) {
      const art = li.querySelector(".collection-item-art-container");
      const key = keyOf(li);
      if (!art || !key || art.querySelector(".bct-wl-listened")) continue;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.className = "bct-wl-listened";
      box.dataset.key = key;
      box.setAttribute("aria-label", `Listened: ${li.dataset.title || li.querySelector(".collection-item-title")?.textContent.trim() || ""}`);
      // Its own click only: not the cover's (which plays) nor Bandcamp's handlers on the item.
      box.addEventListener("click", (event) => event.stopPropagation());
      box.addEventListener("change", () => {
        // Unticking one that's ticked for you is remembered (l: false), as in the discography table.
        Marks.set(key, "l", box.checked, { keepFalse: playedOwned(key) }).catch(() => paint(box));
      });
      paint(box);
      art.append(box); // beside the cover's link, not inside it
    }
  }

  async function start() {
    const list = document.getElementById("wishlist-items");
    let blob = {};
    try { blob = JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}"); } catch { /* no page data */ }
    state.me = blob.identities?.fan?.id ?? null;
    // Another fan's page, logged in; your own wishlist is the toolkit view's.
    if (!list || !state.me || blob.fan_data?.is_own_page) return;
    const { plays, library } = await browser.storage.local.get(["plays", "library"]);
    state.plays = plays ?? {};
    if (library?.fanId === state.me) state.owned = new Set(library.owned ?? []);
    state.marks = await Marks.load();
    addBoxes(list);
    // Bandcamp adds more items as you scroll.
    new MutationObserver(() => addBoxes(list)).observe(list, { childList: true, subtree: true });
    Marks.watch((marks) => {
      state.marks = marks;
      paintAll();
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.plays) state.plays = changes.plays.newValue ?? {};
      const lib = changes.library?.newValue;
      if (lib?.fanId === state.me) state.owned = new Set(lib.owned ?? []);
      if (changes.plays || lib) paintAll();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
