// A favorite star on the bottom-right corner of the artist's (or label's) picture in the sidebar
// of artists' pages: on album and track pages with the custom album page layout (supporterCards),
// and on the discography page with the discography table (discographyTable). A click marks or
// unmarks the artist as a favorite: the same favorites as the stars in the "following" tab of
// your profile (favorite-artists.js), storage.local "favoriteArtists" = { "<band id>": { name,
// at } }, which the new releases tab can filter by.
// Bandcamp's sidebar (checked 2026-12-08): div.bio-pic > a.popupImage > img.band-photo (opens the
// picture larger); the artist's id and name in the data-band script's JSON.
(() => {
  if (window !== window.top) return;
  const KEY = "favoriteArtists";
  const root = document.documentElement;
  const on = { supporterCards: false, discographyTable: false };
  let favorites = {};
  let star = null;
  let started = false;

  function band() {
    try {
      const data = JSON.parse(document.querySelector("[data-band]")?.dataset.band || "{}");
      return data.id ? { id: String(data.id), name: data.name ?? "" } : null;
    } catch {
      return null;
    }
  }

  // Not data-tralbum: the discography page has one too (checked 2026-12-08). The album page's
  // player box, as album-page.js looks for.
  const albumPage = () => Boolean(document.querySelector("#trackInfoInner .inline_player"));
  const discographyPage = () => !albumPage() && Boolean(document.querySelector("#music-grid, .music-grid"));
  // Shown where its feature is on.
  const wanted = () => (albumPage() ? on.supporterCards : discographyPage() ? on.discographyTable : false);

  function paint() {
    if (!star) return;
    const b = band();
    const marked = Boolean(b && favorites[b.id]);
    // The icon is drawn by the stylesheet (a mask, filled or outlined by aria-pressed), not a text
    // glyph: a font's ★ sits off centre in a round button.
    star.setAttribute("aria-pressed", String(marked));
    star.setAttribute("aria-label", `Favorite artist: ${b?.name || "this artist"}`);
    star.title = marked ? "Unmark as a favorite artist" : "Mark as a favorite artist";
  }

  async function toggle() {
    const b = band();
    if (!b) return;
    const { [KEY]: stored = {} } = await browser.storage.local.get(KEY);
    if (stored[b.id]) delete stored[b.id];
    else stored[b.id] = { name: b.name, at: Date.now() };
    favorites = stored;
    paint();
    await browser.storage.local.set({ [KEY]: stored });
  }

  function show() {
    const want = wanted();
    root.toggleAttribute("data-bct-artist-star", want);
    if (!want) {
      star?.remove();
      star = null;
      return;
    }
    const link = document.querySelector(".bio-pic a.popupImage");
    if (!link?.querySelector("img.band-photo") || !band()) return;
    if (!star || !star.isConnected) {
      star = document.createElement("button");
      star.type = "button";
      star.className = "bct-artist-star";
      // Inside the picture's link, so it sits on the picture; the click doesn't open the picture.
      star.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggle();
      });
      link.append(star);
    }
    paint();
  }

  async function start() {
    if (!started) {
      started = true;
      ({ [KEY]: favorites = {} } = await browser.storage.local.get(KEY));
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[KEY]) return;
        favorites = changes[KEY].newValue ?? {};
        paint();
      });
    }
    show();
  }

  const whenReady = () => {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  };
  for (const id of Object.keys(on)) {
    Toolkit.follow(id, (settings) => {
      on[id] = Boolean(settings?.enabled);
      whenReady();
    });
  }
})();
