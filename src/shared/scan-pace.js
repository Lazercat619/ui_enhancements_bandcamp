// How a scan slows down when Bandcamp asks it to. Shared by the collection view's items scan
// and the discography table's release scan, which both read one release after another and both
// got HTTP 429s when they went too fast (the discography scan had no backoff of its own until
// 2026-12-14: it kept its pace and every release left over failed in turn).
// Defines globalThis.ScanPace.
//
//   const pace = ScanPace.create();
//   … on a release read fine:            pace.ok();
//   … on an error:                       if (pace.isThrottled(err) && ++job.tries < pace.tries) {
//                                          queue.push(job);
//                                          const ms = pace.pause(); // 0: another reader set it
//                                          if (ms) show(`waiting ${Math.round(ms / 1000)} s…`);
//                                        }
//   … before taking the next release:    if (pace.left() > 0) await pace.settle(stopped, onWait);
(() => {
  if (globalThis.ScanPace) return;
  // 10 s the first time Bandcamp asks, twice as long each time after (at most 2 min); a release
  // read fine brings it back to 10 s. A throttled release goes back in the queue and is read
  // again, `tries` times in all before it counts as failed.
  const DEFAULTS = { first: 10000, max: 120000, tries: 3 };
  const STEP = 500; // a pause is waited out in steps, so Stop doesn't wait out all of it
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // "Too many requests" (429) and "unavailable" (503) both mean: wait and try again.
  const isThrottled = (err) => /HTTP (429|503)\b/.test(err?.message ?? "");

  function create(options = {}) {
    const { first, max, tries } = { ...DEFAULTS, ...options };
    let wait = first;
    let until = 0;

    /** How long is left of the pause in ms, 0 when there is none. */
    const left = () => Math.max(0, until - Date.now());

    /** A release read fine: the next pause starts from the first wait again. */
    const ok = () => { wait = first; };

    /**
     * Bandcamp asked to slow down. The first caller to see it sets the pause and gets its
     * length in ms; while that pause runs, the others get 0 and need only wait it out (`left`),
     * so several readers don't each add a wait of their own. Each pause after is twice as long,
     * at most `max`.
     */
    const pause = () => {
      if (until > Date.now()) return 0;
      const ms = wait;
      until = Date.now() + ms;
      wait = Math.min(wait * 2, max);
      return ms;
    };

    /**
     * Waits out the pause in short steps, calling `onWait(seconds left)` before each one.
     * `stopped()` ends the wait early. True if the pause ran out, false if it was stopped.
     */
    const settle = async (stopped, onWait) => {
      while (left() > 0) {
        if (stopped?.()) return false;
        onWait?.(Math.round(left() / 1000));
        await sleep(Math.min(left(), STEP));
      }
      return !stopped?.();
    };

    return { tries, isThrottled, ok, pause, left, settle };
  }

  globalThis.ScanPace = { create, isThrottled, DEFAULTS };
})();
