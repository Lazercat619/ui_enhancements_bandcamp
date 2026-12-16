// "Open Bandcamp links in the same tab" (the hub's player card, player.sameTabLinks; asked
// 2026-12-15): a plain click on a link to a Bandcamp page navigates this tab, even where the
// browser or Bandcamp would open a new one:
// - links Bandcamp marks to open elsewhere (target="_blank" or a named window);
// - in Firefox, links clicked in a pinned tab that go to another host. Firefox opens those in a
//   new tab (its "app tab" rule), and Bandcamp is split across hosts: your profile, feed and
//   Discover are on bandcamp.com, albums and discographies on <artist>.bandcamp.com. The rule
//   applies to link clicks only, so navigating the tab (location.assign) keeps them here. Pinned
//   or not doesn't need to be known: a plain link to another host opens here in an unpinned tab
//   anyway, so it's handled the same way.
// Left alone: Ctrl, Shift, Alt, Meta and middle clicks (a new tab or window asked for); downloads;
// clicks a page's own script already handled (defaultPrevented); plain links to the same host
// (the browser keeps those in the tab already); anything that isn't a Bandcamp address.
// The script is loaded only while the option is on, with the player on
// (background/content-scripts.js); it follows the setting here, so turning it off brings back
// Bandcamp's own behaviour at once, and turning it on works from the page's next load. Read with
// Toolkit.load and watch, not follow: follow would mark the player as loaded on this page, and
// the background would then not add the player bar to it.
(() => {
  if (globalThis.SameTabLinks) return;
  globalThis.SameTabLinks = true;

  let on = true;
  const apply = (all) => { on = Boolean(all.player?.enabled && all.player?.sameTabLinks); };
  Toolkit.load().then(apply, () => {});
  Toolkit.watch(apply);

  const BANDCAMP_HOST = /(^|\.)bandcamp\.com$/;
  const SAME_TAB = new Set(["", "_self", "_top", "_parent"]);

  // The link clicked, through shadow roots (the player bar, the profile's playlists tab).
  function linkOf(event) {
    for (const node of event.composedPath()) {
      if (node instanceof HTMLAnchorElement && node.hasAttribute("href")) return node;
      if (node === document) break;
    }
    return null;
  }

  // On the window, in the bubbling phase: after the page's own handlers and the extension's.
  window.addEventListener("click", (event) => {
    if (!on || event.defaultPrevented || !event.isTrusted) return;
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    if (window.top !== window) return; // a frame's links aren't the tab's
    const link = linkOf(event);
    if (!link || link.hasAttribute("download")) return;
    let url;
    try { url = new URL(link.href); } catch { return; }
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    if (!BANDCAMP_HOST.test(url.hostname)) return;
    const sameTab = SAME_TAB.has((link.getAttribute("target") ?? "").trim().toLowerCase());
    if (sameTab && url.host === location.host) return; // stays here by itself
    event.preventDefault();
    location.assign(url.href);
  });
})();
