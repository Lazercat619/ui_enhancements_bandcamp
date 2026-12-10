import { extractCodes, mergeCodes, hasLookalikes, lookalikeVariants } from "../lib/codes.js";
import { runChecks, remainingCodes, describe } from "../lib/checker.js";
import { createOcr } from "../lib/ocr.js";

// Checking happens on the plain redeem page. /yum?code=… is only loaded to look up a valid
// code's album, and only when logged in on desktop (see content/yum-main.js).
const YUM_URL = "https://bandcamp.com/yum";
const YUM_TABS = "https://bandcamp.com/yum*";
const BANDCAMP = { origins: ["https://bandcamp.com/*"] };
const CHECK_TIMEOUT_MS = 15000;
const LOAD_TIMEOUT_MS = 30000;

const el = (id) => document.getElementById(id);
const ui = {
  permission: el("permission"), grant: el("grant"),
  drop: el("drop"), dropHint: el("drop-hint"), file: el("file"), urlForm: el("url-form"), url: el("url"),
  ocrProgress: el("ocr-progress"), ocrText: el("ocr-text"),
  codes: el("codes"), summary: el("summary"), flagged: el("flagged"), flaggedList: el("flagged-list"),
  find: el("find"), all: el("all"), stop: el("stop"), run: el("run"),
  found: el("found"), foundCode: el("found-code"), redeem: el("redeem"), listen: el("listen"),
  player: el("player"), albumNote: el("album-note"),
  removed: el("removed"), removedText: el("removed-text"), undo: el("undo"),
  retry: el("retry"), copy: el("copy"), copyStatus: el("copy-status"),
  results: el("results"), resultRows: el("results").tBodies[0],
};

// The hub's Dark mode setting makes this page dark too; off, it follows the system's theme.
Toolkit.follow("darkMode", (s) => document.documentElement.toggleAttribute("data-bct-dark", s.enabled));

// ---- Saved settings and list ------------------------------------------------------------

// The list starts empty each time the page opens; only the retry setting is kept.
const saved = await browser.storage.local.get({ retry: false });
browser.storage.local.remove(["codesText", "unsure"]); // left by versions that kept the list
let unsure = new Set(); // codes OCR was unsure of
ui.codes.value = "";

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => browser.storage.local.set({ retry: ui.retry.checked }), 300);
}

// Wait between requests to Bandcamp, to go easy on it.
const DELAY_MS = 1000;

// ---- The list of codes ------------------------------------------------------------------

const currentCodes = () => extractCodes(ui.codes.value);

function setCodes(codes) {
  ui.codes.value = codes.length ? `${codes.join("\n")}\n` : "";
  listChanged();
}

function listChanged() {
  const codes = currentCodes();
  unsure = new Set(codes.filter((c) => unsure.has(c)));
  ui.summary.textContent = codes.length === 1 ? "1 code" : `${codes.length} codes`;
  const flagged = codes.filter((c) => unsure.has(c) || hasLookalikes(c));
  ui.flaggedList.replaceChildren(...flagged.map((c) => Object.assign(document.createElement("li"), { textContent: c })));
  ui.flagged.hidden = flagged.length === 0;
  save();
}

ui.retry.checked = saved.retry;
ui.retry.addEventListener("change", save);
ui.codes.addEventListener("input", () => { ui.removed.hidden = true; listChanged(); });
listChanged();

// ---- Reading pictures -------------------------------------------------------------------

let ocr = null;
let ocrQueue = Promise.resolve();

function ocrStatus(text, { error = false, progress = null } = {}) {
  ui.ocrText.textContent = text;
  ui.ocrText.classList.toggle("error", error);
  ui.ocrProgress.hidden = progress === null;
  if (progress !== null) ui.ocrProgress.value = progress;
}

/** Reads codes from pictures one after another. They replace what the list held before (codes
 * from the same batch of pictures are combined); the list is cleared only once a picture has
 * been read, so one that can't be read leaves it as it was. */
function readPictures(items) {
  ocrQueue = ocrQueue.then(async () => {
    let first = true;
    for (const { blob, name } of items) {
      try {
        ocr ??= createOcr({ base: browser.runtime.getURL("vendor/tesseract/") });
        ocrStatus(`Reading ${name}…`, { progress: 0 });
        const result = await ocr.read(blob, (fraction, status) =>
          ocrStatus(`Reading ${name}: ${status}…`, { progress: fraction }));
        if (first) {
          ui.removed.hidden = true;
          setCodes([]);
          first = false;
        }
        const before = currentCodes();
        const added = result.codes.filter((c) => !before.includes(c));
        result.unsure.forEach((c) => unsure.add(c));
        setCodes(mergeCodes(before, result.codes));
        ocrStatus(result.codes.length === 0
          ? `No codes found in ${name}. A sharper or closer picture may help.`
          : `Found ${result.codes.length} code${result.codes.length === 1 ? "" : "s"} in ${name}` +
            (added.length < result.codes.length ? ` (${result.codes.length - added.length} already listed).` : "."));
      } catch (err) {
        console.error(err);
        ocrStatus(`Couldn't read ${name}: ${err?.message ?? err}`, { error: true });
      }
    }
  });
  return ocrQueue;
}

const pictureName = (file, fallback) => file.name || fallback;

ui.file.addEventListener("change", () => {
  const files = [...ui.file.files];
  ui.file.value = "";
  readPictures(files.map((f) => ({ blob: f, name: pictureName(f, "the picture") })));
});

document.addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return; // let text paste into the list as usual
  event.preventDefault();
  readPictures(files.map((f) => ({ blob: f, name: "the pasted picture" })));
});

for (const type of ["dragenter", "dragover"]) {
  ui.drop.addEventListener(type, (event) => { event.preventDefault(); ui.drop.classList.add("over"); });
}
for (const type of ["dragleave", "drop"]) {
  ui.drop.addEventListener(type, () => ui.drop.classList.remove("over"));
}
ui.drop.addEventListener("drop", (event) => {
  event.preventDefault();
  const files = [...event.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
  if (files.length) readPictures(files.map((f) => ({ blob: f, name: pictureName(f, "the dropped picture") })));
  else ocrStatus("Drop a picture file here.", { error: true });
});
if (/Android/i.test(navigator.userAgent)) ui.dropHint.hidden = true;

/** Downloads a picture. Asks for access to its site first, if it is on the web. Only https:
 * Mozilla's add-on policies require data from the web to come over an encrypted connection. */
async function fetchPicture(address) {
  const url = new URL(address);
  if (url.protocol === "https:") {
    const origins = [`${url.origin}/*`];
    // permissions.request must come straight from the click, so no await before it.
    const allowed = await browser.permissions.request({ origins });
    if (!allowed) throw new Error(`Yum Code Tester needs your permission to download pictures from ${url.host}.`);
  } else if (url.protocol !== "data:") {
    throw new Error("Save the picture, then choose it with “Read codes from a picture…”.");
  }
  const response = await fetch(url, { credentials: "omit" });
  if (!response.ok) throw new Error(`the site answered ${response.status}`);
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) {
    throw new Error("that address is a web page, not a picture. Open the picture on its own and copy that address.");
  }
  return blob;
}

ui.urlForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const address = ui.url.value.trim();
  if (!address) return;
  let host;
  try { host = new URL(address).host || "the picture"; } catch {
    ocrStatus("That isn't a web address.", { error: true });
    return;
  }
  // Said before anything is asked for: no permission prompt for an address that can't be used.
  if (/^http:/i.test(address)) {
    ocrStatus("Addresses starting with http:// aren't allowed: Mozilla's add-on policies require pictures to come over an encrypted connection. Try the same address with https://, or save the picture and choose it with “Read codes from a picture…”.", { error: true });
    return;
  }
  fetchPicture(address).then(
    (blob) => { ui.url.value = ""; return readPictures([{ blob, name: `the picture from ${host}` }]); },
    (err) => ocrStatus(`Couldn't get the picture: ${err.message}`, { error: true }),
  );
});

// ---- Access to bandcamp.com ---------------------------------------------------------------

async function checkPermission() {
  const ok = await browser.permissions.contains(BANDCAMP);
  ui.permission.hidden = ok;
  return ok;
}
ui.grant.addEventListener("click", () => browser.permissions.request(BANDCAMP).then(checkPermission));
browser.permissions.onAdded.addListener(checkPermission);
browser.permissions.onRemoved.addListener(checkPermission);
checkPermission();

// ---- The Bandcamp tab ---------------------------------------------------------------------

function waitForLoad(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error("the Bandcamp redeem page took too long to load")), LOAD_TIMEOUT_MS);
    // Loaded means Bandcamp's redeem page: a tab just created reports "complete" while it still
    // holds an empty page.
    const loaded = (tab) => tab.status === "complete" && /^https:\/\/bandcamp\.com\/yum/.test(tab.url ?? "");
    const onUpdated = (id, info, tab) => { if (id === tabId && loaded(tab)) done(); };
    const onRemoved = (id) => { if (id === tabId) done(new Error("the Bandcamp tab was closed")); };
    function done(err) {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.tabs.onRemoved.removeListener(onRemoved);
      err ? reject(err) : resolve();
    }
    browser.tabs.onUpdated.addListener(onUpdated, { tabId, properties: ["status", "url"] });
    browser.tabs.onRemoved.addListener(onRemoved);
    browser.tabs.get(tabId).then((tab) => { if (loaded(tab)) done(); }, () => {});
  });
}

/** Makes sure the scripts are running in the tab, and that the page has its code box. */
async function connect(tabId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await browser.tabs.sendMessage(tabId, { type: "yum:ping" }).catch(() => null);
    if (reply) {
      if (reply.ready) return;
      throw new Error("the Bandcamp redeem page has no code box. Open the Bandcamp tab to see why: it may ask you to log in or prove you're human.");
    }
    // A tab opened before Yum Code Tester was installed or updated has no scripts yet.
    try {
      await browser.scripting.executeScript({ target: { tabId }, files: ["content/yum-main.js"], world: "MAIN" });
      await browser.scripting.executeScript({ target: { tabId }, files: ["shared/platform.js", "content/yum-bridge.js"] });
    } catch (err) {
      // Not Bandcamp's page inside, though the address is: unloaded to save memory, restored
      // from a previous session but not loaded yet, or an error page ("Missing host
      // permission for the tab").
      throw new TabUnusable(err.message);
    }
  }
  throw new TabUnusable("couldn't connect to the Bandcamp tab");
}

class TabUnusable extends Error {}

/** The open redeem page, or a new one opened in the background. */
async function yumTab() {
  let [open] = await browser.tabs.query({ url: YUM_TABS });
  if (open?.discarded) {
    await browser.tabs.remove(open.id).catch(() => {});
    open = null;
  }
  const tab = open ?? (await browser.tabs.create({ url: YUM_URL, active: false }));
  try {
    await waitForLoad(tab.id);
    await connect(tab.id);
    return tab;
  } catch (err) {
    // An existing tab that can't be used is replaced, once, by a fresh one.
    if (!open || !(err instanceof TabUnusable)) throw err;
    await browser.tabs.remove(open.id).catch(() => {});
    const fresh = await browser.tabs.create({ url: YUM_URL, active: false });
    await waitForLoad(fresh.id);
    await connect(fresh.id);
    return fresh;
  }
}

// ---- Checking -------------------------------------------------------------------------------

let controller = null;
let bandcampTabId = null;
let undoText = null;

function setRunning(running) {
  ui.find.disabled = ui.all.disabled = running;
  ui.stop.hidden = !running;
  ui.stop.disabled = false;
  ui.codes.readOnly = running;
}

function runStatus(text, error = false) {
  ui.run.textContent = text;
  ui.run.classList.toggle("error", error);
}

const resultRows = new Map(); // code as listed → its row

function fillResultRow(row, result) {
  row.className = { valid: "valid", redeemed: "dim", invalid: "dim" }[result.status] ?? "problem";
  row.cells[0].textContent = result.actual ?? result.code;
  row.cells[1].textContent = describe(result);
}

function addResultRow(result) {
  const row = ui.resultRows.insertRow();
  row.insertCell();
  row.insertCell();
  resultRows.set(result.code, row);
  fillResultRow(row, result);
  ui.results.hidden = false;
}

/** Shows a code's result again after its look-alikes were tried. */
function updateResultRow(result) {
  const row = resultRows.get(result.code);
  if (row) fillResultRow(row, result);
}

// ---- Which album a valid code is for ----------------------------------------------------------

// Only tried on desktop, so skipped on Android.
const canLookUpAlbums = !/Android/i.test(navigator.userAgent);
let listenUrl = null;

// Bandcamp's full-size player: its artwork is a square as wide as the player, then about 122 px
// for the title and controls and 33 px a track for an album's list (up to 10; the list scrolls
// past that), or 115 px for a track. Measured against the real player, 2026-12-08. The height
// follows the player's width, which follows the window.
let playerTracks = null;
function sizePlayer() {
  if (playerTracks == null || ui.player.hidden) return;
  const width = ui.player.getBoundingClientRect().width;
  if (!width) return;
  const below = playerTracks > 1 ? 122 + 33 * Math.min(playerTracks, 10) : 115;
  ui.player.style.height = `${Math.round(width + below)}px`;
}
new ResizeObserver(() => sizePlayer()).observe(ui.player);

function showAlbum(info) {
  ui.albumNote.hidden = true;
  // Without the album page's address, search Bandcamp for it instead.
  listenUrl = !info?.ok ? null : info.page ?? `https://bandcamp.com/search?${new URLSearchParams({
    q: [info.title, info.artist].filter(Boolean).join(" "), item_type: "a",
  })}`;
  ui.listen.textContent = info?.page ? "Open its album page" : "Find the album on Bandcamp";
  ui.listen.title = info?.page
    ? "Opens the album's page on Bandcamp in a new tab, so you can listen to it and read about it before claiming the code. The code isn't redeemed."
    : "Searches Bandcamp for the album in a new tab, since its page couldn't be found. The code isn't redeemed.";
  ui.listen.hidden = !listenUrl;
  ui.player.hidden = !info?.player;
  playerTracks = info?.player ? info.playerTracks ?? 0 : null;
  if (info?.player) {
    ui.player.src = info.player;
    sizePlayer();
  } else ui.player.removeAttribute("src");
  if (!info) return;
  // The player shows the cover, title and artist, so the box doesn't repeat them.
  if (!info.ok) {
    ui.albumNote.textContent = info.reason === "logged-out"
      ? "Log in to Bandcamp in this browser to see which album the code is for."
      : "Couldn't tell which album the code is for.";
    ui.albumNote.hidden = false;
  }
}

/**
 * Looks up which album a valid code is for and shows its player. A list of codes is assumed
 * to be for one album, so one code is enough.
 */
async function lookUpAlbum(tabId, code) {
  runStatus(`Looking up the album for ${code}…`);
  const info = await browser.tabs.sendMessage(tabId, { type: "yum:details", code })
    .catch((err) => ({ ok: false, reason: String(err?.message ?? err) }));
  showAlbum(info);
}

async function run(mode) {
  const codes = currentCodes();
  if (!codes.length) {
    runStatus("Add some codes first.", true);
    return;
  }
  if (!(await checkPermission())) {
    runStatus("Allow access to bandcamp.com first (button at the top).", true);
    return;
  }
  controller = new AbortController();
  setRunning(true);
  ui.found.hidden = ui.removed.hidden = ui.copy.hidden = true;
  ui.copyStatus.textContent = "";
  ui.resultRows.replaceChildren();
  resultRows.clear();
  showAlbum(null);
  ui.results.hidden = true;

  try {
    runStatus("Opening the Bandcamp redeem page…");
    const tab = await yumTab();
    bandcampTabId = tab.id;
    const check = async (code) =>
      (await browser.tabs.sendMessage(tab.id, { type: "yum:check", code, timeoutMs: CHECK_TIMEOUT_MS })) ??
      { status: "unavailable", reason: "the Bandcamp tab didn't answer" };

    let done = 0;
    const { results, stopped } = await runChecks({
      codes,
      mode,
      check,
      delayMs: DELAY_MS,
      signal: controller.signal,
      // If asked, once the list is done, retry codes Bandcamp didn't know with one look-alike
      // character swapped: OCR often misreads 5 and s, 4 and d, l and i.
      variants: ui.retry.checked ? (code) => lookalikeVariants(code) : null,
      onProgress: (code, original) => runStatus(original
        ? `Trying look-alikes of ${original}: ${code}…`
        : `Checking ${code} (${done + 1} of ${codes.length})…`),
      onResult: (result) => { done++; addResultRow(result); },
      onUpdate: updateResultRow,
    });

    // Drop what's used or unknown from the list, keeping a way back.
    const keep = remainingCodes(codes, results);
    const dropped = codes.length - keep.length;
    if (dropped || keep.some((c, i) => c !== codes[i])) {
      undoText = ui.codes.value;
      setCodes(keep);
      ui.removedText.textContent = dropped
        ? `Removed ${dropped} used or unknown code${dropped === 1 ? "" : "s"} from the list.`
        : "Updated the list.";
      ui.removed.hidden = false;
    }

    const valid = results.filter((r) => r.status === "valid").map((r) => r.actual ?? r.code);
    validCodes = valid;
    // Only after Check all has gone through the whole list.
    ui.copy.hidden = !(mode === "all" && stopped === null && valid.length > 0);
    // Check all only finds out which codes are available (the table, and Copy); the valid code's
    // box, with Redeem code and the album's player, is for Find an available code.
    if (valid.length && mode === "first") {
      ui.foundCode.textContent = valid[0];
      ui.redeem.disabled = false;
      ui.found.hidden = false;
      if (canLookUpAlbums) await lookUpAlbum(tab.id, valid[0]);
    }

    const last = results.at(-1);
    if (stopped === "stopped") runStatus(`Stopped after ${results.length} of ${codes.length} codes.`);
    else if (stopped === "unexpected") runStatus(`Stopped at ${last.code}: ${describe(last)}.`, true);
    else if (mode === "all") {
      const problems = results.filter((r) => !["valid", "redeemed", "invalid"].includes(r.status)).length;
      runStatus(`Checked ${results.length} codes: ${valid.length} valid` +
        (problems ? `, ${problems} couldn't be checked (left in the list to try again).` : "."), problems > 0);
    }
    else if (!valid.length) runStatus(`None of the ${results.length} codes were available.`);
    else runStatus(`Found a valid code after checking ${results.length} of ${codes.length}.`);
  } catch (err) {
    console.error(err);
    runStatus(`Couldn't check: ${err?.message ?? err}`, true);
  } finally {
    controller = null;
    setRunning(false);
  }
}

ui.find.addEventListener("click", () => run("first"));
ui.all.addEventListener("click", () => run("all"));
ui.stop.addEventListener("click", () => {
  controller?.abort();
  ui.stop.disabled = true;
  runStatus("Stopping…");
});
/**
 * The redeem page to redeem on: the tab the check ran in if it is still open on the redeem
 * page, otherwise another redeem page tab, or a new one if it was closed.
 */
async function redeemTab() {
  const tab = bandcampTabId == null ? null : await browser.tabs.get(bandcampTabId).catch(() => null);
  if (tab && /^https:\/\/bandcamp\.com\/yum(?:[?#]|$)/.test(tab.url ?? "")) {
    try {
      await waitForLoad(tab.id);
      await connect(tab.id);
      return tab;
    } catch { /* fall back to another tab */ }
  }
  return yumTab();
}

// Presses Redeem on the Bandcamp tab, after the page checks the code once more, then shows
// that tab, where Bandcamp opens the download page.
ui.redeem.addEventListener("click", async () => {
  const code = ui.foundCode.textContent;
  if (!code) return;
  ui.redeem.disabled = ui.find.disabled = ui.all.disabled = true;
  runStatus(`Redeeming ${code}…`);
  try {
    let result;
    try {
      const tab = await redeemTab();
      bandcampTabId = tab.id;
      result = await browser.tabs.sendMessage(tab.id, { type: "yum:redeem", code, timeoutMs: CHECK_TIMEOUT_MS });
    } catch (err) {
      result = { status: "unavailable", reason: String(err?.message ?? err) };
    }
    if (result?.status !== "redeeming") {
      runStatus(`Didn't redeem ${code}: ${describe({ code, ...result })}.`, true);
      ui.redeem.disabled = false;
      return;
    }
    runStatus(`Redeemed ${code}. Bandcamp is opening the download page in the Bandcamp tab.`);
    setCodes(currentCodes().filter((c) => c !== code));
    const tab = await browser.tabs.update(bandcampTabId, { active: true }).catch(() => null);
    if (tab && browser.windows) browser.windows.update(tab.windowId, { focused: true }).catch(() => {});
  } finally {
    ui.find.disabled = ui.all.disabled = false;
  }
});
ui.listen.addEventListener("click", () => {
  if (listenUrl) browser.tabs.create({ url: listenUrl, active: true });
});
// The valid codes from the last run, one per line.
let validCodes = [];
ui.copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(`${validCodes.join("\n")}\n`);
    ui.copyStatus.textContent = "Copied.";
  } catch (err) {
    ui.copyStatus.textContent = `Couldn't copy: ${err?.message ?? err}`;
  }
});
ui.undo.addEventListener("click", () => {
  if (undoText === null) return;
  ui.codes.value = undoText;
  undoText = null;
  ui.removed.hidden = true;
  listChanged();
});

// ---- Found by the toolbar button --------------------------------------------------------------

Platform.onMessage((message) => {
  if (message?.type === "app:where") {
    return browser.tabs.getCurrent().then((tab) => ({ tabId: tab.id, windowId: tab.windowId }));
  }
});
