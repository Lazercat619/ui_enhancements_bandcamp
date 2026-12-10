// Custom album page layout (the hub's switch for album and track pages, id supporterCards):
// changes to Bandcamp's album and track pages beyond the supporter cards. Bandcamp's album page
// (checked 2026-12-08): #name-section (title, artist), then #trackInfoInner > .inline_player,
// ul.tralbumCommands (buy and share), table#track_table, about, credits, license, and at the
// end h3.tags-label with div.tralbum-tags (the genre and place tags).
// - The track list right under the player (and the player bar's "+ Add Album to Queue" row and
//   Edit playlists' "+ Add Album to Playlist" row, which player-bar.js and playlists.js put
//   after .inline_player), above the buy and share section.
// - The tags at the top, right under the title and artist.
// - The album's total length under the track list.
// - On a release you own, a "Download album" (or track) button under the total length (a track
//   page, with no total: in the digital item, under "Download available in …"), to Bandcamp's
//   download page (where the format is chosen). The page's address comes from your collection's cache (collection-view.js: "collection:<fanId>"
//   items' d, Bandcamp's redownload_urls), for the fan in "library" (background/releases.js);
//   without it (collection never cached) there is no button.
// - On a release you own, a favorite star on the cover's bottom right corner (you own it when
//   Bandcamp shows "♥ You own this": span#purchased-msg, drawn by its script in li#collect-item): the same favorites as the discography table and the collection view
//   (shared/marks.js, "f").
// - On an album you own, under the total length (and Download album), its favorite track with "set", as on your
//   collection page: a list of the album's tracks, saved to your Bandcamp collection (Bandcamp's
//   edit_collection_item, sent from a hidden bandcamp.com frame: shared/bandcamp-frame.js), and a
//   box for your comment on the album ("why", Bandcamp's "Why do you love this album?"), saved
//   with it. The comment is read fresh when "set" is clicked (background/releases.js,
//   collectionItem), so the box starts with what Bandcamp has.
// - On a release you own, no "buy track" link on each track row (Bandcamp's
//   td.download-col > .dl_link, "/track/…?action=download"; asked 2026-12-09): html gets
//   data-bct-album-owned, and album-page.css hides it.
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
    // After the player, and after the queue row and the playlist row (player-bar.js, playlists.js)
    // if they're there.
    let after = player;
    while (after.nextElementSibling?.matches(".bct-pb-row, .bct-pl-row")) after = after.nextElementSibling;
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
      total.className = "bct-album-total"; // the page's normal text colour, not Bandcamp's grey secondaryText
      total.textContent = `Total Duration: ${formatLength(seconds)}`;
    }
    if (table.nextElementSibling !== total) table.after(total);
  }

  // ---- Favorite track on albums you own ----

  function tralbum() {
    try {
      return JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null");
    } catch {
      return null;
    }
  }

  async function fanId() {
    const { library } = await browser.storage.local.get("library");
    if (library?.fanId) return library.fanId;
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}").identities?.fan?.id ?? null;
    } catch {
      return null;
    }
  }

  let favState = null; // { fan, key, why, favTrack, custom } once read; false: not shown here
  let favLooking = false;

  async function lookUpFavorite() {
    if (favLooking || favState !== null) return;
    favLooking = true;
    try {
      const data = tralbum();
      const fan = await fanId();
      if (!data?.id || data.item_type !== "album" || !fan) { favState = false; return; }
      const key = `a${data.id}`;
      const item = await browser.runtime.sendMessage({ type: "collection:item", fanId: fan, key, title: data.current?.title ?? "" });
      if (item?.error || !item?.found) { favState = false; return; }
      favState = { fan, key, why: item.why, favTrack: item.favTrack, custom: item.custom };
      if (enabled) showFavTrack();
    } catch {
      favState = false;
    } finally {
      favLooking = false;
    }
  }

  function albumTracks() {
    return (tralbum()?.trackinfo ?? [])
      .map((t) => ({ id: t.track_id ?? t.id, title: t.title ?? "", num: t.track_num }))
      .filter((t) => t.id != null);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // The artist's colours (Bandcamp's #custom-design-rules-style data-design: body_color,
  // text_color, link_color, secondary_text_color, as hex without "#"), for the editor's list,
  // comment box and Save button.
  function themeColors(box) {
    let design = {};
    try {
      design = JSON.parse(document.getElementById("custom-design-rules-style")?.dataset.design || "{}");
    } catch {}
    const hex = (v) => (/^[0-9a-f]{6}$/i.test(v ?? "") ? `#${v}` : null);
    const set = (name, value) => { if (value) box.style.setProperty(name, value); };
    set("--bct-fav-bg", hex(design.body_color) ?? hex(design.bg_color));
    set("--bct-fav-text", hex(design.text_color));
    set("--bct-fav-link", hex(design.link_color));
    set("--bct-fav-line", hex(design.secondary_text_color));
  }

  function showFavTrack() {
    const owned = document.getElementById("purchased-msg");
    if (!owned?.getClientRects().length) return;
    if (favState === null) { lookUpFavorite(); return; }
    if (!favState) return;
    const after = document.querySelector(".bct-album-total + .bct-album-download") ?? document.querySelector(".bct-album-total") ?? document.getElementById("track_table");
    if (!after) return;
    let box = document.querySelector(".bct-album-favtrack");
    if (!box) {
      box = el("div", "bct-album-favtrack");
      themeColors(box);
      fillFavTrack(box);
    }
    if (after.nextElementSibling !== box) after.after(box);
  }

  // Shows the favorite track and "set"; with `editing`, the list of tracks and Save / Cancel.
  function fillFavTrack(box, editing = false, status = "") {
    const tracks = albumTracks();
    const current = tracks.find((t) => String(t.id) === String(favState.favTrack));
    box.replaceChildren();
    // As Bandcamp's collection page: "favorite track" once you've picked one, else "featured track".
    box.append(el("span", "bct-fav-label", favState.custom ? "Favorite track: " : "Featured track: "));
    if (!editing) {
      box.append(el("span", "bct-fav-title", current?.title ?? "—"), " ");
      const set = el("button", "bct-fav-set", "set");
      set.type = "button";
      set.title = "Choose your favorite track of this album (saved to your Bandcamp collection)";
      set.addEventListener("click", () => openEditor(box, set));
      box.append(set);
    } else {
      const select = el("select", "bct-fav-select");
      select.setAttribute("aria-label", "Favorite track");
      for (const t of tracks) {
        const option = el("option", null, `${t.num ? `${t.num}. ` : ""}${t.title}`);
        option.value = String(t.id);
        option.selected = String(t.id) === String(favState.favTrack);
        select.append(option);
      }
      const why = el("textarea", "bct-fav-why");
      why.rows = 4;
      why.value = favState.why ?? "";
      why.placeholder = "Why do you love this album?";
      why.setAttribute("aria-label", "Why do you love this album? (your comment, shown on your collection)");
      const save = el("button", "bct-fav-save", "Save");
      save.type = "button";
      const cancel = el("button", "bct-fav-set", "cancel");
      cancel.type = "button";
      cancel.addEventListener("click", () => fillFavTrack(box));
      save.addEventListener("click", () => saveFavTrack(box, select.value, why.value, [select, why, save, cancel]));
      const buttons = el("div", "bct-fav-buttons");
      buttons.append(save, " ", cancel);
      box.append(select, why, buttons);
    }
    if (status) box.append(el("span", "bct-fav-status", ` ${status}`));
  }

  // "set": the comment is read again first, so the box shows what Bandcamp has now.
  async function openEditor(box, set) {
    set.disabled = true;
    try {
      const item = await browser.runtime.sendMessage({ type: "collection:item", fanId: favState.fan, key: favState.key, title: tralbum()?.current?.title ?? "" });
      if (item?.error || !item?.found) throw new Error("couldn't read the album in your collection");
      favState = { ...favState, why: item.why ?? "", favTrack: item.favTrack, custom: item.custom };
      fillFavTrack(box, true);
      box.querySelector(".bct-fav-select")?.focus();
    } catch (err) {
      fillFavTrack(box, false, `Couldn't open: ${err.message}.`);
    }
  }

  async function saveFavTrack(box, trackId, whyText, controls) {
    for (const c of controls) c.disabled = true;
    try {
      const item = { why: whyText.trim() };
      const answer = await BandcampFrame.post({
        key: favState.key,
        path: "api/collectionowner/1/edit_collection_item",
        json: true,
        fields: { fan_id: Number(favState.fan), item_id: Number(favState.key.slice(1)), item_type: "a", why: item.why ?? "", favtrack_item_id: Number(trackId) },
      });
      if (answer?.ok !== true) {
        console.warn("Favorite track: Bandcamp refused it:", answer);
        const why = BandcampFrame.reason(answer);
        throw new Error(why ? `Bandcamp answered “${why}”` : "Bandcamp didn't accept it");
      }
      favState = { ...favState, why: item.why, favTrack: Number(trackId), custom: true };
      fillFavTrack(box, false, "Saved.");
    } catch (err) {
      fillFavTrack(box, false, `Couldn't save: ${err.message}.`);
    }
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

  // Under the total length (asked 2026-12-09), above the favorite track; without a total (a track
  // page), in the digital item, under "Download available in …".
  async function showDownload() {
    const digital = document.querySelector(".buyItem.digital");
    let row = document.querySelector(".bct-album-download");
    if (!row) {
      if (!digital?.querySelector(".you-own-this")) return;
      const url = await findDownloadPage();
      if (!url || !enabled || document.querySelector(".bct-album-download")) return;
      row = document.createElement("h4");
      row.className = "ft compound-button bct-album-download";
      const link = document.createElement("a");
      link.className = "download-link buy-link";
      link.href = url;
      link.textContent = `Download ${releaseKind}`;
      link.title = "Bandcamp's download page, to choose the format";
      row.append(link);
    }
    const total = document.querySelector(".bct-album-total");
    if (total) {
      if (total.nextElementSibling !== row) total.after(row);
      return;
    }
    if (!digital || digital.contains(row)) return;
    const quality = digital.querySelector(".audio-quality");
    if (quality) quality.after(row);
    else (digital.querySelector(":scope > .ft") ?? digital.lastElementChild)?.before(row);
  }

  // ---- Favorite star on releases you own ----

  function releaseKey() {
    try {
      const data = JSON.parse(document.querySelector("script[data-tralbum]")?.dataset.tralbum || "null");
      return data?.id ? `${data.item_type === "track" ? "t" : "a"}${data.id}` : null;
    } catch {
      return null;
    }
  }

  let marks = {};
  function paintStar(star, key) {
    const on = Boolean(marks[key]?.f);
    // Only real changes: the page is watched, and each change arranges it again.
    if (star.textContent === (on ? "★" : "☆") && star.title) return;
    star.textContent = on ? "★" : "☆";
    star.classList.toggle("bct-on", on);
    star.setAttribute("aria-pressed", String(on));
    star.title = on ? "Unmark as favorite album" : "Mark as a favorite album";
  }

  function showStar() {
    const owned = document.getElementById("purchased-msg");
    const key = releaseKey();
    const star0 = document.querySelector(".bct-album-star");
    // Bandcamp keeps the span on every page and shows it only on releases you own.
    if (!owned || !key || !owned.getClientRects().length) {
      star0?.remove();
      return;
    }
    let star = document.querySelector(".bct-album-star");
    if (!star) {
      star = document.createElement("button");
      star.type = "button";
      star.className = "bct-album-star";
      star.setAttribute("aria-label", "Favorite");
      star.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        Marks.set(key, "f", !marks[key]?.f);
      });
    }
    paintStar(star, key);
    // On the cover's bottom right corner (asked 2026-12-09): inside #tralbumArt, beside the
    // cover's link (a.popupImage), so a click on it doesn't open the big picture.
    const art = document.getElementById("tralbumArt");
    if (!art) return star.remove();
    if (star.parentElement !== art) art.append(star);
  }

  Marks.load().then((m) => { marks = m; if (enabled) showStar(); });
  Marks.watch((m) => {
    marks = m;
    const star = document.querySelector(".bct-album-star");
    const key = releaseKey();
    if (star && key) paintStar(star, key);
  });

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

  // Bandcamp shows #purchased-msg ("You own this") only on releases you own.
  function markOwned() {
    const owned = Boolean(document.getElementById("purchased-msg")?.getClientRects().length);
    if (document.documentElement.hasAttribute("data-bct-album-owned") !== owned) document.documentElement.toggleAttribute("data-bct-album-owned", owned);
  }

  function arrange() {
    markOwned();
    trackListUp();
    showTotal();
    showFavTrack();
    showDownload();
    showStar();
    tagsUp();
  }

  function start(settings) {
    enabled = Boolean(settings.enabled);
    // Marks an album or track page with the setting on, for album-page.css.
    document.documentElement.toggleAttribute("data-bct-album", enabled && Boolean(document.querySelector(".trackView #name-section")));
    if (!enabled) {
      document.documentElement.toggleAttribute("data-bct-album-tags-up", false);
      document.documentElement.toggleAttribute("data-bct-album-owned", false);
      document.querySelector(".bct-album-total")?.remove();
      document.querySelector(".bct-album-download")?.remove();
      document.querySelector(".bct-album-star")?.remove();
      document.querySelector(".bct-album-favtrack")?.remove();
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
