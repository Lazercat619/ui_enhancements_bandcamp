// Names and addresses for Saved lists rows that nothing stored has both for (plays counted before
// the player kept them, details cached before they kept the address): one player_data_web request per release, only for the rows on the page being shown,
// one at a time, kept in storage.local "releaseNames": { key: { t, a, u, art } }, or
// { none: ms } when Bandcamp has no such release (not asked again before then). Defines globalThis.ReleaseNames.
//
// Paced so your other Bandcamp tabs don't get HTTP 429s: the hub's scan delay between lookups in
// every Saved lists tab together, each request under the shared scan lock as a holder that yields
// (a scan you start takes it over), a pause and then a doubled delay when Bandcamp asks to slow
// down, and nothing while the page is hidden.
(() => {
  if (globalThis.ReleaseNames) return;
  const API = "https://bandcamp.com/api/player/2/player_data_web";
  const KEY = "releaseNames";
  const NEXT = "releaseNamesNext"; // storage.session: no lookup starts before this time, in any tab
  const SLOWEST = 5000; // the delay doubles no further than this (or the setting, if longer)
  const BUSY_WAIT = 5000;
  const DAY = 24 * 60 * 60 * 1000;
  const none = (days) => ({ none: Date.now() + days * DAY });
  const GIVE_UP = 3; // throttled answers, or other failures, in a row
  // An id Bandcamp doesn't know answers HTTP 500 (one made-up id, 2026-12-27), as a real fault
  // would: asked again after a day rather than 30, and several removed releases in a row don't
  // end the visit.
  const GIVE_UP_500 = 10;

  const pace = ScanPace.create({ first: 30000 });
  const failed = new Set(); // not tried again on this visit
  let wanted = [];
  let running = false;
  let throttles = 0;
  let errors = 0;
  let faults = 0; // HTTP 500s in a row
  let slower = 1; // the scan delay's multiple, for this visit

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const stopped = () => throttles >= GIVE_UP || errors >= GIVE_UP || faults >= GIVE_UP_500;
  const visible = () => document.visibilityState === "visible";

  // One write at a time.
  let saving = Promise.resolve();
  function edit(change) {
    const run = saving.then(async () => {
      const { [KEY]: names = {} } = await browser.storage.local.get(KEY);
      if (await change(names)) await browser.storage.local.set({ [KEY]: names });
    });
    saving = run.catch(() => {});
    return run;
  }

  // Still in a list: a lookup answered after a removal isn't kept.
  async function listed(keys) {
    const { plays = {}, marks = {} } = await browser.storage.local.get(["plays", "marks"]);
    return keys.filter((key) => plays[key] || marks[key]);
  }

  const settled = (entry) => Boolean(entry && (entry.t || Date.now() < entry.none));

  async function nextWanted() {
    const { [KEY]: names = {} } = await browser.storage.local.get(KEY);
    return wanted.find((key) => !failed.has(key) && !settled(names[key]));
  }

  // Seconds or a date; 0 when there's none.
  function retryAfter(value) {
    if (!value) return 0;
    const seconds = Number(value);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
    return ms > 0 ? ms : 0;
  }

  // The first page of the release's tracks is enough to name it.
  async function lookUp(key) {
    const response = await fetch(API, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item_type: key[0] === "t" ? "track" : "album", item_id: Number(key.slice(1)) }),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 404) return none(30);
    if (response.status === 500) return { ...none(1), fault: true };
    if (!response.ok) {
      const err = new Error(`HTTP ${response.status}`);
      err.retryAfter = retryAfter(response.headers.get("Retry-After"));
      throw err;
    }
    const data = await response.json();
    const list = data?.tracklist;
    const first = list?.tracks?.[0];
    const title = list?.title || first?.title;
    if (!title) {
      // A refusal isn't "no such release": not saved, so it's asked again.
      if (data?.error) throw new Error(data.error_message || "refused");
      return none(30);
    }
    return {
      t: title,
      a: list.attribution?.name || first?.artistName || "",
      u: webUrl(key[0] === "t" ? first?.url : first?.album?.url),
      art: list.imageId ?? first?.artId ?? null,
    };
  }

  // One lookup under the lock. Returns how long to wait before looking again, 0 to go on.
  async function step() {
    const lock = await ScanLock.acquire({ what: "names", title: "Saved lists", yields: true });
    if (lock.busy) return BUSY_WAIT;
    try {
      // Another Saved lists tab may have looked something up, or been told to slow down.
      const { [NEXT]: next = 0 } = await browser.storage.session.get(NEXT);
      if (next > Date.now()) return next - Date.now();
      const key = await nextWanted();
      if (!key || !visible()) return 0;
      const { delay } = (await Toolkit.load()).scanSettings; // as the scans read it
      const gap = () => Math.min(delay * slower, Math.max(SLOWEST, delay));
      let wait;
      try {
        const { fault, ...entry } = await lookUp(key);
        throttles = errors = 0;
        faults = fault ? faults + 1 : 0;
        pace.ok();
        wait = gap();
        await edit(async (names) => {
          if (!(await listed([key])).length) return false;
          names[key] = entry;
          return true;
        });
      } catch (err) {
        if (pace.isThrottled(err)) {
          throttles += 1;
          slower *= 2;
          wait = Math.max(pace.pause(), err.retryAfter ?? 0, gap());
        } else {
          errors += 1;
          wait = gap();
          failed.add(key);
          console.warn(`Saved lists: ${key} couldn't be looked up: ${err.message}`);
        }
      }
      await browser.storage.session.set({ [NEXT]: Date.now() + wait });
      return 0;
    } finally {
      lock.release();
    }
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (!stopped() && visible() && await nextWanted()) {
        const { [NEXT]: next = 0 } = await browser.storage.session.get(NEXT);
        let wait = next - Date.now();
        if (wait <= 0) wait = await step();
        // In short steps, so a hidden page or a new set of rows is seen soon.
        for (const until = Date.now() + wait; Date.now() < until && visible();) await sleep(Math.min(500, until - Date.now()));
      }
    } finally {
      running = false;
    }
  }

  document.addEventListener("visibilitychange", () => { if (visible()) run(); });

  globalThis.ReleaseNames = {
    // The releases without a name or an address on the page of the table being shown, top to bottom.
    want(keys) {
      wanted = keys;
      run();
    },
    // After a removal: names nothing lists any more are dropped.
    forget(keys) {
      return edit(async (names) => {
        const kept = new Set(await listed(keys));
        const gone = keys.filter((key) => names[key] && !kept.has(key));
        for (const key of gone) delete names[key];
        return gone.length > 0;
      });
    },
  };
})();
