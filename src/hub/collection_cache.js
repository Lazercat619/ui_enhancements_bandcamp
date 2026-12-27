const search = document.getElementById("search");
const status = document.getElementById("status");
const yearSelect = document.getElementById("year");
const visibilitySelect = document.getElementById("visibility");
const tableBody = document.getElementById("albums");
const pageSize = 100;
let items = [];
let releaseDates = {};
let releaseDetails = {};
let page = 0;

function artUrl(id) {
  return id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_2.jpg` : "";
}

function dateText(value) {
  return value ? new Date(value).toLocaleDateString() : "—";
}

function trackCount(details) {
  return details?.tracks?.length ? details.tracks.length.toLocaleString() : "—";
}

function durationSeconds(details) {
  const tracks = details?.tracks;
  if (!tracks?.length || tracks.some((track) => !Number.isFinite(track.d))) return null;
  return tracks.reduce((total, track) => total + track.d, 0);
}

function totalDuration(details) {
  const seconds = durationSeconds(details);
  return seconds == null ? "—" : ReleaseFormat.duration(seconds);
}

function cell(text, className = "") {
  const td = document.createElement("td");
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

// The column headers' sort, kept while the page is open. Newest purchase first by default.
const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const SORT_VALUES = {
  title: (item) => item.t || null,
  artist: (item) => item.a || null,
  purchased: (item) => item.b || null,
  released: (item) => releaseDates[item.k] || null,
  tracks: (item) => releaseDetails[item.k]?.tracks?.length || null,
  duration: (item) => durationSeconds(releaseDetails[item.k]),
  price: (item) => ReleaseFormat.priceRank(releaseDetails[item.k]?.price),
  collections: (item) => item.ac ?? null,
};
const FIRST_DESCENDING = new Set(["purchased", "released", "tracks", "duration", "price", "collections"]);
let sort = { key: "purchased", descending: true };

// Empty values go last whichever way the column is sorted; ties by newest purchase.
function compareItems(a, b) {
  const value = SORT_VALUES[sort.key];
  const x = value(a), y = value(b);
  let order = 0;
  if (x == null || y == null) order = x == null && y == null ? 0 : x == null ? 1 : -1;
  else {
    order = typeof x === "number" && typeof y === "number" ? x - y : names.compare(String(x), String(y));
    if (sort.descending) order = -order;
  }
  return order || (b.b ?? 0) - (a.b ?? 0);
}

function showSort() {
  for (const th of document.querySelectorAll("th[data-sort]")) {
    if (th.dataset.sort === sort.key) th.setAttribute("aria-sort", sort.descending ? "descending" : "ascending");
    else th.removeAttribute("aria-sort");
  }
}

for (const th of document.querySelectorAll("th[data-sort]")) {
  th.querySelector("button").addEventListener("click", () => {
    const key = th.dataset.sort;
    sort = { key, descending: sort.key === key ? !sort.descending : FIRST_DESCENDING.has(key) };
    page = 0;
    showSort();
    draw();
  });
}
showSort();

// The items the search, the year and the visibility let through, on every page, in the chosen order.
function filteredItems() {
  const query = search.value.trim().toLocaleLowerCase();
  const year = yearSelect.value;
  const visibility = visibilitySelect.value;
  return items.filter((item) => `${item.t ?? ""} ${item.a ?? ""}`.toLocaleLowerCase().includes(query)
    && (!year || (item.b && String(new Date(item.b).getFullYear()) === year))
    && (!visibility || (visibility === "hidden") === Boolean(item.h)))
    .sort(compareItems);
}

function draw() {
  const filtered = filteredItems();
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(page, pageCount - 1);
  const shown = filtered.slice(page * pageSize, (page + 1) * pageSize);
  tableBody.replaceChildren();
  for (const item of shown) {
    const details = releaseDetails[item.k];
    const price = details?.price;
    const tags = details?.tags ?? [];
    const row = document.createElement("tr");
    const release = cell("", "release");
    const url = webUrl(item.u);
    if (url) {
      const link = linkOrText("", url, "release-link");
      if (item.art) {
        const cover = document.createElement("img");
        cover.className = "cover";
        cover.alt = "";
        cover.loading = "lazy";
        cover.src = artUrl(item.art);
        link.append(cover);
      }
      const title = document.createElement("span");
      title.className = "release-title";
      title.textContent = item.t || "Untitled release";
      link.append(title);
      release.append(link);
    } else {
      release.textContent = item.t || "Untitled release";
    }
    row.append(
      release,
      artistCell(item.a, url),
      cell(dateText(item.b)),
      cell(dateText(releaseDates[item.k])),
      cell(favoriteTrack(item)),
      cell(trackCount(details)),
      cell(totalDuration(details)),
      cell(price ? (!price.purchasable || !price.digital
        ? "N/A"
        : price.set === false && !price.min && !price.free
          ? "NYP"
          : ReleaseFormat.priceLabel(price, { short: true }) || "—") : "—"),
      cell(price?.currency || "—"),
      genresCell(tags),
      cell(item.ac == null ? "—" : item.ac.toLocaleString()),
    );
    tableBody.append(row);
  }
  status.textContent = items.length
    ? `${filtered.length.toLocaleString()} of ${items.length.toLocaleString()} cached items`
    : "No collection cache found. Open your collection on Bandcamp and use Scan collection first.";
  if (items.length && !filtered.length) status.textContent = "No cached items match.";
  for (const nav of document.querySelectorAll(".pagination")) {
    nav.hidden = filtered.length <= pageSize;
    const pageLabel = nav.querySelector("span");
    if (pageLabel) pageLabel.textContent = `Page ${page + 1} of ${pageCount}`;
    const previous = nav.querySelector('[data-page="previous"]') ?? nav.querySelector("#previous-page");
    const next = nav.querySelector('[data-page="next"]') ?? nav.querySelector("#next-page");
    if (previous) previous.disabled = page === 0;
    if (next) next.disabled = page >= pageCount - 1;
  }
}

function artistCell(artist, url) {
  const td = cell("");
  td.append(artist ? linkOrText(artist, discographyUrl(url), "artist-link") : "—");
  return td;
}

// The text sits in a div so "Collapse genres" can cut it to one line without changing the
// column's width.
function genresCell(tags) {
  const td = cell("", "genres");
  const text = document.createElement("div");
  text.textContent = tags.length ? tags.join(", ") : "—";
  if (tags.length) td.title = tags.join(", ");
  td.append(text);
  return td;
}

function favoriteTrack(item) {
  if (!item.ft) return "—";
  const tracks = releaseDetails[item.k]?.tracks ?? [];
  const track = tracks.find((entry) => String(entry.id) === String(item.ft));
  return track?.title || `Track ${item.ft}`;
}

function csvField(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function exportCsv() {
  const shown = filteredItems();
  if (!shown.length) return;
  if (shown.some((item) => !releaseDetails[item.k])) {
    const proceed = window.confirm("Some release details have not been scanned. Scan item details first to export all fields. Export the cached data now anyway?");
    if (!proceed) return;
  }
  const headers = ["Title", "Artist", "Purchased date", "Release date", "Favorite track", "Track count", "Total duration", "Price", "Currency", "Genres", "Collections"];
  const rows = shown.map((item) => {
    const details = releaseDetails[item.k];
    const price = details?.price;
    const priceText = price ? (!price.purchasable || !price.digital
      ? "N/A"
      : price.set === false && !price.min && !price.free
        ? "NYP"
        : ReleaseFormat.priceLabel(price, { short: true }) || "—") : "—";
    return [
      item.t || "Untitled release",
      item.a || "—", dateText(item.b), dateText(releaseDates[item.k]), favoriteTrack(item),
      trackCount(details), totalDuration(details), priceText, price?.currency || "—",
      (details?.tags ?? []).join(", ") || "—",
      item.ac == null ? "—" : item.ac.toLocaleString(),
    ].map(csvField).join(",");
  });
  const blob = new Blob(["\uFEFF", [headers, ...rows].map((row) => Array.isArray(row) ? row.map(csvField).join(",") : row).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "collection-cache.csv";
  // In the page while clicked, and the file's address kept a while: revoked at once, Firefox can
  // cancel the download before it has read the file.
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
}

document.getElementById("export-csv").addEventListener("click", exportCsv);

async function load() {
  const all = await browser.storage.local.get(null);
  const caches = Object.entries(all)
    .filter(([key, value]) => key.startsWith("collection:") && Array.isArray(value?.items))
    .sort((a, b) => (b[1].fetched ?? 0) - (a[1].fetched ?? 0));
  const preferred = all.library?.fanId && all[`collection:${all.library.fanId}`];
  const cache = preferred?.items ? preferred : caches[0]?.[1];
  items = cache?.items ?? [];
  releaseDates = all.released ?? {};
  releaseDetails = Object.fromEntries(items.map((item) => [item.k, all[`release:${item.k}`]]).filter(([, value]) => value));
  fillYears();
  draw();
}

// Every year from the newest purchase back to the oldest.
function fillYears() {
  const years = items.filter((item) => item.b).map((item) => new Date(item.b).getFullYear());
  const selected = yearSelect.value;
  yearSelect.replaceChildren(new Option("All", ""));
  if (!years.length) return;
  for (let year = Math.max(...years); year >= Math.min(...years); year--) {
    yearSelect.append(new Option(String(year), String(year)));
  }
  yearSelect.value = selected;
  if (yearSelect.value !== selected) yearSelect.value = "";
}

// "Collapse genres", remembered (collectionCacheState).
const collapseGenres = document.getElementById("collapse-genres");
function showCollapsed() {
  document.body.classList.toggle("genres-collapsed", collapseGenres.checked);
}
collapseGenres.addEventListener("change", () => {
  showCollapsed();
  browser.storage.local.set({ collectionCacheState: { genresCollapsed: collapseGenres.checked } });
});
browser.storage.local.get("collectionCacheState").then(({ collectionCacheState }) => {
  collapseGenres.checked = Boolean(collectionCacheState?.genresCollapsed);
  showCollapsed();
});

search.addEventListener("input", () => { page = 0; draw(); });
yearSelect.addEventListener("change", () => { page = 0; draw(); });
visibilitySelect.addEventListener("change", () => { page = 0; draw(); });
for (const button of document.querySelectorAll(".pagination [data-page], #previous-page, #next-page")) {
  button.addEventListener("click", () => {
    page += button.matches('[data-page="previous"], #previous-page') ? -1 : 1;
    draw();
  });
}
// A details scan writes a release:<key> per item and "released" every few: those are taken from
// the change itself, and the table drawn again at most twice a second. Only a new collection
// cache (or which one is yours) reads the whole storage again.
let drawTimer = 0;
function drawSoon() {
  if (!drawTimer) drawTimer = setTimeout(() => { drawTimer = 0; draw(); }, 500);
}
let loadTimer = 0;
function loadSoon() {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(load, 500);
}
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const keys = Object.keys(changes);
  if (keys.some((key) => key === "library" || key.startsWith("collection:"))) return loadSoon();
  let changed = false;
  if (changes.released) {
    releaseDates = changes.released.newValue ?? {};
    changed = true;
  }
  const shown = new Set(items.map((item) => item.k));
  for (const key of keys) {
    if (!key.startsWith("release:")) continue;
    const k = key.slice("release:".length);
    if (!shown.has(k)) continue;
    const value = changes[key].newValue;
    if (value) releaseDetails[k] = value; else delete releaseDetails[k];
    changed = true;
  }
  if (changed) drawSoon();
});
Platform.onMessage((message) => {
  if (message?.type === "collection-cache:where") {
    return browser.tabs.getCurrent().then((tab) => ({ tabId: tab.id, windowId: tab.windowId }));
  }
});
load();
