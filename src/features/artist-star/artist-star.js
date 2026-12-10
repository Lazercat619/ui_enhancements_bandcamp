// Two buttons on the artist's (or label's) picture in the sidebar of artists' pages, on album and
// track pages and on the discography page. Each list keeps when you marked the artist (at, ms) and
// their address, for a page listing them later (2026-12-10):
// - A favorite star, bottom-right, with the custom album page layout (supporterCards, album and track pages)
//   or the discography table (discographyTable, the discography page). A click marks or unmarks
//   the artist as a favorite: the same favorites as the stars in the "following" tab of your
//   profile (favorite-artists.js), storage.local "favoriteArtists" = { "<band id>": { name, url, label, at } },
//   which the new releases tab can filter by.
// - A dislike button, bottom-left (asked for 2026-12-09), with its own tooltip (docs/plan-discover.md), where the star is and whenever the Discover or
//   feed filters are on (they hide disliked artists' and labels' releases): shared/disliked.js.
// - A "browsed" checkbox, top-left (asked for 2026-12-10), where the star is: ticked for artists
//   and labels whose pages you've already looked through. storage.local "browsedArtists" =
//   { "<band id>": { name, url, label, at } }. A button with role="checkbox", drawn by the stylesheet: a real
//   checkbox inside the picture's link can't stop the link without undoing its own tick.
// Bandcamp's sidebar (checked 2026-12-08): div.bio-pic > a.popupImage > img.band-photo (opens the
// picture larger); the artist's id, name, address and is_label in the data-band script's JSON
// (is_label checked 2026-12-09).
// Loaded by several features (background/content-scripts.js), so it may be added to a tab twice:
// the second copy stops. It reads the settings without Toolkit.follow, which would tell the
// background those features' own scripts are already in the tab.
(() => {
  if (window !== window.top || globalThis.__bctArtistButtons) return;
  globalThis.__bctArtistButtons = true;
  const KEY = "favoriteArtists";
  const BROWSED_KEY = "browsedArtists";
  const root = document.documentElement;
  const IDS = ["supporterCards", "discographyTable", "discoverFilters", "feedFilters"];
  let on = {};
  let favorites = {};
  let disliked = {};
  let browsed = {};
  let box = null; // holds the buttons
  let star = null;
  let dislike = null;
  let check = null; // the browsed checkbox, in the top-left corner (not in the box)
  let started = false;

  function band() {
    try {
      const data = JSON.parse(document.querySelector("[data-band]")?.dataset.band || "{}");
      return data.id ? { id: String(data.id), name: data.name ?? "", url: data.url ?? "", label: Boolean(data.is_label) } : null;
    } catch {
      return null;
    }
  }

  // Not data-tralbum: the discography page has one too (checked 2026-12-08). The album page's
  // player box, as album-page.js looks for.
  const albumPage = () => Boolean(document.querySelector("#trackInfoInner .inline_player"));
  const discographyPage = () => !albumPage() && Boolean(document.querySelector("#music-grid, .music-grid"));
  // Each shown where its features are on.
  const wantStar = () => (albumPage() ? on.supporterCards : discographyPage() ? on.discographyTable : false);
  const wantDislike = () => (albumPage() || discographyPage()) && (wantStar() || on.discoverFilters || on.feedFilters);

  // The icons are drawn by the stylesheet (masks, by aria-pressed), not text glyphs: a font's ★
  // sits off centre in a round button.
  function paint() {
    const b = band();
    const who = b?.name || (b?.label ? "this label" : "this artist");
    const kind = b?.label ? "label" : "artist";
    if (star) {
      const marked = Boolean(b && favorites[b.id]);
      star.setAttribute("aria-pressed", String(marked));
      star.setAttribute("aria-label", `Favorite artist: ${who}`);
      star.title = marked ? "Unmark as a favorite artist" : "Mark as a favorite artist";
    }
    if (check) {
      const seen = b && browsed[b.id];
      check.setAttribute("aria-checked", String(Boolean(seen)));
      check.setAttribute("aria-label", `Browsed: ${who}`);
      check.title = seen
        ? `Unmark as already browsed.`
        : `Mark as already browsed.`;
    }
    if (dislike) {
      const marked = Boolean(b && disliked[b.id]);
      dislike.setAttribute("aria-pressed", String(marked));
      dislike.setAttribute("aria-label", `Dislike ${kind}: ${who}`);
      // Its own tooltip (showTip), shown at once on hover or focus; not a title, which would show
      // a second one.
      dislike.dataset.tip = marked
        ? `Unmark as disliked.`
        : `Mark as disliked.`;
    }
  }

  // What each list keeps of an artist, as Disliked does (shared/disliked.js).
  const entry = (b) => ({ name: b.name, url: b.url, label: b.label, at: Date.now() });

  async function toggleStar() {
    const b = band();
    if (!b) return;
    const { [KEY]: stored = {} } = await browser.storage.local.get(KEY);
    if (stored[b.id]) delete stored[b.id];
    else stored[b.id] = entry(b);
    favorites = stored;
    paint();
    await browser.storage.local.set({ [KEY]: stored });
  }

  async function toggleBrowsed() {
    const b = band();
    if (!b) return;
    const { [BROWSED_KEY]: stored = {} } = await browser.storage.local.get(BROWSED_KEY);
    if (stored[b.id]) delete stored[b.id];
    else stored[b.id] = entry(b);
    browsed = stored;
    paint();
    await browser.storage.local.set({ [BROWSED_KEY]: stored });
  }

  async function toggleDislike() {
    const b = band();
    if (!b) return;
    disliked = await Disliked.toggle(b);
    paint();
  }

  function button(className, onClick) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = className;
    // Inside the picture's link, so it sits on the picture; the click doesn't open the picture.
    node.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    return node;
  }

  // The dislike button's tooltip: its own element on <body>, fixed, under the button and from its
  // left edge (kept in the window), because the sidebar's picture cuts off anything drawn past
  // its edges (checked 2026-12-09).
  let tip = null;
  function showTip(target) {
    if (!target.dataset.tip) return;
    tip ??= Object.assign(document.createElement("div"), { className: "bct-artist-tip", role: "tooltip" });
    if (!tip.isConnected) document.body.append(tip);
    tip.textContent = target.dataset.tip;
    const r = target.getBoundingClientRect();
    tip.hidden = false;
    const width = tip.offsetWidth;
    tip.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - width - 4))}px`;
    tip.style.top = `${r.bottom + 6}px`;
  }
  const hideTip = () => { if (tip) tip.hidden = true; };
  function withTip(node) {
    node.addEventListener("mouseenter", () => showTip(node));
    node.addEventListener("focus", () => showTip(node));
    node.addEventListener("mouseleave", hideTip);
    node.addEventListener("blur", hideTip);
    // A click changes the text: shown again with the new one.
    node.addEventListener("click", () => setTimeout(() => node.matches(":hover, :focus-visible") && showTip(node), 50));
    return node;
  }
  window.addEventListener("scroll", hideTip, { passive: true });

  function show() {
    const withStar = Boolean(wantStar());
    const withDislike = Boolean(wantDislike()) && Boolean(globalThis.Disliked);
    root.toggleAttribute("data-bct-artist-star", withStar || withDislike);
    const link = document.querySelector(".bio-pic a.popupImage");
    if ((!withStar && !withDislike) || !link?.querySelector("img.band-photo") || !band()) {
      hideTip();
      box?.remove();
      check?.remove();
      box = star = dislike = check = null;
      return;
    }
    if (!box || !box.isConnected) {
      box = document.createElement("span");
      box.className = "bct-artist-buttons";
      link.append(box);
      star = dislike = null;
    }
    if (withDislike && !dislike) dislike = withTip(button("bct-artist-dislike", toggleDislike));
    if (!withDislike && dislike) { dislike.remove(); dislike = null; hideTip(); }
    if (withStar && !star) star = button("bct-artist-star", toggleStar);
    if (!withStar && star) { star.remove(); star = null; }
    box.replaceChildren(...[dislike, star].filter(Boolean));
    if (withStar && (!check || !check.isConnected)) {
      check = button("bct-artist-browsed", toggleBrowsed);
      check.setAttribute("role", "checkbox");
      link.append(check);
    }
    if (!withStar && check) { check.remove(); check = null; }
    paint();
  }

  async function start() {
    if (!started) {
      started = true;
      ({ [KEY]: favorites = {}, [BROWSED_KEY]: browsed = {} } = await browser.storage.local.get([KEY, BROWSED_KEY]));
      if (globalThis.Disliked) {
        disliked = await Disliked.load();
        Disliked.watch((list) => {
          disliked = list;
          paint();
        });
      }
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || (!changes[KEY] && !changes[BROWSED_KEY])) return;
        if (changes[KEY]) favorites = changes[KEY].newValue ?? {};
        if (changes[BROWSED_KEY]) browsed = changes[BROWSED_KEY].newValue ?? {};
        paint();
      });
    }
    show();
  }

  function settle(all) {
    on = Object.fromEntries(IDS.map((id) => [id, Boolean(all[id]?.enabled)]));
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  }
  Toolkit.load().then(settle);
  Toolkit.watch(settle);
})();
