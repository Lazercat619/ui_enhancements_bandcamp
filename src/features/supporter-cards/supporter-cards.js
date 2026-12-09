// Supporter cards (docs/plan-supporter-cards.md): resting the pointer on a fan (or focusing the
// link) shows their numbers: collection size, items in common with you, artists they follow,
// followers, and whether you follow them. Loaded by the background (fans.js) after a moment on
// the link, kept until cleared in the hub.
// - Album and track pages (supporterCards setting): a fan's icon in "supported by"; the numbers
//   are added to Bandcamp's own hover box, and clicking an icon opens the profile in a new tab.
// - Your music feed (part of the custom feed layout, feedFilters setting): any link to a fan's
//   profile in the stories, their name or picture; in Bandcamp's hover box where it shows one
//   ("supported by"), otherwise in a small card of the extension's own under the link.
(() => {
  if (window !== window.top) return;
  const FEED = location.hostname === "bandcamp.com";
  if (FEED && !/^\/[^/]+\/feed\/?$/.test(location.pathname)) return;
  const SETTING = FEED ? "feedFilters" : "supporterCards";
  const AREA = FEED ? "#story-list" : ".collected-by"; // where fans' links are looked for
  const WAIT = 120; // ms on a link before its profile is asked for (passing over loads nothing)
  const PROFILE = /^https:\/\/bandcamp\.com\/([\w.-]+)\/?$/;
  let enabled = false;
  let timer = null;
  const fans = new Map(); // username -> numbers, for this page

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

  const fanLink = (target) => {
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
    if (fan.artists != null) out.push(`${count(fan.artists, "artist")} followed`); // Bandcamp counts labels too
    if (fan.followers != null) out.push(count(fan.followers, "follower"));
    if (fan.own) out.push("That's you!");
    else if (fan.following === true) out.push("✓ Following");
    return out.length ? out : ["–"];
  }

  function fill(card, fan) {
    if (!fan) {
      card.replaceChildren(el("div", "bct-sc-line", "…"));
      return;
    }
    // The name only in the floating card: Bandcamp's box shows it already.
    const name = card.classList.contains("bct-sc-float") && fan.name && !fan.error ? [el("div", "bct-sc-line bct-sc-name", fan.name)] : [];
    card.replaceChildren(...name, ...lines(fan).map((line) => el("div", line.startsWith("✓") ? "bct-sc-line bct-sc-follow" : "bct-sc-line", line)));
  }

  // ---- The card: in Bandcamp's hover box when the link has one, else floating under the link ----
  let floating = null; // { card, link }
  function hideFloating() {
    floating?.card.remove();
    floating = null;
  }
  function place(card, link) {
    const r = link.getBoundingClientRect();
    const width = card.offsetWidth;
    card.style.left = `${Math.max(8, Math.min(r.left, innerWidth - width - 8))}px`;
    const below = r.bottom + 6;
    card.style.top = `${below + card.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - card.offsetHeight - 6) : below}px`;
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
      floating = { card: el("div", "bct-sc bct-sc-float"), link };
      floating.card.setAttribute("role", "tooltip");
      document.body.append(floating.card);
    }
    fill(floating.card, fan);
    place(floating.card, link);
  }

  async function load(found) {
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
    show(link, fan);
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

  // Album pages: clicking a fan's icon opens their profile in a new tab (set as the click
  // happens, so icons shown later by "more" are covered too).
  if (!FEED) {
    document.addEventListener("click", (event) => {
      if (!enabled) return;
      const found = fanLink(event.target);
      if (!found) return;
      found.link.target = "_blank";
      found.link.rel = "noopener";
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
