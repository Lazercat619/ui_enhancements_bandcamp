// Dark mode (on bandcamp.com): the music feed, fan profile and collection pages, Discover and
// the home page, each a setting. The whole page is turned dark by one see-through layer over
// the window and pictures are turned back (dark-mode.css), which works on any of Bandcamp's
// layouts with no rules of its own per page.
(() => {
  if (window !== window.top) return;
  const path = location.pathname;
  const page = path === "/" ? "home"
    : /^\/discover(\/|$)/.test(path) ? "discover"
    : /^\/[^/]+\/feed\/?$/.test(path) ? "feed"
    // A fan's page, checked once the page is in; also its tabs' own addresses (Bandcamp moves
    // to them as you click the tabs, so a reload or a link can open one directly).
    : /^\/[^/]+(\/(wishlist|followers|following|playlists|hidden)(\/[^/]+)?)?\/?$/.test(path) ? "profile"
    : null;
  if (!page) return;

  const root = document.documentElement;
  let settings = null;
  let notFan = false;

  // Bandcamp's top bar and footer are components with their own (shadow) DOM, which the page's
  // stylesheets don't reach: their pictures (your avatar) get the turn-back rule put inside.
  const SHADOW_HOSTS = "menu-bar, page-footer";
  const TURN_BACK = "img, picture, video, canvas { filter: contrast(1.14) invert(1) hue-rotate(180deg); }";
  function fixShadows() {
    const on = root.hasAttribute("data-bct-dark");
    for (const host of document.querySelectorAll(SHADOW_HOSTS)) {
      const shadow = host.openOrClosedShadowRoot ?? host.shadowRoot;
      if (!shadow) continue;
      let style = shadow.querySelector("style[data-bct-dark]");
      if (on && !style) {
        style = document.createElement("style");
        style.dataset.bctDark = "";
        style.textContent = TURN_BACK;
        shadow.append(style);
      } else if (!on && style) style.remove();
    }
  }
  // The layer, outside <body> so nothing in the page can cover or restyle it.
  let layer = null;
  const apply = () => {
    const on = Boolean(settings?.enabled && settings[page] && !notFan);
    root.toggleAttribute("data-bct-dark", on);
    if (on && !layer?.isConnected) {
      layer = document.createElement("div");
      layer.id = "bct-dark-layer";
      root.append(layer);
    }
    fixShadows();
  };
  // The components fill their shadow DOM once Bandcamp's script has run.
  document.addEventListener("DOMContentLoaded", fixShadows);
  window.addEventListener("load", () => { fixShadows(); setTimeout(fixShadows, 1000); setTimeout(fixShadows, 4000); });

  Toolkit.follow("darkMode", (s) => { settings = s; apply(); });
  if (page === "profile") {
    // Other one-word addresses (help, settings, artists…) aren't fan pages.
    document.addEventListener("DOMContentLoaded", () => {
      notFan = !document.querySelector("#fan-container, .fan-container, #fan-banner, .fan-bio");
      apply();
    });
  }
})();
