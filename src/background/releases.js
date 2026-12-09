// Release details and your library (owned and wishlisted releases), fetched here in the
// background so pages on any Bandcamp site can ask for them (host permissions, no CORS).
// Loaded before background.js. Both are kept in storage.local, where content scripts read them.
//
// Release details: storage key "release:<a|t><id>", from Bandcamp's album-details request (the
// one its mobile app uses, about 10 KB). It lists physical editions by title only, so when a
// caller needs their kind and stock, the release page is read too (about 310 KB), only for
// releases that have physical editions. Checked 2026-12-07 against six release pages: track
// counts, durations, prices, free downloads, preorders and release dates agree.
// Kept until cleared in the hub, or until unused for the hub's "Keep unused release details for"
// (cachedData.releaseMonths, 1 to 24 months, 6 by default; asked for 2026-12-09; before, never by
// age): storage.local "releaseSeen" = { "<a|t><id>": day number (days since 1970) }, the
// day each was last used, through release:get here or read from storage by a page (which says
// so with release:seen). Written only here, so two tabs can't overwrite each other's days, and
// only when a day changes. Pruned with the other caches (cache-expiry.js, at startup and install);
// an entry with no day yet gets that day's, so what was kept before is kept that long from then.
//
// Library: storage key "library", { fanId, fetched, owned: [keys], wishlist: [keys] }, from the
// fancollection API in batches of 500 (collection, hidden and wishlist items), asked for one
// batch at a time by the page. Hidden items need the Bandcamp login, which the browser sends.
(() => {
  const DETAILS_API = "https://bandcamp.com/api/mobile/24/tralbum_details";
  const COLLECTION_API = "https://bandcamp.com/api/fancollection/1/";
  const VERSION = ReleaseFormat.DETAILS_VERSION; // shared/release-format.js
  const LIBRARY_MAX_AGE = 6 * 60 * 60 * 1000;
  const storageKey = (key) => `release:${key}`;

  // ---- Release details -----------------------------------------------------------------------

  function physicalKind(typeName) {
    const name = typeName ?? "";
    if (/cassette|tape/i.test(name)) return "cassette";
    if (/vinyl|\bLP\b|\d+"|\d+ ?inch/i.test(name)) return "vinyl";
    if (/\bCD\b|compact disc/i.test(name)) return "cd";
    return "other";
  }

  function fromApi(data) {
    const lite = data.package_details_lite ?? {};
    return {
      v: VERSION,
      fetched: Date.now(),
      type: data.type === "t" ? "t" : "a",
      title: data.title ?? data.album_title ?? "",
      artist: data.tralbum_artist ?? data.band?.name ?? "",
      tracks: (data.tracks ?? []).map((t) => ({ n: t.track_num, title: t.title ?? "", d: t.duration ?? 0, id: t.track_id, s: t.is_streamable !== false })),
      about: (data.about ?? "").trim(),
      release: typeof data.release_date === "number" ? data.release_date * 1000 : null,
      price: {
        min: data.price ?? null,
        set: Boolean(data.is_set_price),
        free: Boolean(data.free_download),
        currency: data.currency ?? null,
        preorder: Boolean(data.is_preorder),
        purchasable: Boolean(data.is_purchasable),
        digital: data.has_digital_download !== false,
      },
      // Genre tags as on the release's page, without place tags (isloc), e.g. "Brooklyn".
      tags: (data.tags ?? []).filter((t) => !t.isloc && t.name).map((t) => t.name),
      packageCount: Object.keys(lite).length,
      physical: Object.keys(lite).length ? null : [], // null: has editions, kinds not read yet
    };
  }

  function attribute(html, name) {
    const match = html.match(new RegExp(`data-${name}="([^"]*)"`));
    if (!match) return null;
    const text = match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return JSON.parse(text);
  }

  // Physical editions from the release page: kind, title, stock (0 = sold out, null = no limit
  // shown), price and shipping date. Live-stream tickets and private editions are left out.
  async function physicalFromPage(url) {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) throw new Error(`release page: HTTP ${response.status}`);
    const tralbum = attribute(await response.text(), "tralbum");
    return (tralbum?.packages ?? [])
      .filter((p) => !p.is_live_ticket && !p.private)
      .map((p) => ({
        kind: physicalKind(p.type_name),
        title: p.type_name ?? p.title ?? "",
        left: typeof p.quantity_available === "number" ? p.quantity_available : null,
        price: p.price ?? null,
        currency: p.currency ?? null,
        ships: p.release_date ? Date.parse(p.release_date) : null,
      }));
  }

  // { key, bandId, url, physical, tags, force } → { entry, network }. tags: details kept from
  // before tags were read are read again.
  async function getRelease({ key, bandId, url, physical, tags, force }) {
    if (!/^[at]\d+$/.test(key ?? "")) throw new Error("bad release key");
    const id = storageKey(key);
    let { [id]: entry } = await browser.storage.local.get(id);
    noteSeen([key]);
    // Kept until cleared in the hub (Caches), rescanned (force), or unused for six months (pruneReleases).
    const fresh = entry?.v === VERSION;
    let network = false;
    if (force || !fresh || (tags && !Array.isArray(entry.tags))) {
      if (!bandId) throw new Error("no band id");
      const api = `${DETAILS_API}?band_id=${encodeURIComponent(bandId)}&tralbum_type=${key[0]}&tralbum_id=${key.slice(1)}`;
      const response = await fetch(api, { credentials: "omit" });
      if (!response.ok) throw new Error(`details: HTTP ${response.status}`);
      const data = await response.json();
      if (data.error || !Array.isArray(data.tracks)) throw new Error(data.error_message || "no details");
      entry = fromApi(data);
      network = true;
    }
    if (physical && entry.physical === null && url) {
      entry.physical = await physicalFromPage(url);
      network = true;
    }
    if (network) await browser.storage.local.set({ [id]: entry });
    return { entry, network };
  }

  // ---- Library ---------------------------------------------------------------------------------
  // Firefox unloads this event page after about 30 s without messages, and a whole collection
  // takes a minute or more, so the page asks for one batch at a time (library:page) and saves
  // the result (library:save).

  // One batch of 500: { keys, token, more }. kind: collection_items, hidden_items or wishlist_items.
  async function libraryPage({ kind, fanId, token }) {
    if (!["collection_items", "hidden_items", "wishlist_items"].includes(kind)) throw new Error("bad kind");
    const response = await fetch(COLLECTION_API + kind, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fan_id: fanId, older_than_token: token ?? `${Math.floor(Date.now() / 1000)}::a::`, count: 500 }),
    });
    const data = await response.json();
    if (data.error) throw new Error(`${kind}: ${data.error_message ?? "refused"}`);
    const items = data.items ?? [];
    return {
      keys: items.map((item) => `${item.tralbum_type}${item.tralbum_id}`),
      // Each item's own token, not last_token: for collection_items, last_token only moves 20
      // items on, so 500-item batches would overlap by 480 (checked 2026-12-07).
      token: items.at(-1)?.token ?? data.last_token ?? null,
      more: Boolean(data.more_available && items.length && data.last_token),
    };
  }

  async function saveLibrary({ fanId, owned, wishlist, hiddenIncluded }) {
    const library = { fanId, fetched: Date.now(), hiddenIncluded, owned: [...new Set(owned)], wishlist: [...new Set(wishlist)] };
    await browser.storage.local.set({ library, libraryRefresh: null });
    return { ok: true };
  }

  // { state: "fresh" | "stale" | "busy" | "logged-out" }. "busy": another tab is refreshing it.
  async function libraryState({ fanId, force }) {
    if (!fanId) return { state: "logged-out" };
    const { library, libraryRefresh } = await browser.storage.local.get(["library", "libraryRefresh"]);
    if (!force && library?.fanId === fanId && Date.now() - library.fetched < LIBRARY_MAX_AGE) return { state: "fresh" };
    if (libraryRefresh?.fanId === fanId && Date.now() - libraryRefresh.at < 60 * 1000) return { state: "busy" };
    await browser.storage.local.set({ libraryRefresh: { fanId, at: Date.now() } });
    return { state: "stale" };
  }

  async function libraryProgress({ fanId }) {
    await browser.storage.local.set({ libraryRefresh: { fanId, at: Date.now() } });
    return { ok: true };
  }

  // A release's band ID, read from its page: for pages on another address (an artist's own
  // subdomain), which a page on bandcamp.com may not read (CORS) but the extension may.
  async function releaseBandId({ url }) {
    const address = new URL(url);
    if (address.protocol !== "https:" || !/(^|\.)bandcamp\.com$/.test(address.hostname)) throw new Error("not a Bandcamp release page");
    const response = await fetch(address.href, { credentials: "include" });
    if (!response.ok) throw new Error(`its page answered HTTP ${response.status}`);
    const html = await response.text();
    const band = /data-band="([^"]*)"/.exec(html);
    let id = "";
    try {
      id = band ? String(JSON.parse(band[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&")).id ?? "") : "";
    } catch {
      // no band data
    }
    return { bandId: id };
  }

  // Runs a request in a hidden bandcamp.com frame of the sender's tab (shared/bandcamp-frame.js
  // made it; `frame` is the marker in its address), as that page's own: for requests Bandcamp
  // takes only from a bandcamp.com page. Only these paths, with plain values.
  // There's no crumb to start with: with a placeholder shaped like a crumb ("|path|time|hash"),
  // the first answer is invalid_crumb with a fresh one, as for Dismiss on the new releases tab.
  // With none, or one not shaped like a crumb ("x"), Bandcamp just refuses ("old or no crumb").
  const FRAME_PATHS = new Set(["collect_item_cb", "uncollect_item_cb", "api/collectionowner/1/edit_collection_item"]);
  async function framePost({ frame, path, fields, json }, sender) {
    if (!FRAME_PATHS.has(path)) throw new Error("not a request the extension sends");
    if (!/^bct-frame-\w+$/.test(frame ?? "") || sender?.tab?.id == null) throw new Error("no frame to send it from");
    const plain = Object.entries(fields ?? {}).every(([k, v]) => /^\w+$/.test(k) && ["string", "number"].includes(typeof v));
    if (!plain) throw new Error("bad fields");
    const results = await browser.scripting.executeScript({
      target: { tabId: sender.tab.id, allFrames: true },
      world: "MAIN",
      args: [frame, path, fields, Boolean(json)],
      func: async (marker, path, fields, json) => {
        if (location.origin !== "https://bandcamp.com" || !location.hash.includes(marker)) return null;
        let crumb = `|${path}|0|placeholder`;
        for (let attempt = 0; attempt < 3; attempt++) {
          const response = await fetch(`/${path}`, {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded; charset=UTF-8",
              "X-Requested-With": "XMLHttpRequest",
            },
            body: json ? JSON.stringify({ ...fields, crumb }) : new URLSearchParams({ ...fields, crumb }).toString(),
          });
          const answer = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}, not JSON` }));
          if (answer.error === "invalid_crumb" && answer.crumb) { crumb = answer.crumb; continue; }
          return answer;
        }
        return { ok: false, error_message: "Bandcamp kept asking for a fresh security token" };
      },
    });
    const answer = results.map((r) => r.result).find((r) => r);
    return answer ?? { ok: false, error_message: "the hidden bandcamp.com frame wasn't found" };
  }

  // One item of your collection, found with Bandcamp's collection search by its title: { found,
  // why, favTrack, custom } (why: your comment on it; favTrack: its favorite or featured track).
  // For the album page's favorite track, whose save sends the comment too (and would otherwise
  // clear it).
  async function collectionItem({ fanId, key, title }) {
    if (!/^\d+$/.test(String(fanId)) || !/^[at]\d+$/.test(key ?? "") || !title) throw new Error("bad item");
    const response = await fetch(COLLECTION_API + "search_items", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fan_id: Number(fanId), search_key: String(title).slice(0, 100), search_type: "collection" }),
    });
    const data = await response.json();
    if (data.error) throw new Error(data.error_message ?? "the collection search refused");
    const item = (data.tralbums ?? []).find((t) => `${t.tralbum_type}${t.tralbum_id}` === key);
    if (!item) return { found: false };
    return { found: true, why: item.why ?? "", favTrack: item.featured_track ?? null, custom: Boolean(item.featured_track_is_custom) };
  }

  // After a wishlist heart is clicked on a page: keep the stored list in step.
  async function setWishlisted({ key, on }) {
    const { library } = await browser.storage.local.get("library");
    if (!library) return { ok: false };
    const list = new Set(library.wishlist);
    if (on) list.add(key); else list.delete(key);
    library.wishlist = [...list];
    await browser.storage.local.set({ library });
    return { ok: true };
  }

  // ---- When each release was last used ------------------------------------------------------

  const SEEN = "releaseSeen";
  const DAY = 24 * 60 * 60 * 1000;
  const MONTH_DAYS = 30.5; // 6 months: 183 days
  const MAX_UNUSED_DAYS = 183; // the default, six months
  const monthsToDays = (months) => Math.round((Number(months) || 6) * MONTH_DAYS);
  const today = (now = Date.now()) => Math.floor(now / DAY);
  // Changes to the index, one after another (noted uses, pruning).
  let seenQueue = Promise.resolve();
  const pendingSeen = new Set();
  let seenTimer = null;
  // Uses are gathered for a moment and written together: a page reports many at once.
  function noteSeen(keys) {
    for (const k of keys) if (/^[at]\d+$/.test(k ?? "")) pendingSeen.add(k);
    clearTimeout(seenTimer);
    seenTimer = setTimeout(flushSeen, 1000);
  }
  function flushSeen() {
    const keys = [...pendingSeen];
    pendingSeen.clear();
    if (!keys.length) return seenQueue;
    seenQueue = seenQueue.then(async () => {
      const day = today();
      const { [SEEN]: seen = {} } = await browser.storage.local.get(SEEN);
      let changed = false;
      for (const k of keys) if (seen[k] !== day) { seen[k] = day; changed = true; }
      if (changed) await browser.storage.local.set({ [SEEN]: seen });
    }).catch(() => {});
    return seenQueue;
  }

  // Which stored releases go (unused for more than maxDays) and the index after: releases with
  // no day get today's, days of releases no longer stored are dropped. `all`: storage.local's
  // contents (or the "release:" keys and the index).
  function staleReleases(all, day, maxDays = MAX_UNUSED_DAYS) {
    const seen = all[SEEN] ?? {};
    const remove = [];
    const kept = {};
    for (const name of Object.keys(all)) {
      if (!name.startsWith("release:")) continue;
      const k = name.slice(8);
      const last = seen[k] ?? day;
      if (day - last > maxDays) remove.push(name);
      else kept[k] = last;
    }
    return { remove, seen: kept };
  }

  // Removes the releases unused for longer than the setting (cache-expiry.js calls it with
  // storage's contents and cachedData.releaseMonths).
  function pruneReleases(all, months = 6) {
    flushSeen();
    seenQueue = seenQueue.then(async () => {
      const { [SEEN]: seen } = await browser.storage.local.get(SEEN);
      const { remove, seen: next } = staleReleases({ ...all, [SEEN]: seen ?? {} }, today(), monthsToDays(months));
      if (remove.length) await browser.storage.local.remove(remove);
      await browser.storage.local.set({ [SEEN]: next });
      return remove;
    }).catch((err) => {
      console.warn("Couldn't clear unused release details:", err);
      return [];
    });
    return seenQueue;
  }

  Platform.onMessage((message, sender) => {
    switch (message?.type) {
      case "release:get": return getRelease(message);
      case "release:seen": noteSeen(Array.isArray(message.keys) ? message.keys : []); return Promise.resolve({ ok: true });
      case "library:state": return libraryState(message);
      case "library:page": return libraryPage(message);
      case "library:progress": return libraryProgress(message);
      case "library:save": return saveLibrary(message);
      case "library:wishlisted": return setWishlisted(message);
      case "frame:post": return framePost(message, sender);
      case "collection:item": return collectionItem(message);
      case "release:bandId": return releaseBandId(message);
    }
  });

  globalThis.Releases = { physicalKind, fromApi, attribute, staleReleases, pruneReleases, monthsToDays, MAX_UNUSED_DAYS }; // pruneReleases: cache-expiry.js; the rest for tests
})();
