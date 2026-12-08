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

  // key: "a123" / "t456"; url: the release page; on: add (true) or remove (false).
  async function set({ fanId, key, bandId, url, on }) {
    const endpoint = on ? "collect_item_cb" : "uncollect_item_cb";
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
      if (answer.ok === true) return { bandId };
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
