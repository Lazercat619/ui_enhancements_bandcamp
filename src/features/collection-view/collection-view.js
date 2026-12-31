// Collection toolkit view (docs/plan-collection-cache.md). On your own collection page,
// logged in, the collection (visible and hidden items) is cached in storage.local and drawn by
// the toolkit in place of Bandcamp's grid: all of it at once, searchable and sortable, with
// Albums/Tracks checkboxes and a hidden-items filter. Turned on in the hub.
//
// Custom order (order.js): the "Custom order" sort, and an Arrange mode to change it by dragging
// or with Move to top / bottom / position, for one item or several selected; export and import
// as a file. Saved as storage.local "order:<fanId>" = { keys, updated }.
//
// Folders (always on your own collection): a folder bar to show All, one folder or Not in a
// folder; while arranging, Move to folder for an item or the selection, or drag items onto a
// folder. Saved as storage.local "folders:<fanId>" (see order.js) and in the export file.
//
// Favorites: a star on each item (and Favorite / Unfavorite for a selection), a "Favorites"
// filter. Stored with Listened in the shared marks (shared/marks.js), so the stars match the
// artist pages' discography table; in the export file too.
//
// Hiding (your own collection, 2026-12-14): an eye in each cover's top-right corner hides the
// release from everyone who visits your profile, or shows it again, as Bandcamp's own "hide
// album" menu item does (api/collectionowner/1/hide_unhide_item).
//
// Cache: storage.local "collection:<fanId>" = { fanId, fetched, pageCounts, items }.
// Items, newest purchase first: { k: "a123", type: "a"|"t", t: title, a: artist, u: url,
// art: art id, b: bought (ms), h: true if hidden, s: sale item key }.
// Fetched with the page's own login, in batches of 500, paging from each item's token
// (Bandcamp's last_token overlaps on collection_items; see the plan's API notes).
// Cache version 2 adds d: the item's download page (redownload_urls), for bulk download.
//
// Bulk download (bulk-download.js, background/downloads.js): a Download mode to pick items and
// a format, then one item at a time: Bandcamp prepares the file, the browser saves it.
// Downloaded items are remembered in storage.local "downloaded:<fanId>" = { key: { f, at } }.
//
// The wishlist (docs/plan-wishlist-folders.md): the same view on your own profile's wishlist
// tab, made a second time (createView("wishlist")), with its own cache, order and folders:
// storage.local "wishlistview:<fanId>", "wishorder:<fanId>", "wishfolders:<fanId>",
// "wishlistViewState". No hidden items, bulk download or Queue mode there; each item's price
// (from Bandcamp's wishlist data, or the release details once read) and a ♥ to remove it.
// Another fan's wishlist: read-only like their collection, cached only when asked (Scan
// wishlist), as "otherwishlist:<fanId>".
(() => {
  function createView(KIND) {
    const WISH = KIND === "wishlist";
    const NOUN = WISH ? "wishlist" : "collection";
    // "your wishlist", "bob's collection"; this: "this collection" for another fan's.
    const whoseText = ({ this: here = false } = {}) => (state.own ? `your ${NOUN}` : here ? `this ${NOUN}` : `${location.pathname.split("/")[1] ?? ""}'s ${NOUN}`);
    const root = document.documentElement;
    const STATE_KEY = WISH ? "wishlistViewState" : "collectionViewState"; // remembered sort and filters
    const GENRES_KEY = "genres"; // { key: [genre tags] }, read by Refresh now, shared by all collections
    // { key: release date (ms), 0 when the release doesn't give one }, read with the genres, for the Release date sort
    const RELEASED_KEY = "released";
    // Each release's tracks, total length and price: key → { n: tracks, d: seconds, p: price as in
    // the release's details },
    // from the same details as the genres; shown on other fans' collections, and their Name your
    // price only filter.
    const FACTS_KEY = "facts";
    const isNyp = (price) => Boolean(price && price.purchasable && !price.set && !price.min); // as the feed's filter
    const factsOf = (entry) => ({ n: (entry.tracks ?? []).length, d: (entry.tracks ?? []).reduce((sum, t) => sum + (t.d || 0), 0), p: entry.price ?? null });
    const READERS = 1; // releases read at once while scanning genres: one (2 or more got throttled by Bandcamp, 2026-12-08)
    // How often a scan saves what it has read: each save rewrites the three whole indexes and sends
    // them to every tab (0.8 s, 0.3 s of it blocking the page, with 20,000 releases stored; measured
    // 2026-12-29). Nothing is lost if the tab closes between saves: the background keeps each
    // release's details under release:<key>, so they're read again without a request.
    const SAVE_EVERY = 30000;
    // Bandcamp answering "too many requests" (HTTP 429) or "unavailable" (503): every reader waits
    // and the release is tried again, shared/scan-pace.js (the discography scan paces itself the
    // same way).
    const PLAYS_KEY = "plays"; // play counts, written by the Player tab (PlayerData.addPlay)
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text != null) node.textContent = text;
      return node;
    }

    function pageData() {
      try {
        return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
      } catch {
        return {};
      }
    }

    // ---- Fetching ------------------------------------------------------------------------------

    // 3: band IDs (bid), for reading genres; 4: preorders (po); 5: the fan's comment (w) and favorite track's title (ftt).
    const CACHE_VERSION = 5;
    // Another fan's collection: 4 adds their favorite tracks (ft), 5 how many collections each item
    // appears in (ac), 6 preorders (po), 7 the fan's comment (w).
    const OTHER_CACHE_VERSION = 7;
    const WISH_CACHE_VERSION = 2; // the wishlist; 2: preorders (po)
    const cacheVersion = () => (WISH ? WISH_CACHE_VERSION : state.own ? CACHE_VERSION : OTHER_CACHE_VERSION);

    // A wishlist item's price, from Bandcamp's wishlist data, in the release details' form
    // (ReleaseFormat.priceLabel): price, is_set_price, currency, is_purchasable, is_preorder.
    function apiPrice(raw) {
      if (typeof raw.price !== "number") return null;
      const set = Boolean(raw.is_set_price);
      return { purchasable: raw.is_purchasable !== false, digital: true, set, min: raw.price, currency: raw.currency ?? "", free: set && raw.price === 0, preorder: Boolean(raw.is_preorder) };
    }

    function toItem(raw, downloadPages) {
      const sale = raw.sale_item_type && raw.sale_item_id ? `${raw.sale_item_type}${raw.sale_item_id}` : null;
      return {
        k: `${raw.tralbum_type}${raw.tralbum_id}`,
        type: raw.tralbum_type === "t" ? "t" : "a",
        t: raw.item_title ?? raw.album_title ?? "",
        a: raw.band_name ?? "",
        bid: raw.band_id ? String(raw.band_id) : "",
        u: raw.item_url ?? "",
        art: raw.item_art_id ?? null,
        // When it was bought; on the wishlist, when it was added.
        b: (WISH ? raw.added : raw.purchased) ? Date.parse(WISH ? raw.added : raw.purchased) : null,
        h: Boolean(raw.hidden),
        s: sale,
        d: (sale && downloadPages?.[sale]) || null,
        // The track the fan set as their favorite on this release, if they did (not Bandcamp's featured one).
        ft: raw.featured_track_is_custom && raw.featured_track ? String(raw.featured_track) : null,
        // The fan's comment on it ("why", Bandcamp's "Why do you love this album?"); only stored when there is one.
        ...(!WISH && typeof raw.why === "string" && raw.why.trim() ? { w: raw.why.trim() } : {}),
        // That favorite track's title (ftt), so the comments option needs no release details.
        ...(!WISH && raw.featured_track_is_custom && raw.featured_track_title ? { ftt: String(raw.featured_track_title) } : {}),
        // And its number on the release (ftn), for its link (<release>?t=<n>, as Bandcamp's grid);
        // copies cached before 2026-12-14 lack it until refreshed, and link to the release.
        ...(!WISH && raw.featured_track_is_custom && Number.isInteger(raw.featured_track_number) ? { ftn: raw.featured_track_number } : {}),
        // How many fans' collections it appears in (Bandcamp's "appears in N collections").
        ac: typeof raw.also_collected_count === "number" ? raw.also_collected_count : null,
        ...(WISH ? { pr: apiPrice(raw) } : {}),
        // A preorder when fetched (only stored when true, to keep the cache small): the cover's
        // ribbon, until its release day passes (isPreorder).
        ...(raw.is_preorder ? { po: true } : {}),
      };
    }

    // Items per request: 500 for the wishlist and the collection (the owner's choice, 2026-12-14). A
    // page of 500 took 2 to 6 s and 1.3 MB (measured 2026-12-13), so the progress bar can sit still
    // between pages and Stop wait for the request in flight; 200 moved it more often.
    const PAGE = 500;
    // known (a Set of keys, for Refresh): only the new items (CollectionOrder.readPages, which
    // pages and decides when to stop). run.controller aborts the request in flight when Stop is clicked.
    async function fetchAll(kind, fanId, onBatch, run = null, known = null) {
      return CollectionOrder.readPages(async (count, token) => {
        if (run?.stopped) throw new Error("Collection scan stopped");
        const response = await Platform.pageFetch(`https://bandcamp.com/api/fancollection/1/${kind}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fan_id: fanId, older_than_token: token, count }),
          signal: run?.controller?.signal,
        });
        const data = await response.json();
        if (run?.stopped) throw new Error("Collection scan stopped");
        if (data.error) throw new Error(data.error_message || `${kind} refused`);
        const batch = data.items ?? [];
        onBatch(batch.length);
        return {
          items: batch.map((raw) => toItem(raw, data.redownload_urls)),
          keys: batch.map((raw) => `${raw.tralbum_type}${raw.tralbum_id}`),
          next: batch.at(-1)?.token,
          more: Boolean(data.more_available),
        };
      }, { known, page: PAGE, firstToken: `${Math.floor(Date.now() / 1000)}::a::`, wait: () => sleep(1000) });
    }

    // ---- State ------------------------------------------------------------------------------------

    const state = {
      settings: null,
      fanId: null,
      pageCounts: null,
      newSince: null, // bought after this (ms): a "New" ribbon, as on Bandcamp's grid (2026-12-22)
      cache: null,
      loading: null, // while the cache is read: its marker ({ n, fetched }), the toolbar drawn already
      fetching: false,
      own: true, // your own collection; another fan's is shown read-only
      me: null, // your fan ID (logged in), for the wishlist hearts on another fan's collection
      wishlist: null, // your wishlist's keys (a Set) once known; hearts show from then on
      mine: new Set(), // what you own (from the stored library, if any): no heart on those
      filters: { text: "", genreText: "", sort: "custom", albums: true, tracks: true, hidden: "visible", folder: "all", favorites: false, genre: "", nyp: false, notMine: false, hideListened: false },
      genres: {}, // key → genre tags, from GENRES_KEY
      released: {}, // key → release date (ms, 0: none given), from RELEASED_KEY
      facts: {}, // key → { d, p }: length and price, from FACTS_KEY
      marks: {}, // shared marks: { key: { l, f } }
      downloading: false, // Download mode is on
      queueing: false, // Queue mode is on (docs/plan-queue-albums.md)
      downloaded: {}, // { key: { f: format, at: ms } }
      format: "mp3-320",
      genreOrder: "name", // the genre menu: "name" (A–Z) or "count" (most items first)
      folders: { list: [], of: {} },
      savedOrder: null, // keys as saved, or null: never arranged
      order: [], // the order shown: CollectionOrder.merge(savedOrder, cache)
      arranging: false,
      selected: new Set(),
      plays: {}, // play counts from the extension's player: { key: { n, at } }
    };
    let ui = null;

    // ---- Drawing ------------------------------------------------------------------------------------

    function artUrl(id, large) {
      return id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_${large ? 2 : 9}.jpg` : "";
    }

    function itemElement(item, large) {
      const li = el("li", `bct-cv-item${item.h ? " bct-cv-hidden" : ""}`);
      const link = el("a");
      link.href = item.u;
      // Opens the release in this tab (Ctrl+click or middle click: a new one). With the player on, a
      // click on the cover plays it instead (onGridClick).
      const cover = el("div", "bct-cv-cover");
      if (item.art) {
        const img = el("img");
        img.src = artUrl(item.art, large);
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        cover.append(img);
      }
      const star = el("button", "bct-cv-star"); // drawn by the stylesheet, by aria-pressed
      star.type = "button";
      star.setAttribute("aria-pressed", "false");
      star.setAttribute("aria-label", `Favorite: ${item.t}`);
      star.title = "Favorite";
      cover.append(star);
      // Your own collection: an eye in the top-left corner hides the release from visitors to
      // your profile, or shows it again (toggleHidden). Drawn by the stylesheet, by aria-pressed.
      if (state.own && !WISH) {
        const eye = el("button", "bct-cv-eye");
        eye.type = "button";
        eye.setAttribute("aria-pressed", String(Boolean(item.h)));
        eye.setAttribute("aria-label", `Hide from your public profile: ${item.t}`);
        cover.append(eye);
      }
      // Your collection and wishlist, with the player on: a button in the bottom-left corner adds
      // what a click on that cover plays to the end of the player's queue: the whole release, or
      // on the wishlist its featured track (without collectionView.playWholeAlbum).
      if (state.own && item.u) {
        cover.append(QueueButton.make(item.t, () => ({
          url: item.u, key: item.k, title: item.t, artist: item.a, art: item.art ? artUrl(item.art, false) : null,
          pick: WISH && !state.settings?.playWholeAlbum ? item.ft ?? "featured" : null,
        }), (text) => showMessage(text, { expire: true })));
      }
      // Your collection, with Edit playlists on: a button in the bottom-right corner adds the release
      // to a playlist (the playlists feature opens its menu: "bct-playlist-add"). Hidden by CSS otherwise.
      if (state.own && !WISH) {
        const plist = el("button", "bct-cv-plist"); // the icon is drawn by the stylesheet
        plist.type = "button";
        plist.title = "Add to playlist";
        plist.setAttribute("aria-label", `Add to playlist: ${item.t}`);
        cover.append(plist);
      }
      // Another fan's collection, logged in: a heart in the bottom-right corner adds it to your wishlist.
      // Your wishlist: the same heart, filled, to remove it.
      if ((!state.own || WISH) && state.me) {
        const heart = el("button", "bct-cv-heart"); // drawn in CSS
        heart.type = "button";
        heart.hidden = true; // until your wishlist is known
        cover.append(heart);
      }
      // Your wishlist, and another fan's collection or wishlist, logged in: your Listened mark in the
      // top-left corner, the same mark as the discography table's Listened column (shared/marks.js).
      if ((!state.own || WISH) && state.me) {
        const listened = el("input", "bct-cv-listened");
        listened.type = "checkbox";
        listened.setAttribute("aria-label", `Listened: ${item.t}`);
        cover.append(listened);
      }
      // A ribbon across the top-right corner on preorders and new purchases (updateItem words
      // and shows it).
      const ribbon = el("span", "bct-cv-ribbon");
      ribbon.append(el("span"));
      ribbon.hidden = true;
      cover.append(ribbon);
      // Shown on hover while the player is on: a click on the cover plays the release in the bar.
      const play = el("span", "bct-cv-play");
      play.setAttribute("aria-hidden", "true");
      cover.append(play);
      const text = el("div", "bct-cv-text");
      // The favorite track and your comment, as Bandcamp's grid shows them (paintReview), right
      // under the artist. Outside the release's link, as it holds links and the editor; what
      // follows it (marks, counts) is in a second link to the same release.
      const review = el("div", "bct-cv-review");
      review.hidden = true;
      text.append(el("div", "bct-cv-title", item.t), el("div", "bct-cv-artist", item.a));
      const moreLink = el("a", "bct-cv-morelink");
      moreLink.href = item.u;
      moreLink.tabIndex = -1; // the first link already leads there
      const more = el("div", "bct-cv-text bct-cv-moretext");
      moreLink.append(more);
      more.append(el("span", "bct-cv-mark bct-cv-hiddenmark", "hidden"));
      // How many collections it appears in, as on Bandcamp's own grid (collectionView.showCollectedCount).
      if (state.settings.showCollectedCount && item.ac) more.append(el("div", "bct-cv-collected", `appears in ${item.ac.toLocaleString()} collection${item.ac === 1 ? "" : "s"}`));
      // Its genre tags, under that count, or under the price where there is one (your wishlist,
      // other fans' collections) (collectionView.showGenreTags; filled in by updateItem).
      const genreTags = el("div", "bct-cv-item-genres");
      genreTags.hidden = true;
      const hasPrice = !state.own || WISH;
      if (!hasPrice) more.append(genreTags);
      // Another fan's collection: tracks and total length, and the price under them, once read
      // with the genres.
      // And on your wishlist.
      // Another fan's collection: "you own this" to the right of the price, for what's yours.
      if (hasPrice) {
        const priceRow = el("div", "bct-cv-facts bct-cv-pricerow");
        priceRow.append(el("span", "bct-cv-price"));
        if (!state.own) priceRow.append(el("span", "bct-cv-owned", "you own this"));
        more.append(el("div", "bct-cv-facts bct-cv-length"), priceRow);
      }
      if (hasPrice) more.append(genreTags);
      more.append(el("span", "bct-cv-mark bct-cv-foldermark"));
      more.append(el("span", "bct-cv-mark bct-cv-dlmark", "downloaded"));
      more.append(el("span", "bct-cv-mark bct-cv-playsmark"));
      more.append(el("span", "bct-cv-mark bct-cv-releasedmark"));
      link.append(cover, text);
      li.append(link, review, moreLink);
      // Another fan's wishlist: a link to send the release to them as a gift (collectionView.showGiftLink).
      if (WISH && !state.own && state.settings.showGiftLink && item.u) {
        const giftUrl = Wishlist.giftLink(item.u, state.fanId, state.cache.username || location.pathname.split("/")[1]);
        if (giftUrl) {
          const gift = el("a", "bct-cv-gift", "send as gift");
          gift.href = giftUrl;
          gift.target = "_blank";
          gift.rel = "noopener";
          li.append(gift, genreTags); // the genre tags move out of the release's link, under the gift link
        }
      }
      li.dataset.key = item.k;
      // Arrange mode: a checkbox to select, and move buttons. Hidden by CSS otherwise.
      const tools = el("div", "bct-cv-tools");
      const pick = el("input", "bct-cv-pick");
      pick.type = "checkbox";
      pick.setAttribute("aria-label", `Select ${item.t}`);
      tools.append(pick);
      for (const [action, label, hint] of [["top", "⤒", "Move to top"], ["bottom", "⤓", "Move to bottom"], ["folder", "📁", "Move to folder…"]]) {
        const button = el("button", "bct-cv-move", label);
        button.type = "button";
        button.dataset.action = action;
        button.title = hint;
        button.setAttribute("aria-label", `${hint}: ${item.t}`);
        tools.append(button);
      }
      li.append(tools);
      return li;
    }

    // Text sorts compare keys made once per item. Intl.Collator and localeCompare are very slow
    // when called from a content script in Firefox: sorting 4,639 items by title took 45 s
    // (5 ms in the page itself), measured 2026-12-07.
    const fold = (text) => String(text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    // The same, kept per text: genre tags are folded once, not for each item on each keystroke.
    const folded = new Map();
    function foldKept(text) {
      let out = folded.get(text);
      if (out === undefined) folded.set(text, out = fold(text));
      return out;
    }
    const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    const position = new Map(); // key → index in state.order
    const playsOf = (key) => state.plays[key]?.n ?? 0;
    const playedAt = (key) => state.plays[key]?.at ?? 0;
    const PLAY_SORTS = new Set(["played", "playedLeast", "recent"]);
    // Sorts by what's read with the genres (release date, price): sorted again as that comes in.
    const READ_SORTS = new Set(["released", "priceLow", "priceHigh"]);
    // Price order (ReleaseFormat.priceRank: free, name your price, then the amount, whatever the
    // currency); not for sale and not read yet last both ways, in that order.
    const NOT_FOR_SALE = Number.MAX_SAFE_INTEGER;
    const priceOf = (item) => ReleaseFormat.priceRank(state.facts[item.k]?.p ?? item.pr);
    const byPrice = (dir) => (a, b) => {
      const x = priceOf(a.item), y = priceOf(b.item);
      const group = (r) => (r == null ? 2 : r === NOT_FOR_SALE ? 1 : 0);
      return group(x) - group(y) || (group(x) ? 0 : dir * (x - y)) || a.order - b.order;
    };
    const SORTS = {
      custom: (a, b) => (position.get(a.item.k) ?? 1e9) - (position.get(b.item.k) ?? 1e9),
      bought: (a, b) => (b.item.b ?? 0) - (a.item.b ?? 0) || a.order - b.order,
      boughtOld: (a, b) => (a.item.b ?? 0) - (b.item.b ?? 0) || a.order - b.order,
      // Play counts from the extension's player (PlayerData.addPlay); ties: last played first.
      played: (a, b) => playsOf(b.item.k) - playsOf(a.item.k) || playedAt(b.item.k) - playedAt(a.item.k) || a.order - b.order,
      // Last played in the extension's player first; never played after, newest bought first.
      recent: (a, b) => playedAt(b.item.k) - playedAt(a.item.k) || a.order - b.order,
      playedLeast: (a, b) => playsOf(a.item.k) - playsOf(b.item.k) || playedAt(a.item.k) - playedAt(b.item.k) || a.order - b.order,
      artist: (a, b) => cmp(a.artistKey, b.artistKey) || cmp(a.titleKey, b.titleKey) || a.order - b.order,
      title: (a, b) => cmp(a.titleKey, b.titleKey) || a.order - b.order,
      // Newest release first; releases whose date isn't known yet (genres not read) last.
      released: (a, b) => (state.released[b.item.k] || 0) - (state.released[a.item.k] || 0) || a.order - b.order,
      priceLow: byPrice(1),
      priceHigh: byPrice(-1),
    };

    let entries = []; // { item, li, order, text }

    // Covers drawn from the larger pictures: grid covers over 180 px (the cover size is this
    // view's own setting, collectionView.gridSize).
    const largeArt = () => state.settings.gridSize > 180;
    let drawnLarge = null; // largeArt when the items were last drawn

    function drawAll() {
      const large = drawnLarge = largeArt();
      // Each item's element is made the first time it's drawn, not all 4,639 up front.
      entries = state.cache.items.map((item, order) => ({
        item, order, text: fold(`${item.t} ${item.a}`),
        titleKey: fold(item.t), artistKey: fold(item.a),
        get li() {
          Object.defineProperty(this, "li", { value: itemElement(item, large), enumerable: true });
          return this.li;
        },
      }));
      state.order = CollectionOrder.merge(state.savedOrder, state.cache.items.map((i) => i.k));
      applyView();
    }

    // Sorting and filtering run over the whole collection, but only the first CHUNK matches are
    // drawn, and more as you scroll near the end. Moving all 4,639 items took the browser 6 to
    // 46 seconds after each sort (measured 2026-12-07); a few hundred take a moment.
    const CHUNK = 150;
    let matched = [];
    let drawn = 0;

    const useFolders = () => state.own; // folders: always on your own collection, never on another fan's

    function inFolder(key) {
      const f = state.filters.folder;
      if (!useFolders() || f === "all") return true;
      const id = state.folders.of[key] ?? null;
      return f === "none" ? !id : id === f;
    }

    const isFavorite = (key) => Boolean(state.marks[key]?.f);

    // The wishlist heart (another fan's collection): hidden until your wishlist is known, and on
    // what you own.
    function paintHeart(heart, item) {
      const on = Boolean(state.wishlist?.has(item.k));
      heart.hidden = !state.wishlist || state.mine.has(item.k);
      heart.setAttribute("aria-pressed", String(on));
      heart.title = on ? "On your wishlist: click to remove" : "Add to your wishlist";
      heart.setAttribute("aria-label", `${on ? "Remove from" : "Add to"} your wishlist: ${item.t}`);
    }

    // Listened, as the discography table has it: your own mark when you set one, otherwise
    // ticked for releases you own and have played in the extension's player.
    const playedOwned = (key) => Boolean(state.mine.has(key) && state.plays[key]?.n);
    function isListened(key) {
      const mark = state.marks[key]?.l;
      return mark === undefined ? playedOwned(key) : mark;
    }

    // Flagged as a preorder by the cached collection or wishlist, or by the release details read
    // with the genres; no longer once its release day (read with them too) has passed.
    function isPreorder(item) {
      const flagged = item.po || item.pr?.preorder || state.facts[item.k]?.p?.preorder;
      return ReleaseFormat.isPreorder(flagged, state.released[item.k]);
    }

    // Selection tick, star and folder mark of a drawn item.
    function updateItem(e) {
      const genreTags = e.li.querySelector(".bct-cv-item-genres");
      if (genreTags) {
        const tags = state.genres[e.item.k] ?? [];
        genreTags.replaceChildren(...tags.map((tag) => el("span", "bct-cv-item-genre", tag)));
        genreTags.hidden = !state.settings.showGenreTags || tags.length === 0;
      }
      const review = e.li.querySelector(".bct-cv-review");
      if (review) paintReview(review, e.item);
      const listened = e.li.querySelector(".bct-cv-listened");
      if (listened) {
        listened.checked = isListened(e.item.k);
        listened.title = listened.checked
          ? (state.marks[e.item.k]?.l === undefined ? "Listened: you own this and have played it in the extension's player (click to untick)" : "Unmark as listened")
          : "Mark as listened";
      }
      const heart = e.li.querySelector(".bct-cv-heart");
      if (heart) paintHeart(heart, e.item);
      const lengthLine = e.li.querySelector(".bct-cv-length");
      if (lengthLine) {
        const facts = state.facts[e.item.k];
        const priceLine = e.li.querySelector(".bct-cv-price");
        const tracks = facts?.n && e.item.type !== "t" ? `${facts.n.toLocaleString()} track${facts.n === 1 ? "" : "s"}` : "";
        const length = facts?.d ? (e.item.type === "t" ? ReleaseFormat.duration(facts.d) : ReleaseFormat.longDuration(facts.d)) : "";
        lengthLine.textContent = [tracks, length].filter(Boolean).join(" · ");
        const price = facts?.p ?? e.item.pr; // the wishlist's own price until the release is read
        priceLine.textContent = price ? ReleaseFormat.priceLabel(price) : "";
        lengthLine.hidden = !lengthLine.textContent;
        priceLine.hidden = !priceLine.textContent;
        const owned = e.li.querySelector(".bct-cv-owned");
        if (owned) owned.hidden = !state.mine.has(e.item.k);
        e.li.querySelector(".bct-cv-pricerow").hidden = priceLine.hidden && (!owned || owned.hidden);
      }
      const ribbon = e.li.querySelector(".bct-cv-ribbon");
      const words = ReleaseFormat.coverRibbon(isPreorder(e.item), e.item.b, state.newSince);
      ribbon.firstChild.textContent = words;
      ribbon.hidden = !words;
      const pick = e.li.querySelector(".bct-cv-pick");
      pick.checked = state.selected.has(e.item.k);
      pick.disabled = (state.downloading && !e.item.d) || (state.queueing && !e.item.u);
      pick.title = !pick.disabled ? "" : state.queueing ? "No page for this item" : "No download for this item";
      const done = state.downloaded[e.item.k];
      const dl = e.li.querySelector(".bct-cv-dlmark");
      dl.hidden = !done;
      if (done) dl.title = `Downloaded as ${BulkDownload.label(done.f)} on ${new Date(done.at).toLocaleDateString()}`;
      const eye = e.li.querySelector(".bct-cv-eye");
      if (eye) paintEye(eye, e.item);
      const hiddenMark = e.li.querySelector(".bct-cv-hiddenmark");
      if (hiddenMark) hiddenMark.hidden = !e.item.h;
      const on = isFavorite(e.item.k);
      const star = e.li.querySelector(".bct-cv-star");
      star.setAttribute("aria-pressed", String(on));
      star.title = on ? "Favorite (click to unmark)" : "Mark as favorite";
      const id = useFolders() ? state.folders.of[e.item.k] : null;
      const mark = e.li.querySelector(".bct-cv-foldermark");
      mark.textContent = id ? state.folders.list.find((f) => f.id === id)?.name ?? "" : "";
      mark.hidden = !mark.textContent || state.filters.folder === id;
      // Sorted by plays: how many, on each item.
      const plays = e.li.querySelector(".bct-cv-playsmark");
      const n = playsOf(e.item.k);
      // Only on items played at least once: unplayed ones show nothing. Not on another fan's
      // collection (the counts are your plays, not theirs).
      plays.hidden = !state.own || !PLAY_SORTS.has(state.filters.sort) || !n;
      plays.textContent = !n ? ""
        : state.filters.sort === "recent" ? `played ${new Date(playedAt(e.item.k)).toLocaleDateString()}`
        : `${n.toLocaleString()} play${n === 1 ? "" : "s"}`;
      plays.title = n ? `In this browser's player: ${n.toLocaleString()} play${n === 1 ? "" : "s"}, last on ${new Date(playedAt(e.item.k)).toLocaleDateString()}` : "Not played in this browser's player yet";
      updateReleased(e);
    }

    // "Show comments": the favorite track's title, from the release details the extension kept
    // (release:<key>, tracks[].id); only for releases whose details were read (by Refresh now).
    const favTitles = new Map(); // key → title, or null when the details aren't known (asked once)
    async function loadFavTracks(list) {
      const todo = list.filter((e) => e.item.ft && !e.item.ftt && !favTitles.has(e.item.k));
      if (!todo.length) return;
      for (const e of todo) favTitles.set(e.item.k, null); // asked once
      const stored = await browser.storage.local.get(todo.map((e) => `release:${e.item.k}`));
      let found = false;
      for (const e of todo) {
        const track = stored[`release:${e.item.k}`]?.tracks?.find((t) => String(t.id) === e.item.ft);
        if (track?.title) {
          favTitles.set(e.item.k, track.title);
          found = true;
        }
      }
      if (found) applyView({ keep: true });
    }

    // ---- Favorite track and comment (Bandcamp's "why"), as Bandcamp's own grid ----
    // Your collection: "favorite track – set" (or "– edit" under a favorite, the track linked as
    // <release>?t=<n>), then your comment with "– edit" or "Why do you love this album?". Either
    // opens one editor: the album's tracks, the comment box, Save / Cancel. Saved to Bandcamp as its
    // grid saves it (edit_collection_item, through a hidden bandcamp.com frame: BandcampFrame).
    // Another fan's collection: the same, without editing, and only where there is something.
    // Shown with the settings page's "Show favorite track and comment" on; never on the wishlist.
    const MAX_WHY = 500; // Bandcamp's limit (max_why_length)
    const WHY_HINT = "Your comment will be visible to anyone who visits this artist’s Bandcamp page.";
    const whyQuestion = (item) => `Why do you love this ${item.type === "t" ? "track" : "album"}?`;

    function editLink(text) {
      const wrap = el("span", "bct-cv-editlink", "– ");
      const button = el("button", "bct-cv-edit", text);
      button.type = "button";
      wrap.append(button);
      return wrap;
    }

    function paintReview(review, item) {
      const editable = state.own && !WISH;
      const title = item.ft ? item.ftt || favTitles.get(item.k) : null;
      const favLine = item.type === "a" && (editable || title);
      review.hidden = !state.settings.showFavoriteTrack || !(favLine || item.w || editable);
      if (review.hidden || review.classList.contains("bct-cv-editing")) return;
      // Drawn again only when what it shows changed (updateItem runs often).
      const sig = JSON.stringify([editable, title, item.ftn, item.w, review.dataset.status]);
      if (review.dataset.sig === sig) return;
      review.dataset.sig = sig;
      review.replaceChildren();
      if (favLine) {
        const fav = el("div", "bct-cv-favtrack");
        const label = el("div", "bct-cv-favlabel", "favorite track ");
        if (editable) label.append(editLink(title ? "edit" : "set"));
        fav.append(label);
        if (title) {
          const link = el("a", "bct-cv-favname", title);
          link.href = item.ftn ? `${item.u}?t=${item.ftn}` : item.u;
          fav.append(link);
        }
        review.append(fav);
      }
      if (item.w) {
        const why = el("div", "bct-cv-why");
        why.append(el("div", "bct-cv-whytext", item.w));
        if (editable) why.append(editLink("edit"));
        review.append(why);
      } else if (editable) {
        const ask = el("button", "bct-cv-edit bct-cv-whyask", whyQuestion(item));
        ask.type = "button";
        review.append(ask);
      }
      if (review.dataset.status) review.append(el("div", "bct-cv-reviewstatus", review.dataset.status));
    }

    function reviewItem(review) {
      const key = review.closest("li")?.dataset.key;
      return state.cache?.items?.find((x) => x.k === key) ?? null;
    }

    // A click in the favorite track and comment block (from onGridClick).
    function onReviewClick(event, review) {
      if (!event.target.closest(".bct-cv-edit")) return; // links: followed as links
      event.preventDefault();
      const item = reviewItem(review);
      if (item) openReviewEditor(review, item);
    }

    function closeReviewEditor(review, item, status = "") {
      review.classList.remove("bct-cv-editing");
      if (status) review.dataset.status = status; else delete review.dataset.status;
      delete review.dataset.sig;
      paintReview(review, item);
      if (status) {
        // "✓ saved" goes after a moment, as on Bandcamp's grid.
        setTimeout(() => {
          if (review.dataset.status !== status) return;
          delete review.dataset.status;
          delete review.dataset.sig;
          paintReview(review, item);
        }, 3000);
      }
    }

    function openReviewEditor(review, item) {
      review.classList.add("bct-cv-editing");
      delete review.dataset.status;
      review.replaceChildren();
      const isAlbum = item.type === "a";
      // The album's tracks, read when the editor opens: "favorite track:" and the list once
      // there's more than one, as Bandcamp's grid.
      let select = null;
      if (isAlbum) {
        const fav = el("div", "bct-cv-favtrack");
        select = el("select", "bct-cv-favselect");
        select.setAttribute("aria-label", "Favorite track");
        select.disabled = true;
        select.append(el("option", null, "loading tracks…"));
        fav.append(el("label", "bct-cv-favlabel", "favorite track:"), select);
        review.append(fav);
      }
      const question = el("label", "bct-cv-whylabel", whyQuestion(item));
      const box = el("textarea", "bct-cv-whybox");
      box.value = item.w ?? "";
      box.placeholder = WHY_HINT;
      box.rows = 5;
      box.setAttribute("aria-label", whyQuestion(item));
      const tooLong = el("p", "bct-cv-whyalert", `Your review must be ${MAX_WHY} characters or less.`);
      tooLong.hidden = true;
      const save = el("button", "bct-cv-whysave", "Save");
      save.type = "button";
      const cancel = el("button", "bct-cv-whycancel", "Cancel");
      cancel.type = "button";
      const buttons = el("div", "bct-cv-whybuttons");
      buttons.append(save, cancel);
      const status = el("div", "bct-cv-reviewstatus");
      review.append(question, box, tooLong, buttons, status);

      const firstTrack = select ? String(item.ft ?? "") : "";
      let tracks = null; // [{ id, title, num }] once read
      const dirty = () => box.value.trim() !== (item.w ?? "") || (select && tracks && select.value !== firstTrack);
      const check = () => {
        tooLong.hidden = box.value.length <= MAX_WHY;
        save.disabled = !dirty() || !tooLong.hidden;
      };
      check();
      box.addEventListener("input", check);
      select?.addEventListener("change", check);
      cancel.addEventListener("click", () => closeReviewEditor(review, item));
      // Escape: Cancel.
      for (const c of [select, box, save, cancel]) {
        c?.addEventListener("keydown", (event) => {
          if (event.key === "Escape" && !cancel.disabled) { event.preventDefault(); closeReviewEditor(review, item); }
        });
      }
      save.addEventListener("click", async () => {
        for (const c of [select, box, save, cancel]) if (c) c.disabled = true;
        status.textContent = "Saving…";
        try {
          const why = box.value.trim();
          const fields = { fan_id: Number(state.fanId), item_id: Number(item.k.slice(1)), item_type: item.k[0], why };
          // As Bandcamp's grid: the track picked, if any; if the list couldn't be read, the one
          // already set, so saving a comment doesn't lose it.
          const picked = select && tracks ? select.value : firstTrack;
          if (picked) fields.favtrack_item_id = Number(picked);
          const answer = await BandcampFrame.post({ key: item.k, path: "api/collectionowner/1/edit_collection_item", json: true, fields });
          if (answer?.ok !== true) {
            console.warn("Favorite track: Bandcamp refused it:", answer);
            const reason = BandcampFrame.reason(answer);
            throw new Error(reason ? `Bandcamp answered “${reason}”` : "Bandcamp didn't accept it");
          }
          if (why) item.w = why; else delete item.w;
          const track = tracks?.find((t) => String(t.id) === picked);
          if (picked && track) {
            item.ft = String(track.id);
            item.ftt = track.title;
            if (Number.isInteger(track.num)) item.ftn = track.num; else delete item.ftn;
          }
          // Kept in the cached copy too, so it shows until the next refresh reads it from Bandcamp.
          browser.storage.local.set({ [cacheKey()]: state.cache }).catch(() => {});
          closeReviewEditor(review, item, "✓ saved");
        } catch (err) {
          status.textContent = `Couldn't save: ${err.message}.`;
          for (const c of [box, cancel]) c.disabled = false;
          if (select && tracks) select.disabled = false;
          check();
        }
      });
      (select ?? box).focus();

      if (!select) return;
      browser.runtime.sendMessage({ type: "collection:favCandidates", albumId: item.k.slice(1) }).then((answer) => {
        if (!review.classList.contains("bct-cv-editing")) return;
        if (answer?.error || !Array.isArray(answer?.tracks)) throw new Error(answer?.error ?? "no answer");
        tracks = answer.tracks;
        select.replaceChildren(el("option", null, "select a track"));
        select.firstChild.value = "";
        for (const t of tracks) {
          const option = el("option", null, t.title);
          option.value = String(t.id);
          select.append(option);
        }
        select.value = tracks.some((t) => String(t.id) === firstTrack) ? firstTrack : "";
        // One track: nothing to pick (Bandcamp's grid hides the list too).
        select.closest(".bct-cv-favtrack").hidden = tracks.length < 2;
        select.disabled = box.disabled; // not while saving
        if (document.activeElement === document.body || !review.contains(document.activeElement)) (tracks.length < 2 ? box : select).focus();
        check();
      }).catch((err) => {
        if (!review.classList.contains("bct-cv-editing")) return;
        select.closest(".bct-cv-favtrack").hidden = true;
        status.textContent = `Couldn't read the album's tracks (${err.message}); the favorite track stays as it is.`;
      });
    }

    // Sorted by release date: the date on each item that has one.
    function updateReleased(e) {
      const mark = e.li.querySelector(".bct-cv-releasedmark");
      const ms = state.released[e.item.k];
      mark.hidden = state.filters.sort !== "released" || !ms;
      mark.textContent = ms ? `released ${ReleaseFormat.date(ms)}` : "";
    }

    function drawMore() {
      if (drawn >= matched.length) return;
      const fragment = document.createDocumentFragment();
      for (const e of matched.slice(drawn, drawn + CHUNK)) {
        updateItem(e);
        fragment.append(e.li);
      }
      drawn = Math.min(drawn + CHUNK, matched.length);
      ui.grid.append(fragment);
      document.dispatchEvent(new CustomEvent("bct-player-covers")); // player-bar.js marks the one playing
    }

    // The collection sorted one way, kept until the sort, the custom order or the items change:
    // typing a search or ticking a filter then only filters (no sort of all items each time).
    const sorted = { sort: null, order: null, entries: null, list: [] };
    function sortedEntries(sort) {
      if (sorted.sort === sort && sorted.order === state.order && sorted.entries === entries) return sorted.list;
      if (sorted.order !== state.order) {
        position.clear();
        state.order.forEach((key, i) => position.set(key, i));
      }
      Object.assign(sorted, { sort, order: state.order, entries, list: [...entries].sort(SORTS[sort] ?? SORTS.bought) });
      return sorted.list;
    }

    // keep: after a move, rearrange the items already drawn instead of starting again from the top,
    // so the page doesn't jump.
    function applyView({ keep = false } = {}) {
      if (!ui || !state.cache) return;
      const f = state.filters;
      const showHidden = state.own && !WISH; // your hidden items: always included (the Show menu picks them)
      const needle = fold(f.text);
      const genreNeedle = fold(f.genreText);
      // The text search finds titles and artists only; genres are the Genre menu's.
      const hasGenre = (key) => (state.genres[key] ?? []).some((g) => g.toLowerCase() === f.genre);
      matched = sortedEntries(f.sort).filter(({ item, text }) =>
        (item.type === "t" ? f.tracks : f.albums) &&
        (showHidden ? (f.hidden === "all" || (f.hidden === "hidden") === item.h) : !item.h) &&
        (!needle || text.includes(needle)) &&
        (!genreNeedle || (state.genres[item.k] ?? []).some((g) => foldKept(g).includes(genreNeedle))) &&
        (!f.genre || hasGenre(item.k)) &&
        (!f.favorites || (state.own && isFavorite(item.k))) &&
        (!f.nyp || isNyp(state.facts[item.k]?.p ?? item.pr)) &&
        (!f.notMine || !state.mine.has(item.k)) &&
        (!f.hideListened || !isListened(item.k)) &&
        inFolder(item.k));
      if (keep && drawn) {
        // At least the first CHUNK: a filter with a few matches may have gained some (a scan).
        const list = matched.slice(0, Math.max(drawn, CHUNK));
        drawn = list.length;
        const kids = ui.grid.children;
        list.forEach((e, i) => { if (kids[i] !== e.li) ui.grid.insertBefore(e.li, kids[i] ?? null); });
        while (kids.length > list.length) kids[kids.length - 1].remove();
        document.dispatchEvent(new CustomEvent("bct-player-covers")); // items brought back may be stale
      } else {
        drawn = 0;
        ui.grid.replaceChildren();
        drawMore();
      }
      for (const e of matched.slice(0, drawn)) updateItem(e);
      if (state.settings.showFavoriteTrack) loadFavTracks(matched.slice(0, drawn));
      showFolders();
      const favorites = entries.filter((e) => isFavorite(e.item.k) && (showHidden || !e.item.h)).length;
      ui.favCount.textContent = favorites.toLocaleString();
      showSelection();
      ui.empty.hidden = matched.length > 0;
      ui.hiddenFilter.hidden = !showHidden;
    }

    // ---- Genres -----------------------------------------------------------------------------------
    // Each release's genre tags, as on its page, from the release details the extension keeps
    // (background/releases.js): one request per release not read before, so Refresh now reads
    // them when asked, with a pause after each request, and keeps a small index (GENRES_KEY)
    // shared by every collection shown here.

    let scanning = null; // { stopped }
    let refreshing = null;

    function genreCounts() {
      const showHidden = state.own && !WISH; // your hidden items: always included (the Show menu picks them)
      const counts = new Map(); // lower case → { name, n }
      for (const item of state.cache?.items ?? []) {
        if (item.h && !showHidden) continue;
        for (const name of new Set(state.genres[item.k] ?? [])) {
          const id = name.toLowerCase();
          const c = counts.get(id) ?? counts.set(id, { name, n: 0 }).get(id);
          c.n += 1;
        }
      }
      // Alphabetical, accents ignored (fold), like the Artist and Title sorts; or most items
      // first (the genre order button), ties alphabetical.
      // The sort keys are worked out once per genre, not in each comparison (thousands of genres).
      const rows = [...counts.entries()].map((entry) => ({ entry, key: fold(entry[0]) }));
      const byName = (a, b) => cmp(a.key, b.key) || cmp(a.entry[0], b.entry[0]);
      const byCount = (a, b) => b.entry[1].n - a.entry[1].n || byName(a, b);
      return rows.sort(state.genreOrder === "count" ? byCount : byName).map((row) => row.entry);
    }

    // The genre trigger's label and the details button; the menu's options only while it's open
    // (fillGenreOptions, again on opening it). Rebuilding the options, a button per genre (thousands),
    // on each call froze the page for about 3 s after a Refresh that found nothing new (measured
    // 2026-12-13: 70 ms of script, then 2.8 s before the next frame).
    function showGenres() {
      if (!ui || !state.cache) return;
      ui.details.hidden = genresLeft() === 0;
      if (!ui.genreMenu.hidden) fillGenreOptions();
      else {
        const current = state.filters.genre;
        ui.genre.textContent = state.filters.genreText || (current ? genreName(current) : "All genres");
      }
      if (!scanning && !state.fetching) showStatus();
    }

    // A genre's name as tagged (its first spelling found), from its lower-case id.
    function genreName(id) {
      for (const tags of Object.values(state.genres)) {
        for (const name of tags ?? []) if (name.toLowerCase() === id) return name;
      }
      return id;
    }

    // The menu's options, worked out on opening it (and when the genres or their order change);
    // typing in its search only filters them. Only the first GENRE_PAGE matches are made into
    // buttons, more as the list is scrolled near its end: a collection of 4,600 items has thousands
    // of genres, and a button for each took about 3 s to show, and 1 s for each key typed
    // (2026-12-14).
    const GENRE_PAGE = 150;
    let genreRows = [];    // [value, text, lower-case text], "All genres" first
    let genreMatches = []; // the rows the search text matches
    let genreShown = 0;    // how many of them are buttons

    function fillGenreOptions() {
      const list = genreCounts();
      const current = state.filters.genre;
      const options = [["", "All genres"]];
      for (const [id, { name, n }] of list) options.push([id, `${name} (${n.toLocaleString()})`]);
      if (current && !list.some(([id]) => id === current)) options.push([current, current]);
      genreRows = options.map(([value, text]) => [value, text, fold(text)]);
      // Keep the trigger focused on the selected genre; search text belongs in the menu,
      // and the option's item count is useful in the list but not in the selected label.
      ui.genre.textContent = state.filters.genreText || (current ? list.find(([id]) => id === current)?.[1].name ?? current : "All genres");
      filterGenreOptions(true);
    }

    // keep: the genres changed under an open menu (a scan going on); it keeps as many options
    // shown, and where it's scrolled to.
    function filterGenreOptions(keep = false) {
      const needle = fold(ui.genreSearch.value);
      genreMatches = needle ? genreRows.filter(([value, , lower]) => !value || lower.includes(needle)) : genreRows;
      const scroll = keep ? ui.genreOptions.scrollTop : 0;
      const count = keep ? Math.max(genreShown, GENRE_PAGE) : GENRE_PAGE;
      genreShown = 0;
      ui.genreOptions.replaceChildren();
      moreGenreOptions(count);
      ui.genreOptions.scrollTop = scroll;
    }

    function moreGenreOptions(count = GENRE_PAGE) {
      const current = state.filters.genre;
      const next = genreMatches.slice(genreShown, genreShown + count);
      genreShown += next.length;
      ui.genreOptions.append(...next.map(([value, text]) => {
        const option = el("button", "bct-cv-genre-option", text);
        option.type = "button";
        option.dataset.value = value;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(value === current));
        return option;
      }));
    }

    function pickGenre(value) {
      state.filters.genre = value;
      state.filters.genreText = "";
      ui.genreSearch.value = "";
      saveFilters();
      applyView();
      ui.genreMenu.hidden = true;
      ui.genre.setAttribute("aria-expanded", "false");
      showGenres();
    }

    const genresLeft = () => state.cache?.items.filter((i) => !state.genres[i.k]).length ?? 0;

    // Refresh the collection cache independently from reading release details.
    async function refreshNow() {
      if (refreshing) {
        refreshing.stopped = true;
        refreshing.controller?.abort(); // the request in flight ends now, not when Bandcamp answers
        ui.refresh.disabled = true;
        return;
      }
      if (state.fetching) return;
      // One scan at a time across tabs (background/scan-lock.js): another tab scanning a
      // collection or a discography, and this one doesn't start (Bandcamp throttles two at once).
      const whose = whoseText();
      ui.refresh.disabled = true;
      const lock = await ScanLock.acquire({ what: "collection", title: whose });
      ui.refresh.disabled = false;
      if (lock.busy) return showMessage(ScanLock.busyText(lock.busy));
      try {
        // Refresh reads the details (genres, release date, length, price) of the items it finds
        // new, under the same lock. Not the first read: a whole collection's details take a
        // request each, so those stay with "Read missing items details".
        const before = state.cache ? new Set(state.cache.items.map((item) => item.k)) : null;
        const run = await refreshCache(true, true);
        refreshLabel();
        if (before && run && !run.stopped && state.cache) {
          const fresh = state.cache.items.filter((item) => !before.has(item.k) && !state.genres[item.k]);
          if (fresh.length) await readDetails(new Set(fresh.map((item) => item.k)));
        }
      } finally {
        lock.release();
      }
    }

    async function readMissingDetails() {
      if (scanning) {
        scanning.stopped = true;
        ui.details.disabled = true;
        return;
      }
      await scanGenres();
    }

    // Label the cache refresh according to whether this collection has been read before.
    function refreshLabel() {
      const first = !state.cache;
      ui.refresh.textContent = first ? `Read ${NOUN}` : "Refresh";
      ui.refresh.classList.remove("bct-cv-stop");
      if (first) ui.details.hidden = true; // nothing read yet: showGenres shows it once there are items
      ui.refresh.title = first
        ? `Reads the items in this ${NOUN}.`
        : `Reads the ${NOUN} items again to find new items, and reads the new items' details.`;
    }

    let genresTimer = null;
    function showGenresSoon() {
      clearTimeout(genresTimer);
      genresTimer = setTimeout(showGenres, 300);
    }

    async function saveGenres(found, dates = {}, facts = {}) {
      if (!Object.keys(found).length && !Object.keys(dates).length && !Object.keys(facts).length) return;
      // Merged with the stored indexes: another tab may be scanning too.
      const { [GENRES_KEY]: stored = {}, [RELEASED_KEY]: storedDates = {}, [FACTS_KEY]: storedFacts = {} } = await browser.storage.local.get([GENRES_KEY, RELEASED_KEY, FACTS_KEY]);
      await browser.storage.local.set({ [GENRES_KEY]: Object.assign(stored, found), [RELEASED_KEY]: Object.assign(storedDates, dates), [FACTS_KEY]: Object.assign(storedFacts, facts) });
    }

    // Release dates, lengths and prices of releases whose genres were read before those were kept:
    // from the release details the extension stored then (release:<key>), 500 at a time, once.
    async function fillReleaseDates() {
      const todo = (state.cache?.items ?? []).filter((i) => state.genres[i.k] && (state.released[i.k] == null || state.facts[i.k]?.n == null)).map((i) => i.k);
      if (!todo.length) return;
      const dates = {};
      const facts = {};
      for (let i = 0; i < todo.length; i += 500) {
        const chunk = todo.slice(i, i + 500);
        const stored = await browser.storage.local.get(chunk.map((k) => `release:${k}`));
        for (const k of chunk) {
          const entry = stored[`release:${k}`];
          if (!entry) continue;
          if (state.released[k] == null) dates[k] = state.released[k] = entry.release ?? 0;
          if (state.facts[k]?.n == null) facts[k] = state.facts[k] = factsOf(entry);
        }
        // Used now: kept another six months (background/releases.js).
        const used = chunk.filter((k) => stored[`release:${k}`]);
        if (used.length) ask({ type: "release:seen", keys: used }).catch(() => {});
      }
      await saveGenres({}, dates, facts);
      if (!state.own || WISH) applyView();
      sorted.sort = null;
      if (READ_SORTS.has(state.filters.sort)) applyView();
    }

    const ask = (message) => browser.runtime.sendMessage(message).then((answer) => {
      if (answer?.error) throw new Error(answer.error);
      return answer;
    });

    async function readGenres(item) {
      let bandId = item.bid;
      try {
        return await ask({ type: "release:get", key: item.k, bandId, tags: true });
      } catch (err) {
        if (bandId || !item.u) throw err;
        // No band ID known: read it from the release's page.
        bandId = (await ask({ type: "release:bandId", url: item.u })).bandId;
        const answer = await ask({ type: "release:get", key: item.k, bandId, tags: true });
        return { ...answer, network: true };
      }
    }

    // One scan at a time across tabs (background/scan-lock.js), as Refresh: another tab scanning a
    // collection or a discography, and this one doesn't start (Bandcamp throttles two at once).
    // The lock goes with the page (pagehide), and pageshow's resume asks for it again.
    let detailsStarting = false; // asking for the lock: a second click waits for that answer
    async function scanGenres() {
      if (scanning || detailsStarting || state.fetching || !genresLeft()) return;
      detailsStarting = true;
      ui.details.disabled = true;
      let lock;
      try {
        lock = await ScanLock.acquire({ what: "collection", title: whoseText() });
      } finally {
        detailsStarting = false;
        ui.details.disabled = false;
      }
      if (lock.busy) return showMessage(ScanLock.busyText(lock.busy));
      try {
        await readDetails();
      } finally {
        lock.release();
      }
    }

    // only: a Set of keys (Refresh's new items) to read; otherwise every item not read yet.
    async function readDetails(only = null) {
      const delay = (await Toolkit.load()).scanSettings?.delay ?? 1000;
      const todo = state.cache?.items.filter((i) => !state.genres[i.k] && (!only || only.has(i.k))) ?? [];
      if (scanning || !todo.length || state.fetching) return;
      const run = scanning = { stopped: false, interrupted: false };
      // Left for another page with the page kept in the back-forward cache: a request in flight is
      // never answered (the reader waited forever, "Reading item info… X of Y" stuck after Back).
      // gone ends that wait; pageshow starts the scan again.
      run.gone = new Promise((resolve, reject) => { run.leave = () => reject(new Error("page left")); });
      run.gone.catch(() => {});
      run.ended = new Promise((resolve) => { run.end = resolve; });
      ui.refresh.hidden = true;
      ui.details.textContent = "Stop";
      ui.details.classList.add("bct-cv-stop");
      ui.details.title = "Stop items scan";
      ui.details.disabled = false;
      ui.progress.hidden = false;
      ui.progress.max = todo.length;
      let done = 0;
      let failed = 0;
      let found = {};
      let dates = {};
      let facts = {};
      // Saves one at a time (each merges with what's stored), what's been read since the last.
      let saving = Promise.resolve();
      let savedAt = Date.now(); // the last save, or the scan's start
      let savingNow = false;
      const flush = () => {
        savedAt = Date.now();
        savingNow = true;
        const batch = [found, dates, facts];
        found = {};
        dates = {};
        facts = {};
        saving = saving.then(() => saveGenres(...batch)).then(() => { savingNow = false; });
        return saving;
      };
      // READERS readers take the next release in turn; a throttled one goes back in the queue.
      const queue = todo.map((item) => ({ item, tries: 0 }));
      const pace = ScanPace.create();
      const reader = async () => {
        while (!run.stopped && queue.length) {
          if (pace.left() > 0) {
            await sleep(Math.min(pace.left(), 500)); // in steps, so Stop doesn't wait out the pause
            continue;
          }
          const job = queue.shift();
          let network = false;
          try {
            const answer = await Promise.race([readGenres(job.item), run.gone]);
            network = answer.network;
            found[job.item.k] = answer.entry.tags ?? [];
            state.genres[job.item.k] = found[job.item.k];
            dates[job.item.k] = state.released[job.item.k] = answer.entry.release ?? 0;
            facts[job.item.k] = state.facts[job.item.k] = factsOf(answer.entry);
            if (!state.own || WISH) { // its length and price, on the item if it's drawn
              const e = entries.find((x) => x.item.k === job.item.k);
              if (e?.li?.isConnected) updateItem(e);
            }
            pace.ok();
          } catch (err) {
            if (run.interrupted) break; // read again when the scan starts again
            if (pace.isThrottled(err) && ++job.tries < pace.tries) {
              network = true;
              queue.push(job);
              const ms = pace.pause(); // 0: another reader set the pause already
              if (ms) showStatus(`Bandcamp asked to slow down: waiting ${Math.round(ms / 1000)} s…`);
              continue;
            }
            failed += 1;
          }
          done += 1;
          ui.progress.value = done;
          showStatus(`Reading item info... ${done.toLocaleString()} of ${todo.length.toLocaleString()}`);
          if (done % 25 === 0) showGenresSoon();
          if (!savingNow && Date.now() - savedAt >= SAVE_EVERY) {
            flush();
            // The storage listeners (start) leave this scan's saves to it.
            sorted.sort = null;
            if (state.filters.genre) applyView({ keep: true });
          }
          if (network && !run.stopped) await sleep(delay);
        }
      };
      await Promise.all(Array.from({ length: Math.min(READERS, todo.length) }, reader));
      await flush();
      if (READ_SORTS.has(state.filters.sort)) sorted.sort = null;
      scanning = null;
      if (state.filters.genre || state.filters.nyp) applyView({ keep: true });
      ui.refresh.hidden = false;
      ui.details.textContent = "Read missing items details";
      ui.details.classList.remove("bct-cv-stop");
      ui.details.title = "Reads missing items details like track count, duration & genres list.";
      ui.details.disabled = false;
      ui.progress.hidden = true;
      showGenres();
      run.end();
      if (run.interrupted) return;
      showMessage(failed ? `Couldn't read the details of ${failed.toLocaleString()} item${failed === 1 ? "" : "s"}; Read missing items details tries them again.` : "");
    }

    // The scan stops as the page goes into the back-forward cache and starts again on coming
    // back to it (Back), from the items not read yet. Refresh (reading the collection itself)
    // stops too, and isn't started again: the lock went with the page, so a scan on the next page
    // starts at once instead of following a read still going on here (2026-12-15).
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) return;
      if (refreshing) {
        refreshing.stopped = true;
        refreshing.controller?.abort();
      }
      if (!scanning) return;
      scanning.interrupted = scanning.stopped = true;
      scanning.leave();
    });
    window.addEventListener("pageshow", async (event) => {
      const run = scanning;
      if (!event.persisted || !run?.interrupted) return;
      await run.ended;
      if (!scanning) scanGenres().catch((err) => console.warn("Collection view: couldn't resume reading item info:", err));
    });

    function ago(ms) {
      const minutes = Math.round((Date.now() - ms) / 60000);
      if (minutes < 1) return "just now";
      if (minutes < 60) return `${minutes} min ago`;
      const hours = Math.round(minutes / 60);
      return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
    }

    function showStatus(text) {
      if (text != null) {
        ui.status.textContent = text;
        return;
      }
      if (!state.cache) return;
      const hidden = state.cache.items.filter((i) => i.h).length;
      const left = genresLeft();
      ui.status.textContent = `${state.cache.items.length.toLocaleString()} items${hidden ? ` (${hidden.toLocaleString()} hidden)` : ""} · updated ${ago(state.cache.fetched)}`
        + (left ? ` · details for ${left.toLocaleString()} items not read yet` : "");
    }

    function layoutAttributes() {
      // "Use the full window width" (this view's own setting since 2026-12-09): the profile
      // page's full-width rules (collection-view.css).
      root.toggleAttribute("data-bct-cview-wide", Boolean(state.settings.enabled && state.settings.fullWidth));
      ui.root.style.setProperty("--bct-cv-size", `${state.settings.gridSize}px`);
    }

    // ---- Controls --------------------------------------------------------------------------------

    // The genre menu's order, for every collection (yours and other fans'), kept with the filters.
    async function saveGenreOrder() {
      const { [STATE_KEY]: stored } = await browser.storage.local.get(STATE_KEY);
      await browser.storage.local.set({ [STATE_KEY]: { ...stored, genreOrder: state.genreOrder } });
    }
    function showGenreOrder() {
      const byCount = state.genreOrder === "count";
      ui.genreOrder.textContent = byCount ? "⇅ Count" : "⇅ A–Z";
      ui.genreOrder.title = byCount ? "Order of the Genre menu: most items first (click for A–Z)" : "Order of the Genre menu: A–Z (click for most items first)";
      ui.genreOrder.setAttribute("aria-label", byCount ? "Genre order: most items first" : "Genre order: A to Z");
    }

    function saveFilters() {
      if (!state.own) return; // another fan's collection: your own settings stay as they are
      const { sort, albums, tracks, hidden, folder, favorites, hideListened } = state.filters;
      browser.storage.local.set({ [STATE_KEY]: { sort, albums, tracks, hidden, folder, favorites, hideListened, format: state.format, genreOrder: state.genreOrder } });
    }

    function buildUi(container) {
      const box = el("section", "bct-cv");
      box.setAttribute("aria-label", WISH ? "Wishlist, toolkit view" : "Collection, toolkit view");

      const bar = el("div", "bct-cv-bar");
      // No title on your own collection; on another fan's, a note that it can't be changed.
      const status = el("span", "bct-cv-status");
      status.setAttribute("aria-live", "polite");
      const refresh = el("button", "bct-cv-button", "Refresh");
      refresh.type = "button";
      refresh.title = `Reads the ${WISH ? "wishlist" : "collection"} items again to find new items, and reads the new items' details.`;
      refresh.addEventListener("click", refreshNow);
      const details = el("button", "bct-cv-button", "Read missing items details");
      details.type = "button";
      details.title = "Reads missing items details like track count, duration & genres list.";
      details.addEventListener("click", readMissingDetails);
      const progress = el("progress", "bct-cv-progress");
      progress.hidden = true;
      bar.append(status, progress, refresh, details);

      const controls = el("div", "bct-cv-controls");
      const search = el("input", "bct-cv-search");
      search.type = "search";
      const whose = whoseText({ this: true });
      search.placeholder = `Search ${whose} …`;
      search.setAttribute("aria-label", `Search ${whose}`);
      // Filtered once typing pauses (150 ms): each run filters every item and redraws the grid.
      let searchTimer = null;
      search.addEventListener("input", () => {
        state.filters.text = search.value.trim();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(applyView, 150);
      });

      const searchBox = SearchClear.wrap(search);

      const genreSearch = el("input", "bct-cv-search bct-cv-genre-search");
      genreSearch.type = "search";
      genreSearch.placeholder = "Search genres…";
      genreSearch.setAttribute("aria-label", "Search genre tags");
      genreSearch.value = state.filters.genreText;
      genreSearch.addEventListener("input", () => { if (!genreMenu.hidden) filterGenreOptions(); });
      genreSearch.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          genreMenu.hidden = true;
          genre.setAttribute("aria-expanded", "false");
          genre.focus();
        } else if (event.key === "Enter") {
          event.preventDefault();
          state.filters.genreText = genreSearch.value.trim();
          saveFilters();
          applyView();
          genreMenu.hidden = true;
          genre.setAttribute("aria-expanded", "false");
          showGenres();
        }
      });

      const sortLabel = el("label", null, "Sort ");
      const sort = el("select");
      sort.name = "sort";
      for (const [value, text] of [["custom", "Custom order"], ["bought", WISH ? "Recently added" : "Recently purchased"], ["released", "Release date"], ["played", "Most played"], ["recent", "Recently played"], ["priceLow", "Price: low to high"], ["priceHigh", "Price: high to low"], ["title", "Title: A-Z"], ["artist", "Artist: A-Z"]]) {
        // Your own arrangement and your plays only: on another fan's collection the plays would be yours, not theirs.
        if (!state.own && (value === "custom" || PLAY_SORTS.has(value))) continue;
        const o = el("option", null, text);
        o.value = value;
        sort.append(o);
      }
      sort.value = state.filters.sort;
      sort.addEventListener("change", () => {
        state.filters.sort = sort.value;
        if (sort.value !== "custom" && state.arranging) setArranging(false);
        saveFilters();
        applyView();
      });
      sortLabel.append(sort);

      const kinds = el("span", "bct-cv-kinds");
      const boxes = {};
      for (const [name, label] of [["albums", "Albums"], ["tracks", "Tracks"]]) {
        const wrap = el("label");
        const input = el("input");
        input.type = "checkbox";
        input.checked = state.filters[name];
        input.addEventListener("change", () => {
          // The view is never empty because of these: the last ticked one stays ticked.
          if (!input.checked && !boxes[name === "albums" ? "tracks" : "albums"].checked) {
            input.checked = true;
            return;
          }
          state.filters[name] = input.checked;
          saveFilters();
          applyView();
        });
        boxes[name] = input;
        wrap.append(input, ` ${label}`);
        kinds.append(wrap);
      }

      const hiddenFilter = el("label", "bct-cv-hiddenfilter bct-cv-rightgroup", "Show ");
      const hidden = el("select");
      hidden.name = "hidden";
      for (const [value, text] of [["all", "Visible & hidden"], ["visible", "Visible only"], ["hidden", "Hidden only"]]) {
        const o = el("option", null, text);
        o.value = value;
        hidden.append(o);
      }
      hidden.value = state.filters.hidden;
      hidden.addEventListener("change", () => { state.filters.hidden = hidden.value; saveFilters(); applyView(); });
      hiddenFilter.append(hidden);

      const favWrap = el("label", "bct-cv-favfilter");
      const fav = el("input");
      fav.type = "checkbox";
      fav.name = "favorites";
      fav.checked = state.filters.favorites;
      fav.addEventListener("change", () => { state.filters.favorites = fav.checked; saveFilters(); applyView(); });
      const favCount = el("span", "bct-cv-folder-count");
      favWrap.append(fav, " Favorites", favCount);

      // Another fan's collection: name your price releases only (known once their genres are read;
      // not saved, so it starts off on each visit).
      const nypWrap = el("label", "bct-cv-nypfilter");
      const nyp = el("input");
      nyp.type = "checkbox";
      nyp.name = "nyp";
      nyp.checked = state.filters.nyp;
      nyp.addEventListener("change", () => { state.filters.nyp = nyp.checked; applyView(); });
      nypWrap.title = "Releases with $0 minimum price.";
      nypWrap.append(nyp, " NYP only");

      // Another fan's collection: leave out what you own (from your stored library; shown once
      // that's known, not saved).
      const notMineWrap = el("label", "bct-cv-notminefilter");
      const notMine = el("input");
      notMine.type = "checkbox";
      notMine.name = "notMine";
      notMine.checked = state.filters.notMine;
      notMine.addEventListener("change", () => { state.filters.notMine = notMine.checked; applyView(); });
      notMineWrap.append(notMine, " Hide owned");
      notMineWrap.hidden = !state.mine.size;

      // Your wishlist (saved, as Favorites) and another fan's collection (not saved): leave out what
      // you've listened to (isListened; logged in only).
      const hideListenedWrap = el("label", "bct-cv-listenedfilter");
      const hideListened = el("input");
      hideListened.type = "checkbox";
      hideListened.name = "hideListened";
      hideListened.checked = state.filters.hideListened;
      hideListened.addEventListener("change", () => { state.filters.hideListened = hideListened.checked; saveFilters(); applyView(); });
      hideListenedWrap.append(hideListened, " Hide listened");
      hideListenedWrap.hidden = !state.me;

      const arrange = el("button", "bct-cv-button bct-cv-arrange", "Arrange items");
      arrange.type = "button";
      arrange.setAttribute("aria-pressed", "false");
      arrange.addEventListener("click", () => setArranging(!state.arranging));

      const download = el("button", "bct-cv-button bct-cv-download", "Bulk download");
      download.type = "button";
      download.setAttribute("aria-pressed", "false");
      download.addEventListener("click", () => setDownloading(!state.downloading));

      // Genres: a menu of the tags read so far (by Refresh now), with counts.
      const genreLabel = el("span", "bct-cv-genrelbl", "Genre ");
      const genre = el("button", "bct-cv-button bct-cv-genre-trigger", "All genres");
      genre.type = "button";
      genre.setAttribute("aria-haspopup", "listbox");
      genre.setAttribute("aria-expanded", "false");
      genre.addEventListener("click", () => {
        const open = ui.genreMenu.hidden;
        if (open && state.cache) fillGenreOptions(); // built only while open (showGenres)
        ui.genreMenu.hidden = !open;
        genre.setAttribute("aria-expanded", String(open));
        if (open) genreSearch.focus();
      });
      const genreMenu = el("div", "bct-cv-genre-menu");
      genreMenu.hidden = true;
      genreMenu.append(SearchClear.wrap(genreSearch));
      const genreOptions = el("div", "bct-cv-genre-options");
      genreOptions.setAttribute("role", "listbox");
      genreOptions.addEventListener("click", (event) => {
        const option = event.target.closest(".bct-cv-genre-option");
        if (option) pickGenre(option.dataset.value);
      });
      // More options as the list nears its end (scrolled, or tabbed through).
      genreOptions.addEventListener("scroll", () => {
        if (genreShown < genreMatches.length && genreOptions.scrollTop + genreOptions.clientHeight > genreOptions.scrollHeight - 300) moreGenreOptions();
      }, { passive: true });
      genreMenu.append(genreOptions);
      genreLabel.append(genre, genreMenu);
      const genreOrder = el("button", "bct-cv-button bct-cv-genreorder");
      genreOrder.type = "button";
      genreOrder.addEventListener("click", () => {
        state.genreOrder = state.genreOrder === "count" ? "name" : "count";
        saveGenreOrder();
        showGenreOrder();
        showGenres();
      });
      // The genre picker, search menu and order button stay grouped as one control.
      const genreGroup = el("span", "bct-cv-genregroup");
      genreGroup.append(genreLabel, genreOrder);
      // Albums / Tracks right after the search, then Favorites (your own collection only) or Name
      // your price (another fan's collection); Genre right after Sort.
      // The wishlist: Favorites right after Name your price, then Hide listened.
      if (WISH && state.own) controls.append(searchBox, kinds, nypWrap, favWrap, hideListenedWrap, sortLabel, genreGroup, hiddenFilter);
      else controls.append(searchBox, kinds, ...(state.own ? [favWrap] : [nypWrap, notMineWrap, hideListenedWrap]), sortLabel, genreGroup, hiddenFilter);
      // Queue mode: pick several items and play them, or add them to the player's queue. Shown only
      // while the player is on (CSS: html[data-bct-player-on]).
      const queueing = el("button", "bct-cv-button bct-cv-queue", "Queue albums");
      queueing.type = "button";
      queueing.setAttribute("aria-pressed", "false");
      queueing.addEventListener("click", () => setQueueing(!state.queueing));
      // The three modes side by side; they sit at the right end of the folder bar (showFolders).
      const modes = el("span", "bct-cv-modes");
      // The wishlist: arranging only (no downloads; nothing to queue whole).
      if (state.own) modes.append(...(WISH ? [arrange] : [arrange, queueing, download]));

      // Shown in Download mode: format, quick selections, start, progress and results.
      const dlBar = el("div", "bct-cv-dlbar");
      const formatLabel = el("label", null, "Format ");
      const format = el("select");
      format.name = "format";
      for (const [value, text] of BulkDownload.FORMATS) {
        const o = el("option", null, text);
        o.value = value;
        format.append(o);
      }
      format.value = state.format;
      format.addEventListener("change", () => { state.format = format.value; saveFilters(); });
      formatLabel.append(format);
      const dlPicks = el("span", "bct-cv-selmoves");
      for (const [action, text] of [["shown", "Select all"], ["new", "Select not downloaded yet"], ["none", "Select none"]]) {
        const button = el("button", "bct-cv-button", text);
        button.type = "button";
        button.dataset.pick = action;
        button.title = action === "shown" ? "Everything shown: the current folder, search and filters" : "";
        button.addEventListener("click", () => selectForDownload(action));
        dlPicks.append(button);
      }
      const dlStart = el("button", "bct-cv-button bct-cv-primary", "Download selected (0)");
      dlStart.type = "button";
      dlStart.addEventListener("click", runDownloads);
      const dlRun = el("div", "bct-cv-dlrun");
      dlRun.hidden = true;
      const dlProgress = el("progress");
      const dlLine = el("span", "bct-cv-dlline");
      dlLine.setAttribute("aria-live", "polite");
      const dlCancel = el("button", "bct-cv-button", "Cancel");
      dlCancel.type = "button";
      dlCancel.addEventListener("click", () => job?.stop());
      dlRun.append(dlProgress, dlLine, dlCancel);
      const dlResults = el("ul", "bct-cv-dlresults");
      dlBar.append(formatLabel, dlPicks, dlStart, el("span", "bct-cv-muted", "Selected items will be downloaded one at a time into a folder named 'Bandcamp' in your browser's download folder."), dlRun, dlResults);

      // Shown in Queue mode: quick selections, Play selected, Add selected to queue, result.
      const qBar = el("div", "bct-cv-qbar");
      const qPicks = el("span", "bct-cv-selmoves");
      for (const [action, text] of [["shown", "Select all shown"], ["none", "Select none"]]) {
        const button = el("button", "bct-cv-button", text);
        button.type = "button";
        button.dataset.pick = action;
        button.title = action === "shown" ? "Everything shown: the current folder, search and filters" : "";
        button.addEventListener("click", () => selectForQueue(action));
        qPicks.append(button);
      }
      const qPlay = el("button", "bct-cv-button", "Play selected (0)");
      qPlay.type = "button";
      qPlay.title = "Clear the player's queue and play the selected items, one after another";
      qPlay.addEventListener("click", () => queueSelected(true));
      const qAdd = el("button", "bct-cv-button", "Add selected to queue (0)");
      qAdd.type = "button";
      qAdd.title = "Add the selected items to the end of the player's queue (ones already in it are skipped)";
      qAdd.addEventListener("click", () => queueSelected(false));
      const qResult = el("span", "bct-cv-qresult");
      qResult.setAttribute("aria-live", "polite");
      qBar.append(qPicks, qPlay, qAdd, qResult);

      // Shown while arranging: what's selected, moves for the selection, file export and import.
      const arrangeBar = el("div", "bct-cv-arrangebar");
      const help = el("span", "bct-cv-muted", "Drag items (the mouse wheel and Page Up/Down scroll meanwhile; Esc cancels), or use ⤒ # ⤓ on an item. Tick several to move them together.");
      const selection = el("span", "bct-cv-selection");
      const selectShown = el("button", "bct-cv-button", "Select all shown");
      selectShown.type = "button";
      selectShown.title = "Everything shown: the current folder, search and filters";
      selectShown.addEventListener("click", () => {
        for (const e of matched) state.selected.add(e.item.k);
        applyView({ keep: true });
      });
      const selectionMoves = el("span", "bct-cv-selmoves");
      // "Add to playlist…": your collection only, shown while Edit playlists is on (CSS).
      const selectionActions = [["top", "Move to top"], ["position", "Move to position…"], ["bottom", "Move to bottom"], ["folder", "Move to folder…"], ["favorite", "★ Favorite"], ["unfavorite", "☆ Unfavorite"], ...(WISH ? [] : [["playlist", "Add to playlist…"]]), ["clear", "Clear selection"]];
      for (const [action, text] of selectionActions) {
        const button = el("button", `bct-cv-button${action === "playlist" ? " bct-cv-plist-sel" : ""}`, text);
        button.type = "button";
        button.dataset.action = action;
        button.addEventListener("click", () => {
          if (action === "clear") clearSelection();
          else if (action === "playlist") addToPlaylist(button, matched.filter(({ item }) => state.selected.has(item.k)).map(({ item }) => item));
          else if (action === "folder") openFolderMenu(button, [...state.selected]);
          else if (action === "favorite" || action === "unfavorite") setFavorites([...state.selected], action === "favorite");
          else moveCommand(action, [...state.selected]);
        });
        selectionMoves.append(button);
      }
      const files = el("span", "bct-cv-files");
      const reset = el("button", "bct-cv-button", "Reset to default order");
      reset.title = `Put every item back in the order your profile's ${WISH ? "wishlist" : "collection"} tab shows on Bandcamp`;
      reset.type = "button";
      reset.addEventListener("click", resetOrder);
      files.append(reset);
      arrangeBar.append(help, selectShown, selection, selectionMoves, files);

      const message = el("p", "bct-cv-message");
      message.hidden = true;
      const empty = el("p", "bct-cv-muted bct-cv-empty", "Nothing matches.");
      empty.hidden = true;
      const grid = el("ol", "bct-cv-grid");

      // Reaching this marker below the grid draws the next items.
      const more = el("div", "bct-cv-more");
      new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) drawMore(); }, { rootMargin: "1500px 0px" }).observe(more);

      grid.addEventListener("click", onGridClick);
      grid.addEventListener("change", onGridChange);
      grid.addEventListener("pointerdown", onPointerDown);
      // No native drag of links and covers while arranging: the toolkit's own drag replaces it.
      grid.addEventListener("dragstart", (event) => { if (state.arranging) event.preventDefault(); });

      // Folders: All, each folder, Not in a folder, + New folder; Rename and Delete for the one shown.
      const folderBar = el("nav", "bct-cv-folders");
      folderBar.setAttribute("aria-label", "Folders");
      folderBar.addEventListener("click", onFolderBarClick);

      box.append(bar, controls, folderBar, arrangeBar, dlBar, qBar, message, empty, grid, more);
      // A view left by an earlier version of the extension (after an update or a reload during
      // development, Firefox runs the new version in tabs already open): replace it.
      for (const old of container.querySelectorAll(":scope > .bct-cv")) old.remove();
      if (!WISH) for (const old of document.querySelectorAll(".bct-cv-foldermenu, .bct-cv-ghost")) old.remove();
      container.prepend(box);
      box.classList.toggle("bct-cv-readonly", !state.own);
      box.classList.toggle("bct-cv-wish", WISH && state.own); // your wishlist
      ui = {
        root: box, notMineWrap, status, progress, refresh, details, message, empty, grid, hiddenFilter, arrange, sort, selection, selectionMoves, folderBar, modes, favCount, genre, genreMenu, genreSearch, genreOptions, genreOrder,
        download, dlStart, dlRun, dlProgress, dlLine, dlResults, format, dlNone: dlPicks.querySelector('[data-pick="none"]'),
        queueing, qPlay, qAdd, qResult, qNone: qPicks.querySelector('[data-pick="none"]'),
      };
      showGenreOrder();
    }

    // A message with expire fades out after a few seconds, unless another replaced it.
    let messageTimer = 0;
    function showMessage(text, { expire = false } = {}) {
      clearTimeout(messageTimer);
      ui.message.classList.remove("bct-cv-fading");
      ui.message.textContent = text;
      ui.message.hidden = !text;
      if (!text || !expire) return;
      messageTimer = setTimeout(() => {
        ui.message.classList.add("bct-cv-fading");
        messageTimer = setTimeout(() => showMessage(""), 600);
      }, 5000);
    }

    // ---- Arranging --------------------------------------------------------------------------------

    const orderKey = () => `${WISH ? "wishorder" : "order"}:${state.fanId}`;

    function setArranging(on) {
      if (on && state.downloading) setDownloading(false);
      if (on && state.queueing) setQueueing(false);
      state.arranging = on;
      ui.root.classList.toggle("bct-cv-arranging", on);
      ui.arrange.setAttribute("aria-pressed", String(on));
      ui.arrange.textContent = on ? "Done arranging" : "Arrange items";
      if (on && state.filters.sort !== "custom") {
        state.filters.sort = ui.sort.value = "custom";
        saveFilters();
        applyView();
      }
      if (!on) clearSelection();
    }

    function showSelection() {
      if (!ui) return;
      const n = state.selected.size;
      ui.dlStart.textContent = `Download selected (${n.toLocaleString()})`;
      ui.dlStart.disabled = !n || Boolean(job);
      ui.dlNone.hidden = !n;
      ui.qPlay.textContent = `Play selected (${n.toLocaleString()})`;
      ui.qAdd.textContent = `Append selected to queue (${n.toLocaleString()})`;
      ui.qPlay.disabled = ui.qAdd.disabled = !n;
      ui.qNone.hidden = !n;
      ui.selection.textContent = n ? `${n.toLocaleString()} selected` : "";
      ui.selectionMoves.hidden = !n;
    }

    function clearSelection() {
      state.selected.clear();
      for (const box of ui.grid.querySelectorAll(".bct-cv-pick:checked")) box.checked = false;
      showSelection();
    }

    async function saveOrder(keys, note) {
      state.order = keys;
      state.savedOrder = keys;
      applyView({ keep: true });
      await browser.storage.local.set({ [orderKey()]: { keys, updated: Date.now() } });
      if (note) showMessage(note);
    }

    // The keys to move when acting on `key`: the whole selection if it's part of it.
    const movingWith = (key) => (state.selected.has(key) ? [...state.selected] : [key]);

    function moveCommand(action, keys) {
      if (!keys.length) return;
      const O = CollectionOrder;
      const what = keys.length === 1 ? "1 item" : `${keys.length.toLocaleString()} items`;
      // Top and bottom say nothing: the move shows in the grid (no "Moved 1 item…" message).
      if (action === "top") return saveOrder(O.moveTo(state.order, keys, 0));
      if (action === "bottom") return saveOrder(O.moveTo(state.order, keys, Infinity));
      if (action === "position") {
        const answer = prompt(`Move ${what} to which position in your whole order? (1 to ${state.order.length.toLocaleString()})`);
        const n = Number.parseInt(answer ?? "", 10);
        if (!Number.isFinite(n) || n < 1) return;
        return saveOrder(O.moveTo(state.order, keys, n - 1), `Moved ${what} to position ${n.toLocaleString()}.`);
      }
    }

    async function setFavorites(keys, on) {
      if (!keys.length) return;
      state.marks = await Marks.setMany(keys, "f", on);
      applyView({ keep: true });
      if (keys.length > 1) showMessage(`${on ? "Marked" : "Unmarked"} ${keys.length.toLocaleString()} items as favorites.`);
    }

    // ---- Wishlist hearts (another fan's collection) -----------------------------------------------

    // Adds to your wishlist, or removes when it's there already (shared/wishlist.js, as the
    // discography table and the new releases tab do); the heart changes at once and back if
    // Bandcamp refuses.
    async function toggleWishlist(heart) {
      const key = heart.closest("li").dataset.key;
      const item = state.cache?.items.find((i) => i.k === key);
      if (!item || !state.wishlist || heart.disabled) return;
      const on = !state.wishlist.has(key);
      const show = (value) => {
        if (value) state.wishlist.add(key); else state.wishlist.delete(key);
        paintHeart(heart, item);
      };
      show(on);
      heart.disabled = true;
      try {
        await Wishlist.set({ fanId: state.me, key, bandId: item.bid, url: item.u, on });
        browser.runtime.sendMessage({ type: "library:wishlisted", key, on }).catch(() => {});
      } catch (err) {
        show(!on);
        showMessage(`Couldn't ${on ? "add" : "remove"} “${item.t}” ${on ? "to" : "from"} your wishlist: ${err.message}`);
      } finally {
        heart.disabled = false;
      }
    }

    // ---- Hiding items from your public profile -------------------------------------------------
    // The eye on each cover does what Bandcamp's own "hide album" menu item does: hidden items stay
    // in your collection and in this view, but nobody visiting your profile sees them. Sent as
    // Bandcamp's grid sends it (api/collectionowner/1/hide_unhide_item, as JSON with a crumb, from
    // a hidden bandcamp.com frame like the favorite track's save: shared/bandcamp-frame.js).
    // Your own collection only: a wishlist has no hidden items (one privacy setting for the whole
    // list), and another fan's collection isn't yours to change.

    function paintEye(eye, item) {
      const on = Boolean(item.h);
      eye.setAttribute("aria-pressed", String(on));
      eye.title = on ? "Hidden from your public profile (click to show it again)" : "Hide from your public profile";
      eye.setAttribute("aria-label", `${on ? "Show on" : "Hide from"} your public profile: ${item.t}`);
    }

    // The item keeps its place in the view, dimmed and marked "hidden", instead of disappearing
    // under the pointer (the owner's choice, 2026-12-14), so a click by mistake is undone with
    // another click; it leaves the view at the next sort, search or filter.
    async function toggleHidden(eye) {
      const li = eye.closest("li");
      const item = state.cache?.items.find((i) => i.k === li.dataset.key);
      if (!item || eye.disabled) return;
      const on = !item.h; // on: hide it
      const show = (value) => {
        item.h = value;
        li.classList.toggle("bct-cv-hidden", value);
        paintEye(eye, item);
        const mark = li.querySelector(".bct-cv-hiddenmark");
        if (mark) mark.hidden = !value;
        // Bandcamp's own counts move with it (visible one fewer, hidden one more), in the cache as
        // well, so Refresh still sees the cache as matching the page and reads only new items.
        for (const counts of [state.pageCounts, state.cache?.pageCounts]) {
          if (!counts) continue;
          if (typeof counts.visible === "number") counts.visible += value ? -1 : 1;
          if (typeof counts.hidden === "number") counts.hidden += value ? 1 : -1;
        }
        showStatus();
      };
      show(on);
      eye.disabled = true;
      try {
        const fields = {
          fan_id: Number(state.fanId),
          // Bandcamp's words here ("album" / "track"), not the "a" / "t" of the item keys.
          item_type: item.type === "t" ? "track" : "album",
          item_id: Number(item.k.slice(1)),
          action: on ? "hide" : "unhide",
          // Where it lands in the grid it moves to; Bandcamp's grid sends null unless that grid is
          // drawn, and nothing in the toolkit view depends on it.
          collection_index: null,
        };
        const answer = await BandcampFrame.post({ key: item.k, path: "api/collectionowner/1/hide_unhide_item", json: true, fields });
        if (answer?.ok !== true) {
          console.warn("Hide item: Bandcamp refused it:", answer);
          const reason = BandcampFrame.reason(answer);
          throw new Error(reason ? `Bandcamp answered “${reason}”` : "Bandcamp didn't accept it");
        }
        // Kept in the cached copy too, so the view and the counts agree on the next visit.
        browser.storage.local.set({ [cacheKey()]: state.cache }).catch(() => {});
        // Nothing is said when it worked (the owner's choice, 2026-12-14): the eye and the item's
        // own mark show the new state. Only a refusal is reported (below).
      } catch (err) {
        show(!on); // Bandcamp has it as it was: so does the view
        // Still throttled after the waits in the frame post: nothing is wrong with the request, so
        // say what it is and what to do, rather than "HTTP 429".
        showMessage(ScanPace.isThrottled(err)
          ? `Bandcamp asked to slow down, so “${item.t}” is still ${on ? "shown on" : "hidden from"} your public profile. Wait a few seconds and click the eye again.`
          : `Couldn't ${on ? "hide" : "show"} “${item.t}”: ${err.message}`);
      } finally {
        eye.disabled = false;
      }
    }

    // Your wishlist (and what you own) from the stored library when it's yours; otherwise your
    // wishlist is read from Bandcamp, 500 items a request, 1 s apart.
    async function loadWishlist() {
      if (!state.me) return;
      const { library } = await browser.storage.local.get("library");
      // Your wishlist tab: every item shown is on it, whatever the stored library (it can be
      // older than the wishlist just read) says. A heart clicked off stays off until it's read again.
      if (WISH && state.own) {
        state.mine = new Set();
        state.wishlist = new Set((state.cache?.items ?? []).map((i) => i.k));
      } else if (library?.fanId === state.me) {
        state.mine = new Set(library.owned ?? []);
        state.wishlist = new Set(library.wishlist ?? []);
        // Another fan's collection: add what you bought since the library was read.
        if (!state.own) {
          const recent = await browser.runtime.sendMessage({ type: "library:recent", fanId: state.me }).catch(() => null);
          if (recent?.owned) state.mine = new Set(recent.owned);
        }
      } else {
        const keys = [];
        let token = null;
        for (let batch = 0; batch < 40; batch++) {
          const page = await browser.runtime.sendMessage({ type: "library:page", kind: "wishlist_items", fanId: state.me, token });
          if (page?.error) throw new Error(page.error);
          keys.push(...(page.keys ?? []));
          if (!page.more) break;
          token = page.token;
          await new Promise((r) => setTimeout(r, 1000));
        }
        state.wishlist = new Set(keys);
      }
      const items = new Map((state.cache?.items ?? []).map((i) => [i.k, i]));
      for (const heart of ui?.root.querySelectorAll(".bct-cv-heart") ?? []) {
        const item = items.get(heart.closest("li")?.dataset.key);
        if (item) paintHeart(heart, item);
      }
      if (!state.own && ui) {
        ui.notMineWrap.hidden = !state.mine.size;
        if (state.filters.notMine || state.filters.hideListened) applyView();
        else for (const e of matched.slice(0, drawn)) updateItem(e); // Listened, "you own this": what you own
      }
    }

    function onGridClick(event) {
      // The favorite track and comment: its own links and editor, in every mode.
      const review = event.target.closest(".bct-cv-review");
      if (review) {
        onReviewClick(event, review);
        return;
      }
      // The Listened box: its own click (onGridChange), not the cover's.
      if (event.target.closest(".bct-cv-listened")) {
        event.stopPropagation();
        return;
      }
      const heart = event.target.closest(".bct-cv-heart");
      if (heart) {
        event.preventDefault();
        event.stopPropagation();
        toggleWishlist(heart);
        return;
      }
      const plist = event.target.closest(".bct-cv-plist");
      if (plist) {
        event.preventDefault();
        event.stopPropagation();
        const item = state.cache?.items?.find((x) => x.k === plist.closest("li").dataset.key);
        if (item) addToPlaylist(plist, [item]);
        return;
      }
      const eye = event.target.closest(".bct-cv-eye");
      if (eye) {
        event.preventDefault();
        event.stopPropagation();
        toggleHidden(eye);
        return;
      }
      const star = event.target.closest(".bct-cv-star");
      if (star) {
        event.preventDefault();
        event.stopPropagation();
        const key = star.closest("li").dataset.key;
        setFavorites([key], !isFavorite(key));
        return;
      }
      const button = event.target.closest(".bct-cv-move");
      if (button) {
        event.preventDefault();
        const keys = movingWith(button.closest("li").dataset.key);
        if (button.dataset.action === "folder") openFolderMenu(button, keys);
        else moveCommand(button.dataset.action, keys);
        return;
      }
      // With the player on, a click on a cover plays the release in the bar (not while arranging
      // or downloading, where it selects). The title still opens the release's page.
      if (!state.arranging && !state.downloading && !state.queueing && event.target.closest(".bct-cv-cover")
          && document.documentElement.hasAttribute("data-bct-player-on") && event.button === 0) {
        event.preventDefault();
        const key = event.target.closest("li").dataset.key;
        // Another fan's collection: one track only, the fan's favorite track on that release if
        // they set one, else its featured track (as Bandcamp's wishlist covers do); Previous /
        // Next go to the items shown before and after it, one track each. Your wishlist too.
        // The wishlist with collectionView.playWholeAlbum: as your own collection below, that
        // release alone, whole.
        if ((!state.own || WISH) && !(WISH && state.settings?.playWholeAlbum)) {
          // At most 250 items on each side, so a collection of thousands isn't sent to the player whole.
          const shown = matched.filter(({ item }) => item.u);
          const here = shown.findIndex(({ item }) => item.k === key);
          const from = Math.max(0, here - 250);
          const list = shown.slice(from, here + 251).map(({ item }) => ({
            url: item.u, key: item.k, title: item.t, artist: item.a, art: item.art ? artUrl(item.art, false) : null, pick: item.ft ?? "featured",
            // Another fan's collection: not your releases, so no Save as playlist (player-bar.js).
            ...(state.own ? {} : { from: "unowned" }),
          }));
          const at = here < 0 ? -1 : here - from;
          if (at >= 0) document.dispatchEvent(new CustomEvent("bct-player-list", { detail: { list, at } }));
          return;
        }
        // Your own collection (and the wishlist, above): the whole release, from its first track
        // (again on the release playing: pause or resume).
        const item = state.cache?.items?.find((x) => x.k === key);
        const url = item?.u || event.target.closest("a")?.href;
        if (url) {
          document.dispatchEvent(new CustomEvent("bct-player-play", {
            detail: {
              url, key, title: item?.t ?? "", artist: item?.a ?? "", art: item?.art ? artUrl(item.art, false) : null,
              ...(state.own ? {} : { from: "unowned" }),
            },
          }));
        }
        return;
      }
      // While arranging, a click on an item selects it instead of opening it (not after a drag).
      if ((state.arranging || state.downloading || state.queueing) && event.target.closest("a")) {
        if (Date.now() - dragEndedAt < 300) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        const box = event.target.closest("li").querySelector(".bct-cv-pick");
        if (box.disabled) return;
        box.checked = !box.checked;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    function onGridChange(event) {
      if (event.target.matches(".bct-cv-listened")) {
        const key = event.target.closest("li").dataset.key;
        // Unticking one that's ticked for you is remembered (l: false), as in the discography table.
        Marks.set(key, "l", event.target.checked, { keepFalse: playedOwned(key) })
          .catch((err) => showMessage(`Couldn't save the Listened mark: ${err.message}`));
        return;
      }
      if (!event.target.matches(".bct-cv-pick")) return;
      const key = event.target.closest("li").dataset.key;
      if (event.target.checked) state.selected.add(key); else state.selected.delete(key);
      showSelection();
    }

    // Dragging, with pointer events rather than the browser's drag and drop: during a native drag
    // Firefox ignores the mouse wheel and the keyboard, while this way the wheel, Page Up/Down and
    // the arrow keys keep scrolling. Holding the item near the top or bottom edge scrolls too.
    // Drop on the left half of an item to go before it, the right half to go after. Esc cancels.
    // Mouse and pen only: on touch screens a swipe scrolls, and ⤒ # ⤓ move items.
    const DRAG_START = 6; // px the pointer moves before a press becomes a drag
    const EDGE = 110; // px from the window's edge where scrolling starts
    let press = null; // { li, x, y, id } between pointerdown and the start of a drag
    let drag = null; // { keys, ghost, x, y, target, side, frame }
    let dragEndedAt = 0;
    let dropMark = null;

    function clearDropMark() {
      dropMark?.classList.remove("bct-cv-drop-before", "bct-cv-drop-after");
      dropMark = null;
    }

    function onPointerDown(event) {
      if (!state.arranging || event.button !== 0 || event.pointerType === "touch") return;
      const li = event.target.closest("li.bct-cv-item");
      if (!li || event.target.closest(".bct-cv-tools, .bct-cv-star, .bct-cv-eye, .bct-cv-review :is(a, button, select, textarea)")) return;
      event.preventDefault(); // no text selection
      press = { li, x: event.clientX, y: event.clientY, id: event.pointerId };
      document.addEventListener("pointermove", onPointerMove, true);
      document.addEventListener("pointerup", onPointerUp, true);
      document.addEventListener("pointercancel", cancelDrag, true);
    }

    function onPointerMove(event) {
      if (press && event.pointerId !== press.id) return;
      if (!drag) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START) return;
        startDrag(press.li);
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      drag.ghost.style.transform = `translate(${drag.x + 12}px, ${drag.y + 12}px)`;
      markTarget();
    }

    function startDrag(li) {
      const keys = movingWith(li.dataset.key);
      const ghost = el("div", "bct-cv-ghost");
      const img = li.querySelector(".bct-cv-cover img");
      if (img) ghost.append(img.cloneNode());
      if (keys.length > 1) ghost.append(el("span", "bct-cv-ghost-count", keys.length.toLocaleString()));
      document.body.append(ghost);
      drag = { keys, ghost, x: press.x, y: press.y, target: null, side: null, frame: 0 };
      for (const key of keys) ui.grid.querySelector(`li[data-key="${key}"]`)?.classList.add("bct-cv-dragging");
      root.classList.add("bct-cv-dragging-now");
      document.addEventListener("keydown", onDragKey, true);
      addEventListener("scroll", markTarget, { passive: true });
      drag.frame = requestAnimationFrame(edgeScroll);
    }

    // The item under the pointer, also after the page scrolls under a still pointer.
    function markTarget() {
      if (!drag) return;
      const under = document.elementFromPoint(drag.x, drag.y);
      // Over a folder in the folder bar: drop puts the items in it.
      const folder = useFolders() ? under?.closest(".bct-cv-folder") : null;
      for (const f of ui.folderBar.querySelectorAll(".bct-cv-folder-drop")) if (f !== folder) f.classList.remove("bct-cv-folder-drop");
      drag.folder = folder && folder.dataset.folder !== "all" ? folder : null;
      drag.folder?.classList.add("bct-cv-folder-drop");
      if (drag.folder) {
        clearDropMark();
        drag.target = null;
        return;
      }
      const li = under?.closest("li.bct-cv-item");
      const target = li && ui.grid.contains(li) && !drag.keys.includes(li.dataset.key) ? li : null;
      if (dropMark !== target) clearDropMark();
      drag.target = target;
      if (!target) return;
      const box = target.getBoundingClientRect();
      drag.side = drag.x < box.left + box.width / 2 ? "before" : "after";
      dropMark = target;
      target.classList.toggle("bct-cv-drop-before", drag.side === "before");
      target.classList.toggle("bct-cv-drop-after", drag.side === "after");
    }

    function edgeScroll() {
      if (!drag) return;
      // Not over the folder bar (it stays at the top while arranging), and the top zone starts
      // below it, so pointing at a folder doesn't scroll the page.
      const bar = useFolders() ? ui.folderBar.getBoundingClientRect() : null;
      if (bar && drag.y >= bar.top && drag.y <= bar.bottom) {
        drag.frame = requestAnimationFrame(edgeScroll);
        return;
      }
      const topLine = bar && bar.top <= stickyTop() + 1 ? bar.bottom : 0;
      const top = drag.y > topLine ? topLine + EDGE - drag.y : 0;
      const bottom = drag.y - (innerHeight - EDGE);
      const speed = top > 0 ? -top : bottom > 0 ? bottom : 0;
      if (speed) scrollBy(0, Math.round((Math.min(speed, EDGE) / EDGE) * 28));
      drag.frame = requestAnimationFrame(edgeScroll);
    }

    function onDragKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelDrag();
      }
    }

    function onPointerUp(event) {
      if (press && event.pointerId !== press.id) return;
      const done = drag;
      cancelDrag();
      if (!done) return; // a click, not a drag
      dragEndedAt = Date.now();
      if (done.folder) {
        moveToFolder(done.keys, done.folder.dataset.folder === "none" ? null : done.folder.dataset.folder);
        return;
      }
      if (!done.target) return;
      const O = CollectionOrder;
      const key = done.target.dataset.key;
      saveOrder(done.side === "before" ? O.moveBefore(state.order, done.keys, key) : O.moveAfter(state.order, done.keys, key), "");
    }

    function cancelDrag() {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", cancelDrag, true);
      press = null;
      if (!drag) return;
      cancelAnimationFrame(drag.frame);
      drag.ghost.remove();
      for (const li of ui.grid.querySelectorAll(".bct-cv-dragging")) li.classList.remove("bct-cv-dragging");
      root.classList.remove("bct-cv-dragging-now");
      document.removeEventListener("keydown", onDragKey, true);
      removeEventListener("scroll", markTarget);
      clearDropMark();
      for (const f of ui.folderBar.querySelectorAll(".bct-cv-folder-drop")) f.classList.remove("bct-cv-folder-drop");
      dragEndedAt = Date.now();
      drag = null;
    }

    // ---- Queue mode (docs/plan-queue-albums.md) ------------------------------------------------------
    // Pick items and play them in the extension's player, or add them to the end of its queue. The
    // player reads each release's page only when its turn comes, so nothing is fetched here.

    const QUEUE_MAX = 500; // items sent at once, so the player's stored state stays small

    function setQueueing(on) {
      if (on && job) return; // a bulk download is running
      if (on && state.arranging) setArranging(false);
      if (on && state.downloading) setDownloading(false);
      state.queueing = on;
      ui.root.classList.toggle("bct-cv-queueing", on);
      ui.queueing.setAttribute("aria-pressed", String(on));
      ui.queueing.textContent = on ? "Done queueing" : "Queue albums";
      ui.qResult.textContent = "";
      if (!on) clearSelection();
      applyView({ keep: true });
    }

    function selectForQueue(action) {
      if (action === "none") {
        clearSelection();
        return;
      }
      for (const e of matched) if (e.item.u) state.selected.add(e.item.k);
      applyView({ keep: true });
    }

    const itemsWord = (items) => {
      const albums = items.every((x) => x.type !== "t");
      return `${items.length.toLocaleString()} ${albums ? (items.length === 1 ? "album" : "albums") : (items.length === 1 ? "item" : "items")}`;
    };

    // The selected items in the order shown, at most QUEUE_MAX.
    function queueList() {
      let items = matched.filter(({ item }) => item.u && state.selected.has(item.k)).map(({ item }) => item);
      const all = items.length;
      items = items.slice(0, QUEUE_MAX);
      const list = items.map((x) => ({ url: x.u, key: x.k, title: x.t, artist: x.a, art: x.art ? artUrl(x.art, false) : null, pick: null }));
      return { items, list, cut: all - items.length, all };
    }

    function queueSelected(play) {
      const { items, list, cut, all } = queueList();
      if (!list.length) return;
      const over = cut ? ` (the first ${QUEUE_MAX.toLocaleString()} of ${all.toLocaleString()} selected)` : "";
      if (play) {
        document.dispatchEvent(new CustomEvent("bct-player-list", { detail: { list, at: 0, replace: true } }));
        ui.qResult.textContent = `Playing ${itemsWord(items)}${over}.`;
        return;
      }
      ui.qResult.textContent = "Adding…";
      ui.qAdd.disabled = true;
      const done = (event) => {
        if (event.detail?.id) return; // the answer to a cover's button (shared/queue-button.js)
        document.removeEventListener("bct-player-enqueued", done);
        showSelection();
        const { added = 0, skipped = 0, error = null } = event.detail ?? {};
        if (error) {
          ui.qResult.textContent = `Couldn't add them: ${error}`;
          return;
        }
        const addedText = added ? `Added ${itemsWord(items.slice(0, added))} to the queue` : "Nothing added";
        const skippedText = skipped ? `; ${skipped.toLocaleString()} ${skipped === 1 ? "was" : "were"} already in it` : "";
        ui.qResult.textContent = `${addedText}${skippedText}${over}.`;
      };
      document.addEventListener("bct-player-enqueued", done);
      document.dispatchEvent(new CustomEvent("bct-player-enqueue-list", { detail: { list } }));
    }

    // ---- Bulk download -------------------------------------------------------------------------------

    const downloadedKey = () => `downloaded:${state.fanId}`;
    // A message to the background page; its failures come back as { error }.
    const send = (message) => browser.runtime.sendMessage(message).then((answer) => {
      if (answer?.error) throw new BulkDownload.DownloadError(answer.error);
      return answer;
    });
    let job = null; // the running queue: { stop() }

    function setDownloading(on) {
      if (job && !on) return; // finish or cancel first
      if (on && state.arranging) setArranging(false);
      if (on && state.queueing) setQueueing(false);
      state.downloading = on;
      ui.root.classList.toggle("bct-cv-downloading", on);
      ui.download.setAttribute("aria-pressed", String(on));
      ui.download.textContent = on ? "Done downloading" : "Bulk download";
      if (!on) clearSelection();
      applyView({ keep: true });
    }

    function selectForDownload(action) {
      if (action === "none") {
        clearSelection();
        return;
      }
      for (const e of matched) {
        if (!e.item.d) continue;
        if (action === "new" && state.downloaded[e.item.k]) continue;
        state.selected.add(e.item.k);
      }
      applyView({ keep: true });
    }

    const mb = (bytes) => `${Math.round(bytes / 1048576).toLocaleString()} MB`;

    function addResult(item, kind, text) {
      const li = el("li", `bct-cv-dl-${kind}`);
      const link = el("a", null, item.t);
      link.href = item.u;
      li.append(kind === "ok" ? "✓ " : kind === "skip" ? "– " : "✗ ", link, ` · ${item.a}${text ? ` · ${text}` : ""}`);
      ui.dlResults.append(li);
    }

    // Leaving the page stops the queue; the browser finishes the file it's saving.
    const warnLeaving = (event) => { event.preventDefault(); event.returnValue = ""; };

    async function runDownloads() {
      if (job) return;
      const byKey = new Map(state.cache.items.map((i) => [i.k, i]));
      const queue = state.order.filter((key) => state.selected.has(key) && byKey.get(key)?.d).map((key) => byKey.get(key));
      if (!queue.length) return;
      const format = state.format;
      const delay = (await Toolkit.load()).scanSettings?.delay ?? 1000;
      const abort = new AbortController();
      let downloadId = null;
      job = {
        stop() {
          abort.abort();
          if (downloadId != null) browser.runtime.sendMessage({ type: "download:cancel", id: downloadId }).catch(() => {});
        },
      };
      const counts = { ok: 0, skip: 0, fail: 0 };
      ui.dlResults.replaceChildren();
      ui.dlRun.hidden = false;
      ui.dlProgress.max = queue.length;
      ui.dlProgress.value = 0;
      showSelection();
      showMessage("");
      addEventListener("beforeunload", warnLeaving);
      const line = (i, item, step) => { ui.dlLine.textContent = `${(i + 1).toLocaleString()} of ${queue.length.toLocaleString()} · ${item.t} — ${step}`; };
      try {
        for (const [i, item] of queue.entries()) {
          if (abort.signal.aborted) break;
          line(i, item, "preparing…");
          try {
            const link = await BulkDownload.formatLink(item.d, format, abort.signal);
            line(i, item, `preparing ${link.size}…`);
            const fileUrl = await BulkDownload.prepare(link.url, abort.signal);
            if (abort.signal.aborted) break;
            ({ id: downloadId } = await send({ type: "download:start", url: fileUrl, filename: BulkDownload.fileName({ type: link.type, artist: item.a, title: item.t }, format) }));
            let s;
            for (;;) {
              await sleep(1000);
              s = await send({ type: "download:state", id: downloadId });
              if (s.state !== "in_progress") break;
              const pct = s.total ? ` ${Math.floor((s.received / s.total) * 100)} %` : "";
              line(i, item, `downloading${pct} (${mb(s.received)}${s.total ? ` of ${mb(s.total)}` : ""})`);
            }
            downloadId = null;
            if (s.state !== "complete") throw new BulkDownload.DownloadError(abort.signal.aborted ? "cancelled" : `download ${s.error || s.state}`);
            state.downloaded[item.k] = { f: format, at: Date.now() };
            await browser.storage.local.set({ [downloadedKey()]: state.downloaded });
            counts.ok++;
            addResult(item, "ok", s.filename);
          } catch (err) {
            if (abort.signal.aborted) break;
            const skip = err instanceof BulkDownload.DownloadError && err.skip;
            counts[skip ? "skip" : "fail"]++;
            addResult(item, skip ? "skip" : "fail", err.message);
          }
          ui.dlProgress.value = i + 1;
          applyView({ keep: true });
          if (i < queue.length - 1) await sleep(delay);
        }
      } finally {
        const stopped = abort.signal.aborted;
        job = null;
        removeEventListener("beforeunload", warnLeaving);
        ui.dlRun.hidden = true;
        const parts = [`${counts.ok.toLocaleString()} downloaded`];
        if (counts.skip) parts.push(`${counts.skip.toLocaleString()} skipped`);
        if (counts.fail) parts.push(`${counts.fail.toLocaleString()} failed`);
        showMessage(`${stopped ? "Cancelled" : "Done"}: ${parts.join(", ")}.`, { expire: !stopped });
        showSelection();
        applyView({ keep: true });
      }
    }

    // ---- Folders ------------------------------------------------------------------------------------

    const foldersKey = () => `${WISH ? "wishfolders" : "folders"}:${state.fanId}`;

    // Once you scroll, Bandcamp pins its tab bar (#grid-tabs-sticky.fixed) to the top of the
    // window; the folder bar sticks just below it.
    function stickyTop() {
      const tabs = document.getElementById("grid-tabs-sticky");
      return tabs && getComputedStyle(tabs).position === "fixed" ? tabs.getBoundingClientRect().bottom : 0;
    }
    let stuckAt = -1;
    function placeFolderBar() {
      const top = Math.max(0, Math.round(stickyTop()));
      if (top === stuckAt || !ui) return;
      stuckAt = top;
      ui.folderBar.style.setProperty("--bct-cv-sticky-top", `${top}px`);
    }
    // After Bandcamp's own scroll handler has pinned or unpinned its tabs.
    let placeFrame = 0;
    const placeSoon = () => {
      cancelAnimationFrame(placeFrame);
      placeFrame = requestAnimationFrame(placeFolderBar);
    };
    addEventListener("scroll", placeSoon, { passive: true });
    addEventListener("resize", placeSoon, { passive: true });

    async function saveFolders(folders, note, { expire = false } = {}) {
      state.folders = folders;
      if (state.filters.folder !== "all" && state.filters.folder !== "none" && !folders.list.some((f) => f.id === state.filters.folder)) {
        state.filters.folder = "all";
        saveFilters();
      }
      applyView({ keep: true });
      await browser.storage.local.set({ [foldersKey()]: folders });
      if (note != null) showMessage(note, { expire });
    }

    function folderCounts() {
      // Your hidden items included (folders are on your own collection only).
      const counts = { all: 0, none: 0 };
      for (const item of state.cache?.items ?? []) {
        counts.all++;
        const id = state.folders.of[item.k];
        if (id) counts[id] = (counts[id] ?? 0) + 1; else counts.none++;
      }
      return counts;
    }

    function showFolders() {
      const bar = ui.folderBar;
      bar.hidden = !useFolders();
      ui.root.classList.toggle("bct-cv-nofolders", bar.hidden);
      if (bar.hidden) return;
      const counts = folderCounts();
      const current = state.filters.folder;
      const tab = (id, name) => {
        const button = el("button", "bct-cv-folder");
        button.type = "button";
        button.dataset.folder = id;
        button.setAttribute("aria-pressed", String(current === id));
        button.append(el("span", "bct-cv-folder-name", name), el("span", "bct-cv-folder-count", (counts[id] ?? 0).toLocaleString()));
        return button;
      };
      const parts = [tab("all", "All")];
      for (const f of state.folders.list) parts.push(tab(f.id, f.name));
      parts.push(tab("none", "Not in a folder"));
      const add = el("button", "bct-cv-folder-action", "+ New folder");
      add.type = "button";
      add.dataset.folderAction = "new";
      parts.push(add);
      if (state.folders.list.some((f) => f.id === current)) {
        for (const [action, text] of [["rename", "Rename"], ["delete", "Delete folder"]]) {
          const button = el("button", "bct-cv-folder-action", text);
          button.type = "button";
          button.dataset.folderAction = action;
          parts.push(button);
        }
      }
      bar.replaceChildren(...parts, ui.modes);
    }

    function askFolderName(question, initial) {
      const name = prompt(question, initial ?? "");
      return name == null ? null : name;
    }

    async function newFolder(keys) {
      const name = askFolderName("Name of the new folder:");
      if (name == null) return null;
      try {
        const { folders, id } = CollectionOrder.addFolder(state.folders, name);
        const moved = keys?.length ? CollectionOrder.assign(folders, keys, id) : folders;
        const label = folders.list.find((f) => f.id === id).name;
        await saveFolders(moved, keys?.length ? `Made the folder "${label}" and moved ${what(keys)} into it.` : `Made the folder "${label}".`, { expire: true });
        if (!state.arranging) setArranging(true);
        return id;
      } catch (err) {
        showMessage(`Couldn't make the folder: ${err.message}.`);
        return null;
      }
    }

    async function onFolderBarClick(event) {
      const tab = event.target.closest(".bct-cv-folder");
      if (tab) {
        if (Date.now() - dragEndedAt < 300) return; // a drop onto the folder, not a click
        state.filters.folder = tab.dataset.folder;
        saveFilters();
        applyView();
        return;
      }
      const action = event.target.closest(".bct-cv-folder-action")?.dataset.folderAction;
      const current = state.folders.list.find((f) => f.id === state.filters.folder);
      if (action === "new") {
        await newFolder(null); // stays on the folder shown; the new one appears in the bar
      } else if (action === "rename" && current) {
        const name = askFolderName(`New name for "${current.name}":`, current.name);
        if (name == null) return;
        try {
          await saveFolders(CollectionOrder.renameFolder(state.folders, current.id, name), "");
        } catch (err) {
          showMessage(`Couldn't rename the folder: ${err.message}.`);
        }
      } else if (action === "delete" && current) {
        const n = folderCounts()[current.id] ?? 0;
        if (!confirm(`Delete the folder "${current.name}"? Its ${n.toLocaleString()} items stay in your collection, in no folder.`)) return;
        await saveFolders(CollectionOrder.deleteFolder(state.folders, current.id), `Deleted the folder "${current.name}".`);
      }
    }

    const what = (keys) => (keys.length === 1 ? "1 item" : `${keys.length.toLocaleString()} items`);

    async function moveToFolder(keys, id) {
      if (!keys.length) return;
      const name = id ? state.folders.list.find((f) => f.id === id)?.name : null;
      await saveFolders(CollectionOrder.assign(state.folders, keys, id), id ? `Moved ${what(keys)} to "${name}".` : `Took ${what(keys)} out of their folder.`, { expire: true });
    }

    // Edit playlists (features/playlists/): its menu adds these items, in this order, to a playlist.
    function addToPlaylist(anchor, items) {
      if (!items.length) return showMessage("Select some items first.");
      const box = anchor.getBoundingClientRect();
      document.dispatchEvent(new CustomEvent("bct-playlist-add", {
        detail: {
          items: items.map((item) => ({ key: item.k, title: item.t })),
          anchor: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
          what: items.length === 1 ? `“${items[0].t}”` : `${items.length.toLocaleString()} releases`,
          defaultName: items.length === 1 ? items[0].t : "",
        },
      }));
    }

    // A small menu of folders under `anchor`: choose one, Not in a folder, or a new folder.
    let folderMenu = null;
    function closeFolderMenu() {
      folderMenu?.remove();
      folderMenu = null;
      document.removeEventListener("pointerdown", outsideFolderMenu, true);
      document.removeEventListener("keydown", folderMenuKey, true);
    }
    const outsideFolderMenu = (event) => { if (!folderMenu?.contains(event.target)) closeFolderMenu(); };
    const folderMenuKey = (event) => { if (event.key === "Escape") closeFolderMenu(); };

    function openFolderMenu(anchor, keys) {
      closeFolderMenu();
      if (!keys.length) return;
      if (!useFolders()) return;
      const menu = el("div", "bct-cv-foldermenu");
      menu.setAttribute("role", "menu");
      menu.append(el("div", "bct-cv-foldermenu-title", `Move ${what(keys)} to:`));
      const option = (text, onPick) => {
        const button = el("button", null, text);
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.addEventListener("click", () => { closeFolderMenu(); onPick(); });
        menu.append(button);
        return button;
      };
      for (const f of state.folders.list) option(f.name, () => moveToFolder(keys, f.id));
      option("Not in a folder", () => moveToFolder(keys, null));
      option("+ New folder…", () => newFolder(keys));
      document.body.append(menu);
      const box = anchor.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(box.left, innerWidth - menu.offsetWidth - 4))}px`;
      menu.style.top = `${box.bottom + 4 + menu.offsetHeight > innerHeight ? Math.max(4, box.top - menu.offsetHeight - 4) : box.bottom + 4}px`;
      menu.querySelector("button")?.focus();
      folderMenu = menu;
      setTimeout(() => {
        document.addEventListener("pointerdown", outsideFolderMenu, true);
        document.addEventListener("keydown", folderMenuKey, true);
      });
    }

    // Back to the order Bandcamp's profile tab shows (the fan can arrange it there), read fresh from
    // Bandcamp: the cache is kept by date, so it doesn't have it. Hidden items aren't on the profile:
    // they go after, newest first.
    let resetting = false;
    async function resetOrder() {
      if (resetting || state.fetching || scanning) return;
      const tab = WISH ? "wishlist" : "collection";
      if (!confirm(`Forget your custom order and go back to the order of your profile's ${tab} tab on Bandcamp?`)) return;
      resetting = true;
      showMessage(`Reading your ${tab}'s order from Bandcamp…`);
      try {
        let read = 0;
        const profile = await fetchAll(WISH ? "wishlist_items" : "collection_items", state.fanId, (n) => {
          read += n;
          showMessage(`Reading your ${tab}'s order from Bandcamp… ${read.toLocaleString()}`);
        });
        const cached = state.cache.items.map((i) => i.k);
        const known = new Set(cached);
        const first = [...new Set(profile.map((i) => i.k))].filter((key) => known.has(key));
        const placed = new Set(first);
        await saveOrder([...first, ...cached.filter((key) => !placed.has(key))]);
        showMessage(`Custom order reset to your profile's ${tab} order on Bandcamp.`, { expire: true });
      } catch (err) {
        showMessage(`Couldn't read your ${tab}'s order from Bandcamp: ${err.message}. Your order wasn't changed.`);
      } finally {
        resetting = false;
      }
    }

    // ---- Cache ------------------------------------------------------------------------------------

    // Another fan's collection is kept apart from yours (cleared with fan profiles in the hub).
    // Your wishlist: not "collection:…" (album-page.js takes any such key for your collection).
    // The marker that a cache exists, with its size: read at the start, before the cache itself.
    const metaKey = () => `cvmeta:${cacheKey()}`;
    const saveMeta = () => browser.storage.local.set({ [metaKey()]: { n: state.cache.items.length, fetched: state.cache.fetched } });
    const cacheKey = () => `${WISH ? (state.own ? "wishlistview" : "otherwishlist") : state.own ? "collection" : "othercollection"}:${state.fanId}`;

    // Fetches everything again when the page's counts differ from those at the last fetch (a
    // purchase, an item hidden or removed), or when asked to. The old cache shows meanwhile.
    async function refreshCache(force, recentFirst = false) {
      if (state.fetching || scanning) return;
      const same = state.cache?.v === cacheVersion() && JSON.stringify(state.cache.pageCounts) === JSON.stringify(state.pageCounts);
      if (!force && same) return;
      state.fetching = true;
      const run = refreshing = { stopped: false, controller: new AbortController() };
      ui.refresh.disabled = true;
      ui.refresh.textContent = "Stop";
      ui.refresh.classList.add("bct-cv-stop");
      ui.refresh.disabled = false;
      ui.details.hidden = true;
      ui.progress.hidden = false;
      const expected = (state.pageCounts.visible ?? 0) + (state.own ? state.pageCounts.hidden ?? 0 : 0);
      const whose = whoseText({ this: true });
      ui.progress.max = expected || 1;
      let loaded = 0;
      // Only the newest items are read (below): how many there are isn't known, so no count and no
      // filled bar.
      const quick = recentFirst && state.cache && !WISH && state.cache.v === cacheVersion();
      const doing = WISH ? "Reading wishlist..." : `Scanning ${whose}…`;
      if (quick) {
        ui.progress.removeAttribute("value");
        showStatus(doing);
      }
      const onBatch = (n) => {
        if (quick) return showStatus(doing);
        loaded += n;
        ui.progress.value = Math.min(loaded, ui.progress.max);
        showStatus(`${doing} ${loaded.toLocaleString()} of about ${expected.toLocaleString()}`);
      };
      try {
        let visible;
        // Only the newest items are read (and merged) when the cache is of this version: an older one
        // lacks what was added since (e.g. the comments, w), so it's read in full once.
        if (quick) {
          const existing = new Set(state.cache.items.map((item) => item.k));
          const recent = await fetchAll("collection_items", state.fanId, onBatch, run, existing);
          // Nothing new: the cache and what's drawn stay as they are (saving and drawing all of it
          // again blocked the page for seconds).
          const merged = CollectionOrder.addNewItems(state.cache.items, recent);
          if (!merged) {
            showMessage("");
            return;
          }
          visible = merged.filter((item) => !item.h);
        } else {
          visible = await fetchAll(WISH ? "wishlist_items" : "collection_items", state.fanId, onBatch, run);
        }
        if (run.stopped) return;
        const hidden = state.own && !WISH
          ? recentFirst && state.cache
            ? state.cache.items.filter((item) => item.h)
            : await fetchAll("hidden_items", state.fanId, onBatch, run).catch((err) => { if (run.stopped) throw err; return []; })
          : [];
        const seen = new Set();
        const items = [...visible, ...hidden.map((i) => ({ ...i, h: true }))]
          .filter((i) => !seen.has(i.k) && seen.add(i.k))
          .sort((a, b) => (b.b ?? 0) - (a.b ?? 0));
        // Let the page paint (the bar, "Stop") before the heavy part: saving and drawing everything.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (run.stopped) return;
        state.cache = { v: cacheVersion(), fanId: state.fanId, fetched: Date.now(), pageCounts: state.pageCounts, items };
        // Another fan's: their address (the cache went by your last visit to their page until
        // 2026-12-10; now by its last use, background/cache-expiry.js).
        if (!state.own) state.cache.username = location.pathname.split("/")[1] ?? "";
        await browser.storage.local.set({ [cacheKey()]: state.cache });
        saveMeta();
        if (WISH && state.own) state.wishlist = new Set(items.map((i) => i.k));
        showMessage("");
        render();
        return run; // read and saved: refreshNow reads the new items' details
      } catch (err) {
        if (!run.stopped) showMessage(`Couldn't cache ${whose}: ${err.message}. ${state.cache ? "Showing the last cached copy." : "Bandcamp's grid is shown instead."}`);
      } finally {
        refreshing = null;
        state.fetching = false;
        ui.refresh.disabled = false;
        refreshLabel();
        ui.progress.hidden = true;
        showStatus();
        showGenres();
      }
    }

    // ---- Start ------------------------------------------------------------------------------------

    let started = false;
    async function start() {
      const container = document.getElementById(WISH ? "wishlist-grid" : "collection-grid");
      const blob = pageData();
      // Your own collection and wishlist (logged in), or another fan's, read-only.
      if (!container || !blob.fan_data?.fan_id) return;
      started = true;
      state.own = Boolean(blob.fan_data.is_own_page);
      state.fanId = blob.fan_data.fan_id;
      state.me = state.own ? (WISH ? state.fanId : null) : blob.identities?.fan?.id ?? null;
      state.pageCounts = WISH
        ? { visible: blob.wishlist_data?.item_count ?? null, hidden: null }
        : { visible: blob.collection_data?.item_count ?? null, hidden: blob.hidden_data?.item_count ?? null };
      // Bandcamp gives it to the owner and visitors alike; wishlists only ever show "Pre-order"
      // (checked 2026-12-22).
      state.newSince = WISH ? null : Date.parse(blob.utc_for_new_banner ?? "") || null;
      // The toolbar is drawn before the cached items are read (a large collection's cache is
      // megabytes): the small things first, the cache and what's kept per item (plays, genres,
      // release dates, lengths and prices) read meanwhile, in parallel. A small marker
      // (metaKey) says a cache exists, so Bandcamp's grid is hidden from the start. The large
      // reads are asked for only once the small ones are answered: asked for together, the
      // small answers came with the cache's, 0.2 s later for a 9 MB cache (measured 2026-12-09).
      const [stored, marks] = await Promise.all([
        browser.storage.local.get([STATE_KEY, orderKey(), foldersKey(), downloadedKey(), metaKey()]),
        Marks.load(),
      ]);
      const perItemRead = browser.storage.local.get([PLAYS_KEY, GENRES_KEY, RELEASED_KEY, FACTS_KEY]);
      const cachedRead = browser.storage.local.get(cacheKey());
      // The three below leave out a scan going on here: the changes are its own saves (one scan at a
      // time across tabs) and state has them already. Its last save may be announced after it ended:
      // the new value is complete then.
      // Lengths and prices read in another tab.
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[FACTS_KEY] || scanning) return;
        state.facts = changes[FACTS_KEY].newValue ?? {};
        sorted.sort = null;
        if (!state.own) applyView({ keep: true });
      });
      // Release dates read in another tab: kept for the next sort.
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[RELEASED_KEY] || scanning) return;
        state.released = changes[RELEASED_KEY].newValue ?? {};
        sorted.sort = null;
      });
      // Genres read in another tab (or cleared in the hub).
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[GENRES_KEY] || scanning) return;
        state.genres = changes[GENRES_KEY].newValue ?? {};
        showGenresSoon();
        if (state.filters.genre) applyView({ keep: true });
      });
      state.downloaded = stored[downloadedKey()] ?? {};
      if (stored[STATE_KEY]?.format) state.format = stored[STATE_KEY].format;
      if (stored[STATE_KEY]?.genreOrder) state.genreOrder = stored[STATE_KEY].genreOrder;
      state.savedOrder = stored[orderKey()]?.keys ?? null;
      state.folders = CollectionOrder.cleanFolders(stored[foldersKey()]);
      state.marks = marks;
      Marks.watch((marks) => {
        state.marks = marks;
        applyView({ keep: true });
      });
      browser.storage.onChanged.addListener((changes, area) => {
        const change = changes[foldersKey()];
        if (area !== "local" || !change) return;
        const next = CollectionOrder.cleanFolders(change.newValue);
        if (JSON.stringify(next) === JSON.stringify(state.folders)) return;
        state.folders = next;
        applyView({ keep: true });
      });
      // A play counted in the player: kept for the next sort; the list on screen stays put, so
      // it doesn't jump while you look at it (marks update on the next redraw).
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[PLAYS_KEY]) return;
        state.plays = changes[PLAYS_KEY].newValue ?? {};
        sorted.sort = null;
        if (!state.own && ui) for (const e of matched.slice(0, drawn)) updateItem(e); // Listened
      });
      // The order changed in another tab (or by an import there): follow it.
      browser.storage.onChanged.addListener((changes, area) => {
        const change = changes[orderKey()];
        if (area !== "local" || !change || !state.cache) return;
        const keys = change.newValue?.keys ?? null;
        if (JSON.stringify(keys) === JSON.stringify(state.savedOrder)) return;
        state.savedOrder = keys;
        state.order = CollectionOrder.merge(keys, state.cache.items.map((i) => i.k));
        applyView({ keep: true });
      });
      if (state.own) Object.assign(state.filters, stored[STATE_KEY] ?? {});
      else state.filters.sort = "bought";
      // Genre filters are temporary for this page visit; always start with all genres on reload.
      state.filters.genre = "";
      state.filters.genreText = "";
      buildUi(container);
      const meta = stored[metaKey()];
      if (meta) {
        state.loading = meta;
        render();
        showStatus(`Loading ${meta.n.toLocaleString()} item${meta.n === 1 ? "" : "s"}…`);
      }
      const [cached, perItem] = await Promise.all([cachedRead, perItemRead]);
      // Anything changed meanwhile (onChanged above) is newer than what was read.
      state.plays = { ...(perItem[PLAYS_KEY] ?? {}), ...state.plays };
      state.genres = { ...(perItem[GENRES_KEY] ?? {}), ...state.genres };
      state.released = { ...(perItem[RELEASED_KEY] ?? {}), ...state.released };
      state.facts = { ...(perItem[FACTS_KEY] ?? {}), ...state.facts };
      state.cache = cached[cacheKey()] ?? null;
      state.loading = null;
      if (state.cache && (meta?.n !== state.cache.items.length || meta?.fetched !== state.cache.fetched)) saveMeta();
      else if (!state.cache && meta) browser.storage.local.remove(metaKey());
      // Another fan's cached collection is other data: drawing it is a use, which keeps it
      // (background/cache-expiry.js). Yours is never removed by age.
      if (state.cache && !state.own) browser.runtime.sendMessage({ type: "cache:used", keys: [cacheKey(), metaKey()] }).catch(() => {});
      render();
      loadWishlist().catch((err) => console.warn("Collection view: couldn't read your wishlist:", err));
      fillReleaseDates().catch((err) => console.warn("Collection view: couldn't fill in release dates:", err));
      refreshLabel();
      if (state.cache) showStatus();
      else showStatus(`${WISH ? "Wishlist" : "Collection"} not read yet.`);
      // A collection, yours or another fan's, is read only when asked: the first time in full, then
      // Refresh reads just the new items (refreshCache's quick path). Nothing on opening the page
      // (the owner's choice, 2026-12-14: the same for every collection). Another fan's wishlist is
      // still refreshed on opening when its counts changed.
      // The wishlist is read again on every visit (shown from the cache meanwhile): coming back
      // to the page (the browser's Back) can show Bandcamp's page as it was stored, with the old
      // count, so the count can't tell that items were added. It's small: one request per 500.
      if (WISH && state.own) {
        refreshCache(true);
        followWishlist();
      } else if (WISH && state.cache) refreshCache(false);
    }

    // The wishlist changed somewhere else on this page or in another tab (a heart in the new
    // releases tab or on an artist's page: the stored library's wishlist), or its tab's count
    // differs from the cache when the tab is opened: read it again, once things settle.
    let wishTimer = null;
    function wishlistAgain() {
      clearTimeout(wishTimer);
      wishTimer = setTimeout(() => refreshCache(true), 1500);
    }
    function followWishlist() {
      // Back to a page the browser kept as it was (back-forward cache): nothing ran meanwhile.
      window.addEventListener("pageshow", (event) => { if (event.persisted) refreshCache(true); });
      const cached = () => new Set((state.cache?.items ?? []).map((i) => i.k));
      browser.storage.onChanged.addListener((changes, area) => {
        const library = changes.library?.newValue;
        if (area !== "local" || !library || library.fanId !== state.fanId || !state.cache) return;
        const now = new Set(library.wishlist ?? []);
        const had = cached();
        if (now.size !== had.size || [...now].some((k) => !had.has(k))) wishlistAgain();
      });
      // On the document: the view can start before the tabs are parsed.
      document.addEventListener("click", (event) => {
        if (!event.target.closest?.('#grid-tabs li[data-tab="wishlist"]')) return;
        const count = Number.parseInt((document.querySelector('#grid-tabs li[data-tab="wishlist"] .count')?.textContent ?? "").replace(/[^\d]/g, ""), 10);
        if (state.cache && Number.isFinite(count) && count !== state.cache.items.length) wishlistAgain();
      });
    }

    function render() {
      if (!ui) return;
      // data-bct-cview: the toolkit's bar shows; -ready: a cache exists, so it replaces Bandcamp's grid.
      root.toggleAttribute("data-bct-cview", Boolean(state.settings.enabled));
      // The wishlist hides Bandcamp's wishlist grid instead (data-bct-wview-ready).
      // While the cache is read (state.loading), the toolbar shows already, its items to come.
      const ready = Boolean(state.settings.enabled && (state.cache || state.loading));
      root.toggleAttribute(WISH ? "data-bct-wview-ready" : "data-bct-cview-ready", ready);
      ui.root.classList.toggle("bct-cv-ready", ready);
      ui.root.classList.toggle("bct-cv-loading", Boolean(state.loading));
      layoutAttributes();
      if (state.cache) drawAll();
      showGenres();
    }

    // The playlists tab is a component with its own (shadow) DOM, which the page's stylesheets
    // don't reach; inside, Bandcamp caps its grid at 1,656 px (a centred .page-wrapper, checked
    // 2026-12-08). With the toolkit view on, a rule put inside lifts the cap, so the playlists
    // fill the widened tab like the other tabs (the boxes around it: collection-view.css). The
    // tab is drawn when it's opened, so it's looked for as the page changes (once a frame).
    // Also: each card's title and track count / duration as wide as its picture. Bandcamp puts its
    // "…" menu beside them (a flex row), which narrows them; the menu is moved to the top right
    // corner of that text instead, on the date's line (which keeps clear of it).
    const PLAYLISTS_FULL = ".page-wrapper { max-width: none !important; }"; // with full width only
    const PLAYLISTS_WIDE = `.card-item .header { position: relative !important; }
      .card-item .header > a { flex: 1 1 100% !important; width: 100% !important; }
      .card-item .header > .header-action { position: absolute !important; top: 0; right: 0; z-index: 1; margin: 0 !important; }
      .card-item .header:has(> .header-action) .date { padding-right: 36px; }
      .card-grid-section .load-more-button { display: none !important; }`;
    function widenPlaylists() {
      const on = root.hasAttribute("data-bct-cview");
      for (const host of document.querySelectorAll("collection-playlists-tab")) {
        const shadow = host.shadowRoot;
        if (!shadow) continue;
        let style = shadow.querySelector("style[data-bct-cview]");
        if (on && !style) {
          style = document.createElement("style");
          style.dataset.bctCview = "";
          shadow.append(style);
        } else if (!on && style) style.remove();
        if (on) {
          const text = (root.hasAttribute("data-bct-cview-wide") ? PLAYLISTS_FULL : "") + PLAYLISTS_WIDE;
          if (style.textContent !== text) style.textContent = text;
        }
        loadAllPlaylists(host, shadow);
      }
    }

    // Every playlist at once, without Bandcamp's "View more results" button (hidden, above): while
    // the tab is in view, the button is clicked for Bandcamp, a page of 20 at a time, until it's
    // gone. Not before the tab is opened, so a profile visit doesn't fetch them all.
    const loadingAll = new WeakSet();
    function loadAllPlaylists(host, shadow) {
      if (loadingAll.has(host)) return;
      loadingAll.add(host);
      let visible = false;
      let last = 0;
      let timer = null;
      const step = () => {
        if (!visible || !root.hasAttribute("data-bct-cview")) return;
        const more = shadow.querySelector(".load-more-button");
        const button = more?.matches("button, a") ? more : more?.querySelector("button, a");
        if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") return;
        const wait = 600 - (Date.now() - last); // one page at a time
        if (wait > 0) {
          clearTimeout(timer);
          timer = setTimeout(step, wait);
          return;
        }
        last = Date.now();
        button.click();
      };
      new IntersectionObserver((entries) => {
        visible = entries.some((e) => e.isIntersecting);
        step();
      }).observe(host);
      new MutationObserver(step).observe(shadow, { childList: true, subtree: true });
    }
    let widenQueued = false;
    if (!WISH) { // once for the page, by the collection's view
      new MutationObserver(() => {
        if (widenQueued) return;
        widenQueued = true;
        requestAnimationFrame(() => { widenQueued = false; widenPlaylists(); });
      }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-bct-cview", "data-bct-cview-wide"] });
    }

    // The page's data and this view's grid parsed: the view starts then, not at DOMContentLoaded,
    // which waits for the rest of the page and Bandcamp's scripts (going back to the page showed
    // Bandcamp's grid for a moment; 2026-12-09). The grid is whole once something follows it.
    function whenParsed() {
      const id = WISH ? "wishlist-grid" : "collection-grid";
      const parsed = () => document.getElementById("pagedata") && document.getElementById(id)?.nextSibling;
      return new Promise((resolve) => {
        if (parsed()) return resolve();
        const done = () => {
          observer.disconnect();
          document.removeEventListener("DOMContentLoaded", done);
          resolve();
        };
        const observer = new MutationObserver(() => { if (parsed()) done(); });
        observer.observe(document, { childList: true, subtree: true });
        document.addEventListener("DOMContentLoaded", done);
      });
    }

    Toolkit.follow("collectionView", (settings) => {
      // playWholeAlbum is read on each cover click: nothing to redraw.
      const layoutOnly = (s) => JSON.stringify({ ...s, gridSize: 0, fullWidth: false, playWholeAlbum: false });
      const sizeOnly = Boolean(ui && state.settings && layoutOnly(state.settings) === layoutOnly(settings));
      state.settings = settings;
      // The cover size is a CSS variable and full width an attribute, so moving the hub's slider
      // or ticking the box only sets them; the items are drawn again only when their pictures
      // change size (largeArt), not on each step.
      if (sizeOnly) {
        layoutAttributes();
        if (state.cache && largeArt() !== drawnLarge) drawAll();
        return;
      }
      if (!settings.enabled) {
        root.removeAttribute("data-bct-cview");
        root.removeAttribute("data-bct-cview-wide");
        root.removeAttribute(WISH ? "data-bct-wview-ready" : "data-bct-cview-ready");
        return;
      }
      const go = () => {
        if (started) render();
        else start();
      };
      if (document.readyState === "loading") whenParsed().then(go);
      else go();
    });
  }

  createView("collection");
  createView("wishlist");
})();
