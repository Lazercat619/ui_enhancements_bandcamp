// "send as gift" under each item in Bandcamp's own wishlist grid, on another fan's wishlist
// (collectionView.showGiftLink, 2026-12-20). The toolkit view draws its own link on its items
// (collection-view.js); this is for the grid Bandcamp shows when that view isn't (the fan's
// wishlist not scanned yet).
(() => {
  let fan = null; // the wishlist's owner, from the page's data
  try {
    const data = JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    if (data.fan_data && !data.fan_data.is_own_page) {
      fan = { id: data.fan_data.fan_id, name: data.fan_data.username || location.pathname.split("/")[1] || "" };
    }
  } catch {
    // no page data
  }
  if (!fan?.id || !fan.name) return;

  let wanted = false;
  let list = null;

  function addTo(li) {
    if (li.querySelector(".bct-gift")) return;
    const url = li.querySelector("a.item-link")?.href ?? li.querySelector("a[href]")?.href;
    if (!url) return;
    const href = Wishlist.giftLink(url, fan.id, fan.name);
    if (!href) return;
    const link = document.createElement("a");
    link.className = "bct-gift";
    link.textContent = "send as gift";
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    li.append(link);
  }

  function update() {
    if (!list) return;
    if (wanted) for (const li of list.querySelectorAll("li.collection-item-container")) addTo(li);
    else for (const link of list.querySelectorAll(".bct-gift")) link.remove();
  }

  function start() {
    list = document.getElementById("wishlist-items");
    if (!list) return;
    update();
    // Bandcamp adds more items as you scroll or press "view all".
    new MutationObserver(() => { if (wanted) update(); }).observe(list, { childList: true, subtree: true });
  }

  Toolkit.follow("collectionView", (settings) => {
    wanted = Boolean(settings.enabled && settings.showGiftLink);
    update();
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
