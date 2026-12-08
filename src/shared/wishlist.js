// Adds a release to your Bandcamp wishlist or removes it, as Bandcamp's own wishlist button does
// (tested 2026-12-07): the request must come from the page (Platform.pageFetch), with a crumb
// for the endpoint. This page's crumbs are used when it has them (artist pages have the one for
// adding; your profile page has both); otherwise, and to learn a missing band ID, the release's
// own page is read. Used by the discography table and the new releases tab.
// Defines globalThis.Wishlist.
(() => {
  function crumbsIn(doc = document) {
    try {
      return JSON.parse(doc.querySelector("#js-crumbs-data")?.dataset.crumbs || "{}");
    } catch {
      return {};
    }
  }

  // The release page's crumbs and band ID. A page may only read a release page on its own
  // address; for another (an artist's subdomain, from your profile page) the background reads
  // the band ID, and the crumbs stay this page's own.
  async function readRelease(url) {
    if (new URL(url).origin !== location.origin) {
      const answer = await browser.runtime.sendMessage({ type: "release:bandId", url });
      if (answer?.error) throw new Error(answer.error);
      return { crumbs: crumbsIn(), bandId: answer?.bandId ?? "" };
    }
    const response = await Platform.pageFetch(url, { credentials: "include" });
    if (!response.ok) throw new Error(`its page answered HTTP ${response.status}`);
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    let bandId = "";
    try {
      bandId = String(JSON.parse(doc.querySelector("script[data-band]")?.dataset.band || "{}").id ?? "");
    } catch {
      // no band data
    }
    return { crumbs: crumbsIn(doc), bandId };
  }

  // Bandcamp has answered "ok" while not adding the release (2026-12-08, from the discography
  // table), so the wishlist is read back from Bandcamp: the newest 500 items, where an added
  // release is first. Read a few times, in case the list takes a moment to catch up.
  async function confirm({ fanId, key, on, answer }) {
    let keys = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1500));
      const page = await browser.runtime.sendMessage({ type: "library:page", kind: "wishlist_items", fanId });
      if (page?.error) { // can't tell; the heart keeps what Bandcamp answered
        console.warn(`Wishlist: Bandcamp answered`, answer, `but the wishlist couldn't be read back: ${page.error}`);
        return;
      }
      keys = page.keys ?? [];
      if (keys.includes(key) === on) {
        console.info(`Wishlist: ${key} ${on ? "added" : "removed"}; Bandcamp's wishlist confirms it.`, answer);
        return;
      }
    }
    console.warn("Wishlist: Bandcamp answered", answer, `but ${key} is ${on ? "not" : "still"} on the wishlist; newest:`, keys.slice(0, 5));
    throw new Error(`Bandcamp answered “ok”, but it ${on ? "isn't" : "is still"} on your wishlist`);
  }

  // A release on another artist's site, from an artist's or label's site: sent from a hidden
  // bandcamp.com frame (the release's embedded player, made to be put in other sites), where the
  // extension runs the request as the frame's own (background/releases.js, wishlistSet): the
  // only way Bandcamp takes it. Through the label's own site it answered "ok" and didn't add it
  // (2026-12-08, a Batov Records release by Jiri Jiri).
  function hiddenFrame(key) {
    const marker = `bct-wishlist-${Math.random().toString(36).slice(2)}`;
    const frame = document.createElement("iframe");
    frame.src = `https://bandcamp.com/EmbeddedPlayer/${key[0] === "a" ? "album" : "track"}=${key.slice(1)}/size=small/#${marker}`;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:absolute;width:1px;height:1px;left:-9999px;top:0;border:0;visibility:hidden";
    const loaded = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("bandcamp.com didn't load in time")), 20000);
      frame.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    document.body.append(frame);
    return { frame, marker, loaded };
  }

  async function setElsewhere({ fanId, key, bandId, url, on }) {
    if (!bandId) {
      const release = await browser.runtime.sendMessage({ type: "release:bandId", url });
      if (release?.error) throw new Error(release.error);
      bandId = release?.bandId ?? "";
    }
    if (!bandId) throw new Error("couldn't find the artist's ID");
    const { frame, marker, loaded } = hiddenFrame(key);
    let answer;
    try {
      await loaded;
      answer = await browser.runtime.sendMessage({ type: "wishlist:set", fanId, key, bandId, on, frame: marker });
    } finally {
      frame.remove();
    }
    if (answer?.error && typeof answer.error === "string") throw new Error(answer.error);
    if (answer?.ok !== true) {
      console.warn("Wishlist: Bandcamp refused it, sent from a bandcamp.com frame:", answer);
      // Bandcamp's reason: "exception: InsistError: Failed insist: must be logged-in" and the like.
      const reason = answer?.error_message || String(answer?.exception ?? "").replace(/^.*Failed insist:\s*/, "") || answer?.error;
      throw new Error(reason ? `Bandcamp answered “${reason}”` : "Bandcamp didn't accept it");
    }
    await confirm({ fanId, key, on, answer });
    return { bandId };
  }

  // key: "a123" / "t456"; url: the release page; on: add (true) or remove (false).
  async function set({ fanId, key, bandId, url, on }) {
    const endpoint = on ? "collect_item_cb" : "uncollect_item_cb";
    // From bandcamp.com (your profile page) any release's works; from an artist's or label's
    // site, only its own releases'.
    if (location.hostname !== "bandcamp.com" && url && new URL(url).origin !== location.origin) {
      return setElsewhere({ fanId, key, bandId, url, on });
    }
    let crumbs = crumbsIn();
    let release = null;
    if (!crumbs[endpoint] || !bandId) {
      release = await readRelease(url);
      if (!crumbs[endpoint]) crumbs = release.crumbs;
      bandId ||= release.bandId;
    }
    if (!bandId) throw new Error("couldn't find the artist's ID");
    const body = new URLSearchParams({
      fan_id: fanId, item_id: key.slice(1), item_type: key[0] === "a" ? "album" : "track", band_id: bandId,
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      if (crumbs[endpoint]) body.set("crumb", crumbs[endpoint]);
      const response = await Platform.pageFetch(`${location.origin}/${endpoint}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
        body: body.toString(), // as text: content.fetch drops a URLSearchParams body
      });
      const answer = await response.json().catch(() => ({}));
      if (answer.ok === true) {
        await confirm({ fanId, key, on, answer });
        return { bandId };
      }
      if (answer.error === "invalid_crumb" && answer.crumb) {
        crumbs = { ...crumbs, [endpoint]: answer.crumb };
        continue;
      }
      if (attempt === 0 && !release && /crumb/i.test(JSON.stringify(answer))) {
        release = await readRelease(url);
        crumbs = release.crumbs;
        continue;
      }
      throw new Error(answer.error_message || "Bandcamp didn't accept it");
    }
    throw new Error("Bandcamp didn't accept it");
  }

  globalThis.Wishlist = { set, crumbsIn };
})();
