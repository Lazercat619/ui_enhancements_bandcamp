// Music feed (bandcamp.com/<fan>/feed): shows each album story's track list to the right of
// its cover (setting showTracks, off by default), with Bandcamp's "supported by" under it and
// the release's description below (unless hideAbout). Neither: no release details are requested.
// Layout is in feed-layout.css, scoped by data-bct-feed on <html>.
//
// The feed's own data has only each story's featured track, so the list comes from the
// album-details request Bandcamp's mobile app uses (about 10 KB, background/releases.js),
// fetched when a story comes near the screen, one at a time, and kept until cleared in the hub.
(() => {
  if (!/^\/[^/]+\/feed\/?$/.test(location.pathname)) return;

  const GAP_MS = 500; // between requests
  const SHOWN = 15; // albums with more tracks show this many, then "Show all"
  const root = document.documentElement;

  // ---- Release details, from background/releases.js (kept in storage.local until cleared in the hub) ---------
  // One request at a time, GAP_MS apart; releases already stored don't wait.
  const queue = [];
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    while (queue.length) {
      const job = queue.shift();
      let network = false;
      try {
        const answer = await browser.runtime.sendMessage({ type: "release:get", key: job.key, bandId: job.bandId });
        if (answer?.error) throw new Error(answer.error);
        network = answer.network;
        job.done(answer.entry);
      } catch (err) {
        job.fail(err);
      }
      if (network && queue.length) await new Promise((r) => setTimeout(r, GAP_MS));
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
      // For the player bar (player-bar.js), which marks the track it's playing.
      if (albumUrl) {
        const url = new URL(albumUrl);
        url.search = "";
        list.dataset.url = url.href;
      }
      for (const [i, t] of entry.tracks.entries()) {
        const row = el("li", t.id === featured ? "bct-featured" : "");
        if (t.id != null) row.dataset.trackId = String(t.id);
        // The artist doesn't let this track be played (only bought): greyed, and not played.
        if (t.s === false) {
          row.classList.add("bct-no-stream");
          row.title = "This track can't be streamed";
        }
        if (i >= SHOWN) row.classList.add("bct-extra");
        const title = albumUrl ? el("a", "bct-title", t.title) : el("span", "bct-title", t.title);
        title.title = t.title; // the full title when it's cut short
        if (albumUrl) {
          title.href = albumUrl;
          title.target = "_blank";
          // With the player on, a click plays this track in the bar instead of opening the album.
          // While the player is on, Bandcamp's own story handlers don't see presses on a track
          // title, so only the bar reacts.
          for (const type of ["mousedown", "pointerdown"]) {
            title.addEventListener(type, (event) => {
              if (document.documentElement.hasAttribute("data-bct-player-on") && event.button === 0) event.stopPropagation();
            });
          }
          title.addEventListener("click", (event) => {
            if (!document.documentElement.hasAttribute("data-bct-player-on") || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            if (t.s === false) return; // nothing to play: stays put rather than opening the album
            event.stopPropagation();
            const url = new URL(albumUrl);
            url.search = "";
            document.dispatchEvent(new CustomEvent("bct-player-play", { detail: { url: url.href, trackId: t.id, from: "feed" } }));
          });
        }
        row.append(el("span", "bct-n", `${t.n}.`), title, el("span", "bct-d", duration(t.d)));
        list.append(row);
      }
      box.append(list);
      document.dispatchEvent(new CustomEvent("bct-player-covers")); // mark the playing track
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
      const entry = story.bandId ? await request(story) : null;
      if (entry) drawTracks(box, entry, story);
      else box.replaceChildren();
    } catch {
      box.replaceChildren(); // the story keeps its supported-by section
    }
  }

  // Adds the empty blocks to a story and waits for it to come near the screen.
  function prepare(li) {
    if (seen.has(li)) return;
    // The album title opens in this tab only with the player's "same tab" option on
    // (same-tab-links.js), as every Bandcamp link.
    const wrapper = li.querySelector(".tralbum-wrapper");
    const key = li.dataset.storyTralbumKey;
    if (!wrapper || !/^[at]\d+$/.test(key ?? "")) return;
    seen.add(li);
    // Blocks left by an earlier version of the extension (after an update): replace them.
    for (const old of wrapper.querySelectorAll(".bct-feed-tracks, .bct-feed-about-slot")) old.remove();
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

  // ---- A fan's enlarged picture ----
  // Hovering a fan's thumbnail in a story, Bandcamp's script shows its enlarged picture (a
  // .tooltip inside the link, display: block) to the right of the thumbnail and 56 px above it.
  // Near the top of the window that's cut off, or hidden under the filter bar (sticky at the
  // top): it's moved down just enough to be whole; elsewhere it stays where Bandcamp puts it.
  function topLimit() {
    const bar = document.querySelector(".bct-ff");
    const r = bar?.getBoundingClientRect();
    return r && getComputedStyle(bar).position === "sticky" && r.top <= 1 && r.bottom > 0 ? r.bottom + 8 : 8;
  }
  function placeZoom(tip) {
    const shown = tip.style.display === "block";
    if (!shown) {
      if (tip.dataset.bctMoved) {
        tip.style.top = "";
        delete tip.dataset.bctMoved;
      }
      return;
    }
    if (tip.dataset.bctMoved != null) return; // placed for this showing
    const box = tip.querySelector(".round3") ?? tip;
    const over = topLimit() - box.getBoundingClientRect().top;
    tip.dataset.bctMoved = "";
    if (over > 0) tip.style.top = `${parseFloat(getComputedStyle(tip).top) + over}px`;
  }
  const zoomWatch = new MutationObserver((changes) => {
    if (!root.hasAttribute("data-bct-feed")) return;
    for (const change of changes) {
      if (change.target.matches?.("li.story a.pic > .tooltip")) placeZoom(change.target);
    }
  });

  // Part of the feed filters feature: on whenever "New Music Feed Layout" is.
  Toolkit.follow("feedFilters", (settings) => {
    root.toggleAttribute("data-bct-feed", Boolean(settings.enabled));
    root.toggleAttribute("data-bct-feed-tracks", Boolean(settings.enabled && settings.showTracks));
    const showAbout = !settings.hideAbout;
    root.toggleAttribute("data-bct-feed-about", Boolean(settings.enabled && showAbout));
    root.toggleAttribute("data-bct-feed-nosupporters", Boolean(settings.enabled && settings.hideSupporters));
    if (settings.enabled && document.body) zoomWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["style"] });
    else if (settings.enabled) document.addEventListener("DOMContentLoaded", () => zoomWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["style"] }), { once: true });
    else zoomWatch.disconnect();
    // The details are read for the track list or the description: with neither, not at all.
    if (!settings.enabled || !(settings.showTracks || showAbout)) return stop();
    const go = () => {
      start();
      document.querySelectorAll("li.story").forEach(prepare); // turned on with stories already there
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  });
})();
