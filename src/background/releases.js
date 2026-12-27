// Release details and your library (owned and wishlisted releases), fetched here in the
// background so pages on any Bandcamp site can ask for them (host permissions, no CORS).
// Loaded before background.js. Both are kept in storage.local, where content scripts read them.
//
// Release details: storage key "release:<a|t><id>", from Bandcamp's album-details request (the
// one its mobile app uses, about 10 KB). It lists physical editions by title only, so when a
// caller needs their kind and stock, the release page is read too (about 310 KB), only for
// releases that have physical editions, or when asked for its supporters (fans: below). Checked 2026-12-07 against six release pages: track
// counts, durations, prices, free downloads, preorders and release dates agree.
// Kept until cleared in the hub; details of releases that aren't yours (other data,
// shared/cache-kinds.js) also go once unused for the hub's "Remove other data unused for"
// (background/cache-expiry.js, 2026-12-10). A use is noted there (CacheExpiry.noteUsed) through
// release:get here, or when a page read details from storage (it says so with release:seen).
//
// Library: storage key "library", { fanId, fetched, recentChecked, owned: [keys], wishlist: [keys] }, from the
// fancollection API in batches of 500 (collection, hidden and wishlist items), asked for one
// batch at a time by the page. Hidden items need the Bandcamp login, which the browser sends.
(() => {
  const DETAILS_API = "https://bandcamp.com/api/mobile/24/tralbum_details";
  const COLLECTION_API = "https://bandcamp.com/api/fancollection/1/";
  const VERSION = ReleaseFormat.DETAILS_VERSION; // shared/release-format.js
  const LIBRARY_MAX_AGE = 6 * 60 * 60 * 1000;
  const storageKey = (key) => `release:${key}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The hub's "Delay between items while scanning" (features/settings.js).
  const scanDelay = async () => (await Toolkit.load()).scanSettings?.delay ?? 1000;

  // ---- Release details -----------------------------------------------------------------------

  function physicalKind(typeName) {
    const name = typeName ?? "";
    if (/cassette|tape/i.test(name)) return "cassette";
    if (/vinyl|\bLP\b|\d+"|\d+ ?inch/i.test(name)) return "vinyl";
    if (/\bCD\b|compact disc/i.test(name)) return "cd";
    return "other";
  }

  // url: the release page's address, when the answer or the request has it.
  function fromApi(data, url) {
    const lite = data.package_details_lite ?? {};
    return {
      v: VERSION,
      fetched: Date.now(),
      type: data.type === "t" ? "t" : "a",
      url: data.bandcamp_url || url || null,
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
  function physicalFrom(html) {
    const tralbum = attribute(html, "tralbum");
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

  // The fans in the release page's "supported by": { n, more }, or null when the page has none
  // of that data. The page holds the first ones only (80 icons and a few with a review, two
  // lists apart, checked 2026-12-10); more: Bandcamp has more than those (its "more..."). There's
  // no total anywhere, so the table shows "80+" then, without paging Bandcamp for the rest.
  function fansFrom(html) {
    const match = html.match(/id="collectors-data"\s+data-blob="([^"]*)"/);
    if (!match) return null;
    let blob;
    try {
      blob = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
    } catch {
      return null;
    }
    const n = (blob.thumbs?.length ?? 0) + (blob.reviews?.length ?? 0);
    return { n, more: Boolean(blob.more_thumbs_available || blob.more_reviews_available) };
  }

  async function readPage(url) {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) throw new Error(`release page: HTTP ${response.status}`);
    return response.text();
  }

  // { key, bandId, url, physical, fans, tags, force, pace } → { entry, network }. tags: details kept
  // from before tags were read are read again. physical, fans: read from the release page when not
  // known yet (one fetch for both). entry.fans undefined: not read yet. pace: this is part of a
  // scan, so the second request waits (below); a one-off read from a page leaves it out.
  async function getRelease({ key, bandId, url, physical, fans, tags, force, pace }) {
    if (!/^[at]\d+$/.test(key ?? "")) throw new Error("bad release key");
    const id = storageKey(key);
    let { [id]: entry } = await browser.storage.local.get(id);
    CacheExpiry.noteUsed([id]);
    // Kept until cleared in the hub (Caches), rescanned (force), or unused (cache-expiry.js).
    const fresh = entry?.v === VERSION;
    let network = false;
    if (force || !fresh || (tags && !Array.isArray(entry.tags))) {
      if (!bandId) throw new Error("no band id");
      const api = `${DETAILS_API}?band_id=${encodeURIComponent(bandId)}&tralbum_type=${key[0]}&tralbum_id=${key.slice(1)}`;
      const response = await fetch(api, { credentials: "omit" });
      if (!response.ok) throw new Error(`details: HTTP ${response.status}`);
      const data = await response.json();
      if (data.error || !Array.isArray(data.tracks)) throw new Error(data.error_message || "no details");
      const old = entry;
      entry = fromApi(data, url || old?.url);
      // Supporters read before stay unless they're read again now (a rescan asks for them).
      if (old?.fans !== undefined && !(force && fans)) entry.fans = old.fans;
      network = true;
    }
    const wantPhysical = physical && entry.physical === null;
    const wantFans = fans && (entry.fans === undefined || force);
    if ((wantPhysical || wantFans) && url) {
      // The release page is a request of its own, and a big one (about 310 KB against the
      // details request's 10 KB). While scanning, leave the same gap before it as the scan
      // leaves between releases: otherwise a scan of releases with physical editions or
      // unread supporters sent two requests back to back and ran at twice its set rate,
      // which Bandcamp answered with 429s (2026-12-14).
      if (pace && network) await sleep(await scanDelay());
      const html = await readPage(url);
      if (wantPhysical) entry.physical = physicalFrom(html);
      if (wantFans) entry.fans = fansFrom(html);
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
  async function libraryPage({ kind, fanId, token, count = 500 }) {
    if (!["collection_items", "hidden_items", "wishlist_items"].includes(kind)) throw new Error("bad kind");
    const response = await fetch(COLLECTION_API + kind, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fan_id: fanId, older_than_token: token ?? `${Math.floor(Date.now() / 1000)}::a::`, count }),
    });
    // Throttled or unavailable, Bandcamp answers with a page, not JSON: say which, so the error
    // names the status (shared/scan-pace.js looks for it) instead of "unexpected token <".
    if (!response.ok) throw new Error(`${kind}: HTTP ${response.status}`);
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

  // Your newest purchases, added to the stored library's owned list: the full read happens only
  // from a discography page (above), so a release bought since wasn't "yours" on another fan's
  // collection (2026-12-17). One request of 100 items, at most every 10 minutes. The owned keys,
  // or null when the stored library isn't this fan's.
  const RECENT_EVERY = 10 * 60 * 1000;
  async function libraryRecent({ fanId }) {
    const { library } = await browser.storage.local.get("library");
    if (String(library?.fanId) !== String(fanId)) return { owned: null };
    if (Date.now() - (library.recentChecked ?? library.fetched) < RECENT_EVERY) return { owned: library.owned };
    const { keys } = await libraryPage({ kind: "collection_items", fanId, count: 100 });
    const { library: now } = await browser.storage.local.get("library"); // a full read may have saved meanwhile
    if (String(now?.fanId) !== String(fanId)) return { owned: null };
    const owned = new Set(now.owned);
    for (const key of keys) owned.add(key);
    now.owned = [...owned];
    now.recentChecked = Date.now();
    await browser.storage.local.set({ library: now });
    return { owned: now.owned };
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

  // A read given up (a scan started on a stale library): other tabs no longer wait on it.
  async function libraryCancel({ fanId }) {
    const { libraryRefresh } = await browser.storage.local.get("libraryRefresh");
    if (libraryRefresh?.fanId === fanId) await browser.storage.local.set({ libraryRefresh: null });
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
  // The crumb that worked is kept on the frame's own window, so a second post from the same frame
  // (one kept for a few seconds: shared/bandcamp-frame.js) is one request, not two.
  // Bandcamp answering "too many requests" (429) or "unavailable" (503): wait and try again, twice
  // (2 s then 5 s, or its Retry-After if it gives one and it's short). Hiding an album and showing
  // it again straight after was refused that way (2026-12-14). Short waits, not the scans' backoff
  // (shared/scan-pace.js, 10 s to 2 min): someone is waiting for the click to take effect.
  const FRAME_PATHS = new Set(["collect_item_cb", "uncollect_item_cb", "api/collectionowner/1/edit_collection_item", "api/collectionowner/1/hide_unhide_item"]);
  async function framePost({ frame, path, fields, json }, sender) {
    if (!FRAME_PATHS.has(path)) throw new Error("not a request the extension sends");
    if (!/^bct-frame-\w+$/.test(frame ?? "") || sender?.tab?.id == null) throw new Error("no frame to send it from");
    // null is allowed for a JSON request only (form fields would be sent as the word "null"):
    // hide_unhide_item's collection_index, which Bandcamp's own grid sends as null too.
    const plain = Object.entries(fields ?? {}).every(([k, v]) => /^\w+$/.test(k) && (["string", "number"].includes(typeof v) || (v === null && json)));
    if (!plain) throw new Error("bad fields");
    const results = await browser.scripting.executeScript({
      target: { tabId: sender.tab.id, allFrames: true },
      world: "MAIN",
      args: [frame, path, fields, Boolean(json)],
      func: async (marker, path, fields, json) => {
        if (location.origin !== "https://bandcamp.com" || !location.hash.includes(marker)) return null;
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const WAITS = [2000, 5000]; // when Bandcamp asks to slow down
        const kept = (window.__bctCrumbs ??= {}); // crumbs that worked, while this frame lives
        let crumb = kept[path] ?? `|${path}|0|placeholder`;
        for (let crumbTries = 0, waits = 0; crumbTries < 3; ) {
          const response = await fetch(`/${path}`, {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded; charset=UTF-8",
              "X-Requested-With": "XMLHttpRequest",
            },
            body: json ? JSON.stringify({ ...fields, crumb }) : new URLSearchParams({ ...fields, crumb }).toString(),
          });
          if ((response.status === 429 || response.status === 503) && waits < WAITS.length) {
            const after = Number(response.headers.get("Retry-After"));
            await sleep(after > 0 && after <= 10 ? after * 1000 : WAITS[waits]);
            waits++;
            continue;
          }
          const answer = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}, not JSON` }));
          if (answer.error === "invalid_crumb" && answer.crumb) { crumb = answer.crumb; crumbTries++; continue; }
          if (answer.ok) kept[path] = crumb; else delete kept[path];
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

  // The tracks you can pick as an album's favorite, as Bandcamp's own collection page reads them
  // (GET /fan_fav_track_candidates, with your login, so bonus tracks are in it; checked
  // 2026-12-14): { tracks: [{ id, title, num }] }. For the toolkit view's favorite track editor.
  async function favCandidates({ albumId }) {
    if (!/^\d+$/.test(String(albumId))) throw new Error("bad album id");
    const response = await fetch(`https://bandcamp.com/fan_fav_track_candidates?album_id=${albumId}`, { credentials: "include" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data.ok || !Array.isArray(data.tracks)) throw new Error(data.error_message || "no tracks");
    return { tracks: data.tracks.filter((t) => t.track_id != null).map((t) => ({ id: t.track_id, title: t.title ?? "", num: t.track_num ?? null })) };
  }

  // After a wishlist heart is clicked on a page: keep the stored lists in step (the library's,
  // and the player bar's session copy, below).
  // One at a time: each reads the lists and writes them back, so two at once lost one's change.
  let wishlistSaving = Promise.resolve();
  const inWishlistTurn = (job) => {
    const mine = wishlistSaving.then(job);
    wishlistSaving = mine.catch(() => {});
    return mine;
  };
  const setWishlisted = (message) => inWishlistTurn(() => saveWishlisted(message));

  // Your whole wishlist, just read from Bandcamp by the new releases tab, replaces the stored
  // copy: the library's when it's this fan's, else the session's.
  const wishlistRead = ({ fanId, keys }) => inWishlistTurn(async () => {
    if (!/^\d+$/.test(String(fanId)) || !Array.isArray(keys)) return { ok: false };
    const { library } = await browser.storage.local.get("library");
    if (String(library?.fanId) !== String(fanId)) {
      await browser.storage.session.set({ [SESSION_WISHLIST]: { fanId, keys } });
      return { ok: true };
    }
    const had = new Set(library.wishlist ?? []);
    if (had.size !== keys.length || keys.some((key) => !had.has(key))) {
      await browser.storage.local.set({ library: { ...library, wishlist: keys } });
    }
    return { ok: true };
  });

  // A fanId, when sent (Bandcamp's own button, for the page's fan), limits the change to that
  // fan's lists.
  async function saveWishlisted({ key, on, fanId }) {
    const theirs = (lists) => fanId == null || String(lists.fanId) === String(fanId);
    const change = (keys) => {
      const list = new Set(keys);
      if (on) list.add(key); else list.delete(key);
      return [...list];
    };
    const { [SESSION_WISHLIST]: kept } = await browser.storage.session.get(SESSION_WISHLIST);
    if (kept?.keys && theirs(kept)) await browser.storage.session.set({ [SESSION_WISHLIST]: { ...kept, keys: change(kept.keys) } });
    const { library } = await browser.storage.local.get("library");
    if (!library || !theirs(library)) return { ok: false };
    library.wishlist = change(library.wishlist);
    await browser.storage.local.set({ library });
    return { ok: true };
  }

  // The player bar's wishlist heart (docs/plan-player.md, 2026-12-14): your wishlist's keys,
  // from the stored library when it's this fan's; otherwise read from Bandcamp once per browser
  // session (500 a request, 1 s apart) and kept in storage.session, where the library isn't
  // touched (an owned list left empty would read as "you own nothing"). A failed read isn't
  // tried again that session either. { fanId, keys } or { keys: null }. A page that doesn't say
  // who's logged in (Discover) sends no fanId: the stored library's, else this session's read.
  const SESSION_WISHLIST = "playerWishlist";
  let wishlistReading = null;
  async function wishlistOnce({ fanId }) {
    const { library } = await browser.storage.local.get("library");
    const { [SESSION_WISHLIST]: kept } = await browser.storage.session.get(SESSION_WISHLIST);
    if (fanId == null) {
      if (library?.fanId != null) return { fanId: library.fanId, keys: library.wishlist ?? [] };
      return kept?.keys ? { fanId: kept.fanId, keys: kept.keys } : { keys: null };
    }
    if (!/^\d+$/.test(String(fanId))) return { keys: null };
    if (String(library?.fanId) === String(fanId)) return { fanId, keys: library.wishlist ?? [] };
    if (String(kept?.fanId) === String(fanId)) return { fanId, keys: kept.keys ?? null };
    wishlistReading ??= (async () => {
      let keys = [];
      try {
        let token = null;
        for (;;) {
          const page = await libraryPage({ kind: "wishlist_items", fanId, token });
          keys.push(...page.keys);
          if (!page.more) break;
          token = page.token;
          await sleep(1000);
        }
      } catch (err) {
        console.warn(`Player: your wishlist couldn't be read: ${err.message}`);
        keys = null;
      }
      await browser.storage.session.set({ [SESSION_WISHLIST]: { fanId, keys } });
      return { fanId, keys };
    })().finally(() => { wishlistReading = null; });
    return wishlistReading;
  }

  Platform.onMessage((message, sender) => {
    switch (message?.type) {
      case "release:get": return getRelease(message);
      case "release:seen":
        CacheExpiry.noteUsed((Array.isArray(message.keys) ? message.keys : []).filter((k) => /^[at]\d+$/.test(k ?? "")).map(storageKey));
        return Promise.resolve({ ok: true });
      case "library:state": return libraryState(message);
      case "library:page": return libraryPage(message);
      case "library:recent": return libraryRecent(message);
      case "library:progress": return libraryProgress(message);
      case "library:save": return saveLibrary(message);
      case "library:cancel": return libraryCancel(message);
      case "library:wishlisted": return setWishlisted(message);
      case "library:wishlistRead": return wishlistRead(message);
      case "library:wishlistOnce": return wishlistOnce(message);
      case "frame:post": return framePost(message, sender);
      case "collection:item": return collectionItem(message);
      case "collection:favCandidates": return favCandidates(message);
      case "release:bandId": return releaseBandId(message);
    }
  });

  globalThis.Releases = { physicalKind, fromApi, attribute, fansFrom, favCandidates }; // for tests
})();
