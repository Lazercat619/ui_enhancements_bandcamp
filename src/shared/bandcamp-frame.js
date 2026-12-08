// Requests that Bandcamp takes only from a bandcamp.com page, sent from an artist's or label's
// site: adding to your wishlist a release from another artist's site, and editing an item of
// your collection (its favorite track). Bandcamp refuses them from the artist's site ("request
// must use the base domain"), bandcamp.com has no CORS for other pages, and it refuses the
// extension's own origin ("custom domain host does not match any existing bands"), all checked
// 2026-12-08. So the page loads a bandcamp.com embedded player (made to be put in other sites)
// in a hidden frame, and the background runs the request in that frame as the frame's own
// (background/releases.js, framePost), then the frame is removed.
// Defines globalThis.BandcampFrame.
(() => {
  if (globalThis.BandcampFrame) return;

  // key: the release whose embedded player is loaded ("a123" / "t456").
  function hiddenFrame(key) {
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
    return { frame, marker, loaded };
  }

  // Sends `fields` to bandcamp.com/<path> (as a form, or as JSON with `json`) and returns
  // Bandcamp's answer; throws if it couldn't be sent.
  async function post({ key, path, fields, json = false }) {
    const { frame, marker, loaded } = hiddenFrame(key);
    let answer;
    try {
      await loaded;
      answer = await browser.runtime.sendMessage({ type: "frame:post", frame: marker, path, fields, json });
    } finally {
      frame.remove();
    }
    if (answer?.error && typeof answer.error === "string") throw new Error(answer.error);
    return answer;
  }

  // Bandcamp's reason for a refusal ("exception: InsistError: Failed insist: must be logged-in"…).
  function reason(answer) {
    return answer?.error_message || String(answer?.exception ?? "").replace(/^.*Failed insist:\s*/, "") || "";
  }

  globalThis.BandcampFrame = { post, reason };
})();
