// Feed filters (docs/plan-feed-filters.md): on your feed (bandcamp.com/<you>/feed), a bar above
// the stories to show only the kinds you want (new releases, fans' purchases,
// listening suggestions by topic, …), name your price only, no preorders; a
// price label on each release; the stories as wide as the bar, with the sidebar hidden. Filtering only hides stories
// (data-bct-ff-hidden), so turning a filter off shows them again at once; stories Bandcamp adds
// while you scroll are filtered as they arrive. Prices come from the page's first stories and
// Bandcamp's own "load more" answers (feed-filters-main.js), with no extra request.
// Choices are the feedFilters settings, also in the hub.
(() => {
  if (!/^\/[^/]+\/feed\/?$/.test(location.pathname)) return;
  const root = document.documentElement;

  // Kinds of story, from the class Bandcamp gives each <li class="story nr">.
  const KINDS = [
    { id: "nr", label: "New releases", types: ["nr"] },
    { id: "fp", label: "Fans' purchases", types: ["fp", "bp"] },
    { id: "df", label: "Listening suggestions", types: ["df"] },
    { id: "np", label: "Also bought", types: ["np"] },
    { id: "nf", label: "Follows", types: ["nf"] },
    { id: "other", label: "Other", types: [] },
  ];
  const KIND_OF = new Map(KINDS.flatMap((k) => k.types.map((t) => [t, k.id])));
  const RELEASE_TYPES = new Set(["nr", "fp", "fw", "df", "np"]);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // ---- Reading a story ----

  function storyType(li) {
    return [...li.classList].find((c) => c !== "story" && /^[a-z]{2}$/.test(c)) ?? "";
  }
  const kindOf = (li) => KIND_OF.get(storyType(li)) ?? "other";
  const topicOf = (li) => li.querySelector(".discover-spec-name")?.textContent.trim() || "";
  const keyOf = (li) => li.dataset.storyTralbumKey || "";

  // Prices by release key ("a123"), from the page's first stories and later answers.
  const prices = new Map();
  function addPrices(entries) {
    for (const e of entries) {
      if (!/^[at]\d+$/.test(e.key ?? "") || typeof e.price !== "number") continue;
      prices.set(e.key, {
        min: e.price, set: Boolean(e.set), free: false, currency: e.currency ?? null,
        preorder: Boolean(e.preorder), purchasable: e.purchasable !== false, digital: true,
      });
    }
  }
  function readInitialPrices() {
    try {
      const data = JSON.parse(document.getElementById("stories-vm")?.dataset.initialValues || "{}");
      addPrices((data.stories ?? []).map((e) => ({
        type: e.story_type, key: `${e.tralbum_type}${e.tralbum_id}`, price: e.price, set: e.is_set_price,
        currency: e.currency, preorder: e.is_preorder, purchasable: e.is_purchasable,
      })));
    } catch {
      // no prices for the first stories
    }
  }
  document.addEventListener("bct-feed-stories", (event) => {
    try {
      addPrices(JSON.parse(event.detail));
    } catch {
      return;
    }
    if (settings?.enabled) apply();
  });

  // ---- Filtering ----

  let settings = null;
  let ui = null;
  const topicsSeen = new Map(); // topic -> number of stories

  function hiddenBy(li) {
    const s = settings;
    const kind = kindOf(li);
    if (s.kindsOff.includes(kind)) return true;
    if (kind === "df" && s.topicsOff.includes(topicOf(li))) return true;
    const key = keyOf(li);
    const release = RELEASE_TYPES.has(storyType(li)) && key;
    if (s.nyp || s.hidePreorders) {
      const price = release ? prices.get(key) : null;
      if (s.nyp && !(price && price.purchasable && !price.set && !price.min)) return true;
      if (s.hidePreorders && price?.preorder) return true;
    }
    return false;
  }

  function showPrice(li) {
    const details = li.querySelector(".tralbum-details");
    if (!details) return;
    let label = details.querySelector(".bct-ff-price");
    const price = settings.prices ? prices.get(keyOf(li)) : null;
    if (!price) {
      label?.remove();
      return;
    }
    if (!label) {
      label = el("div", "bct-ff-price");
      (details.querySelector(".collection-item-artist") ?? details.lastElementChild)?.after(label);
    }
    label.textContent = ReleaseFormat.priceLabel(price);
  }

  function apply() {
    if (!settings?.enabled) return;
    const stories = [...document.querySelectorAll("#story-list > li.story")];
    const perKind = new Map();
    let shown = 0;
    for (const li of stories) {
      const kind = kindOf(li);
      perKind.set(kind, (perKind.get(kind) ?? 0) + 1);
      if (kind === "df") {
        const topic = topicOf(li);
        if (topic && !topicsSeen.has(topic)) topicsSeen.set(topic, 0);
      }
      const hide = hiddenBy(li);
      li.toggleAttribute("data-bct-ff-hidden", hide);
      if (!hide) shown++;
      showPrice(li);
    }
    for (const topic of topicsSeen.keys()) topicsSeen.set(topic, 0);
    for (const li of stories) {
      if (kindOf(li) === "df" && topicOf(li)) topicsSeen.set(topicOf(li), topicsSeen.get(topicOf(li)) + 1);
    }
    if (ui) showCounts(stories.length, shown, perKind);
  }

  // ---- The bar ----

  function save(changes) {
    Object.assign(settings, changes);
    apply();
    Toolkit.update("feedFilters", changes);
  }

  function checkbox(label, checked, onChange, title) {
    const wrap = el("label");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.addEventListener("change", () => onChange(input.checked, input));
    wrap.append(input, ` ${label}`);
    if (title) wrap.title = title;
    return { wrap, input };
  }

  function buildBar() {
    const list = document.getElementById("story-list");
    if (!list) return false;
    for (const old of document.querySelectorAll(".bct-ff")) old.remove(); // from an earlier version
    const bar = el("section", "bct-ff");
    bar.setAttribute("aria-label", "Feed filters");

    const kindsRow = el("div", "bct-ff-row");
    kindsRow.append(el("span", "bct-ff-head", "Show:"));
    const kindBoxes = new Map();
    const kindCounts = new Map();
    for (const kind of KINDS) {
      const { wrap, input } = checkbox(kind.label, !settings.kindsOff.includes(kind.id), (on) => {
        save({ kindsOff: on ? settings.kindsOff.filter((k) => k !== kind.id) : [...settings.kindsOff, kind.id] });
      });
      const n = el("span", "bct-ff-n");
      wrap.append(" ", n);
      kindBoxes.set(kind.id, { wrap, input });
      kindCounts.set(kind.id, n);
      kindsRow.append(wrap);
    }

    const itemRow = el("div", "bct-ff-row");
    const nyp = checkbox("Name your price only", settings.nyp, (on) => save({ nyp: on }),
      "Releases with no minimum price. Free downloads look the same in the feed's data, so they're included.");
    const pre = checkbox("Hide preorders", settings.hidePreorders, (on) => save({ hidePreorders: on }));
    const count = el("span", "bct-ff-count");
    count.setAttribute("aria-live", "polite");
    const all = el("button", "bct-ff-button", "Show all");
    all.type = "button";
    all.addEventListener("click", () => {
      save({ kindsOff: [], topicsOff: [], nyp: false, hidePreorders: false });
      refreshBar();
    });
    kindsRow.append(nyp.wrap, pre.wrap);
    itemRow.append(count, all);

    // Listening suggestions by genre (topic): the ones seen so far, each on or off, and a link
    // to the genres you follow on your profile (Following > Genres), in a new tab.
    const topics = el("div", "bct-ff-topics");
    const summary = el("span", "bct-ff-head", "Genres:");
    const topicList = el("div", "bct-ff-topiclist");
    const edit = el("a", "bct-ff-edit", "Edit followed genres");
    edit.href = `https://bandcamp.com/${location.pathname.split("/")[1]}/following/genres`;
    edit.target = "_blank";
    edit.rel = "noopener";
    edit.title = "Opens the genres you follow on your profile, in a new tab";
    const side = el("div", "bct-ff-side");
    side.append(summary, edit);
    topics.append(side, topicList);

    bar.append(kindsRow, itemRow, topics);
    // Above both the stories and the sidebar, so it's wide enough for two rows; else above the stories.
    const wide = document.getElementById("dash-container");
    if (wide?.contains(list)) wide.prepend(bar);
    else list.before(bar);
    ui = { bar, kindBoxes, kindCounts, nyp, pre, count, topics, summary, topicList };
    return true;
  }

  function refreshBar() {
    if (!ui) return;
    for (const [id, { input }] of ui.kindBoxes) input.checked = !settings.kindsOff.includes(id);
    ui.nyp.input.checked = settings.nyp;
    ui.pre.input.checked = settings.hidePreorders;
    apply();
  }

  function showCounts(total, shown, perKind) {
    for (const [id, n] of ui.kindCounts) {
      const count = perKind.get(id) ?? 0;
      n.textContent = count ? `(${count})` : "";
      // "Other" only when there's something in it.
      if (id === "other") ui.kindBoxes.get(id).wrap.hidden = !count && !settings.kindsOff.includes("other");
    }
    ui.count.textContent = shown === total
      ? `${total.toLocaleString()} stories`
      : `showing ${shown.toLocaleString()} of ${total.toLocaleString()}, ${(total - shown).toLocaleString()} hidden by filters`;
    // Topic checkboxes, in order of how many stories each has.
    const names = [...topicsSeen.keys()].sort((a, b) => topicsSeen.get(b) - topicsSeen.get(a) || a.localeCompare(b));
    // Only while listening suggestions are shown; the link even before any have loaded.
    ui.topics.hidden = settings.kindsOff.includes("df");
    const off = settings.topicsOff.filter((t) => names.includes(t)).length;
    ui.summary.textContent = `Genres${off ? ` (${off} hidden)` : ""}:`;
    const current = [...ui.topicList.querySelectorAll("input")].map((i) => i.value).join("\n");
    if (current !== names.join("\n")) {
      ui.topicList.replaceChildren(...names.map((name) => {
        const { wrap, input } = checkbox(name, !settings.topicsOff.includes(name), (on) => {
          save({ topicsOff: on ? settings.topicsOff.filter((t) => t !== name) : [...settings.topicsOff, name] });
        });
        input.value = name;
        wrap.append(" ", el("span", "bct-ff-n", `(${topicsSeen.get(name)})`));
        return wrap;
      }));
    } else {
      for (const input of ui.topicList.querySelectorAll("input")) input.checked = !settings.topicsOff.includes(input.value);
      ui.topicList.querySelectorAll(".bct-ff-n").forEach((n, i) => { n.textContent = `(${topicsSeen.get(names[i])})`; });
    }
  }

  // ---- Start, and turning it on and off ----

  let observer = null;
  function start() {
    readInitialPrices();
    if (!buildBar()) return false;
    let pending = false;
    observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; apply(); });
    });
    observer.observe(document.getElementById("story-list"), { childList: true });
    apply();
    return true;
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    ui?.bar.remove();
    ui = null;
    for (const li of document.querySelectorAll("li.story[data-bct-ff-hidden]")) li.removeAttribute("data-bct-ff-hidden");
    for (const label of document.querySelectorAll(".bct-ff-price")) label.remove();
  }

  Toolkit.follow("feedFilters", (next) => {
    settings = { ...next, kindsOff: [...(next.kindsOff ?? [])], topicsOff: [...(next.topicsOff ?? [])] };
    // While on, the sidebar is hidden and the stories use the bar's full width.
    root.toggleAttribute("data-bct-ff", Boolean(settings.enabled));
    if (!settings.enabled) {
      stop();
      return;
    }
    if (ui) {
      refreshBar();
      return;
    }
    const go = () => {
      if (!start()) {
        // The story list may not be there yet.
        const wait = new MutationObserver(() => { if (document.getElementById("story-list") && start()) wait.disconnect(); });
        wait.observe(document.documentElement, { childList: true, subtree: true });
      }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  });
})();
