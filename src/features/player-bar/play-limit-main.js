// Runs in the page's own world (content-scripts.js mainIdle). The player bar (player-bar.js) asks
// for Bandcamp's stream limit dialog with a "bct-play-limit-nag" event, detail = the track id as
// a string; the page's own script, TralbumLimits, shows it. The track keeps playing (asked
// 2026-12-18).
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
})();
