// The hub: the toolbar button's page. Opens the tools and turns the page features on and off.
// Settings are saved as they change; the content scripts follow them (features/settings.js).

const BANDCAMP = { origins: ["https://bandcamp.com/*", "https://*.bandcamp.com/*"] };
const el = (id) => document.getElementById(id);

el("open-sifter").addEventListener("click", () => browser.runtime.sendMessage({ type: "open:sifter" }));

// ---- Feature settings ----------------------------------------------------------------------

const settings = await Toolkit.load();

// The Dark mode setting makes this page dark too (as on Code Sifter's); off, it follows the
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
  form.dataset.view = values.view;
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

// ---- Cached data -------------------------------------------------------------------------------

// Each kind of cache in the "Cached data" section, cleared on its own and read again when next
// needed (other fans' data also when older than the keep setting: background/cache-expiry.js): its keys (by prefix) in storage.local, what's in it, and how much room it takes (the
// stored JSON's size, near enough). Genres read (key "genres"), folders, order, favorites and
// plays aren't caches: never cleared here.
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const CACHES = {
  // Your own collection and wishlist (the toolkit view).
  "collection:": {
    prefixes: ["collection:", "wishlistview:", "cvmeta:collection:", "cvmeta:wishlistview:"], // cvmeta: the view's "a cache exists" marker
    text: (_counts, values) => {
      const items = values.reduce((sum, c) => sum + (c.items?.length ?? 0), 0);
      const latest = Math.max(0, ...values.map((c) => c.fetched ?? 0));
      return values.length ? `${plural(items, "item")}, updated ${new Date(latest).toLocaleString()}` : "Nothing cached";
    },
  },
  // Release details: discography table, prices, the player.
  "release:": {
    prefixes: ["release:"],
    text: ([n]) => (n ? `${plural(n, "release")}` : "Nothing cached"),
  },
  // Other fans: their profiles (supporter cards), their collections (toolkit view, read-only)
  // and the artists and genres they follow (the following tab); and artists (artist cards).
  "fan:": {
    prefixes: ["fan:", "othercollection:", "otherfollowing:", "otherfollowedgenres:", "artist:", "cvmeta:othercollection:"],
    text: ([profiles, collections, following, genres, artists]) => {
      const parts = [
        profiles && plural(profiles, "profile"),
        artists && plural(artists, "artist"),
        collections && plural(collections, "collection"),
        following && `${plural(following, "list")} of followed artists`,
        genres && `${plural(genres, "list")} of followed genres`,
      ].filter(Boolean);
      return parts.length ? parts.join(", ") : "Nothing cached";
    },
  },
};
const allPrefixes = Object.values(CACHES).flatMap((c) => c.prefixes);
const encoder = new TextEncoder();
function size(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
async function showCaches() {
  const all = await browser.storage.local.get(null);
  const entries = Object.entries(all);
  for (const [id, cache] of Object.entries(CACHES)) {
    const mine = entries.filter(([key]) => cache.prefixes.some((p) => key.startsWith(p)));
    const counts = cache.prefixes.map((p) => mine.filter(([key]) => key.startsWith(p)).length);
    const bytes = mine.reduce((sum, [key, value]) => sum + encoder.encode(key + JSON.stringify(value)).length, 0);
    const text = cache.text(counts, mine.map(([, value]) => value));
    document.querySelector(`[data-cache-status="${id}"]`).textContent = mine.length ? `${text} · ${size(bytes)}` : text;
    document.querySelector(`[data-clear-cache="${id}"]`).disabled = !mine.length;
  }
}
for (const button of document.querySelectorAll("[data-clear-cache]")) {
  button.addEventListener("click", async () => {
    const { prefixes } = CACHES[button.dataset.clearCache];
    const keys = Object.keys(await browser.storage.local.get(null)).filter((key) => prefixes.some((p) => key.startsWith(p)));
    await browser.storage.local.remove(keys);
  });
}
let cachesTimer = null;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(changes).some((key) => allPrefixes.some((p) => key.startsWith(p)))) return;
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
