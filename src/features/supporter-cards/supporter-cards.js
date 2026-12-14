// Supporter cards (docs/plan-supporter-cards.md): resting the pointer on a fan (or focusing the
// link) shows their numbers: collection size, items in common with you, artists they follow,
// followers, and whether you follow them. Loaded by the background (fans.js) after a moment on
// the link, kept until cleared in the hub.
// - Album and track pages (supporterCards setting): a fan's icon in "supported by"; the numbers
//   are added to Bandcamp's own hover box, and clicking an icon opens the profile in a new tab.
// - Your music feed (part of the custom feed layout, feedFilters setting): any link to a fan's
//   profile in the stories, their name or picture; in Bandcamp's hover box where it shows one
//   ("supported by"), otherwise in a small card of the extension's own under the link.
// - Profile pages (part of the custom profile layout, collectionView setting): the fans'
//   pictures in the "followers" and "following" tabs, in the extension's own card. The artists'
//   and labels' pictures in "following" › "artists & labels" get an artist card: artist or label
//   and their main genre, releases, and how many of them are in your collection and, on another
//   fan's profile, in theirs (from the collections cached here). On your own profile too since
//   2026-12-10 (before, only another fan's). Read by the background
//   (artists.js), kept until cleared in the hub.
(() => {
  if (window !== window.top) return;
  // On bandcamp.com (the feed or a profile): the extension's own card where Bandcamp has no box.
  const FEED = location.hostname === "bandcamp.com";
  const MODE = !FEED ? "album" : /^\/[^/]+\/feed\/?$/.test(location.pathname) ? "feed" : /^\/[^/]+(\/[^/]+)?\/?$/.test(location.pathname) ? "profile" : null;
  if (!MODE) return;
  const SETTING = { album: "supporterCards", feed: "feedFilters", profile: "collectionView" }[MODE];
  // Where fans' links are looked for (on a profile, the pictures in the followers / following grids).
  const AREA = { album: ".collected-by", feed: "#story-list", profile: ".follow-grid .fan-image" }[MODE];
  const WAIT = 120; // ms on a link before its profile is asked for (passing over loads nothing)
  const PROFILE = /^https:\/\/bandcamp\.com\/([\w.-]+)\/?$/;
  let enabled = false;
  let timer = null;
  const fans = new Map(); // username -> numbers, for this page
  const artists = new Map(); // band ID -> artist, for this page

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  const profileOf = (link) => {
    try {
      const url = new URL(link.href);
      return `${url.origin}${url.pathname}`.match(PROFILE)?.[1] ?? null;
    } catch {
      return null;
    }
  };

  function pageData() {
    try {
      return JSON.parse(document.getElementById("pagedata")?.dataset.blob || "{}");
    } catch {
      return {};
    }
  }
  // Artist cards: on any fan's profile, yours too (2026-12-10). Whose profile it is is asked when
  // needed: the script runs before the page (and its data) has loaded.
  let ownPage = null;
  const isOwnPage = () => (ownPage ??= pageData().fan_data?.is_own_page ?? null) === true;
  const artistCards = () => MODE === "profile";

  // An artist's or label's picture in "artists & labels": Bandcamp's item
  // (id="follow-grid-item-band_<id>") or the following tab search's (data-bct-band).
  function artistLink(target) {
    const link = target?.closest?.("#following-bands-container .fan-image a[href]");
    if (!link || !artistCards()) return null;
    const item = link.closest("[data-bct-band], [id^='follow-grid-item-band_']");
    const bandId = item?.dataset.bctBand ?? item?.id.match(/_(\d+)$/)?.[1];
    return bandId ? { link, bandId, url: link.href } : null;
  }

  const fanLink = (target) => {
    const artist = artistLink(target);
    if (artist) return artist;
    const link = target?.closest?.(FEED ? `${AREA} a[href]` : ".collected-by a.pic[href]");
    if (link?.closest(".bct-sc")) return null;
    const username = link ? profileOf(link) : null;
    return username ? { link, username } : null;
  };

  const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  function lines(fan) {
    if (fan.error) return ["Couldn't load: " + fan.error];
    // One number per line: Bandcamp's box is narrow (about 140 px).
    const out = [];
    if (fan.items != null) out.push(`${count(fan.items, "item")} in collection`);
    if (fan.inCommon != null) out.push(`${count(fan.inCommon, "item")} in common`);
    if (fan.playlists != null) out.push(count(fan.playlists, "public playlist"));
    if (fan.artists != null) out.push(`${count(fan.artists, "artist")} followed`); // Bandcamp counts labels too
    if (fan.fans != null) out.push(`${count(fan.fans, "user")} followed`);
    if (fan.followers != null) out.push(count(fan.followers, "follower"));
    if (fan.own) out.push("That's you!");
    else if (fan.following === true) out.push("✓ Following");
    return out.length ? out : ["–"];
  }

  // ---- Artist cards ----
  // Your collection and the profile's fan's, as cached by the collection view: read once, when
  // the first card opens.
  let known = null;
  function knowledge() {
    known ??= (async () => {
      const data = pageData();
      const me = data.identities?.fan?.id;
      const them = isOwnPage() ? null : data.fan_data?.fan_id; // yours: no "their collection"
      const keys = [me && `collection:${me}`, them && `othercollection:${them}`].filter(Boolean);
      const stored = keys.length ? await browser.storage.local.get(keys) : {};
      // Their cached collection is other data: reading it is a use (background/cache-expiry.js).
      if (stored[`othercollection:${them}`]) browser.runtime.sendMessage({ type: "cache:used", keys: [`othercollection:${them}`] }).catch(() => {});
      return {
        mine: stored[`collection:${me}`]?.items ?? null,
        theirs: stored[`othercollection:${them}`]?.items ?? null,
      };
    })();
    return known;
  }
  // Items of a collection by the artist: their releases (for a label, its artists' too), or with their band ID.
  function byArtist(items, artist, bandId) {
    if (!items) return null;
    const releases = new Set(artist.keys ?? []);
    return items.filter((i) => releases.has(i.k) || i.bid === String(bandId)).length;
  }

  async function artistLines(artist, bandId) {
    if (artist.error) return ["Couldn't load: " + artist.error];
    const { mine, theirs } = await knowledge();
    const out = [];
    const kind = [artist.label === true ? "Label" : artist.label === false ? "Artist" : null, artist.genre].filter(Boolean).join(" · ");
    if (kind) out.push(kind);
    if (artist.count != null) out.push(count(artist.count, "release"));
    const yours = byArtist(mine, artist, bandId);
    if (yours != null) out.push(`${yours.toLocaleString()} in your collection`);
    const theirsCount = byArtist(theirs, artist, bandId);
    if (theirsCount != null) out.push(`${theirsCount.toLocaleString()} in their collection`);
    return out.length ? out : ["–"];
  }

  // info: null while loading, else { name, lines }.
  function fill(card, info) {
    if (!info) {
      card.replaceChildren(el("div", "bct-sc-line", "…"));
      return;
    }
    // The name only in the floating card: Bandcamp's box shows it already.
    const name = card.classList.contains("bct-sc-float") && info.name ? [el("div", "bct-sc-line bct-sc-name", info.name)] : [];
    card.replaceChildren(...name, ...info.lines.map((line) => el("div", line.startsWith("✓") ? "bct-sc-line bct-sc-follow" : "bct-sc-line", line)));
  }
  const fanInfo = (fan) => ({ name: fan.error ? null : fan.name, lines: lines(fan) });

  // ---- The card: in Bandcamp's hover box when the link has one, else floating under the link ----
  let floating = null; // { card, link, since, timer }
  const ZOOM_WAIT = 1500; // ms the card waits for Bandcamp's zoomed picture before showing anyway
  function hideFloating() {
    if (!floating) return;
    clearInterval(floating.timer);
    floating.card.remove();
    floating = null;
  }
  // Bandcamp's zoomed picture for the link, if it's on screen: on the feed's story picture its
  // script shows the box (<div class="round3"> with the picture and <div class="name">) a moment
  // after the pointer arrives.
  function zoomBox(link) {
    const name = link.querySelector(".tooltip .name")?.textContent.trim();
    if (!name) return null;
    // The box is a .round3 (picture and name), wherever Bandcamp's script puts it.
    for (const box of document.querySelectorAll(".round3")) {
      if (box.closest(".collected-by") || box.querySelector(".name")?.textContent.trim() !== name) continue;
      const r = box.getBoundingClientRect();
      if (r.width && r.height && box.checkVisibility()) return r;
    }
    return null;
  }
  // Directly under Bandcamp's zoomed picture when it shows, else under the link (above it near
  // the bottom of the window). A link with a zoomed picture (the story picture) keeps the card
  // hidden until the picture appears, or ZOOM_WAIT has passed.
  function place(card, link, since) {
    const zoom = zoomBox(link);
    const waiting = !zoom && link.querySelector(".tooltip .name") && Date.now() - since < ZOOM_WAIT;
    card.style.visibility = waiting ? "hidden" : "";
    card.style.minWidth = zoom ? `${Math.round(zoom.width)}px` : "";
    card.classList.toggle("bct-sc-zoom", Boolean(zoom)); // the box above shows the name already
    const r = zoom ?? link.getBoundingClientRect();
    const gap = zoom ? 0 : 6;
    const width = card.offsetWidth;
    card.style.left = `${Math.max(8, Math.min(r.left, innerWidth - width - 8))}px`;
    const below = r.bottom + gap;
    card.style.top = `${below + card.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - card.offsetHeight - gap) : below}px`;
  }
  function show(link, fan) {
    // Bandcamp's box, in "supported by" only: the feed's story picture has one too, but it
    // never shows (Bandcamp's script hides it, setting style="display: none" only once the
    // pointer has left the first time), so the floating card is used there.
    const tooltip = link.closest(".collected-by") ? link.querySelector(".tooltip") : null;
    const box = tooltip?.querySelector(".round3") ?? tooltip;
    if (box) {
      let card = box.querySelector(".bct-sc");
      if (!card) {
        card = el("div", "bct-sc");
        box.append(card);
      }
      fill(card, fan);
      return;
    }
    if (!FEED) return;
    if (floating?.link !== link) {
      hideFloating();
      const card = el("div", "bct-sc bct-sc-float");
      card.setAttribute("role", "tooltip");
      document.body.append(card);
      // Bandcamp's box may show (or move) after the card: placed again while it's shown.
      const since = Date.now();
      floating = { card, link, since, timer: setInterval(() => place(card, link, since), 50) };
    }
    fill(floating.card, fan);
    place(floating.card, link, floating.since);
  }

  async function loadArtist({ link, bandId, url }) {
    let artist = artists.get(bandId);
    if (!artist) {
      show(link, null);
      try {
        artist = await browser.runtime.sendMessage({ type: "artist:get", bandId, url });
      } catch (err) {
        artist = { error: err.message };
      }
      artist ??= { error: "no answer" };
      if (!artist.error) artists.set(bandId, artist);
    }
    const info = { name: artist.error ? null : artist.name, lines: await artistLines(artist, bandId) };
    if (!enabled || !hovered?.contains(link)) return;
    show(link, info);
  }

  async function load(found) {
    if (found.bandId) return loadArtist(found);
    const { link, username } = found;
    let fan = fans.get(username);
    if (!fan) {
      show(link, null);
      try {
        fan = await browser.runtime.sendMessage({ type: "fan:get", username });
      } catch (err) {
        fan = { error: err.message };
      }
      fan ??= { error: "no answer" };
      if (!fan.error) fans.set(username, fan);
    }
    if (!enabled || !hovered?.contains(link)) return;
    // On the feed a link to bandcamp.com/<something> may not be a fan (a page of Bandcamp's own).
    if (FEED && fan.error === "not a fan's page") return hideFloating();
    show(link, fanInfo(fan));
  }

  // The background script sleeps when idle and takes a moment to wake: wake it as the pointer
  // comes into the area with fans' links, before any is rested on.
  let woken = 0;
  function wake(target) {
    if (Date.now() - woken < 20000 || !target?.closest?.(AREA)) return;
    woken = Date.now();
    browser.runtime.sendMessage({ type: "fan:wake" }).catch(() => {});
  }

  let hovered = null; // the fan's link under the pointer or focused
  function onEnter(event) {
    if (!enabled) return;
    wake(event.target);
    const found = fanLink(event.target);
    if (!found || found.link === hovered) return;
    hovered = found.link;
    clearTimeout(timer);
    timer = setTimeout(() => load(found), WAIT);
  }
  function onLeave(event) {
    const found = fanLink(event.target);
    if (!found || found.link.contains(event.relatedTarget)) return;
    clearTimeout(timer);
    if (hovered === found.link) hovered = null;
    if (floating?.link === found.link) hideFloating();
  }

  // Album pages: clicking a fan's icon opens their profile in this tab (set as the click
  // happens, so icons shown later by "more" are covered too). Ctrl/middle click still opens a tab.
  if (!FEED) {
    document.addEventListener("click", (event) => {
      if (!enabled) return;
      const found = fanLink(event.target);
      if (found) found.link.removeAttribute("target");
    }, true);
  }

  document.addEventListener("mouseover", onEnter);
  document.addEventListener("mouseout", onLeave);
  document.addEventListener("focusin", onEnter);
  document.addEventListener("focusout", onLeave);
  addEventListener("scroll", hideFloating, { passive: true, capture: true });

  Toolkit.follow(SETTING, (settings) => {
    enabled = Boolean(settings.enabled);
    document.documentElement.toggleAttribute("data-bct-sc", enabled);
    if (!enabled) {
      clearTimeout(timer);
      hovered = null;
      hideFloating();
      for (const card of document.querySelectorAll(".bct-sc")) card.remove();
    }
  });
})();
