// Custom album page layout (the hub's switch for album and track pages, id supporterCards):
// changes to Bandcamp's album and track pages beyond the supporter cards. Bandcamp's album page
// (checked 2026-12-08): #name-section (title, artist), then #trackInfoInner > .inline_player,
// ul.tralbumCommands (buy and share), table#track_table, about, credits, license, and at the
// end h3.tags-label with div.tralbum-tags (the genre and place tags).
// - The track list right under the player (and the player bar's "+ Add Album to Queue" row,
//   which player-bar.js puts after .inline_player), above the buy and share section.
// - The tags at the top, right under the title and artist.
// - The album's total length under the track list.
// - On a release you own, a "Download album" (or track) button in the digital item, under
//   "Download available in …", to Bandcamp's download page (where the format is chosen). The
//   page's address comes from your collection's cache (collection-view.js: "collection:<fanId>"
//   items' d, Bandcamp's redownload_urls), for the fan in "library" (background/releases.js);
//   without it (collection never cached) there is no button.
// Each moved element goes back to its place when the setting is turned off.
(() => {
  if (window !== window.top) return;
  const homes = new Map(); // moved element → a marker where it was

  // Moves `node` to just after `after`, remembering where it was.
  function move(node, after) {
    if (!node || !after || after.nextSibling === node) return;
    if (!homes.has(node)) {
      const marker = document.createComment("bct moved");
      node.before(marker);
      homes.set(node, marker);
    }
    after.after(node);
  }

  function putBack() {
    for (const [node, marker] of homes) if (marker.isConnected) marker.replaceWith(node);
    homes.clear();
  }

  function trackListUp() {
    const player = document.querySelector("#trackInfoInner > .inline_player");
    const table = document.getElementById("track_table");
    if (!player || !table || table.parentElement !== player.parentElement) return;
    // After the player, and after the queue row if it's already there.
    const after = player.nextElementSibling?.classList.contains("bct-pb-row") ? player.nextElementSibling : player;
    if (after.nextElementSibling !== table) move(table, after);
  }

  // The album's total length, under the track list: the tracks' durations from the page's
  // release data (script[data-tralbum]), else from the list's own times.
  function totalSeconds() {
    try {
      const data = JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null");
      const tracks = data?.trackinfo || [];
      if (tracks.length) return { seconds: tracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0), count: tracks.length };
    } catch {}
    const times = [...document.querySelectorAll("#track_table .title .time")].map((t) => t.textContent.trim()).filter(Boolean);
    const seconds = times.reduce((sum, time) => sum + time.split(":").reduce((acc, part) => acc * 60 + Number(part), 0), 0);
    return { seconds, count: times.length };
  }

  function formatLength(seconds) {
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const pad = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }

  function showTotal() {
    const table = document.getElementById("track_table");
    if (!table) return;
    let total = document.querySelector(".bct-album-total");
    if (!total) {
      const { seconds } = totalSeconds();
      if (!seconds) return;
      total = document.createElement("div");
      total.className = "bct-album-total secondaryText";
      total.textContent = `Total Duration: ${formatLength(seconds)}`;
    }
    if (table.nextElementSibling !== total) table.after(total);
  }

  // ---- Download button on releases you own ----

  let downloadPage; // undefined: not looked up yet; null: none
  let releaseKind = "album";
  async function findDownloadPage() {
    if (downloadPage !== undefined) return downloadPage;
    downloadPage = null;
    try {
      const data = JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null");
      if (!data?.id) return null;
      releaseKind = data.item_type === "track" ? "track" : "album";
      const key = `${releaseKind === "track" ? "t" : "a"}${data.id}`;
      // Your collection's cache: by the fan in "library", else whichever "collection:" there is.
      const { library } = await browser.storage.local.get("library");
      let cache;
      if (library?.fanId) {
        const cacheKey = `collection:${library.fanId}`;
        ({ [cacheKey]: cache } = await browser.storage.local.get(cacheKey));
      } else {
        const all = await browser.storage.local.get(null);
        cache = Object.entries(all).find(([k]) => k.startsWith("collection:"))?.[1];
      }
      downloadPage = cache?.items?.find((item) => item.k === key)?.d || null;
    } catch {
      downloadPage = null;
    }
    return downloadPage;
  }

  async function showDownload() {
    const digital = document.querySelector(".buyItem.digital");
    if (!digital?.querySelector(".you-own-this") || digital.querySelector(".bct-album-download")) return;
    const url = await findDownloadPage();
    if (!url || !enabled || digital.querySelector(".bct-album-download")) return;
    const row = document.createElement("h4");
    row.className = "ft compound-button bct-album-download";
    const link = document.createElement("a");
    link.className = "download-link buy-link";
    link.href = url;
    link.textContent = `Download ${releaseKind}`;
    link.title = "Bandcamp's download page, to choose the format";
    row.append(link);
    const quality = digital.querySelector(".audio-quality");
    if (quality) quality.after(row);
    else (digital.querySelector(":scope > .ft") ?? digital.lastElementChild)?.before(row);
  }

  function tagsUp() {
    const name = document.getElementById("name-section");
    // The one showing, should Bandcamp's script have made another (else the first).
    const all = [...document.querySelectorAll(".tralbum-tags")];
    const tags = all.find((t) => t.getClientRects().length) ?? all[0];
    if (!name || !tags) return;
    const label = tags.previousElementSibling?.matches("h3.tags-label") ? tags.previousElementSibling
      : document.querySelector("h3.tags-label");
    if (label) {
      move(label, name);
      move(tags, label);
    } else move(tags, name);
    document.documentElement.toggleAttribute("data-bct-album-tags-up", true);
  }

  // Bandcamp's own script reworks the page after it loads (it turns the tags into their "Tags"
  // form and puts them back at the end), so the moves are made again whenever the page changes
  // (once a frame at most; each is skipped when things are already in place).
  let enabled = false;
  let queued = false;
  new MutationObserver(() => {
    if (!enabled || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (enabled) arrange();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });

  function arrange() {
    trackListUp();
    showTotal();
    showDownload();
    tagsUp();
  }

  function start(settings) {
    enabled = Boolean(settings.enabled);
    // Marks an album or track page with the setting on, for album-page.css.
    document.documentElement.toggleAttribute("data-bct-album", enabled && Boolean(document.querySelector(".trackView #name-section")));
    if (!enabled) {
      document.documentElement.toggleAttribute("data-bct-album-tags-up", false);
      document.querySelector(".bct-album-total")?.remove();
      document.querySelector(".bct-album-download")?.remove();
      putBack();
      return;
    }
    arrange();
  }

  Toolkit.follow("supporterCards", (settings) => {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => start(settings), { once: true });
    else start(settings);
  });
})();
