// Runs in the page's own world (content-scripts.js mainIdle). The player bar (player-bar.js) asks
// for Bandcamp's stream limit dialog with a "bct-play-limit-nag" event, detail = the track id as
// a string; the page's own script, TralbumLimits, shows it. The track keeps playing (asked
// 2026-12-18). On a playlist page, a "bct-playlist-limit-nag" event (detail = the page's track as
// JSON) opens the playlist app's own dialog (asked 2026-12-19).
(() => {
  if (window.__bctPlayLimitNag) return;
  window.__bctPlayLimitNag = true;
  document.addEventListener("bct-play-limit-nag", (event) => {
    try {
      window.TralbumLimits?.triggerNag?.(Number(event.detail));
    } catch {
      // the page's script changed; no dialog
    }
  });
  // Playlist pages (a Vue app on #PlaylistPage): the app's player context, provided under a
  // global symbol, opens its own play-limit dialog. Found by walking the component tree from the
  // mount point; detail = the page's track as JSON, with its playLimit.
  const PLAYER = Symbol.for("@bandcampdotcom.playerContext");
  function playerContext() {
    const root = document.getElementById("PlaylistPage");
    const queue = [root?._vnode?.component ?? root?.__vue_app__?._instance].filter(Boolean);
    const seen = new Set();
    const add = (vnode) => {
      if (!vnode || typeof vnode !== "object") return;
      if (vnode.component) queue.push(vnode.component);
      else if (Array.isArray(vnode.children)) vnode.children.forEach(add);
      if (vnode.suspense?.activeBranch) add(vnode.suspense.activeBranch);
    };
    while (queue.length && seen.size < 5000) {
      const instance = queue.shift();
      if (seen.has(instance)) continue;
      seen.add(instance);
      const context = instance.provides?.[PLAYER];
      if (typeof context?.openPlayLimitDialog === "function") return context;
      add(instance.subTree);
    }
    return null;
  }
  document.addEventListener("bct-playlist-limit-nag", (event) => {
    try {
      const track = JSON.parse(String(event.detail));
      if (track?.playLimit) playerContext()?.openPlayLimitDialog(track, undefined);
    } catch {
      // the page's app changed; no dialog
    }
  });
})();
