// Runs in the page's own context on https://bandcamp.com/yum, so it can reach the page's
// Knockout view model and jQuery. It types a code into the code box the way a person would,
// which makes the page check it (POST /api/codes/1/verify). Redeeming is a separate request
// that only the page's Redeem button sends; this script presses it only when asked to redeem
// a code (the "Redeem code" button in Yum Code Tester), and only after checking the code again.
//
// For a valid code it can also look up which album the code is for, by loading /yum?code=…
// in the background. Logged in, that redirects to "add this to your collection?" with the
// album's cover, title and artist, and the code stays valid until Yes or No is pressed
// (tested 2026-12-06). Logged out it may go straight to the download, so it never loads it then.
(() => {
  if (window.__codeSifterMain) return;
  window.__codeSifterMain = true;

  const REQUEST = "codesifter:check";
  const RESULT = "codesifter:result";
  const VERIFY_URL = /\/api\/codes\/1\/verify(?:[?#]|$)/;

  function findField() {
    const input = document.getElementById("code-input");
    const ko = window.ko;
    const $ = window.jQuery;
    if (!input) return { error: "the code box is missing" };
    if (!ko || typeof ko.dataFor !== "function") return { error: "Knockout is missing" };
    if (!$) return { error: "jQuery is missing" };
    const field = ko.dataFor(input)?.code;
    if (!field || !["value", "state", "errorKey"].every((k) => typeof field[k] === "function")) {
      return { error: "the code box works differently than expected" };
    }
    return { field, $ };
  }

  function classify(json, httpStatus, field) {
    if (json.ok === true) {
      const state = field.state();
      return state === "check" && !field.errorKey()
        ? { status: "valid" }
        : { status: "unexpected", reason: `Bandcamp accepted the code, but the page shows state "${state}"` };
    }
    const errors = Array.isArray(json.errors) ? json.errors : [];
    const reason = (errors.find((e) => e && e.field === "code") || errors[0])?.reason;
    if (!reason) {
      return { status: "unexpected", reason: json.error ? `error "${json.error}"` : `HTTP ${httpStatus}` };
    }
    if (reason === "invalid.already_redeemed") return { status: "redeemed", reason };
    if (reason === "invalid.unknown_error") return { status: "unexpected", reason };
    // A bare "invalid" is what Bandcamp answered for a misread real code (2026-12-08), where a
    // made-up one got "invalid.promo_not_found".
    if (reason === "invalid" || reason.startsWith("invalid.")) return { status: "invalid", reason };
    return { status: "unexpected", reason };
  }

  // ---- Checking a code ---------------------------------------------------------------------

  // ---- Which album a code is for ----------------------------------------------------------

  function loggedIn() {
    try {
      const context = JSON.parse(document.querySelector("page-footer")?.getAttribute("page-context") || "null");
      if (typeof context?.identity?.isLoggedIn === "boolean") return context.identity.isLoggedIn;
    } catch { /* fall through */ }
    return false;
  }

  const clean = (el) => el?.textContent.replace(/\s+/g, " ").trim() || null;

  // The album or track id, from the page's download link: { type: "album" | "track", id }.
  function itemId(downloadHref, base) {
    try {
      const params = new URL(downloadHref, base).searchParams;
      const id = params.get("id");
      const type = ["album", "track"].includes(params.get("type")) ? params.get("type") : null;
      return type && /^\d+$/.test(id ?? "") ? { type, id } : null;
    } catch {
      return null;
    }
  }

  // Bandcamp's "slim" embedded player (size=small, 42 px high) for an album or track.
  const slimPlayerPath = ({ type, id }) =>
    `/EmbeddedPlayer/${type}=${id}/size=small/bgcol=ffffff/linkcol=0687f5/transparent=true/`;

  // Bandcamp's full-size embedded player (size=large, big artwork), with the track list for an
  // album. Its height depends on its width, so the page sizes it from the track count.
  const playerPath = ({ type, id }) =>
    `/EmbeddedPlayer/${type}=${id}/size=large/bgcol=ffffff/linkcol=0687f5/` +
    `${type === "album" ? "tracklist=true" : "tracklist=false"}/transparent=true/`;

  // The embedded player page names the album's own page as "linkback" in its data, and lists
  // its tracks: { page, tracks }.
  async function albumPage(item) {
    try {
      const response = await fetch(slimPlayerPath(item), { credentials: "omit" });
      if (!response.ok) return { page: null, tracks: 0 };
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const data = JSON.parse(doc.querySelector("[data-player-data]")?.dataset.playerData ?? "null");
      const tracks = Array.isArray(data?.tracks) ? data.tracks.length : 0;
      try {
        const url = new URL(data?.linkback ?? "");
        return { page: url.protocol === "https:" ? url.href : null, tracks };
      } catch {
        return { page: null, tracks };
      }
    } catch {
      return { page: null, tracks: 0 };
    }
  }

  /** Reads the "add this to your collection?" page. */
  function readCollectionPage(doc, base) {
    const box = doc.getElementById("collection-add");
    if (!box) return null;
    const title = clean(box.querySelector(".tralbum-title"));
    if (!title) return null;
    const by = [...box.querySelectorAll(".redeem-item-info > *")].map(clean).find((t) => /^by\s/i.test(t ?? ""));
    const art = box.querySelector(".redeem-item img")?.getAttribute("src");
    const download = box.querySelector('a[href*="/download?"]')?.getAttribute("href");
    let artUrl = null;
    try { artUrl = art ? new URL(art, base).href : null; } catch { /* ignore */ }
    return {
      title,
      artist: by ? by.replace(/^by\s+/i, "") : null,
      art: artUrl?.startsWith("https://") ? artUrl : null,
      item: download ? itemId(download, base) : null,
    };
  }

  async function details(code) {
    if (!loggedIn()) return { ok: false, reason: "logged-out" };
    const response = await fetch(`/yum?code=${encodeURIComponent(code)}`, { credentials: "same-origin" });
    if (!response.ok) return { ok: false, reason: `HTTP ${response.status}` };
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    const found = readCollectionPage(doc, response.url);
    if (!found) return { ok: false, reason: "not-found" };
    const { item, ...info } = found;
    const { page, tracks } = item ? await albumPage(item) : { page: null, tracks: 0 };
    return {
      ok: true,
      ...info,
      page,
      player: item ? `https://bandcamp.com${playerPath(item)}` : null,
      playerTracks: item ? (item.type === "album" ? tracks : 1) : null,
    };
  }

  // ---- Checking a code ---------------------------------------------------------------------

  function check(code, timeoutMs) {
    const found = findField();
    if (found.error) return Promise.resolve({ status: "unavailable", reason: found.error });
    const { field, $ } = found;

    return new Promise((resolve) => {
      let timer;
      const finish = (result) => {
        clearTimeout(timer);
        $(document).off("ajaxComplete", onAjax);
        resolve(result);
      };
      // jQuery fires ajaxComplete after the page's own success handler has updated the view model.
      function onAjax(_event, xhr, settings) {
        if (!VERIFY_URL.test(settings?.url || "")) return;
        let sent;
        try { sent = JSON.parse(settings.data).code; } catch { return; }
        if (sent !== code) return;
        let json;
        try { json = JSON.parse(xhr.responseText); } catch {
          finish({ status: "unexpected", reason: `HTTP ${xhr.status}, not JSON` });
          return;
        }
        // The page's Crumb helper fetches a fresh security token and asks again; wait for that answer.
        if (json.error === "invalid_crumb") return;
        finish(classify(json, xhr.status, field));
      }
      $(document).on("ajaxComplete", onAjax);
      timer = setTimeout(() => finish({ status: "timeout", reason: `no answer in ${timeoutMs / 1000} s` }), timeoutMs);
      // Clear first, so asking about the same code again still triggers a check.
      field.value("");
      field.value(code);
      if (field.state() !== "loading") {
        finish({ status: "unexpected", reason: "the page did not start checking the code" });
      }
    });
  }

  // ---- Redeeming a code (only when the person asks) --------------------------------------

  async function redeem(code, timeoutMs) {
    const checked = await check(code, timeoutMs);
    if (checked.status !== "valid") return checked;
    const button = document.querySelector('#redeem-form button[type="submit"]');
    if (!button || button.disabled) return { status: "unavailable", reason: "the Redeem button is missing or disabled" };
    // The page then sends the redeem request and goes to the download page.
    button.click();
    return { status: "redeeming" };
  }

  document.addEventListener(REQUEST, async (event) => {
    let id;
    let result;
    try {
      const request = JSON.parse(event.detail);
      id = request.id;
      if (request.action === "details") {
        result = await details(request.code).catch((err) => ({ ok: false, reason: String(err) }));
      } else if (request.action === "redeem") {
        result = await redeem(request.code, request.timeoutMs);
      } else {
        result = await check(request.code, request.timeoutMs);
      }
    } catch (err) {
      result = { status: "unexpected", reason: String(err) };
    }
    document.dispatchEvent(new CustomEvent(RESULT, { detail: JSON.stringify({ id, result }) }));
  });
})();
