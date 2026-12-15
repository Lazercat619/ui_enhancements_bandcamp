// Requests that Bandcamp takes only from a bandcamp.com page, sent from an artist's or label's
// site: adding to your wishlist a release from another artist's site, and editing an item of
// your collection (its favorite track). Bandcamp refuses them from the artist's site ("request
// must use the base domain"), bandcamp.com has no CORS for other pages, and it refuses the
// extension's own origin ("custom domain host does not match any existing bands"), all checked
// 2026-12-08. So the page loads a bandcamp.com embedded player (made to be put in other sites)
// in a hidden frame, and the background runs the request in that frame as the frame's own
// (background/releases.js, framePost).
//
// Posts go **one at a time, with a pause after each**, and the frame is **kept for a short while**
// and used again (2026-12-14): hiding an album and showing it again straight after got an HTTP 429
// from Bandcamp on the second one. Each post was a page load (the embedded player) plus two
// requests (the first answer carries the crumb), so a few clicks in a row were a burst; now a
// second click reuses the loaded frame, and its crumb, as one request. Which release's player the
// frame holds doesn't matter: the request runs as the bandcamp.com page, not as the player.
// Defines globalThis.BandcampFrame.
(() => {
  if (globalThis.BandcampFrame) return;

  const PAUSE = 500; // after each post, before the next one waiting its turn
  const KEEP = 20000; // how long an idle frame is kept for the next post
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let shared = null; // the frame now loaded, if any: { frame, marker, loaded }
  let idleTimer = 0;

  function drop() {
    clearTimeout(idleTimer);
    shared?.frame.remove();
    shared = null;
  }

  // Kept a little longer after each post, then removed; also when the page goes away.
  function keepIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(drop, KEEP);
  }
  addEventListener("pagehide", drop);

  // key: the release whose embedded player is loaded ("a123" / "t456").
  function hiddenFrame(key) {
    if (shared) {
      clearTimeout(idleTimer);
      return shared;
    }
    const marker = `bct-frame-${Math.random().toString(36).slice(2)}`;
    const frame = document.createElement("iframe");
    frame.src = `https://bandcamp.com/EmbeddedPlayer/${key[0] === "a" ? "album" : "track"}=${key.slice(1)}/size=small/#${marker}`;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:absolute;width:1px;height:1px;left:-9999px;top:0;border:0;visibility:hidden";
    const loaded = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("bandcamp.com didn't load in time")), 20000);
      frame.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    document.body.append(frame);
    shared = { frame, marker, loaded };
    return shared;
  }

  async function runPost({ key, path, fields, json = false }) {
    const { marker, loaded } = hiddenFrame(key);
    let answer;
    try {
      await loaded;
      answer = await browser.runtime.sendMessage({ type: "frame:post", frame: marker, path, fields, json });
      keepIdle();
    } catch (err) {
      drop(); // a frame that didn't load, or a post that failed in it: start afresh next time
      throw err;
    }
    if (answer?.error && typeof answer.error === "string") throw new Error(answer.error);
    return answer;
  }

  // Sends `fields` to bandcamp.com/<path> (as a form, or as JSON with `json`) and returns
  // Bandcamp's answer; throws if it couldn't be sent. Posts wait for each other, so clicks in a
  // row don't send a burst (Bandcamp answers 429).
  let queue = Promise.resolve();
  function post(args) {
    const mine = queue.then(() => runPost(args), () => runPost(args));
    // The next post waits for this one and the pause after it, whether it worked or not.
    queue = mine.then(() => sleep(PAUSE), () => sleep(PAUSE));
    return mine;
  }

  // Bandcamp's reason for a refusal ("exception: InsistError: Failed insist: must be logged-in"…).
  function reason(answer) {
    return answer?.error_message || String(answer?.exception ?? "").replace(/^.*Failed insist:\s*/, "") || "";
  }

  globalThis.BandcampFrame = { post, reason };
})();
