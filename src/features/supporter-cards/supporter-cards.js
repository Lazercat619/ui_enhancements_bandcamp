// Supporter cards (docs/plan-supporter-cards.md): on album and track pages, resting the pointer
// on a fan's icon in "supported by" (or focusing it) adds their numbers to Bandcamp's own hover
// box: collection size, items in common with you, artists they follow, followers, and whether
// you follow them. Loaded by the background (fans.js) after 300 ms on an icon, kept 24 hours.
// Clicking an icon opens the fan's profile in a new tab.
// The supporterCards setting, in the hub.
(() => {
  const WAIT = 120; // ms on an icon before its profile is asked for (passing over loads nothing)
  const PROFILE = /^https:\/\/bandcamp\.com\/([\w.-]+)\/?$/;
  let enabled = false;
  let timer = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  const fanLink = (target) => {
    const link = target?.closest?.(".collected-by a.pic[href]");
    if (!link) return null;
    const url = new URL(link.href);
    const match = `${url.origin}${url.pathname}`.match(PROFILE);
    return match ? { link, username: match[1] } : null;
  };

  const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  function lines(fan) {
    if (fan.error) return [["Couldn't load: " + fan.error]];
    // One number per line: Bandcamp's box is narrow (about 140 px).
    const out = [];
    if (fan.items != null) out.push([count(fan.items, "item")]);
    if (fan.inCommon != null) out.push([`${count(fan.inCommon, "item")} in common`]);
    if (fan.artists != null) out.push([`${count(fan.artists, "artist")} followed`]); // Bandcamp counts labels too
    if (fan.followers != null) out.push([count(fan.followers, "follower")]);
    if (fan.own) out.push(["That's you"]);
    else if (fan.following === true) out.push(["✓ You follow them"]);
    return out.length ? out : [["–"]];
  }

  function show(link, fan) {
    const box = link.querySelector(".tooltip .round3") ?? link.querySelector(".tooltip");
    if (!box) return;
    let card = box.querySelector(".bct-sc");
    if (!card) {
      card = el("div", "bct-sc");
      box.append(card);
    }
    if (!fan) {
      card.replaceChildren(el("div", "bct-sc-line", "…"));
      return;
    }
    card.replaceChildren(...lines(fan).map((parts) => el("div", parts[0].startsWith("✓") ? "bct-sc-line bct-sc-follow" : "bct-sc-line", parts.join(" · "))));
  }

  async function load(found) {
    const { link, username } = found;
    if (link.dataset.bctScDone) return;
    show(link, null);
    let fan;
    try {
      fan = await browser.runtime.sendMessage({ type: "fan:get", username });
    } catch (err) {
      fan = { error: err.message };
    }
    if (!enabled) return;
    show(link, fan ?? { error: "no answer" });
    if (!fan?.error) link.dataset.bctScDone = "1";
  }

  // The background script sleeps when idle and takes a moment to wake: wake it as the pointer
  // comes into "supported by", before any icon is rested on.
  let woken = 0;
  function wake(target) {
    if (Date.now() - woken < 20000 || !target?.closest?.(".collected-by")) return;
    woken = Date.now();
    browser.runtime.sendMessage({ type: "fan:wake" }).catch(() => {});
  }

  function onEnter(event) {
    if (!enabled) return;
    wake(event.target);
    const found = fanLink(event.target);
    if (!found) return;
    clearTimeout(timer);
    timer = setTimeout(() => load(found), WAIT);
  }
  function onLeave(event) {
    const found = fanLink(event.target);
    if (found && !found.link.contains(event.relatedTarget)) clearTimeout(timer);
  }

  // Clicking a fan's icon opens their profile in a new tab (set as the click happens, so icons
  // shown later by "more" are covered too).
  document.addEventListener("click", (event) => {
    if (!enabled) return;
    const found = fanLink(event.target);
    if (!found) return;
    found.link.target = "_blank";
    found.link.rel = "noopener";
  }, true);

  document.addEventListener("mouseover", onEnter);
  document.addEventListener("mouseout", onLeave);
  document.addEventListener("focusin", onEnter);
  document.addEventListener("focusout", onLeave);

  Toolkit.follow("supporterCards", (settings) => {
    enabled = Boolean(settings.enabled);
    document.documentElement.toggleAttribute("data-bct-sc", enabled);
    if (!enabled) {
      clearTimeout(timer);
      for (const card of document.querySelectorAll(".bct-sc")) card.remove();
      for (const link of document.querySelectorAll("[data-bct-sc-done]")) delete link.dataset.bctScDone;
    }
  });
})();
