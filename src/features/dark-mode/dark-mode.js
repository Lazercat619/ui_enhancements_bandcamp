// Dark mode: every page of bandcamp.com (the feed, profiles and collections, playlists,
// Discover, the home page, gift cards, radio…) and Bandcamp Daily, one setting. Artists' own
// pages (their subdomains and custom domains) keep their own colours, the discography table's
// Table layout included. The whole page is turned
// dark by one see-through layer over the window and pictures are turned back (dark-mode.css),
// which works on any of Bandcamp's layouts with no rules of its own per page.
(() => {
  if (window !== window.top) return;
  const root = document.documentElement;
  // Not on an artists' site.
  if (location.hostname !== "bandcamp.com" && location.hostname !== "daily.bandcamp.com") return;
  let settings = null;

  // Bandcamp's top bar, footer and a profile's playlists tab are components with their own
  // (shadow) DOM, which the page's stylesheets don't reach: their pictures (your avatar, the
  // playlists' cover strips) get the turn-back rule put inside. So do the playlist cards' titles
  // (Bandcamp's CardItem .title), whose emoji would otherwise show inverted: the title is turned
  // back as a whole and given the light grey the layer makes of dark text, so only the emoji's
  // colours change.
  const SHADOW_HOSTS = "menu-bar, page-footer, collection-playlists-tab";
  const TURN_BACK = `img, picture, video, canvas, [style*="background-image"] { filter: contrast(1.14) invert(1) hue-rotate(180deg); }
    :is(picture, [style*="background-image"]) img { filter: none; }
    .card-item .title { filter: contrast(1.14) invert(1) hue-rotate(180deg); color: #d6d6d6 !important; }`;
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
    const on = Boolean(settings?.enabled) && !bandcampDark();
    root.toggleAttribute("data-bct-dark", on);
    if (on && !layer?.isConnected) {
      layer = document.createElement("div");
      layer.id = "bct-dark-layer";
      root.append(layer);
    }
    fixShadows();
    if (on && document.body) wrapEmoji(document.body);
  };

  // Some of Discover's genres (rock, metal, alternative, hip-hop/rap, experimental, punk; checked
  // 2026-12-11) switch the page to Bandcamp's own dark theme, body[data-theme="dark"], which the
  // layer turned light. Such a page is already dark: the layer stays off while it is, and Bandcamp's
  // own dark design shows. Keeping it on Bandcamp's light theme instead was tried and left out: its
  // components also take the theme from their own state (g-button.dark-mode, the top bar's
  // icons, the genre's colours), so parts stayed white on white. Bandcamp sets the theme again
  // on each change of genre: followed (themeObserver).
  // With a dark system theme, Bandcamp's newer pages (Discover's all genres, the home page, radio;
  // checked 2026-12-31) are dark too, from a prefers-color-scheme rule that leaves data-theme
  // unset: told by the page's own text being light. Other pages stay light and get the layer.
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  function bandcampDark() {
    if (!document.body) return false;
    const theme = document.body.dataset.theme;
    if (theme) return theme === "dark";
    if (!systemDark.matches) return false;
    const [r, g, b] = getComputedStyle(document.body).color.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
    return r + g + b > 382;
  }
  const themeObserver = new MutationObserver((records) => {
    if (settings && records.some((r) => r.target === document.body)) apply();
  });
  themeObserver.observe(root, { attributes: true, attributeFilter: ["data-theme"], subtree: true });
  const reapply = () => { if (settings) apply(); };
  document.addEventListener("DOMContentLoaded", reapply);
  window.addEventListener("load", reapply);
  systemDark.addEventListener("change", reapply);
  // The text's colour may fade to the new theme's: looked at again once it has.
  document.addEventListener("transitionend", (e) => { if (e.target === document.body) reapply(); });

  // Emoji are text, so the layer inverts them along with it; each run of emoji in the page is
  // wrapped in a span that's turned back (dark-mode.css), as pictures are. Only characters shown
  // as colour emoji: those that are by default, or asked to be (U+FE0F), with their modifiers,
  // joins and flags; not ©, ™, ★ and the like, which are drawn in the text's colour. Bandcamp's
  // components with their own DOM aren't reached (the playlists' titles are turned back whole,
  // above). Wrapped as the page changes too, while dark mode is on.
  const EMOJI = /(?:[\u{1F1E6}-\u{1F1FF}]{2}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)(?:\p{Emoji_Modifier}|️|⃣|[\u{E0020}-\u{E007F}]|‍(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})️?)*)+/gu;
  const SKIP = "script, style, noscript, textarea, input, select, option, [contenteditable], .bct-emoji, svg";
  const hasEmoji = (text) => {
    EMOJI.lastIndex = 0;
    return EMOJI.test(text);
  };
  function wrapText(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP) || !hasEmoji(node.nodeValue)) return;
    const text = node.nodeValue;
    const parts = document.createDocumentFragment();
    let at = 0;
    // matchAll starts where the pattern's last test stopped: from the start.
    EMOJI.lastIndex = 0;
    for (const match of text.matchAll(EMOJI)) {
      if (match.index > at) parts.append(text.slice(at, match.index));
      const span = document.createElement("span");
      span.className = "bct-emoji";
      span.textContent = match[0];
      parts.append(span);
      at = match.index + match[0].length;
    }
    if (at < text.length) parts.append(text.slice(at));
    node.replaceWith(parts);
  }
  function wrapEmoji(scope) {
    if (!root.hasAttribute("data-bct-dark") || !scope) return;
    if (scope.nodeType === Node.TEXT_NODE) {
      wrapText(scope);
      return;
    }
    if (scope.nodeType !== Node.ELEMENT_NODE || scope.closest(SKIP)) return;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (hasEmoji(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    const found = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push(node);
    for (const node of found) wrapText(node);
  }
  // Text added or changed since the last frame, wrapped together.
  let pending = new Set();
  let wrapQueued = false;
  new MutationObserver((records) => {
    if (!root.hasAttribute("data-bct-dark")) return;
    for (const record of records) {
      if (record.type === "characterData") pending.add(record.target);
      else for (const node of record.addedNodes) if (!node.classList?.contains("bct-emoji")) pending.add(node);
    }
    if (wrapQueued || !pending.size) return;
    wrapQueued = true;
    requestAnimationFrame(() => {
      wrapQueued = false;
      const batch = pending;
      pending = new Set();
      for (const node of batch) if (node.isConnected) wrapEmoji(node);
    });
  }).observe(root, { childList: true, subtree: true, characterData: true });
  document.addEventListener("DOMContentLoaded", () => wrapEmoji(document.body));
  // Pages drawn by Bandcamp's newer script (the playlist page) are sent drawn, then taken over
  // by the script, which may put back text of its own without it showing as a change: looked
  // through again once it has run.
  window.addEventListener("load", () => {
    wrapEmoji(document.body);
    setTimeout(() => wrapEmoji(document.body), 1000);
    setTimeout(() => wrapEmoji(document.body), 4000);
  });

  // The components fill their shadow DOM once Bandcamp's script has run; the playlists tab is
  // only drawn when it's opened, so new ones are looked for as the page changes (once a frame).
  document.addEventListener("DOMContentLoaded", fixShadows);
  let queued = false;
  new MutationObserver(() => {
    if (queued || !root.hasAttribute("data-bct-dark")) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fixShadows(); });
  }).observe(root, { childList: true, subtree: true });
  window.addEventListener("load", () => { fixShadows(); setTimeout(fixShadows, 1000); setTimeout(fixShadows, 4000); });

  Toolkit.follow("darkMode", (s) => { settings = s; apply(); });
})();
