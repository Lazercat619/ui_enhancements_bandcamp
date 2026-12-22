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
  // bandcamp.com frame (shared/bandcamp-frame.js), the only way Bandcamp takes it. Through the
  // label's own site it answered "ok" and didn't add it (2026-12-08, a Batov Records release by
  // Jiri Jiri).
  async function setElsewhere({ fanId, key, bandId, url, on }) {
    if (!bandId) {
      const release = await browser.runtime.sendMessage({ type: "release:bandId", url });
      if (release?.error) throw new Error(release.error);
      bandId = release?.bandId ?? "";
    }
    if (!bandId) throw new Error("couldn't find the artist's ID");
    const answer = await BandcampFrame.post({
      key,
      path: on ? "collect_item_cb" : "uncollect_item_cb",
      fields: { fan_id: fanId, item_id: key.slice(1), item_type: key[0] === "a" ? "album" : "track", band_id: bandId },
    });
    if (answer?.ok !== true) {
      console.warn("Wishlist: Bandcamp refused it, sent from a bandcamp.com frame:", answer);
      const why = BandcampFrame.reason(answer);
      throw new Error(why ? `Bandcamp answered “${why}”` : "Bandcamp didn't accept it");
    }
    await confirm({ fanId, key, on, answer });
    return { bandId };
  }

  // key: "a123" / "t456"; url: the release page; on: add (true) or remove (false).
  // viaFrame: send it from the bandcamp.com frame even for this site's own release.
  async function set({ fanId, key, bandId, url, on, viaFrame = false }) {
    const endpoint = on ? "collect_item_cb" : "uncollect_item_cb";
    // From bandcamp.com (your profile page) any release's works; from an artist's or label's
    // site, only its own releases'.
    if (location.hostname !== "bandcamp.com" && url && (viaFrame || new URL(url).origin !== location.origin)) {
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

  // Clicks shown at once and sent behind them (2026-12-22, the discography table): a change that
  // fails is tried again silently, after each of `waits` in turn. Clicking again meanwhile changes
  // what is wanted, and the last click wins.
  // send(item, on, attempt): makes the change, throws if it failed. done(item, on): it's made.
  // failed(item, on, err): given up; `on` is what the release was before.
  function queue({ send, done, failed, waits = [2000, 5000, 15000, 30000, 60000] }) {
    const entries = new Map(); // key: { on, was, busy, wake }

    async function run(key, item, entry) {
      let attempt = 0;
      while (entry.busy) {
        const on = entry.on;
        try {
          await send(item, on, attempt);
        } catch (err) {
          if (entry.on !== on) { attempt = 0; continue; }
          if (attempt >= waits.length) {
            entries.delete(key);
            entry.busy = false;
            failed(item, entry.was, err);
            return;
          }
          await new Promise((resolve) => { // ended early by another click
            entry.wake = resolve;
            setTimeout(resolve, waits[attempt]);
          });
          attempt = entry.on === on ? attempt + 1 : 0;
          continue;
        }
        entry.was = on;
        attempt = 0;
        if (entry.on !== on) continue; // clicked again meanwhile
        entry.busy = false;
        done(item, on);
      }
    }

    return {
      set(key, item, on) {
        const entry = entries.get(key);
        if (entry?.busy) {
          entry.on = on;
          entry.wake?.();
          return;
        }
        const fresh = { on, was: !on, busy: true, wake: null };
        entries.set(key, fresh);
        run(key, item, fresh);
      },
      // A wishlist read from storage, with the clicks it doesn't have yet put in. A click is
      // forgotten once it's made and the stored list has it.
      overlay(list) {
        for (const [key, entry] of entries) {
          if (!entry.busy && list.has(key) === entry.on) entries.delete(key);
          else if (entry.on) list.add(key);
          else list.delete(key);
        }
        return list;
      },
      busy: () => [...entries.values()].some((entry) => entry.busy),
    };
  }

  // Bandcamp's "send as gift" address for a release, to the owner of a wishlist (2026-12-20):
  // the release's URL with action=gift, fan_id and recipient. "" for an address that isn't one.
  function giftLink(releaseUrl, fanId, username) {
    try {
      const url = new URL(releaseUrl, location.href);
      url.searchParams.set("action", "gift");
      url.searchParams.set("fan_id", String(fanId));
      url.searchParams.set("recipient", username);
      return url.href;
    } catch {
      return "";
    }
  }

  globalThis.Wishlist = { set, queue, crumbsIn, giftLink };
})();
