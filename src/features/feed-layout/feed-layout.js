// Music feed (bandcamp.com/<fan>/feed): shows each album story's track list to the right of
// its cover, with Bandcamp's "supported by" under it and the release's description below.
// Layout is in feed-layout.css, scoped by data-bct-feed on <html>.
//
// The feed's own data has only each story's featured track, so the list comes from the
// album-details request Bandcamp's mobile app uses (about 10 KB), fetched when a story comes
// near the screen, one at a time, and kept in storage.local for 30 days.
(() => {
  if (!/^\/[^/]+\/feed\/?$/.test(location.pathname)) return;

  const API = "https://bandcamp.com/api/mobile/24/tralbum_details";
  const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
  const GAP_MS = 500; // between requests
  const SHOWN = 10; // tracks shown before "Show all"
  const root = document.documentElement;

  // ---- Release details: storage, then the network ------------------------------------------
  const storageKey = (key) => `release:${key}`;

  async function cached(key) {
    const { [storageKey(key)]: entry } = await browser.storage.local.get(storageKey(key));
    return entry && Date.now() - entry.fetched < KEEP_MS ? entry : null;
  }

  // Keeps only what the feed shows.
  function fromApi(data) {
    return {
      fetched: Date.now(),
      tracks: (data.tracks ?? []).map((t) => ({ n: t.track_num, title: t.title ?? "", d: t.duration ?? 0, id: t.track_id })),
      about: (data.about ?? "").trim(),
    };
  }

  async function fetchDetails({ key, bandId }) {
    const url = `${API}?band_id=${encodeURIComponent(bandId)}&tralbum_type=${key[0]}&tralbum_id=${key.slice(1)}`;
    const response = await fetch(url, { credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error || !Array.isArray(data.tracks)) throw new Error(data.error_message || "no tracks");
    const entry = fromApi(data);
    await browser.storage.local.set({ [storageKey(key)]: entry });
    return entry;
  }

  // One request at a time, GAP_MS apart. Stories already in storage skip the queue.
  const queue = [];
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    while (queue.length) {
      const job = queue.shift();
      try {
        job.done(await fetchDetails(job));
      } catch (err) {
        job.fail(err);
      }
      if (queue.length) await new Promise((r) => setTimeout(r, GAP_MS));
    }
    running = false;
  }
  function request(job) {
    return new Promise((done, fail) => {
      queue.push({ ...job, done, fail });
      drain();
    });
  }

  // ---- Drawing --------------------------------------------------------------------------------
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function duration(seconds) {
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }

  function drawTracks(box, entry, story) {
    box.replaceChildren();
    const albumUrl = story.querySelector(".item-link")?.href;
    const featured = Number(story.querySelector(".story-innards")?.dataset.trackid);
    if (story.key.startsWith("t") || entry.tracks.length <= 1) {
      // A single track: its length only.
      const only = entry.tracks[0];
      if (only) box.append(el("div", "bct-feed-head", "Track"), el("div", "bct-feed-single", duration(only.d)));
    } else {
      box.append(el("div", "bct-feed-head", "Tracklist"));
      const list = el("ol", "bct-feed-list");
      for (const [i, t] of entry.tracks.entries()) {
        const row = el("li", t.id === featured ? "bct-featured" : "");
        if (i >= SHOWN) row.classList.add("bct-extra");
        const title = albumUrl ? el("a", "bct-title", t.title) : el("span", "bct-title", t.title);
        title.title = t.title; // the full title when it's cut short
        if (albumUrl) { title.href = albumUrl; title.target = "_blank"; }
        row.append(el("span", "bct-n", `${t.n}.`), title, el("span", "bct-d", duration(t.d)));
        list.append(row);
      }
      box.append(list);
      if (entry.tracks.length > SHOWN) {
        const more = el("button", "bct-feed-more", `Show all ${entry.tracks.length} tracks`);
        more.type = "button";
        more.addEventListener("click", () => {
          const open = box.classList.toggle("bct-open");
          more.textContent = open ? "Show fewer" : `Show all ${entry.tracks.length} tracks`;
        });
        box.append(more);
      }
    }
    if (entry.about) {
      const about = el("div", "bct-feed-about");
      const text = el("div", "bct-about-text", entry.about);
      const more = el("button", "bct-feed-more", "more");
      more.type = "button";
      more.addEventListener("click", () => {
        const open = about.classList.toggle("bct-open");
        more.textContent = open ? "less" : "more";
      });
      about.append(text, more);
      story.aboutBox.replaceChildren(about);
    }
  }

  // ---- Stories ---------------------------------------------------------------------------------
  const seen = new WeakSet();
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      load(target);
    }
  }, { rootMargin: "800px 0px" });

  async function load(li) {
    const story = { key: li.dataset.storyTralbumKey, bandId: li.querySelector("[data-collect-band]")?.dataset.collectBand };
    story.querySelector = (s) => li.querySelector(s);
    story.aboutBox = li.querySelector(".bct-feed-about-slot");
    const box = li.querySelector(".bct-feed-tracks");
    try {
      const entry = (await cached(story.key)) ?? (story.bandId ? await request(story) : null);
      if (entry) drawTracks(box, entry, story);
      else box.replaceChildren();
    } catch {
      box.replaceChildren(); // the story keeps its supported-by section
    }
  }

  // Adds the empty blocks to a story and waits for it to come near the screen.
  function prepare(li) {
    if (seen.has(li)) return;
    const wrapper = li.querySelector(".tralbum-wrapper");
    const key = li.dataset.storyTralbumKey;
    if (!wrapper || !/^[at]\d+$/.test(key ?? "")) return;
    seen.add(li);
    const box = el("div", "bct-feed-tracks");
    box.append(el("div", "bct-feed-loading", "Loading tracks…"));
    wrapper.querySelector(".tralbum-wrapper-col1")?.after(box);
    wrapper.append(el("div", "bct-feed-about-slot"));
    observer.observe(li);
  }

  let watching = null;
  function start() {
    if (watching || !document.body) return;
    document.querySelectorAll("li.story").forEach(prepare);
    watching = new MutationObserver((changes) => {
      for (const change of changes)
        for (const node of change.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches("li.story")) prepare(node);
          else node.querySelectorAll?.("li.story").forEach(prepare);
        }
    });
    watching.observe(document.body, { childList: true, subtree: true });
  }
  function stop() {
    watching?.disconnect();
    watching = null;
  }

  Toolkit.follow("feedLayout", (settings) => {
    root.toggleAttribute("data-bct-feed", Boolean(settings.enabled));
    root.toggleAttribute("data-bct-feed-about", Boolean(settings.enabled && settings.showAbout));
    if (!settings.enabled) return stop();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  });
})();
