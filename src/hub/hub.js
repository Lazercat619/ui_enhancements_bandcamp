// The hub: the toolbar button's page. Opens the tools and turns the page features on and off.
// Settings are saved as they change; the content scripts follow them (features/settings.js).

const BANDCAMP = { origins: ["https://bandcamp.com/*", "https://*.bandcamp.com/*"] };
const el = (id) => document.getElementById(id);

// The extension's version (from manifest.json), under the title.
el("version").textContent = `Version ${browser.runtime.getManifest().version}`;

el("open-sifter").addEventListener("click", () => browser.runtime.sendMessage({ type: "open:sifter" }));
el("open-collection-cache").addEventListener("click", () => browser.runtime.sendMessage({ type: "open:collection-cache" }));
el("open-cached-lists").addEventListener("click", () => browser.runtime.sendMessage({ type: "open:cached-lists" }));

// ---- Feature settings ----------------------------------------------------------------------

const settings = await Toolkit.load();

// The Dark mode setting makes this page dark too (as on Yum Code Tester's); off, it follows the
// system's theme. The rules are in ../app/app.css.
Toolkit.follow("darkMode", (s) => document.documentElement.toggleAttribute("data-bct-dark", s.enabled));

// An input may belong to another feature than its card's (data-feature on the input).
const featureOf = (input, form) => input.dataset.feature ?? form.dataset.feature;

function show(form) {
  const values = settings[form.dataset.feature];
  for (const input of form.elements) {
    if (!input.name) continue;
    const value = settings[featureOf(input, form)][input.name];
    if (input.type === "checkbox") input.checked = Boolean(value);
    else if (input.type === "radio") input.checked = input.value === value;
    else input.value = value;
    if (input.type === "range") {
      input.closest(".size").querySelector("output").textContent = input.dataset.unit === "ms" ? `${value / 1000} s` : input.dataset.unit === "days" ? `${value} days` : input.dataset.unit === "months" ? `${value} month${value === 1 ? "" : "s"}` : `${value} px`;
    }
  }
  const options = form.querySelector("fieldset"); // a feature's own options, if it has any
  if (options) options.disabled = !values.enabled;
}

for (const form of document.querySelectorAll("form[data-feature]")) {
  show(form);
  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("input", (event) => {
    const input = event.target;
    if (!input.name) return;
    const value = input.type === "checkbox" ? input.checked : input.type === "range" ? Number(input.value) : input.value;
    const id = featureOf(input, form);
    const changes = { [input.name]: value };
    // Turning the discography layout on starts it in the Table layout.
    if (id === "discographyTable" && input.name === "enabled" && value) changes.view = "table";
    Object.assign(settings[id], changes);
    show(form);
    Toolkit.update(id, changes);
  });
}

// Another hub tab may change them too.
Toolkit.watch((all) => {
  Object.assign(settings, all);
  document.querySelectorAll("form[data-feature]").forEach(show);
});

// ---- Disliked artists and labels (shared/disliked.js) -----------------------------------------

// A compact list: a line with the counts, opening to the names, each a link to the artist's or
// label's page with a × to remove it at once (adding it back is one click on their page).
const dislikedNames = new Intl.Collator(undefined, { sensitivity: "base" });
function showDisliked(list) {
  const entries = Object.entries(list).sort(([, a], [, b]) => dislikedNames.compare(a.name || "", b.name || ""));
  const labels = entries.filter(([, e]) => e.label).length;
  const artists = entries.length - labels;
  el("disliked-summary").textContent = entries.length
    ? [artists && plural(artists, "artist"), labels && plural(labels, "label")].filter(Boolean).join(", ")
    : "none";
  el("disliked-empty").hidden = entries.length > 0;
  el("disliked-list").replaceChildren(...entries.map(([id, entry]) => {
    const li = document.createElement("li");
    const name = entry.name || `#${id}`;
    const link = document.createElement(entry.url ? "a" : "span");
    if (entry.url) {
      link.href = entry.url;
      link.target = "_blank";
      link.rel = "noopener";
    }
    link.textContent = name;
    li.append(link);
    if (entry.label) {
      const tag = document.createElement("span");
      tag.className = "chip-tag";
      tag.textContent = "label";
      li.append(tag);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "chip-remove";
    remove.textContent = "×";
    remove.title = `Remove ${name} from the disliked list`;
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () => Disliked.remove(id));
    li.append(remove);
    return li;
  }));
}
Disliked.load().then(showDisliked);
Disliked.watch(showDisliked);

// ---- Edit playlists (docs/plan-playlists.md, background/playlists.js) --------------------------

// The Subsonic login: read when the switch is turned on, and made when you have none (turning
// the switch on is the request). With the switch already on, the state is only read; a missing
// login (revoked on Bandcamp since) then gets a Generate button: never made without a click.
const plLogin = el("pl-login");
const plSwitch = document.querySelector('#playlists-card input[name="enabled"]');
function showLogin(parts, error = false) {
  plLogin.hidden = !parts;
  plLogin.replaceChildren(...[parts ?? []].flat());
  plLogin.classList.toggle("error", error);
}
async function setUpPlaylists(generate) {
  showLogin(generate ? "Checking your Subsonic login on Bandcamp…" : "Checking your Subsonic login…");
  const answer = await browser.runtime.sendMessage({ type: "playlist:setup", generate }).catch((err) => ({ error: err.message }));
  if (!settings.playlists.enabled) return showLogin(null);
  if (answer?.error) return showLogin(`Couldn't check your Subsonic login: ${answer.error}`, true);
  if (answer.state === "logged-out") {
    Object.assign(settings.playlists, { enabled: false });
    show(el("playlists-card"));
    await Toolkit.update("playlists", { enabled: false });
    return showLogin("Log in to Bandcamp in this browser, then turn this on again.", true);
  }
  if (answer.state === "none") {
    const make = document.createElement("button");
    make.type = "button";
    make.textContent = "Generate";
    make.addEventListener("click", () => setUpPlaylists(true));
    return showLogin(["You have no Subsonic login on Bandcamp (it was revoked?). ", make, " makes one, as the Generate button on Bandcamp's settings page does."], true);
  }
  const settingsLink = document.createElement("a");
  settingsLink.href = "https://bandcamp.com/settings?pane=fan";
  settingsLink.target = "_blank";
  settingsLink.rel = "noopener";
  settingsLink.textContent = "Bandcamp's settings page";
  showLogin(answer.generated
    ? ["Made a Subsonic login for you. It's also on ", settingsLink, " (Fan → Subsonic), for apps like Feishin."]
    : ["Using your Subsonic login from ", settingsLink, "."]);
}
plSwitch.addEventListener("change", () => (plSwitch.checked ? setUpPlaylists(true) : showLogin(null)));
if (settings.playlists.enabled) setUpPlaylists(false);

// Backups: storage.local "playlistBackup:<id>", one per playlist, newest first, each with
// Restore and ×. Restore asks first, with the playlist's track count now and the backup's.
const BACKUP = "playlistBackup:";
const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
async function showBackups() {
  const all = await browser.storage.local.get(null);
  const backups = Object.entries(all).filter(([key]) => key.startsWith(BACKUP)).map(([, b]) => b).sort((a, b) => b.at - a.at);
  el("pl-backups-summary").textContent = backups.length ? plural(backups.length, "playlist") : "none";
  el("pl-backup-list").replaceChildren(...backups.map((backup) => {
    const li = document.createElement("li");
    const text = document.createElement("div");
    const name = document.createElement("b");
    name.textContent = backup.name || backup.id;
    const note = document.createElement("span");
    note.className = "muted pl-note";
    note.textContent = `${when(backup.at)}, ${backup.note}: ${plural(backup.tracks?.length ?? 0, "track")}`;
    const result = document.createElement("span");
    result.className = "pl-result";
    result.setAttribute("aria-live", "polite");
    text.append(name, note, result);
    const restore = document.createElement("button");
    restore.type = "button";
    restore.textContent = "Restore";
    restore.title = backup.kind === "deleted" ? "Make it again, as a new private playlist" : "Put the playlist back as it was then";
    restore.addEventListener("click", () => restoreBackup(backup, restore, result));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "chip-remove";
    remove.textContent = "×";
    remove.title = `Remove this backup of ${backup.name}`;
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () => {
      if (confirm(`Remove the backup of “${backup.name}” from ${when(backup.at)}? The playlist itself isn't changed.`)) browser.storage.local.remove(BACKUP + backup.id);
    });
    li.append(text, restore, remove);
    return li;
  }));
}
async function restoreBackup(backup, button, result) {
  button.disabled = true;
  result.className = "pl-result muted";
  result.textContent = "Reading the playlist…";
  const now = await browser.runtime.sendMessage({ type: "playlist:get", id: backup.id }).catch((err) => ({ error: err.message }));
  const tracks = plural(backup.tracks?.length ?? 0, "track");
  let question;
  if (now?.code === "not-found") question = `“${backup.name}” doesn't exist on Bandcamp any more. Make it again as a new private playlist with the backup's ${tracks}?`;
  else if (now?.error) {
    button.disabled = false;
    result.className = "pl-result error";
    result.textContent = now.error;
    return;
  } else question = `Restore “${backup.name}” to how it was on ${when(backup.at)}? It has ${plural(now.songs.length, "track")} now; the backup has ${tracks}. (Its state now is backed up first, so restoring again undoes this.)`;
  if (!confirm(question)) {
    button.disabled = false;
    result.textContent = "";
    return;
  }
  result.textContent = "Restoring…";
  const answer = await browser.runtime.sendMessage({ type: "playlist:restore", id: backup.id }).catch((err) => ({ error: err.message }));
  button.disabled = false;
  result.className = answer?.error ? "pl-result error" : "pl-result";
  result.textContent = answer?.error ?? (answer.recreated ? "Made again, as a new private playlist." : "Restored.");
}
showBackups();
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((key) => key.startsWith(BACKUP))) showBackups();
});

// ---- Cached data -------------------------------------------------------------------------------

// The two caches of the "Cached data" section (shared/cache-kinds.js): your data, never removed
// by age, and other data, removed once unused (background/cache-expiry.js). Which entries are in
// which is decided from what's stored now (a release you wishlist becomes your data), so the
// counts and sizes are worked out from all of storage.local each time (the stored JSON's size,
// near enough). Settings, marks, orders, folders, favorites, plays and the like aren't caches:
// never cleared here.
const plural = (n, word, words = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : words}`;
const encoder = new TextEncoder();
function size(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
const count = (keys, prefix) => keys.filter((key) => key.startsWith(prefix)).length;
const CACHES = {
  mine: {
    name: "your data",
    text: (keys, all) => {
      const items = keys.filter((k) => k.startsWith("collection:") || k.startsWith("wishlistview:"))
        .reduce((sum, k) => sum + (all[k]?.items?.length ?? 0), 0);
      const releases = keys.filter((k) => k.startsWith("newReleases:")).reduce((sum, k) => sum + Object.keys(all[k]?.items ?? {}).length, 0);
      return [
        items && `${plural(items, "item")} in your collection and wishlist`,
        releases && plural(releases, "new release"),
        count(keys, "release:") && `details of ${plural(count(keys, "release:"), "release")}`,
        count(keys, "artist:") && plural(count(keys, "artist:"), "artist"),
      ].filter(Boolean);
    },
  },
  others: {
    name: "other data",
    text: (keys) => [
      count(keys, "othercollection:") && plural(count(keys, "othercollection:"), "fan's collection", "fans' collections"),
      count(keys, "otherwishlist:") && plural(count(keys, "otherwishlist:"), "fan's wishlist", "fans' wishlists"),
      count(keys, "fan:") && plural(count(keys, "fan:"), "fan profile"),
      (count(keys, "otherfollowing:") + count(keys, "otherfollowedgenres:")) && plural(count(keys, "otherfollowing:") + count(keys, "otherfollowedgenres:"), "list") + " of followed artists and genres",
      count(keys, "release:") && `details of ${plural(count(keys, "release:"), "release")}`,
      count(keys, "artist:") && plural(count(keys, "artist:"), "artist"),
    ].filter(Boolean),
  },
};
const bytesOf = (all, keys) => keys.reduce((sum, key) => sum + encoder.encode(key + JSON.stringify(all[key])).length, 0);
async function showCaches() {
  const all = await browser.storage.local.get(null);
  const kinds = CacheKinds.classify(all);
  for (const [id, cache] of Object.entries(CACHES)) {
    const keys = kinds[id];
    const parts = cache.text(keys, all);
    const text = keys.length ? `${parts.length ? parts.join(", ") : plural(keys.length, "entry", "entries")} · ${size(bytesOf(all, keys))}` : "Nothing cached";
    document.querySelector(`[data-cache-status="${id}"]`).textContent = text;
    document.querySelector(`[data-clear-cache="${id}"]`).disabled = !keys.length;
  }
}
// Asks first, with the size: your data can take minutes to read again.
for (const button of document.querySelectorAll("[data-clear-cache]")) {
  button.addEventListener("click", async () => {
    const id = button.dataset.clearCache;
    const all = await browser.storage.local.get(null);
    const keys = CacheKinds.classify(all)[id];
    if (!keys.length) return;
    const question = id === "mine"
      ? `Clear your data (${size(bytesOf(all, keys))})? Your collection, wishlist and new releases are read again from Bandcamp when next needed, which can take a few minutes. The new releases list starts again from your feed. Orders, folders, marks and favorites are kept.`
      : `Clear other data (${size(bytesOf(all, keys))})? It's read again from Bandcamp when next needed.`;
    if (!confirm(question)) return;
    await browser.storage.local.remove(keys);
  });
}
let cachesTimer = null;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(changes).some((key) => CacheKinds.isCache(key))) return;
  clearTimeout(cachesTimer); // a scan saves many releases in a row: count once they settle
  cachesTimer = setTimeout(showCaches, 300);
});
showCaches();

// ---- Access to Bandcamp ----------------------------------------------------------------------

async function checkPermission() {
  el("permission").hidden = await browser.permissions.contains(BANDCAMP);
}
el("grant").addEventListener("click", () => browser.permissions.request(BANDCAMP).then(checkPermission));
browser.permissions.onAdded.addListener(checkPermission);
browser.permissions.onRemoved.addListener(checkPermission);
checkPermission();

// ---- Found by the toolbar button ---------------------------------------------------------------

Platform.onMessage((message) => {
  if (message?.type === "hub:where") {
    return browser.tabs.getCurrent().then((tab) => ({ tabId: tab.id, windowId: tab.windowId }));
  }
});
