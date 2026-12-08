// The hub: the toolbar button's page. Opens the tools and turns the page features on and off.
// Settings are saved as they change; the content scripts follow them (features/settings.js).

const BANDCAMP = { origins: ["https://bandcamp.com/*", "https://*.bandcamp.com/*"] };
const el = (id) => document.getElementById(id);

el("open-sifter").addEventListener("click", () => browser.runtime.sendMessage({ type: "open:sifter" }));

// ---- Feature settings ----------------------------------------------------------------------

const settings = await Toolkit.load();

function show(form) {
  const values = settings[form.dataset.feature];
  for (const input of form.elements) {
    if (!input.name) continue;
    const value = values[input.name];
    if (input.type === "checkbox") input.checked = Boolean(value);
    else if (input.type === "radio") input.checked = input.value === value;
    else input.value = value;
    if (input.type === "range") {
      input.closest(".size").querySelector("output").textContent = input.dataset.unit === "ms" ? `${value / 1000} s` : input.dataset.unit === "days" ? `${value} days` : `${value} px`;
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
    const id = form.dataset.feature;
    settings[id][input.name] = value;
    show(form);
    Toolkit.update(id, { [input.name]: value });
  });
}

// Another hub tab may change them too.
Toolkit.watch((all) => {
  Object.assign(settings, all);
  document.querySelectorAll("form[data-feature]").forEach(show);
});

// ---- Collection cache --------------------------------------------------------------------------

async function showCollectionCache() {
  const all = await browser.storage.local.get(null);
  const caches = Object.entries(all).filter(([key]) => key.startsWith("collection:")).map(([, value]) => value);
  const items = caches.reduce((sum, c) => sum + (c.items?.length ?? 0), 0);
  const latest = Math.max(0, ...caches.map((c) => c.fetched ?? 0));
  el("collection-cache").textContent = caches.length
    ? `Cached: ${items.toLocaleString()} items, updated ${new Date(latest).toLocaleString()}.`
    : "No collection cached.";
  el("clear-collection").disabled = !caches.length;
}
el("clear-collection").addEventListener("click", async () => {
  const keys = Object.keys(await browser.storage.local.get(null)).filter((key) => key.startsWith("collection:"));
  await browser.storage.local.remove(keys);
});
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((key) => key.startsWith("collection:"))) showCollectionCache();
});
showCollectionCache();

// Other caches, each cleared on its own (your collection's cache above is kept), and read again
// when next needed. Each button (data-clear-cache) clears the keys starting with its prefixes.
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const CACHES = {
  // Release details: discography table, prices, the player. Genres read stay (key "genres").
  "release:": {
    prefixes: ["release:"],
    text: ([n]) => (n ? `Cached: details of ${plural(n, "release")} (also used for prices and the player).` : "No release details cached."),
  },
  // Other fans: their profiles (supporter cards), their collections (toolkit view, read-only)
  // and the artists and genres they follow (the following tab).
  "fan:": {
    prefixes: ["fan:", "othercollection:", "otherfollowing:", "otherfollowedgenres:"],
    text: ([profiles, collections, following, genres]) => (profiles || collections || following || genres
      ? `Cached: ${plural(profiles, "fan profile")}, ${collections === 1 ? "1 other fan's collection" : `${collections.toLocaleString()} other fans' collections`}, ${following === 1 ? "1 other fan's followed artists" : `${following.toLocaleString()} other fans' followed artists`}, ${genres === 1 ? "1 other fan's followed genres" : `${genres.toLocaleString()} other fans' followed genres`}.`
      : "No other fans' data cached."),
  },
};
const allPrefixes = Object.values(CACHES).flatMap((c) => c.prefixes);
async function showOtherCaches() {
  const keys = Object.keys(await browser.storage.local.get(null));
  for (const [id, cache] of Object.entries(CACHES)) {
    const counts = cache.prefixes.map((p) => keys.filter((key) => key.startsWith(p)).length);
    document.querySelector(`[data-cache-status="${id}"]`).textContent = cache.text(counts);
    document.querySelector(`[data-clear-cache="${id}"]`).disabled = !counts.some(Boolean);
  }
}
for (const button of document.querySelectorAll("[data-clear-cache]")) {
  button.addEventListener("click", async () => {
    const { prefixes } = CACHES[button.dataset.clearCache];
    const keys = Object.keys(await browser.storage.local.get(null)).filter((key) => prefixes.some((p) => key.startsWith(p)));
    await browser.storage.local.remove(keys);
  });
}
let otherCachesTimer = null;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(changes).some((key) => allPrefixes.some((p) => key.startsWith(p)))) return;
  clearTimeout(otherCachesTimer); // a scan saves many releases in a row: count once they settle
  otherCachesTimer = setTimeout(showOtherCaches, 300);
});
showOtherCaches();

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
