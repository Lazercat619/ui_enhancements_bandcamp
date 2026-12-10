// Artist cards (supporter-cards.js, on another fan's "artists & labels" tab): an artist's or
// label's name, location, main genre (the one set on their account) and releases, read once and
// kept per artist until cleared in the hub (Your data for artists you follow, Other data for the
// rest; shared/cache-kinds.js); other data also goes once unused for the hub's setting
// (cache-expiry.js; each artist:get is a use). `host` is still written, though nothing reads it
// since 2026-12-10.
// - api/mobile/24/band_details { band_id }: name, location and the discography (checked
//   2026-12-08: release keys, for counting what's in a collection).
// - An artist account whose releases are credited to LABEL_ARTISTS other artists or more counts
//   as a label, as it works like one.
// - The artist's own page: its band data's genre_id and is_label, and Bandcamp's list of those
//   genres (signup_params.genres in the page data) to name the genre. An artist with a single
//   release has no such page: it redirects to the release's, whose band data has neither
//   (checked 2026-12-08, jerricabenton). Their community page still says whether it's a label
//   (community.band.is_label in its page data); the genre is left unknown.
// Message "artist:get" { bandId, url } -> { name, location, label, genre, count, keys } (null
// where unknown), or { error }.
(() => {
  const DETAILS_API = "https://bandcamp.com/api/mobile/24/band_details";
  const key = (bandId) => `artist:${bandId}`;
  const VERSION = 3; // 2: artist or label from the community page when the artist's page redirects; 3: label by its releases' artists
  // An artist account whose releases are credited to this many other artists or more is shown as
  // a label (small labels often run on an artist account: Hiraeth Records, checked 2026-12-08).
  const LABEL_ARTISTS = 3;
  // Bandcamp's genres by id, as on its pages (checked 2026-12-08), for a page without the list.
  const GENRES = {
    1: "acoustic", 2: "alternative", 3: "ambient", 4: "blues", 5: "classical", 6: "comedy", 7: "country",
    9: "devotional", 10: "electronic", 11: "experimental", 12: "folk", 13: "funk", 14: "hip-hop/rap", 15: "jazz",
    17: "latin", 18: "metal", 19: "pop", 20: "punk", 21: "r&b/soul", 22: "reggae", 23: "rock", 24: "soundtrack",
    25: "spoken word", 26: "world", 27: "podcasts", 28: "audiobooks",
  };
  let queue = Promise.resolve();

  const unescape = (text) => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  function attribute(html, name) {
    const match = html.match(new RegExp(`data-${name}="([^"]*)"`));
    if (!match) return null;
    try {
      return JSON.parse(unescape(match[1]));
    } catch {
      return null;
    }
  }

  // From band_details: name, location, and each release's key ("a123" / "t456").
  function fromDetails(data) {
    const keys = [...new Set((data.discography ?? [])
      .filter((r) => r.item_id && (r.item_type === "album" || r.item_type === "track"))
      .map((r) => `${r.item_type === "track" ? "t" : "a"}${r.item_id}`))];
    // The other artists its releases are credited to (case and spacing ignored).
    const own = String(data.name ?? "").trim().toLowerCase();
    const others = new Set((data.discography ?? [])
      .map((r) => String(r.artist_name ?? r.band_name ?? "").trim().toLowerCase())
      .filter((name) => name && name !== own));
    return {
      name: data.name ?? null,
      location: data.location || null,
      url: data.bandcamp_url ?? null,
      count: keys.length,
      keys,
      artists: others.size,
    };
  }

  // From the artist's page: the main genre's name and whether it's a label.
  function fromPage(html) {
    const band = attribute(html, "band") ?? {};
    const names = { ...GENRES };
    for (const g of attribute(html, "blob")?.signup_params?.genres ?? []) if (g?.id && g.name) names[g.id] = g.name;
    return {
      genre: band.genre_id != null ? names[band.genre_id] ?? null : null,
      label: typeof band.is_label === "boolean" ? band.is_label : null,
    };
  }

  // The community page's word on whether it's a label (null when it doesn't say).
  function labelFromCommunity(html) {
    const label = attribute(html, "blob")?.community?.band?.is_label;
    return typeof label === "boolean" ? label : null;
  }

  async function fetchArtist(bandId, url) {
    const response = await fetch(DETAILS_API, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ band_id: Number(bandId) }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error_message ?? "Bandcamp refused it");
    const artist = fromDetails(data);
    // The page on its bandcamp.com address (a custom domain needs a permission the extension may not have).
    let page = null;
    for (const address of [url, artist.url]) {
      try {
        if (address && /(^|\.)bandcamp\.com$/.test(new URL(address).hostname)) {
          page = address;
          break;
        }
      } catch {
        // not an address
      }
    }
    let extra = { genre: null, label: null };
    if (page) {
      const answer = await fetch(page, { credentials: "include" }).catch(() => null);
      if (answer?.ok) extra = fromPage(await answer.text());
      // Redirected to a release (a single-release artist): artist or label from the community page.
      if (extra.label == null) {
        const community = await fetch(new URL("/community", page).href, { credentials: "include" }).catch(() => null);
        if (community?.ok) extra.label = labelFromCommunity(await community.text());
      }
    }
    // An artist account releasing several artists' music: a label in all but name.
    if (extra.label !== true && artist.artists >= LABEL_ARTISTS) extra.label = true;
    const { url: _url, artists: _artists, ...rest } = artist;
    return { ...rest, ...extra };
  }

  async function getArtist({ bandId, url }) {
    if (!/^\d+$/.test(String(bandId ?? ""))) return { error: "not an artist's ID" };
    const id = key(bandId);
    const { [id]: stored } = await browser.storage.local.get(id);
    CacheExpiry.noteUsed([id]);
    if (stored?.v === VERSION) return stored.artist;
    // One artist at a time.
    const run = queue.then(async () => {
      const artist = await fetchArtist(bandId, url);
      let host = null;
      try { host = new URL(url).hostname; } catch { /* no address: goes by when it was read */ }
      await browser.storage.local.set({ [id]: { v: VERSION, at: Date.now(), host, artist } });
      return artist;
    });
    queue = run.catch(() => {});
    try {
      return await run;
    } catch (err) {
      return { error: err.message };
    }
  }

  Platform.onMessage((message) => {
    if (message?.type === "artist:get") return getArtist(message);
    return undefined;
  });

  globalThis.Artists = { fromDetails, fromPage, labelFromCommunity }; // for tests
})();
