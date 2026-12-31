// New releases tab (docs/plan-new-releases-tab.md): on your own profile page, logged in, a
// "new releases" tab after Bandcamp's, listing the releases of artists you follow, newest
// first, with a Name your price only checkbox, a search (artist or title) and New marks, and a Listened
// box on each cover (the shared marks, shared/marks.js) with a Hide listened checkbox. (No Albums /
// Tracks checkboxes: your feed's new-release stories are albums; Bandcamp announces standalone
// tracks by email only, checked 2026-12-08.)
// The list comes from your feed page (one request, the 40 Bandcamp shows there) and your feed's
// stories, and is kept in storage.local "newReleases:<fanId>" = { rev, fetched, opened, read,
// back, rechecked, items: { key: item } }, so it grows past 40. Releases published longer ago than
// the hub's "Keep new releases for" (newReleasesTab.keepMonths) are removed by the background's cleanup
// (background/cache-expiry.js, NewReleasesData.prune), not here: looking back has no limit, and
// what it finds stays until then (2026-12-10). rev is a new random token with each write: a page
// knows its own writes by it and takes anyone else's (another tab's, the cleanup's), and the
// cleanup skips a list written while it ran. Dismissed releases are kept apart, for good, in
// "newReleasesDismissed:<fanId>" = { key: time } (user data: clearing the cache doesn't bring
// them back). Visiting the feed page adds its releases too, for free.
// Dismissing (the ×, Dismiss all, owned releases) is local only: Bandcamp isn't told, since the
// feed sidebar it would change is hidden by the extension (2026-12-20).
// The feed's stories (the request Bandcamp's feed uses to load more, 20 stories each, a few
// hours) are read and the "nr" ones kept, new releases from artists you follow. Which stretches
// of the feed have been read is kept with the list (read = [[from, to], ...], ms, newest first;
// 2026-12-26), so the gaps are filled: loading reads from now, the catch-up then goes on while
// the tab is open until everything back to the range kept is read. Bandcamp can add a story late,
// under an old date, so the last day read is read again after a refresh, at most every 6 hours
// (rechecked = when last done) or on each click of Refresh, adding only releases neither listed
// nor dismissed, also ones older than Dismiss all's floor (they were never shown; 2026-12-27).
// Nothing else is asked for twice. Scrolling to the bottom (or "Look further back") reads older
// stories still. After Dismiss all (back = { paused, pausedAt, from }) nothing older than what had
// been read then (from) is read on its own (else the emptied list would refill at once) until
// "Look further back" is clicked.
(() => {
  const root = document.documentElement;
  const FAVORITES_KEY = "favoriteArtists"; // written by favorite-artists.js
  const STATE_KEY = "newReleasesState"; // remembered checkboxes (NYP only, favorites, hide listened, hide singles, hide preorders) and the genre menu's order
  // Refreshing reads your feed from now down to what's already read, so it's usually one or
  // two requests: it starts when your profile page loads (if the last one is over 10 minutes
  // old), so the list is ready when you click the tab, and again on clicking the tab (if over a
  // minute old).
  const REFRESH_ON_PAGE_LOAD = 10 * 60 * 1000;
  const REFRESH_ON_OPEN = 60 * 1000;
  const PAUSE = 500; // between feed requests
  const OLDER_PAGES = 10; // feed pages per look further back
  const NEWEST_PAGES = 20; // feed pages read on refreshing; the catch-up reads on from there
  // Stories can show in the feed a little after their date: the last hour is never taken as
  // read, so the next refresh reads it again.
  const STORY_OVERLAP = 60 * 60 * 1000;
  // For stories added later than that: how much of what's read is read again, and how often.
  const RECHECK_BACK = 24 * 60 * 60 * 1000;
  const RECHECK_EVERY = 6 * 60 * 60 * 1000;
  const OLDER_ENOUGH = 6; // or stop once this many releases were added
  // A request left unanswered (leaving the page and coming Back can do that) would hold up the
  // queue for good.
  const ANSWER_WITHIN = 60 * 1000;
  const LOCK_RETRY = 15 * 1000; // another browser tab is catching up: asked again after this
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function answered(promise) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("no answer from Bandcamp")), ANSWER_WITHIN); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  }
  // Loading, the catch-up and looking further back all change state.store: one at a time.
  let busy = Promise.resolve();
  const inTurn = (job) => (busy = busy.then(job, job));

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

  function releasesIn(doc) {
    const items = [];
    for (const li of doc.querySelectorAll("li.new-release[data-item-json]")) {
      try {
        items.push(NewReleasesData.fromJson(JSON.parse(li.dataset.itemJson)));
      } catch {
        // skip an entry Bandcamp changed
      }
    }
    return items.filter(Boolean);
  }

  const state = {
    settings: null,
    fanId: null,
    store: null, // { rev, fetched, opened, read, back, rechecked, items }
    dismissed: {}, // { key: time }, kept apart (newReleasesDismissed:<fanId>)
    newSince: null, // releases first seen after this are marked New
    filters: { nyp: false, favs: false, listened: false, singles: false, preorders: false, artist: "", genre: "", genreText: "" },
    showGenres: false, // genre tags under each release (collectionView.showGenreTags, the hub)
    genreOrder: "name", // the genre menu: "name" (A–Z) or "count" (most releases first)
    marks: {}, // your Listened and favorite marks (shared/marks.js)
    plays: {}, // play counts in the extension's player: owned and played counts as listened
    favorites: {}, // favorite artists (favorite-artists.js): { "<band id>": { name, at } }
    owned: new Set(),
    wishlist: new Set(),
    open: false,
    fetching: false,
    lookingBack: false,
    recheck: null, // { cursor, asked } while the last day is waiting to be read again, or being read
    wishlistKnown: false,
    wishlistChanges: new Map(), // key -> on: changes made while the wishlist is being read
  };
  let ui = null;
  const storeKey = () => `newReleases:${state.fanId}`;
  const dismissedKey = () => `newReleasesDismissed:${state.fanId}`;

  const ownRevs = new Set(); // the revs this page wrote
  async function save() {
    state.store.rev = Math.random().toString(36).slice(2);
    ownRevs.add(state.store.rev);
    await browser.storage.local.set({ [storeKey()]: state.store });
  }

  // A list from before 2026-12-26 has no record of what was read: it starts with none, so the
  // feed is read again once (an old pause goes too).
  function upgraded(store) {
    if (!Array.isArray(store.read)) {
      store.read = [];
      delete store.storiesTo;
      delete store.back;
    }
    return store;
  }

  // Of two records of Dismiss all's pause, the later one: a later click, or the same one ended.
  function newerBack(mine, theirs) {
    const at = (back) => back?.pausedAt ?? 0;
    if (at(mine) !== at(theirs)) return at(mine) > at(theirs) ? mine : theirs;
    return mine && !mine.paused ? mine : theirs;
  }

  // Dismissed releases out of the list. True if any were there.
  function dropDismissed() {
    let dropped = false;
    for (const key of Object.keys(state.dismissed)) {
      if (!state.store.items[key]) continue;
      delete state.store.items[key];
      dropped = true;
    }
    return dropped;
  }

  // Takes up a list another tab or the cleanup wrote, keeping what this page has and hasn't
  // saved yet: when the tab was opened, details summaries, band IDs. True if it was taken.
  function takeUp(next) {
    if (!next || next.rev === state.store.rev || ownRevs.has(next.rev)) return false;
    const mine = state.store;
    state.store = upgraded(next);
    if ((mine.opened ?? 0) > (next.opened ?? 0)) next.opened = mine.opened;
    const back = newerBack(mine.back, next.back);
    if (back) next.back = back;
    if ((mine.rechecked ?? 0) > (next.rechecked ?? 0)) next.rechecked = mine.rechecked;
    for (const [key, item] of Object.entries(next.items)) {
      const old = mine.items[key];
      if (old?.d && (!item.d || (old.d.g && !item.d.g))) item.d = old.d;
      if (old?.bid && !item.bid) item.bid = old.bid;
    }
    dropDismissed();
    seedDetails();
    return true;
  }

  async function takeNewer() {
    const { [storeKey()]: stored } = await browser.storage.local.get(storeKey());
    takeUp(stored);
  }

  // The stored list and the dismissed releases. Dismissed keys were kept in the list until
  // 2026-12-10: moved to their own key.
  async function loadStore() {
    const { [storeKey()]: store, [dismissedKey()]: dismissed } = await browser.storage.local.get([storeKey(), dismissedKey()]);
    state.store = upgraded(store ?? { fetched: 0, opened: null, items: {} });
    seedDetails();
    state.dismissed = dismissed ?? {};
    if (state.store.dismissed) {
      state.dismissed = { ...state.store.dismissed, ...state.dismissed };
      delete state.store.dismissed;
      await browser.storage.local.set({ [dismissedKey()]: state.dismissed });
      await save();
    }
  }

  // The automatic floor: how far back loading and the catch-up read on their own: the range
  // kept, and after Dismiss all nothing below where the feed had been read up to then (what came
  // after that you hadn't been shown, even if it's from before the click).
  function autoFloor() {
    const range = NewReleasesData.rangeStart(Date.now(), state.settings.keepMonths);
    const back = state.store.back;
    return back?.paused ? Math.max(range, back.from ?? back.pausedAt) : range;
  }

  // The newest stretch still to read, or null. Looked for below the top of the newest one read:
  // what's above it is the next refresh's.
  const gapLeft = () => NewReleasesData.nextGap(state.store.read, autoFloor(), state.store.read[0]?.[1]);

  const recheckDue = () => Date.now() - (state.store.rechecked ?? 0) >= RECHECK_EVERY;

  // Has the last day read, from `top` (ms) down, read again if it's due or asked for (Refresh).
  function planRecheck(top, asked = false) {
    if (!top || !(asked || recheckDue())) return;
    state.recheck = { cursor: top, asked: asked || Boolean(state.recheck?.asked) };
  }

  // What the catch-up has to do: that, or a stretch not read yet.
  const workLeft = () => state.recheck || gapLeft();

  // Releases from the feed page's list. first: this is the very first list, what you start from:
  // none of it is New on your next visit. After Dismiss all, older ones don't come back.
  async function addReleases(fetched, first = !Object.keys(state.store.items ?? {}).length) {
    const now = Date.now();
    const floor = state.store.back?.paused ? autoFloor() : 0;
    const wanted = floor ? fetched.filter((item) => (item.pub ?? now) >= floor) : fetched;
    state.store.items = NewReleasesData.merge(state.store.items, wanted, first ? 0 : now, state.dismissed);
    await save();
  }

  // ---- On the feed page: keep what it shows, no request needed ----

  async function harvestFeed(fanId) {
    state.fanId = fanId;
    await loadStore();
    const found = releasesIn(document);
    if (found.length) await addReleases(found);
  }

  // ---- Fetching from the feed page ----

  // maxAge: refresh only if the last refresh is older than this (0: always).
  function refresh(maxAge = 0) {
    if (state.fetching) return busy;
    // With nothing read yet (a list from before 2026-12-26), it's read whatever its age.
    if (state.store.read.length && Date.now() - (state.store.fetched ?? 0) < maxAge) return busy;
    state.fetching = true;
    showRefresh();
    return inTurn(() => load(maxAge === 0));
  }

  // Refresh can't be clicked while a refresh, or the re-read of the last day after it, is under way
  // (2026-12-27). It can while an older stretch is read, or another browser tab has the feed.
  // Dismiss all can't during a refresh: its pause would end the reading there, and what's between
  // that and the last refresh would be missed.
  function showRefresh() {
    if (!ui) return;
    ui.refresh.disabled = state.fetching || Boolean(catching && !waiting && state.recheck);
    ui.dismissAll.disabled = state.fetching;
  }

  // One page of your feed's stories (Bandcamp's own load-more request), older than olderThan
  // (ms): { entries, oldest (ms) }. As text: the page's fetch (content.fetch) drops a
  // URLSearchParams body from here.
  async function feedStories(olderThan) {
    const response = await answered(Platform.pageFetch("https://bandcamp.com/fan_dash_feed_updates", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
      body: new URLSearchParams({ fan_id: state.fanId, older_than: String(Math.floor(olderThan / 1000)) }).toString(),
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await answered(response.json());
    if (!data?.ok) throw new Error("Bandcamp didn't send your feed");
    const entries = data.stories?.entries ?? [];
    return { entries, oldest: (data.stories?.oldest_story_date ?? 0) * 1000 };
  }

  const newReleaseStories = (entries) => entries.filter((e) => e.story_type === "nr").map(NewReleasesData.fromJson).filter(Boolean);

  // How far down a page read at `cursor` got (ms, 0: the start of the feed). A page that got no
  // further back would be asked for again and again: an hour is stepped over.
  const pageBottom = ({ entries, oldest }, cursor) =>
    !entries.length ? 0 : oldest && oldest < cursor ? oldest : cursor - STORY_OVERLAP;

  // One page of the feed at `cursor` (ms), for loading, the catch-up and looking back: its "nr"
  // releases are merged and the stretch it covered is recorded, in one write. The last hour
  // before `startedAt` isn't recorded. look: looking back, which a pause seen here stops
  // (Dismiss all clicked meanwhile: looking back had ended any earlier one). -> how far down the
  // page got (ms, 0: the start of the feed), or null if nothing was taken from it.
  async function readPage(cursor, { startedAt = Date.now(), seenAt, look = false } = {}) {
    const stories = await feedStories(cursor);
    await takeNewer();
    const paused = Boolean(state.store.back?.paused);
    if (look && paused) return null;
    const floor = paused ? autoFloor() : 0;
    if (cursor <= floor) return null;
    const bottom = pageBottom(stories, cursor);
    let found = newReleaseStories(stories.entries);
    if (floor) found = found.filter((item) => (item.pub ?? cursor) >= floor);
    state.store.items = NewReleasesData.merge(state.store.items, found, seenAt, state.dismissed);
    state.store.read = NewReleasesData.addRead(state.store.read, Math.max(bottom, floor), Math.min(cursor, startedAt - STORY_OVERLAP));
    await save();
    draw();
    return bottom;
  }

  // asked: Refresh was clicked.
  async function load(asked) {
    showStatus("Loading new releases from your feed…");
    let loaded = false;
    try {
      const first = !state.store.fetched;
      const startedAt = Date.now();
      const user = location.pathname.split("/")[1];
      const response = await answered(Platform.pageFetch(`https://bandcamp.com/${encodeURIComponent(user)}/feed`, { credentials: "include" }));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const doc = new DOMParser().parseFromString(await answered(response.text()), "text/html");
      const found = releasesIn(doc);
      await takeNewer();
      const readTop = state.store.read[0]?.[1]; // what this load reads itself isn't read again
      if (found.length) {
        await addReleases(found, first);
        draw();
      }
      // Bandcamp's list of 40 can be weeks behind; the feed's own "new release" stories aren't.
      // Read them from now, skipping what has been read, down to the floor.
      let cursor = startedAt;
      for (let page = 0; page < NEWEST_PAGES && cursor > autoFloor(); page++) {
        if (page) await sleep(PAUSE);
        showStatus(`Checking your feed's newest stories… ${ReleaseFormat.date(cursor)}`);
        const bottom = await readPage(cursor, { startedAt, seenAt: first ? 0 : undefined });
        if (bottom === null) break;
        const gap = NewReleasesData.nextGap(state.store.read, autoFloor(), bottom);
        if (!gap) break;
        cursor = gap.to;
      }
      await takeNewer();
      state.store.fetched = Date.now();
      await save();
      loaded = true;
      planRecheck(readTop, asked);
      showMessage("");
    } catch (err) {
      showMessage(`Couldn't load new releases: ${err.message}.`);
    } finally {
      state.fetching = false;
      draw();
      if (state.open) inTurn(dismissOwned); // after this load, in the same queue
      if (loaded) catchUp(); // not awaited: its pages wait their turn after this load
      showRefresh();
      if (bottomInView()) lookFurtherBack();
    }
  }

  // ---- The catch-up: what's left to read after a load, while the tab is open ----

  // One page of the last day read, again: only releases that showed up late are added. What has
  // been read (store.read) stays as it is.
  async function recheckPage() {
    const recheck = state.recheck;
    const end = recheck.cursor <= Date.now() - RECHECK_BACK;
    const elsewhere = !recheck.asked && !recheckDue(); // another tab did it
    if (end || elsewhere) {
      await takeNewer();
      if (!elsewhere) {
        state.store.rechecked = Date.now();
        await save();
      }
      state.recheck = null;
      showRefresh();
      return;
    }
    const stories = await feedStories(recheck.cursor);
    await takeNewer();
    const found = NewReleasesData.late(newReleaseStories(stories.entries), state.store, state.dismissed);
    if (found.length) {
      state.store.items = NewReleasesData.merge(state.store.items, found, undefined, state.dismissed);
      await save();
      draw();
    }
    recheck.cursor = pageBottom(stories, recheck.cursor);
  }

  let catching = false;
  let waiting = false; // for another browser tab's catch-up
  async function catchUp() {
    if (catching || !state.open || !workLeft()) return;
    catching = true;
    showRefresh();
    const pace = ScanPace.create();
    let tries = 0;
    const run = async () => {
      while (state.open) {
        try {
          // One page per turn, so Refresh and dismissing get in between.
          const more = await inTurn(async () => {
            if (!state.open || !workLeft()) return false;
            if (state.recheck) await recheckPage();
            else await readPage(gapLeft().to);
            await dismissOwned();
            return true;
          });
          if (!more) break;
          pace.ok();
          tries = 0;
          await sleep(PAUSE);
        } catch (err) {
          if (!pace.isThrottled(err) || ++tries >= pace.tries) {
            showMessage(`Couldn't load new releases: ${err.message}.`);
            return;
          }
          pace.pause();
          await pace.settle(() => !state.open);
        }
      }
      if (state.open && bottomInView()) lookFurtherBack();
    };
    try {
      // One browser tab at a time; this one goes on if the other stops first. (Not the page's
      // navigator.locks: Firefox lets go of it at once when a content script holds it.)
      while (state.open && workLeft()) {
        const lock = await ScanLock.acquire({ what: "feed", lock: "feed" });
        waiting = Boolean(lock.busy);
        showRefresh();
        if (lock.busy) {
          await sleep(LOCK_RETRY);
          continue;
        }
        try {
          await run();
        } finally {
          lock.release();
        }
        break;
      }
    } finally {
      catching = waiting = false;
      showRefresh();
    }
  }

  // ---- Further back: the feed's older stories ----

  // The bottom of the list is on screen (or close): the observer only reports changes, so this
  // is checked again after loading, when the row may have been in view all along.
  function bottomInView() {
    const box = ui?.moreRow.getBoundingClientRect();
    return Boolean(box && box.height && box.top < innerHeight + 400);
  }

  // Looking back goes on from the bottom of the newest stretch read (0: the start of the feed).
  const readBackTo = () => state.store.read[0]?.[0];

  // asked: the button was clicked, the only thing that ends Dismiss all's pause. Scrolling also
  // waits until the catch-up has nothing left.
  function lookFurtherBack(asked = false) {
    if (state.lookingBack || !state.open || readBackTo() === 0) return;
    if (!asked && (state.store.back?.paused || !state.store.read.length || gapLeft())) return;
    if (state.store.back?.paused) state.store.back = { ...state.store.back, paused: false };
    state.lookingBack = true;
    showMore();
    inTurn(() => lookBack(asked));
  }

  async function lookBack(asked) {
    if (!state.open || (!asked && gapLeft())) {
      state.lookingBack = false;
      showMore();
      return;
    }
    let added = 0;
    let failed = false;
    try {
      let cursor = readBackTo() ?? Date.now();
      for (let page = 0; page < OLDER_PAGES && added < OLDER_ENOUGH && cursor > 0; page++) {
        // Dismiss all can be clicked while this look is queued or running: going on would
        // refill the list.
        if (state.store.back?.paused) break;
        const before = Object.keys(state.store.items).length;
        const bottom = await readPage(cursor, { look: true });
        if (bottom === null) break;
        added += Object.keys(state.store.items).length - before;
        cursor = NewReleasesData.nextGap(state.store.read, 0, bottom)?.to ?? 0;
        await sleep(PAUSE);
      }
    } catch (err) {
      failed = true;
      showMessage(`Couldn't look further back: ${err.message}.`);
    } finally {
      state.lookingBack = false;
      draw();
      if (asked && !failed) catchUp(); // the pause it ended may have left gaps
    }
  }

  // The line under the list: looking back, how far it has looked, or why it stopped.
  function showMore() {
    if (!ui) return;
    const at = readBackTo();
    const day = ReleaseFormat.date(at ?? Date.now());
    let text;
    if (state.lookingBack) text = `Looking further back… ${day}`;
    else if (at === 0) text = "That's the start of your feed.";
    else if (at === undefined) text = ""; // nothing read yet
    else if (state.store.back?.paused || gapLeft()) text = `Looked back to ${day}.`; // scrolling won't look further
    else text = `Looked back to ${day}. Scroll down to look further.`;
    ui.more.textContent = text;
    ui.moreButton.hidden = state.lookingBack || at === 0;
  }

  // ---- Owned and wishlisted, from what the extension already knows ----

  const send = (message) => browser.runtime.sendMessage(message).then((answer) => {
    if (answer?.error) throw new Error(answer.error);
    return answer;
  });

  // Your whole wishlist, fresh each time the tab opens (usually one request: 500 per batch).
  // Hearts show once it's known; until then (or if it fails) they're left out. The stored copy
  // can be older, so the player bar and the background are given this one (2026-12-27): the bar
  // said "♡ wishlist" for a release whose heart here was on.
  async function loadWishlist() {
    state.wishlistChanges.clear();
    const keys = [];
    let token = null;
    for (;;) {
      const page = await send({ type: "library:page", kind: "wishlist_items", fanId: state.fanId, token });
      keys.push(...page.keys);
      if (!page.more) break;
      token = page.token;
      await sleep(1000);
    }
    state.wishlist = new Set(keys);
    for (const [key, on] of state.wishlistChanges) {
      if (on) state.wishlist.add(key); else state.wishlist.delete(key);
    }
    state.wishlistKnown = true;
    draw();
    const read = { fanId: state.fanId, keys: [...state.wishlist] };
    document.dispatchEvent(new CustomEvent("bct-wishlist-read", { detail: read }));
    send({ type: "library:wishlistRead", ...read }).catch(() => {});
  }

  // Adds to the wishlist, or removes when it's already there; the heart changes at once and
  // changes back if Bandcamp refuses.
  async function toggleWishlist(item, heart) {
    const on = !state.wishlist.has(item.k);
    const show = (value) => {
      if (value) state.wishlist.add(item.k); else state.wishlist.delete(item.k);
      paintHeart(heart, item);
    };
    show(on);
    heart.disabled = true;
    try {
      const { bandId } = await Wishlist.set({ fanId: state.fanId, key: item.k, bandId: item.bid, url: item.u, on });
      if (bandId && !item.bid) {
        item.bid = bandId;
        if (state.store.items[item.k]) state.store.items[item.k].bid = bandId;
        save();
      }
      send({ type: "library:wishlisted", key: item.k, on }).catch(() => {});
      bumpWishlistTab(on ? 1 : -1);
      showInWishlistGrid(item, on);
    } catch (err) {
      show(!on);
      showMessage(`Couldn't ${on ? "add" : "remove"} “${item.t}” ${on ? "to" : "from"} your wishlist: ${err.message}`);
    } finally {
      heart.disabled = false;
    }
  }

  // A wishlist change made outside this tab's own hearts (the player bar, another browser tab).
  function followWishlist(key, on) {
    if (!state.wishlistKnown) state.wishlistChanges.set(key, on);
    if (on) state.wishlist.add(key); else state.wishlist.delete(key);
    const kept = elements.get(key);
    const heart = kept?.li.querySelector(".bct-nr-heart");
    if (heart) paintHeart(heart, kept.item);
  }

  // ---- Dismiss ----

  // Dismissing is local only: Bandcamp isn't told, since the feed sidebar it would change is hidden
  // by the extension, and a request per release got HTTP 429s (decided 2026-12-20).
  // Kept out of the list from now on, for good (even if the feed or a look further back shows
  // it again): a key and a time each, decided 2026-12-10. All in one pass (one read, one write,
  // one save, one drawing).
  async function dismissLocally(items) {
    if (!items.length) return;
    const { [dismissedKey()]: dismissed = {} } = await browser.storage.local.get(dismissedKey());
    const now = Date.now();
    state.dismissed = { ...state.dismissed, ...dismissed };
    for (const item of items) {
      state.dismissed[item.k] = now;
      delete state.store.items[item.k];
    }
    await browser.storage.local.set({ [dismissedKey()]: state.dismissed });
    await save();
    draw();
  }

  // Dismiss all: every release shown (the filters count), here at once.
  async function dismissAll() {
    if (state.fetching) return;
    const list = shown();
    if (!list.length) return;
    const which = list.length === Object.keys(state.store.items).length ? "all" : "the";
    if (!confirm(`Dismiss ${which} ${list.length.toLocaleString()} release${list.length === 1 ? "" : "s"} shown? This can't be undone.`)) return;
    // Nothing older is read on its own now: set before the list empties; dismissLocally saves it,
    // so a reload doesn't read it either.
    const now = Date.now();
    state.store.back = { paused: true, pausedAt: now, from: state.store.read[0]?.[1] ?? now };
    await dismissLocally(list);
  }

  // Releases you own are dismissed (as the ×) each time the tab opens and after each refresh
  // (owned: loadLibrary, from the collection cache and the library list; wanted 2026-12-17),
  // all at once as Dismiss all.
  async function dismissOwned() {
    if (!state.open) return;
    const owned = Object.values(state.store.items ?? {}).filter((item) => state.owned.has(item.k) && !state.dismissed[item.k]);
    if (owned.length) await dismissLocally(owned);
  }

  // Bandcamp's "wishlist 15" tab title on this page: one more or one less after a heart click.
  function bumpWishlistTab(change) {
    const count = document.querySelector('#grid-tabs li[data-tab="wishlist"] .count');
    const now = Number.parseInt((count?.textContent ?? "").replace(/[^\d]/g, ""), 10);
    if (!count || !Number.isFinite(now)) return;
    count.textContent = Math.max(0, now + change).toLocaleString();
  }

  // Bandcamp's wishlist grid on this page: the release is added at the top (newest wishlisted
  // first, as Bandcamp orders it) or taken out, so the wishlist tab shows it without a reload.
  // Added items are drawn with Bandcamp's classes so they look the same; Bandcamp's own play
  // button and search don't know them until the page is reloaded.
  function showInWishlistGrid(item, on) {
    const grid = document.querySelector("#wishlist-items ol.collection-grid");
    if (!grid) return;
    const id = item.k.slice(1);
    const existing = grid.querySelector(`li.collection-item-container[data-tralbumid="${id}"][data-tralbumtype="${item.type}"]`);
    if (!on) {
      existing?.remove();
      return;
    }
    if (existing) return;
    const li = el("li", "collection-item-container bct-nr-added");
    Object.assign(li.dataset, { itemid: id, tralbumid: id, tralbumtype: item.type, itemtype: item.type === "t" ? "track" : "album", bandid: item.bid || "", title: item.t });
    const gallery = el("div", "collection-item-gallery-container");
    const artBox = el("div", "collection-item-art-container");
    const artLink = el("a");
    artLink.href = item.u;
    artLink.target = "_blank";
    artLink.rel = "noopener";
    if (item.art) {
      const img = el("img", "collection-item-art");
      img.src = `https://f4.bcbits.com/img/a${String(item.art).padStart(10, "0")}_16.jpg`;
      img.alt = "";
      artLink.append(img);
    }
    artBox.append(artLink);
    const details = el("div", "collection-title-details");
    const link = el("a", "item-link");
    link.href = item.u;
    link.target = "_blank";
    link.rel = "noopener";
    link.append(el("div", "collection-item-title", item.t), el("div", "collection-item-artist", `by ${item.a}`));
    details.append(link);
    gallery.append(artBox, details);
    li.append(gallery);
    grid.prepend(li);
  }

  function paintHeart(heart, item) {
    const on = state.wishlist.has(item.k);
    if (heart.bctOn === on) return; // painted already: a drawing repaints every kept heart
    heart.bctOn = on;
    heart.classList.toggle("bct-nr-heart-on", on);
    heart.setAttribute("aria-pressed", String(on));
    heart.title = on ? "On your wishlist: click to remove" : "Add to your wishlist";
    heart.setAttribute("aria-label", `${on ? "Remove from" : "Add to"} wishlist: ${item.t}`);
  }

  async function loadLibrary() {
    const all = await browser.storage.local.get([`collection:${state.fanId}`, "library"]);
    const owned = new Set((all[`collection:${state.fanId}`]?.items ?? []).map((i) => i.k));
    if (all.library?.fanId === state.fanId) {
      for (const key of all.library.owned ?? []) owned.add(key);
      state.wishlist = new Set(all.library.wishlist ?? []);
    }
    state.owned = owned;
  }

  // ---- Listened ----
  // The same mark as the discography table's, the feed's and Discover's (shared/marks.js): your
  // own when you set one, otherwise listened for releases you own and have played in the
  // extension's player. Unticking one ticked for you is remembered (l: false), as there.

  const playedOwned = (key) => Boolean(state.owned.has(key) && state.plays[key]?.n);
  function isListened(key) {
    const mark = state.marks[key]?.l;
    return mark === undefined ? playedOwned(key) : mark;
  }

  function paintListened(box, item) {
    box.checked = isListened(item.k);
    box.title = !box.checked ? "Mark as listened"
      : state.marks[item.k]?.l === undefined ? "Listened: you own this and have played it in the extension's player (click to untick)"
      : "Listened (click to untick)";
  }

  // ---- Drawing ----

  const artUrl = (id) => (id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_2.jpg` : "");

  // From a favorite artist: by band ID, or by name for releases stored without one.
  function isFavoriteArtist(item) {
    if (item.bid) return Boolean(state.favorites[item.bid]);
    const name = item.a.trim().toLowerCase();
    return Object.values(state.favorites).some((f) => f.name?.trim().toLowerCase() === name);
  }

  // Lower case with accents removed, so "cafe" finds "Café".
  const fold = (text) => String(text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  // The same, kept per text: names, titles and tags are folded once, not on each keystroke.
  const folded = new Map();
  function foldKept(text) {
    let out = folded.get(text);
    if (out === undefined) folded.set(text, out = fold(text));
    return out;
  }

  // Whether a release passes the checkboxes and the search (artist or title).
  function passes(item) {
    const f = state.filters;
    const needle = foldKept(f.artist);
    return (!f.nyp || NewReleasesData.isNameYourPrice(item)) &&
      (!f.favs || isFavoriteArtist(item)) &&
      (!f.listened || !isListened(item.k)) &&
      (!f.singles || !isSingle(item)) &&
      (!f.preorders || !isPreorder(item)) &&
      passesGenre(item) &&
      (!needle || foldKept(item.a).includes(needle) || foldKept(item.t).includes(needle));
  }

  // The Genre menu: a genre picked (its lower-case id), or text typed in its search and Enter (any
  // tag containing it). A release whose tags aren't known yet doesn't pass until they are.
  function passesGenre(item) {
    const f = state.filters;
    if (!f.genre && !f.genreText) return true;
    const tags = details.get(item.k)?.genres;
    if (!tags) return false;
    if (f.genre) return tags.some((g) => g.toLowerCase() === f.genre);
    const needle = foldKept(f.genreText);
    return tags.some((g) => foldKept(g).includes(needle));
  }

  function shown() {
    return NewReleasesData.sorted(state.store.items).filter(passes);
  }

  // Worked out again for each drawing: the list changes as releases are found.
  let newCache = { items: null, since: undefined, keys: new Set() };
  function isNew(item) {
    if (newCache.items !== state.store.items || newCache.since !== state.newSince) {
      newCache = { items: state.store.items, since: state.newSince, keys: NewReleasesData.newKeys(state.store.items, state.newSince) };
    }
    return newCache.keys.has(item.k);
  }

  function tabLabel(list = shown()) {
    if (!ui) return;
    const fresh = list.filter(isNew).length;
    ui.tabCount.textContent = state.store.fetched || Object.keys(state.store.items).length ? list.length.toLocaleString() : "…";
    ui.tabNew.textContent = fresh ? `· ${fresh} new` : "";
  }

  // ---- Durations, from the release details the extension keeps (background/releases.js, 30
  // days, shared with the discography table and the feed layout). Asked for as releases come
  // into view, one at a time; a network request is followed by a pause.

  const details = new Map(); // key -> { seconds, tracks, release, price, genres } once known, or null if it failed
  const detailQueue = [];
  const queued = new Set();
  let detailsRunning = false;
  const fromSummary = (d) => ({ seconds: d.s, tracks: d.n, release: d.r, price: d.pr ? { free: d.pr.f, preorder: d.pr.p } : null, genres: d.g });

  // Genre tags are wanted when they're shown under each release, a genre is picked or the menu is
  // open. Summaries kept from before tags were read have none (genres undefined): read again then.
  const wantGenres = () => Boolean(state.showGenres || state.filters.genre || state.filters.genreText || (ui && !ui.genreMenu.hidden));
  function needsDetails(key) {
    const known = details.get(key);
    return known === undefined || Boolean(known && known.genres === undefined && wantGenres());
  }
  // Checkboxes and the genre filter that need every release's details, not only those in view.
  const filtersNeedDetails = () => Boolean(state.filters.singles || state.filters.preorders || state.filters.genre || state.filters.genreText || (ui && !ui.genreMenu.hidden));

  // The summaries kept on the stored releases (NewReleasesData.detailsSummary), known at once.
  function seedDetails() {
    for (const item of Object.values(state.store?.items ?? {})) {
      if (item.d && (!details.get(item.k) || (item.d.g && !details.get(item.k).genres))) details.set(item.k, fromSummary(item.d));
    }
  }

  // Details read for a release: known here, and their summary kept in the stored list (saved a
  // little later, once for a run of them).
  let summarySave = null;
  function remember(key, entry) {
    const d = NewReleasesData.detailsSummary(entry);
    details.set(key, fromSummary(d));
    const stored = state.store.items[key];
    if (!stored) return;
    const before = NewReleasesData.dateOf(stored);
    stored.d = d;
    if (NewReleasesData.dateOf(stored) !== before) datesChanged();
    clearTimeout(summarySave);
    summarySave = setTimeout(() => save().catch(() => {}), 2000);
  }

  // A release's day from its details changed its date, so its place in the list: drawn again a
  // moment later, once for a run of them.
  let datesTimer = null;
  function datesChanged() {
    clearTimeout(datesTimer);
    datesTimer = setTimeout(draw, 300);
  }

  // Hide singles: a track, or an album of one track. An album's count comes from its details, so
  // until they're read it shows (and is hidden once they are).
  const isSingle = (item) => item.type === "t" || details.get(item.k)?.tracks === 1;

  // With Hide singles or Hide preorders on, the details these depend on are wanted for:
  // - Hide singles: every release shown (an album's track count), so singles leave the list
  //   without scrolling to them;
  // - Hide preorders: every release the feed flagged as a preorder (hidden), whose release day
  //   from the details says whether it's out by now (a preorder stays in the list for months).
  // - a genre picked, or the genre menu open: every release (its tags; the menu counts them all).
  function detailsWanted() {
    const f = state.filters;
    if (!filtersNeedDetails()) return [];
    const all = NewReleasesData.sorted(state.store.items);
    if (f.genre || f.genreText || (ui && !ui.genreMenu.hidden)) return all;
    return all.filter((item) => (f.singles && passes(item)) || (f.preorders && item.price.preorder));
  }

  // The details already kept in storage are read at once (no request); with the tab open, the rest
  // are asked for. Releases whose details can't be read are judged by the feed's data (an album
  // shows; a flagged preorder stays hidden).
  const lookedInStorage = new Set();
  async function wantFilterDetails(list = detailsWanted()) {
    const keys = list.map((item) => item.k).filter((k) => needsDetails(k) && !lookedInStorage.has(k));
    if (keys.length) {
      for (const k of keys) lookedInStorage.add(k);
      const stored = await browser.storage.local.get(keys.map((k) => `release:${k}`));
      const used = [];
      for (const k of keys) {
        const entry = stored[`release:${k}`];
        if (entry?.v !== ReleaseFormat.DETAILS_VERSION || !Array.isArray(entry.tracks) || !needsDetails(k)) continue;
        if (wantGenres() && !Array.isArray(entry.tags)) continue; // kept before tags were read: asked for below
        remember(k, entry);
        used.push(k);
      }
      // Used now: kept longer by the cleanup (background/releases.js).
      if (used.length) send({ type: "release:seen", keys: used }).catch(() => {});
      if (used.length) {
        if (filtersNeedDetails()) draw();
        else if (wantGenres()) for (const k of used) if (state.store.items[k]) showDetails(state.store.items[k]);
        genresChanged();
      }
    }
    if (!state.open) return;
    for (const item of list) if (needsDetails(item.k)) wantDetails(item);
  }

  // Details just came in that change whether a release passes the filters (a single, a preorder,
  // or a preorder that's out): taken out of the list in place, or the list drawn again to add it.
  function refilter(item) {
    if (!ui || !state.open) return tabLabel();
    const li = ui.grid.querySelector(`li[data-key="${item.k}"]`);
    if (li && !passes(item)) {
      li.remove();
      tabLabel();
      showCount(ui.grid.children.length);
    } else if (!li && passes(item) && state.store.items[item.k]) {
      draw();
    }
  }

  function wantDetails(item) {
    if (!needsDetails(item.k) || queued.has(item.k)) return;
    queued.add(item.k);
    detailQueue.push(item);
    runDetails();
  }

  async function runDetails() {
    if (detailsRunning) return;
    detailsRunning = true;
    while (detailQueue.length) {
      const item = detailQueue.shift();
      let network = false;
      try {
        if (!item.bid) {
          const answer = await send({ type: "release:bandId", url: item.u });
          item.bid = answer.bandId;
          network = true;
          if (state.store.items[item.k] && item.bid) state.store.items[item.k].bid = item.bid;
        }
        // tags: details kept from before tags were read are read again (background/releases.js).
        const answer = await send({ type: "release:get", key: item.k, bandId: item.bid, tags: true });
        network ||= answer.network;
        remember(item.k, { ...answer.entry, tags: answer.entry.tags ?? [] }); // not asked for again
        genresChanged();
      } catch {
        details.set(item.k, null);
      }
      queued.delete(item.k);
      showDetails(item);
      refilter(item);
      if (network && detailQueue.length) await sleep(PAUSE);
    }
    detailsRunning = false;
  }

  // A preorder by the feed's data, or by the release details once read (newer: a preorder kept in
  // the list since is out by now); no longer once its release day, from the details, has passed.
  function isPreorder(item) {
    const known = details.get(item.k);
    const flagged = known?.price ? known.price.preorder : item.price.preorder;
    return ReleaseFormat.isPreorder(flagged, known?.release);
  }

  // "48 min · 12 tracks" for albums, "3:45" for a track; also the price from the details,
  // which knows free downloads (the feed's data can't tell them from name your price).
  function showDetails(item, li = ui?.grid.querySelector(`li[data-key="${item.k}"]`)) {
    const known = details.get(item.k);
    if (!li) return;
    li.bctShown = known; // drawing again skips it while these details stay the same
    li.querySelector(".bct-nr-preorder").hidden = !isPreorder(item);
    li.querySelector(".bct-nr-genres").replaceChildren(...(known?.genres ?? []).map((tag) => el("span", "bct-nr-genre", tag)));
    const cell = li.querySelector(".bct-nr-duration");
    if (known === undefined) {
      cell.textContent = "";
      return;
    }
    if (!known || !known.seconds) {
      cell.textContent = "";
      cell.hidden = true;
      return;
    }
    cell.hidden = false;
    cell.textContent = item.type === "t" || known.tracks <= 1
      ? ReleaseFormat.duration(known.seconds)
      : `${ReleaseFormat.longDuration(known.seconds)} · ${known.tracks} tracks`;
    if (known.price?.free) li.querySelector(".bct-nr-price").textContent = "Free";
  }

  const detailWatcher = new IntersectionObserver((seen) => {
    for (const entry of seen) {
      if (!entry.isIntersecting) continue;
      detailWatcher.unobserve(entry.target);
      const item = state.store.items[entry.target.dataset.key];
      if (item) wantDetails(item);
    }
  }, { rootMargin: "300px 0px" });

  // The releases shown, in order, each to play its featured track (PlayerData.pickedStub).
  function shownQueueList() {
    return [...ui.grid.querySelectorAll("li[data-key]")].map((li) => state.store.items[li.dataset.key]).filter((x) => x?.u).map((x) => ({
      url: x.u, key: x.k, title: x.t, artist: x.a, art: x.art ? artUrl(x.art) : null, pick: "featured",
      from: "new-releases", // not offered for Save as playlist (player-bar.js)
    }));
  }
  function playFeatured(item) {
    const list = shownQueueList();
    const at = list.findIndex((x) => x.key === item.k);
    if (at < 0) return;
    // More releases loaded later (scrolling to the bottom) go to the end of the queue this
    // started, as player-bar.js does for the feed and Discover (growQueue): the last item sent
    // now, and a fresh list to find what's new past it.
    document.dispatchEvent(new CustomEvent("bct-player-list", { detail: { list, at, growTail: list.at(-1), growList: shownQueueList } }));
  }

  function releaseElement(item) {
    const li = el("li", "bct-nr-item");
    li.dataset.key = item.k;
    // The cover and the text (title and artist, one link: both underlined together) each open
    // the release's page in this tab (Ctrl+click or middle click: a new one).
    const toRelease = (a) => {
      a.href = item.u;
      return a;
    };
    const coverLink = toRelease(el("a", "bct-nr-coverlink"));
    const link = toRelease(el("a", "bct-nr-link"));
    const cover = el("div", "bct-nr-cover");
    if (item.art) {
      const img = el("img");
      img.src = artUrl(item.art);
      img.alt = "";
      img.loading = "lazy";
      cover.append(img);
    }
    coverLink.append(cover);
    link.append(el("div", "bct-nr-title", item.t), el("div", "bct-nr-artist", item.a));
    // With the player on, the cover plays the release's featured track in the bar (Previous and
    // Next: the releases before and after it here); the title and artist still open its page.
    const play = el("span", "bct-nr-play");
    play.setAttribute("aria-hidden", "true");
    cover.append(play);
    // A ribbon across the top-right corner on preorders, under the dismiss ×.
    const ribbon = el("span", "bct-nr-preorder");
    ribbon.append(el("span", null, "Pre-order"));
    ribbon.hidden = !isPreorder(item);
    cover.append(ribbon);
    cover.addEventListener("click", (event) => {
      if (!document.documentElement.hasAttribute("data-bct-player-on") || event.button !== 0) return;
      event.preventDefault();
      // collectionView.playWholeAlbum: that release alone, whole, from its first track, as a
      // cover in your collection (again on the release playing: pause or resume).
      if (state.playWholeAlbum) {
        document.dispatchEvent(new CustomEvent("bct-player-play", {
          detail: { url: item.u, key: item.k, title: item.t, artist: item.a, art: item.art ? artUrl(item.art) : null, from: "new-releases" },
        }));
      } else playFeatured(item);
    });
    const meta = el("div", "bct-nr-meta");
    meta.append(ReleaseFormat.date(NewReleasesData.dateOf(item)));
    const duration = el("div", "bct-nr-duration");
    const price = el("div", "bct-nr-price", ReleaseFormat.priceLabel(item.price));
    const marks = el("div", "bct-nr-marks");
    if (isNew(item)) marks.append(el("span", "bct-nr-mark bct-nr-new", "New"));
    if (item.type === "t") marks.append(el("span", "bct-nr-mark", "track"));
    if (state.owned.has(item.k)) marks.append(el("span", "bct-nr-mark bct-nr-owned", "✓ owned"));
    // Heart on the cover's bottom-right corner (not for releases you own: Bandcamp won't
    // wishlist those).
    if (state.wishlistKnown && !state.owned.has(item.k)) {
      const heart = el("button", "bct-nr-heart");
      heart.type = "button";
      paintHeart(heart, item);
      heart.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleWishlist(item, heart);
      });
      cover.append(heart);
    }
    // With the player on: add to queue on the bottom-left corner, what a click on the cover plays
    // (the featured track, or the whole release with collectionView.playWholeAlbum).
    if (item.u) {
      cover.append(QueueButton.make(item.t, () => ({
        url: item.u, key: item.k, title: item.t, artist: item.a, art: item.art ? artUrl(item.art) : null,
        pick: state.playWholeAlbum ? null : "featured", from: "new-releases",
      }), showMessage));
    }
    // Listened box on the cover's top-left corner. Its own click only: not the cover's link or
    // the player's click on the cover (which would cancel the tick).
    const listened = el("input", "bct-nr-listened");
    listened.type = "checkbox";
    listened.setAttribute("aria-label", `Listened: ${item.t}`);
    paintListened(listened, item);
    listened.addEventListener("click", (event) => event.stopPropagation());
    listened.addEventListener("change", () => {
      // With Hide listened on, the release leaves the list when the marks change (Marks.watch).
      Marks.set(item.k, "l", listened.checked, { keepFalse: playedOwned(item.k) }).catch(() => paintListened(listened, item));
    });
    cover.append(listened);
    // × on the cover's top-right corner: dismiss it (here only).
    const close = el("button", "bct-nr-dismiss"); // the × is drawn by the stylesheet
    close.type = "button";
    close.title = "Dismiss";
    close.setAttribute("aria-label", `Dismiss ${item.t}`);
    close.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      dismissLocally([item]);
    });
    cover.append(close);
    li.append(coverLink, link, meta, duration, price, el("div", "bct-nr-genres"), marks); // genre tags under the price
    return li;
  }

  function ago(ms) {
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
  }

  let loadingText = ""; // kept while loading, so redrawing the list doesn't replace it
  function showStatus(text) {
    if (!ui) return;
    if (text != null) {
      loadingText = text;
      ui.status.textContent = text;
      return;
    }
    if (state.fetching && loadingText) {
      ui.status.textContent = loadingText;
      return;
    }
    loadingText = "";
    const total = Object.keys(state.store.items).length;
    const dates = Object.values(state.store.items).map((i) => NewReleasesData.dateOf(i)).filter(Boolean);
    const since = dates.length ? ` since ${ReleaseFormat.date(Math.min(...dates))}` : "";
    const count = `${total.toLocaleString()} releases${since}`;
    if (gapLeft()) ui.status.textContent = `${count} · feed read back to ${ReleaseFormat.date(readBackTo())}`;
    else ui.status.textContent = state.store.fetched ? `${count} · updated ${ago(state.store.fetched)}` : "Not loaded yet.";
  }

  function showMessage(text) {
    ui.message.textContent = text;
    ui.message.hidden = !text;
  }

  // How many favorite artists there are, on the checkbox; how to mark them when there are none.
  function showFavsHint() {
    if (!ui) return;
    const n = Object.keys(state.favorites).length;
    ui.favsLabel.title = n
      ? `${n.toLocaleString()} favorite artist${n === 1 ? "" : "s"}. Mark more with ☆ in the "following" tab of your profile.`
      : `No favorite artists yet: mark them with ☆ in the "following" tab of your profile (artists & labels).`;
  }

  function showCount(n) {
    ui.count.textContent = `${n.toLocaleString()} of ${Object.keys(state.store.items).length.toLocaleString()}`;
    ui.empty.hidden = n > 0 || state.fetching;
  }

  // Each release's element, kept between drawings: building hundreds of them again took about a
  // second for 600 releases (measured 2026-12-17), so a checkbox or the artist filter only moves
  // them. One is built again when the release was read again (a new object) or a mark it was
  // built with changed (New, owned, hearts shown, its date); the Listened box and the heart are repainted.
  const elements = new Map(); // key -> { li, item, sig }
  function elementFor(item) {
    const sig = `${isNew(item)}|${state.owned.has(item.k)}|${state.wishlistKnown}|${NewReleasesData.dateOf(item)}`;
    const kept = elements.get(item.k);
    if (kept && kept.item === item && kept.sig === sig) {
      const box = kept.li.querySelector(".bct-nr-listened");
      if (box) paintListened(box, item);
      const heart = kept.li.querySelector(".bct-nr-heart");
      if (heart) paintHeart(heart, item);
      return kept.li;
    }
    const li = releaseElement(item);
    elements.set(item.k, { li, item, sig });
    return li;
  }

  // The grid made to show `nodes` in order, moving only what changes (the releases shown are
  // always in the same order, so a checkbox mostly removes or inserts runs of them).
  function placeAll(grid, nodes) {
    const wanted = new Set(nodes);
    let at = grid.firstChild;
    for (const node of nodes) {
      while (at && at !== node && !wanted.has(at)) {
        const next = at.nextSibling;
        at.remove();
        at = next;
      }
      if (at === node) at = at.nextSibling;
      else grid.insertBefore(node, at);
    }
    while (at) {
      const next = at.nextSibling;
      at.remove();
      at = next;
    }
  }

  function draw() {
    const list = shown();
    tabLabel(list);
    showFavsHint();
    if (!ui || !state.open) return;
    detailWatcher.disconnect(); // the releases drawn before are let go
    placeAll(ui.grid, list.map(elementFor));
    ui.dismissAll.hidden = !list.length;
    if (elements.size > list.length * 2 + 100) { // releases gone from the list (dismissed, pruned)
      for (const key of elements.keys()) if (!state.store.items[key]) elements.delete(key);
    }
    for (const li of ui.grid.children) {
      const item = state.store.items[li.dataset.key];
      if (li.bctShown !== details.get(li.dataset.key)) showDetails(item, li);
      if (needsDetails(li.dataset.key)) detailWatcher.observe(li);
    }
    showCount(list.length);
    if (filtersNeedDetails()) wantFilterDetails().catch(() => {});
    showStatus();
    showMore();
    // Lets player-bar.js check whether more releases were just added past a queue's growTail.
    document.dispatchEvent(new CustomEvent("bct-player-grow"));
    document.dispatchEvent(new CustomEvent("bct-player-covers")); // marks the one playing
  }

  // ---- Genres ----
  // A menu of the genre tags known so far (from the release details), with how many releases have
  // each, as in the toolkit view's Genre menu (collection-view.js). Opening it reads the tags of
  // every release (storage first, then one request at a time), so it fills in as they come. The
  // genre picked lasts for the page visit; the menu's order is remembered.

  const SEARCH_DELAY = 150; // ms after the last keystroke in the search field
  const GENRE_PAGE = 150; // options made into buttons at a time, more as the list is scrolled
  let genreRows = [];    // [value, text, lower-case text], "All genres" first
  let genreMatches = []; // the rows the search text matches
  let genreShown = 0;    // how many of them are buttons

  // [lower-case id, { name, n }], A–Z (accents ignored) or most releases first.
  function genreCounts() {
    const counts = new Map();
    for (const key of Object.keys(state.store?.items ?? {})) {
      for (const name of new Set(details.get(key)?.genres ?? [])) {
        const id = name.toLowerCase();
        const c = counts.get(id) ?? counts.set(id, { name, n: 0 }).get(id);
        c.n += 1;
      }
    }
    const plain = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const rows = [...counts.entries()].map((entry) => ({ entry, key: plain(entry[0]) }));
    const byName = (a, b) => a.key.localeCompare(b.key) || a.entry[0].localeCompare(b.entry[0]);
    const byCount = (a, b) => b.entry[1].n - a.entry[1].n || byName(a, b);
    return rows.sort(state.genreOrder === "count" ? byCount : byName).map((row) => row.entry);
  }

  function genreLabel() {
    const f = state.filters;
    if (f.genreText) return f.genreText;
    if (!f.genre) return "All genres";
    for (const d of details.values()) {
      const name = d?.genres?.find((g) => g.toLowerCase() === f.genre);
      if (name) return name;
    }
    return f.genre;
  }

  function fillGenreOptions(keep = false) {
    const current = state.filters.genre;
    const list = genreCounts();
    const options = [["", "All genres"]];
    for (const [id, { name, n }] of list) options.push([id, `${name} (${n.toLocaleString()})`]);
    if (current && !list.some(([id]) => id === current)) options.push([current, current]);
    genreRows = options.map(([value, text]) => [value, text, fold(text)]);
    ui.genre.textContent = genreLabel();
    filterGenreOptions(keep);
  }

  // keep: tags came in under the open menu; as many options stay shown, scrolled where they were.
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
      const option = el("button", "bct-nr-genre-option", text);
      option.type = "button";
      option.dataset.value = value;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(value === current));
      return option;
    }));
  }

  function openGenreMenu(open) {
    if (open === !ui.genreMenu.hidden) return;
    ui.genreMenu.hidden = !open;
    ui.genre.setAttribute("aria-expanded", String(open));
    if (!open) return;
    fillGenreOptions();
    ui.genreSearch.focus();
    wantFilterDetails().catch(() => {}); // every release's tags, for the counts
  }

  function pickGenre(value, text = "") {
    state.filters.genre = value;
    state.filters.genreText = text;
    ui.genreSearch.value = "";
    openGenreMenu(false);
    ui.genre.textContent = genreLabel();
    draw();
  }

  // Tags just came in: the open menu's counts follow (a moment later, once for a run of them).
  let genresTimer = null;
  function genresChanged() {
    if (!ui || ui.genreMenu.hidden) return;
    clearTimeout(genresTimer);
    genresTimer = setTimeout(() => { if (!ui.genreMenu.hidden) fillGenreOptions(true); }, 300);
  }

  function showGenreOrder() {
    const byCount = state.genreOrder === "count";
    ui.genreOrder.textContent = byCount ? "⇅ Count" : "⇅ A–Z";
    ui.genreOrder.title = byCount ? "Order of the Genre menu: most releases first (click for A–Z)" : "Order of the Genre menu: A–Z (click for most releases first)";
    ui.genreOrder.setAttribute("aria-label", byCount ? "Genre order: most releases first" : "Genre order: A to Z");
  }

  function genreControl() {
    const group = el("span", "bct-nr-genregroup");
    const label = el("span", "bct-nr-genrelbl", "Genre ");
    const genre = el("button", "bct-nr-button bct-nr-genre-trigger", genreLabel());
    genre.type = "button";
    genre.setAttribute("aria-haspopup", "listbox");
    genre.setAttribute("aria-expanded", "false");
    genre.addEventListener("click", () => openGenreMenu(ui.genreMenu.hidden));
    const menu = el("div", "bct-nr-genre-menu");
    menu.hidden = true;
    const search = el("input", "bct-nr-genre-search");
    search.type = "search";
    search.placeholder = "Search genres…";
    search.setAttribute("aria-label", "Search genre tags");
    search.addEventListener("input", () => { if (!menu.hidden) filterGenreOptions(); });
    search.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        openGenreMenu(false);
        genre.focus();
      } else if (event.key === "Enter") {
        event.preventDefault();
        const text = search.value.trim();
        pickGenre("", text);
      }
    });
    const options = el("div", "bct-nr-genre-options");
    options.setAttribute("role", "listbox");
    options.addEventListener("click", (event) => {
      const option = event.target.closest(".bct-nr-genre-option");
      if (option) pickGenre(option.dataset.value);
    });
    options.addEventListener("scroll", () => {
      if (genreShown < genreMatches.length && options.scrollTop + options.clientHeight > options.scrollHeight - 300) moreGenreOptions();
    });
    menu.append(SearchClear.wrap(search), options);
    label.append(genre, menu);
    const order = el("button", "bct-nr-button bct-nr-genreorder");
    order.type = "button";
    order.addEventListener("click", () => {
      state.genreOrder = state.genreOrder === "count" ? "name" : "count";
      saveFilters();
      showGenreOrder();
      if (!menu.hidden) fillGenreOptions();
    });
    // A click outside the menu closes it.
    document.addEventListener("pointerdown", (event) => {
      if (!menu.hidden && !label.contains(event.target)) openGenreMenu(false);
    });
    group.append(label, order);
    return { group, genre, genreMenu: menu, genreSearch: search, genreOptions: options, genreOrder: order };
  }

  // ---- The tab ----

  function saveFilters() {
    const { nyp, favs, listened, singles, preorders } = state.filters;
    browser.storage.local.set({ [STATE_KEY]: { nyp, favs, listened, singles, preorders, genreOrder: state.genreOrder } });
  }

  let previousTab = null; // Bandcamp's tab that was active before ours

  async function openTab() {
    if (state.open) return;
    state.open = true;
    previousTab = ui.tabs.querySelector("li.active:not(.bct-nr-tab)");
    previousTab?.classList.remove("active");
    ui.tab.classList.add("active");
    root.setAttribute("data-bct-nr", "");
    if (location.hash !== "#new-releases") history.replaceState(history.state, "", "#new-releases");
    // New marks: releases first seen since the last time the tab was opened.
    state.newSince = state.store.opened ?? null;
    state.store.opened = Date.now();
    await save();
    await loadLibrary();
    if (!state.wishlistKnown) loadWishlist().catch(() => {});
    draw();
    inTurn(dismissOwned);
    refresh(REFRESH_ON_OPEN);
    if (!state.fetching) { // no load needed: go on where it stopped
      if (!state.recheck) planRecheck(state.store.read[0]?.[1]);
      catchUp();
    }
    requestAnimationFrame(() => { if (!state.fetching && bottomInView()) lookFurtherBack(); });
  }

  function closeTab(clicked) {
    if (!state.open) return;
    state.open = false;
    ui.tab.classList.remove("active");
    openGenreMenu(false);
    root.removeAttribute("data-bct-nr");
    // Bandcamp ignores a click on the tab it thinks is still active: show it again ourselves.
    if (clicked === previousTab) previousTab.classList.add("active");
    if (location.hash === "#new-releases") history.replaceState(history.state, "", location.pathname + location.search);
    state.newSince = null;
    tabLabel();
  }

  function buildUi() {
    const tabs = document.getElementById("grid-tabs");
    const grids = document.getElementById("grids");
    if (!tabs || !grids) return false;
    for (const old of document.querySelectorAll(".bct-nr-tab, .bct-nr")) old.remove(); // from an earlier version

    const tab = el("li", "bct-nr-tab");
    tab.tabIndex = 0;
    tab.setAttribute("role", "button");
    const title = el("span", "tab-title", "new releases ");
    const tabCount = el("span", "count", "…");
    const tabNew = el("span", "bct-nr-tabnew");
    title.append(tabCount, " ", tabNew);
    tab.append(title);
    tab.addEventListener("click", (event) => {
      event.stopPropagation();
      openTab();
    });
    tab.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openTab();
      }
    });
    // After Bandcamp's own tabs (the last one may be playlists, followers or following).
    const last = [...tabs.children].filter((li) => li.dataset.tab).at(-1);
    (last ?? tabs.lastElementChild)?.after(tab);
    tabs.addEventListener("click", (event) => {
      const li = event.target.closest("li");
      if (li && li !== tab) closeTab(li);
    }, true);

    const box = el("section", "bct-nr");
    box.setAttribute("aria-label", "New releases from artists you follow");
    const bar = el("div", "bct-nr-bar");
    const status = el("span", "bct-nr-status");
    const refreshButton = el("button", "bct-nr-button", "Refresh");
    refreshButton.type = "button";
    refreshButton.addEventListener("click", () => refresh(0));
    const dismissAllButton = el("button", "bct-nr-button bct-nr-dismissall", "Dismiss all");
    dismissAllButton.type = "button";
    dismissAllButton.addEventListener("click", dismissAll);
    bar.append(status, refreshButton, dismissAllButton);

    const controls = el("div", "bct-nr-controls");
    // Search: matches the artist or the release's title.
    const artist = el("input", "bct-nr-artistfilter");
    artist.type = "search";
    artist.placeholder = "Search artists and titles…";
    artist.setAttribute("aria-label", "Search artists and titles");
    // Drawn once typing pauses: each drawing filters and places every release.
    let searchTimer = null;
    artist.addEventListener("input", () => {
      state.filters.artist = artist.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(draw, SEARCH_DELAY);
    });
    controls.append(SearchClear.wrap(artist));
    {
      const wrap = el("label");
      const input = el("input");
      input.type = "checkbox";
      input.name = "nyp";
      input.checked = state.filters.nyp;
      input.addEventListener("change", () => {
        state.filters.nyp = input.checked;
        saveFilters();
        draw();
      });
      wrap.append(input, " NYP only");
      controls.append(wrap);
    }
    // Favorite artists only: marked with ☆ in the "following" tab (favorite-artists.js).
    const favWrap = el("label");
    const favs = el("input");
    favs.type = "checkbox";
    favs.name = "favs";
    favs.checked = state.filters.favs;
    favs.addEventListener("change", () => {
      state.filters.favs = favs.checked;
      saveFilters();
      draw();
    });
    favWrap.append(favs, " Favorite artists only");
    controls.append(favWrap);
    // Hide listened: releases you've ticked Listened (the box on each cover).
    const listenedWrap = el("label");
    listenedWrap.title = "Hides releases you've marked as listened (the box on each cover's top-left corner).";
    const hideListened = el("input");
    hideListened.type = "checkbox";
    hideListened.name = "hideListened";
    hideListened.checked = state.filters.listened;
    hideListened.addEventListener("change", () => {
      state.filters.listened = hideListened.checked;
      saveFilters();
      draw();
    });
    listenedWrap.append(hideListened, " Hide listened");
    controls.append(listenedWrap);
    // Hide singles: tracks and albums of one track (counted from each release's details).
    const singlesWrap = el("label");
    singlesWrap.title = "Hides releases with only one track. An album's track count comes from its details, read one at a time, so a single can show for a moment before it's hidden.";
    const hideSingles = el("input");
    hideSingles.type = "checkbox";
    hideSingles.name = "hideSingles";
    hideSingles.checked = state.filters.singles;
    hideSingles.addEventListener("change", () => {
      state.filters.singles = hideSingles.checked;
      saveFilters();
      draw();
    });
    singlesWrap.append(hideSingles, " Hide singles");
    controls.append(singlesWrap);
    // Hide preorders: releases not out yet (the feed's flag; once the details are read, their
    // release day, so a preorder that has come out since shows again).
    const preordersWrap = el("label");
    preordersWrap.title = "Hides releases that are still preorders (the ones with the Pre-order ribbon). A preorder shows again once its release day has passed.";
    const hidePreorders = el("input");
    hidePreorders.type = "checkbox";
    hidePreorders.name = "hidePreorders";
    hidePreorders.checked = state.filters.preorders;
    hidePreorders.addEventListener("change", () => {
      state.filters.preorders = hidePreorders.checked;
      saveFilters();
      draw();
    });
    preordersWrap.append(hidePreorders, " Hide preorders");
    controls.append(preordersWrap);

    const genres = genreControl();
    controls.append(genres.group);

    const count = el("span", "bct-nr-count");
    count.setAttribute("aria-live", "polite");
    controls.append(count);

    const message = el("p", "bct-nr-message");
    message.hidden = true;
    const empty = el("p", "bct-nr-empty", "Nothing matches.");
    empty.hidden = true;
    const grid = el("ol", "bct-nr-grid");
    const ui0 = {};
    // Reaching the bottom looks further back; the button does the same, and alone does after
    // Dismiss all.
    const moreRow = el("div", "bct-nr-morerow");
    const more = el("span", "bct-nr-more");
    more.setAttribute("aria-live", "polite");
    const moreButton = el("button", "bct-nr-button", "Look further back");
    moreButton.type = "button";
    moreButton.addEventListener("click", () => lookFurtherBack(true));
    moreRow.append(more, moreButton);
    ui0.moreRow = moreRow;
    new IntersectionObserver((seen) => {
      if (seen.some((x) => x.isIntersecting)) lookFurtherBack();
    }, { rootMargin: "400px 0px" }).observe(moreRow);
    box.append(bar, controls, message, empty, grid, moreRow);
    grids.append(box);
    ui = { tabs, tab, tabCount, tabNew, status, refresh: refreshButton, dismissAll: dismissAllButton, count, message, empty, grid, artist, more, moreButton, favsLabel: favWrap, ...ui0,
      genre: genres.genre, genreMenu: genres.genreMenu, genreSearch: genres.genreSearch, genreOptions: genres.genreOptions, genreOrder: genres.genreOrder };
    showGenreOrder();
    return true;
  }

  // ---- Start ----

  let started = false;
  async function start() {
    const blob = pageData();
    const me = blob.identities?.fan; // the logged-in fan, on any bandcamp.com page
    const parts = location.pathname.split("/").filter(Boolean);
    if (!me?.id || parts[0]?.toLowerCase() !== String(me.username ?? "").toLowerCase()) return;
    const fanId = me.id;
    if (parts[1] === "feed") {
      started = true;
      await harvestFeed(fanId);
      return;
    }
    // Your profile page: bandcamp.com/<you>, or one of its tabs' addresses.
    const profile = parts.length === 1 || ["wishlist", "followers", "following", "playlists"].includes(parts[1]);
    if (!profile || !blob.fan_data?.is_own_page) return;
    state.fanId = fanId;
    const stored = await browser.storage.local.get([storeKey(), STATE_KEY, FAVORITES_KEY, "plays"]);
    state.favorites = stored[FAVORITES_KEY] ?? {};
    state.filters.favs = Boolean(stored[STATE_KEY]?.favs);
    state.filters.listened = Boolean(stored[STATE_KEY]?.listened);
    state.filters.singles = Boolean(stored[STATE_KEY]?.singles);
    state.filters.preorders = Boolean(stored[STATE_KEY]?.preorders);
    if (stored[STATE_KEY]?.genreOrder === "count") state.genreOrder = "count";
    state.plays = stored.plays ?? {};
    state.marks = await Marks.load();
    // Owned (for "owned and played counts as listened") is loaded each time the tab opens; before
    // that, only when Hide listened changes the tab's count (the cached collection can be MBs).
    if (state.filters.listened) await loadLibrary();
    await loadStore();
    state.filters.nyp = Boolean(stored[STATE_KEY]?.nyp); // older saves also had albums and tracks
    if (!buildUi()) return;
    started = true;
    state.newSince = state.store.opened ?? null;
    tabLabel();
    // With Hide singles or Hide preorders on, the tab's count goes by the details already kept.
    if (filtersNeedDetails()) wantFilterDetails().then(tabLabel, () => {});
    // Listened marks set here, in another tab or by another feature; plays from the player.
    // With Hide listened off, the boxes are repainted in place (the list stays, and the box
    // just clicked keeps its focus); with it on, the list is drawn again.
    const listenedChanged = () => {
      if (state.filters.listened) return draw();
      for (const box of ui.grid.querySelectorAll(".bct-nr-listened")) {
        const item = state.store.items[box.closest(".bct-nr-item")?.dataset.key];
        if (item) paintListened(box, item);
      }
    };
    Marks.watch((marks) => {
      state.marks = marks;
      listenedChanged();
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.plays) return;
      state.plays = changes.plays.newValue ?? {};
      listenedChanged();
    });
    // The player bar's wishlist link. The tab's count and Bandcamp's grid change only once
    // Bandcamp has accepted.
    document.addEventListener("bct-wishlist-changed", (event) => {
      const { key, on, saved, fanId } = event.detail ?? {};
      if (!key || String(fanId) !== String(state.fanId)) return;
      followWishlist(key, on);
      if (!saved) return;
      bumpWishlistTab(on ? 1 : -1);
      const item = state.store.items?.[key];
      if (item) showInWishlistGrid(item, on);
    });
    // Wishlist changes from other tabs. Only the difference is taken, as the stored list can be
    // older than the one read when the tab opened.
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.library) return;
      const { oldValue, newValue } = changes.library;
      if (!oldValue || !newValue) return;
      if (String(oldValue.fanId) !== String(state.fanId) || String(newValue.fanId) !== String(state.fanId)) return;
      const before = new Set(oldValue.wishlist ?? []);
      const after = new Set(newValue.wishlist ?? []);
      for (const key of after) if (!before.has(key)) followWishlist(key, true);
      for (const key of before) if (!after.has(key)) followWishlist(key, false);
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[FAVORITES_KEY]) return;
      state.favorites = changes[FAVORITES_KEY].newValue ?? {};
      if (state.filters.favs) draw();
      else showFavsHint();
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      // Dismissed in another tab: taken at once, also while this one is loading.
      if (changes[dismissedKey()]) {
        state.dismissed = changes[dismissedKey()].newValue ?? {};
        if (dropDismissed()) draw();
      }
      // The list from another tab or the background's cleanup, not this page's own writes; while
      // this one is loading or looking back, each page takes it up itself (readPage).
      if (state.fetching || state.lookingBack || !takeUp(changes[storeKey()]?.newValue)) return;
      tabLabel();
      if (state.open) draw();
    });
    if (location.hash === "#new-releases") openTab();
    else refresh(REFRESH_ON_PAGE_LOAD);
    // The address changing without a reload (typed, a link, Back/Forward): follow it.
    window.addEventListener("hashchange", () => {
      if (!state.settings?.enabled || !ui || ui.tab.hidden) return;
      if (location.hash === "#new-releases") openTab();
      else if (state.open) closeTab(previousTab);
    });
  }

  // Covers at the custom profile layout's cover size (the hub's slider, as in the toolkit view):
  // a CSS variable, so moving the slider redraws nothing.
  // Genre tags under each release follow its "Show genre tags under each item" (an attribute: the
  // tags are always filled in once known, and shown by the stylesheet).
  Toolkit.follow("collectionView", (settings) => {
    document.documentElement.style.setProperty("--bct-nr-size", `${settings.gridSize}px`);
    state.playWholeAlbum = Boolean(settings.playWholeAlbum);
    const showGenres = Boolean(settings.enabled && settings.showGenreTags);
    root.toggleAttribute("data-bct-nr-genres", showGenres);
    if (showGenres === state.showGenres) return;
    state.showGenres = showGenres;
    if (showGenres && ui && state.open) draw(); // the releases in view without tags are read
  });

  Toolkit.follow("newReleasesTab", (settings) => {
    state.settings = settings;
    if (!settings.enabled) {
      if (ui) {
        closeTab(null);
        ui.tab.hidden = true;
      }
      return;
    }
    if (ui) {
      ui.tab.hidden = false;
      draw();
      return;
    }
    if (started) return;
    const go = () => start();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  });
})();
