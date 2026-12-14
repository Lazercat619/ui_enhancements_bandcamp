// Supporter cards (docs/plan-supporter-cards.md): a fan's numbers from their profile page
// (bandcamp.com/<username>), read with your Bandcamp login, one profile at a time, kept per fan
// until cleared in the hub (Cached data → Other data) or unused for the hub's setting
// (cache-expiry.js; each fan:get is a use). Album pages are on the artist's address and can't read bandcamp.com themselves.
// Message "fan:get" { username } -> { name, items, wishlist, playlists, inCommon, following, followers,
// artists, fans, genre } (null where the page doesn't say), or { error }.
(() => {
  const key = (username) => `fan:${username.toLowerCase()}`;
  let queue = Promise.resolve();

  function unescape(text) {
    return text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }

  // What the profile page says (checked 2026-12-08 logged in, on a fan's page).
  function parseProfile(html) {
    const blob = html.match(/id="pagedata"[^>]*data-blob="([^"]*)"/);
    if (!blob) throw new Error("not a fan's page");
    const data = JSON.parse(unescape(blob[1]));
    const fan = data.fan_data ?? {};
    const you = data.current_fan ?? {};
    const common = html.match(/([\d,]+)\s+items?\s+in\s+common/i);
    // Public playlists: the Playlists tab's count (checked 2026-12-13, logged out, on a fan with one).
    const playlists = html.match(/<collection-playlists-tab[^>]*\snum-playlists="(\d+)"/);
    const number = (value) => (typeof value === "number" ? value : null);
    return {
      name: fan.name ?? fan.username ?? null,
      items: number(data.collection_data?.item_count) ?? number(you.collection_count),
      wishlist: number(data.wishlist_data?.item_count),
      playlists: playlists ? Number(playlists[1]) : null,
      inCommon: common ? Number(common[1].replace(/,/g, "")) : null,
      following: typeof you.is_following === "boolean" ? you.is_following : null, // you follow them
      followers: number(fan.followers_count),
      artists: number(fan.following_bands_count),
      fans: number(fan.following_fans_count),
      genre: fan.fav_genre ?? null,
      own: Boolean(fan.is_own_page),
    };
  }

  async function fetchProfile(username) {
    const response = await fetch(`https://bandcamp.com/${encodeURIComponent(username)}`, { credentials: "include" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parseProfile(await response.text());
  }

  async function getFan({ username }) {
    if (!/^[\w.-]+$/.test(username ?? "")) return { error: "not a fan's address" };
    const id = key(username);
    const { [id]: stored } = await browser.storage.local.get(id);
    CacheExpiry.noteUsed([id]);
    if (stored) return stored.fan;
    // One profile at a time.
    const run = queue.then(async () => {
      const fan = await fetchProfile(username);
      await browser.storage.local.set({ [id]: { at: Date.now(), fan } });
      return fan;
    });
    queue = run.catch(() => {});
    try {
      return await run;
    } catch (err) {
      return { error: err.message };
    }
  }

  Platform.onMessage((message) => {
    if (message?.type === "fan:get") return getFan(message);
    if (message?.type === "fan:wake") return Promise.resolve({ ok: true });
  });

  globalThis.Fans = { parseProfile }; // for tests
})();
