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
  form.querySelector("fieldset").disabled = !values.enabled;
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

// Other caches, each cleared on its own (your collection's cache above is kept):
// "release:" release details (discography table, prices, player), "fan:" other fans' profiles
// (supporter cards). Both are read again when next needed.
const CACHES = {
  "release:": (n) => (n ? `Cached: details of ${n.toLocaleString()} release${n === 1 ? "" : "s"} (also used for prices and the player).` : "No release details cached."),
  "fan:": (n) => (n ? `Cached: ${n.toLocaleString()} fan profile${n === 1 ? "" : "s"}.` : "No fan profiles cached."),
};
async function showOtherCaches() {
  const keys = Object.keys(await browser.storage.local.get(null));
  for (const [prefix, text] of Object.entries(CACHES)) {
    const n = keys.filter((key) => key.startsWith(prefix)).length;
    document.querySelector(`[data-cache-status="${prefix}"]`).textContent = text(n);
    document.querySelector(`[data-clear-cache="${prefix}"]`).disabled = !n;
  }
}
for (const button of document.querySelectorAll("[data-clear-cache]")) {
  button.addEventListener("click", async () => {
    const prefix = button.dataset.clearCache;
    const keys = Object.keys(await browser.storage.local.get(null)).filter((key) => key.startsWith(prefix));
    await browser.storage.local.remove(keys);
  });
}
let otherCachesTimer = null;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(changes).some((key) => Object.keys(CACHES).some((p) => key.startsWith(p)))) return;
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
