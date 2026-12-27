// Saved lists: view and edit the lists the extension keeps (recently played, favorite albums,
// marked as listened, and favorite, browsed and disliked artists). Opened from the hub's Tools.
// Everything is in storage.local (see docs/architecture.md, Storage). Removing a favorite, mark or
// artist here is the same as unticking it on Bandcamp's pages, whose scripts follow storage
// changes; removing from Recently played deletes the release's play count ("plays").
// Marks are only keys ("marks": { "a<id>": { l, f } }), so their titles and addresses come from
// whatever is stored about the release (buildKnown); a row on screen that nothing names is looked
// up (release-names.js), and shows its key until then.

const PAGE_SIZE = 100;
const $ = (id) => document.getElementById(id);
const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

// Artist lists: { "<band id>": { name, url, label, at } }.
const artistList = (key, remove) => ({
  kind: "artists",
  load: async () => (await browser.storage.local.get(key))[key] ?? {},
  remove,
  watch: key,
});

// One read-modify-write at a time, as Marks and Disliked do.
let queue = Promise.resolve();
function editStored(key, edit) {
  const run = queue.then(async () => {
    const { [key]: list = {} } = await browser.storage.local.get(key);
    edit(list);
    await browser.storage.local.set({ [key]: list });
  });
  queue = run.catch(() => {});
  return run;
}

const LISTS = [
  {
    id: "recentlyPlayed", label: "Recently played", kind: "plays", watch: "plays",
    remove: (ids) => editStored("plays", (plays) => ids.forEach((id) => delete plays[id])),
    removeNote: " Their play counts are reset too.",
    sort: { key: "at", descending: true },
    text: "Releases played in the extension's player.",
  },
  {
    id: "favoriteAlbums", label: "Favorite albums", kind: "albums", field: "f",
    text: "Releases you starred on artist pages, the discography table and your collection.",
  },
  {
    id: "listenedAlbums", label: "Marked as listened", kind: "albums", field: "l",
    text: "Releases you ticked as Listened. The feed and Discover filters can hide these.",
  },
  {
    id: "favoriteArtists", label: "Favorite artists", ...artistList("favoriteArtists", (ids) => editStored("favoriteArtists", (list) => ids.forEach((id) => delete list[id]))),
    text: "Artists and labels you starred. The new releases tab can show only these.",
  },
  {
    id: "browsedArtists", label: "Browsed artists", ...artistList("browsedArtists", (ids) => editStored("browsedArtists", (list) => ids.forEach((id) => delete list[id]))),
    text: "Artists and labels whose pages you ticked as already browsed.",
  },
  {
    id: "dislikedArtists", label: "Disliked artists", ...artistList("dislikedArtists", async (ids) => { for (const id of ids) await Disliked.remove(id); }),
    text: "Artists and labels whose releases are hidden on the feed and Discover page.",
  },
];

let all = {};          // the whole storage, as last read
let current = LISTS[0];
let page = 0;
let shown = [];        // the rows matching the search, for the current list

// Table columns by kind of list; "key" makes a column sortable (by that row field).
const COLUMNS = {
  albums: [
    { className: "cover-cell", label: "Cover", hiddenLabel: true },
    { key: "name", label: "Title" },
    { key: "artist", label: "Artist" },
    { className: "action", label: "Remove", hiddenLabel: true },
  ],
  plays: [
    { className: "cover-cell", label: "Cover", hiddenLabel: true },
    { key: "name", label: "Title" },
    { key: "artist", label: "Artist" },
    { key: "n", label: "Plays", descendingFirst: true },
    { key: "at", label: "Last played", descendingFirst: true },
    { className: "action", label: "Remove", hiddenLabel: true },
  ],
  artists: [
    { key: "name", label: "Name" },
    { key: "type", label: "Type" },
    { key: "at", label: "Added" },
    { className: "action", label: "Remove", hiddenLabel: true },
  ],
};
// The sort of each list, kept while the page is open: { key, descending }.
const sorts = new Map();
const sortOf = (list) => sorts.get(list.id) ?? list.sort ?? { key: "name", descending: false };

// Empty values go last whichever way the column is sorted.
function compareRows(a, b, { key, descending }) {
  const x = a[key], y = b[key];
  const xEmpty = x === undefined || x === "", yEmpty = y === undefined || y === "";
  if (xEmpty || yEmpty) return xEmpty === yEmpty ? names.compare(a.name, b.name) : xEmpty ? 1 : -1;
  const order = typeof x === "number" && typeof y === "number" ? x - y : names.compare(String(x), String(y));
  return (descending ? -order : order) || names.compare(a.name, b.name);
}

const artUrl = (id) => (id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_2.jpg` : "");
// A cover is stored as an art id or a whole address; only Bandcamp's image server is loaded.
function coverSrc(art) {
  if (/^\d+$/.test(String(art))) return artUrl(art);
  const url = webUrl(art);
  return url.startsWith("https://f4.bcbits.com/") ? url : "";
}

// What is known about a release key, from the caches (a few thousand items: built once per read).
// Each detail comes from the first source that has it: your cached collection and wishlist and
// other fans', your new releases lists, the cached release details, the player's queue and its
// play counts, then the names looked up for this page ("releaseNames").
let known = new Map();
function note(key, { title, artist, url, art }) {
  if (!key) return;
  const have = known.get(key) ?? {};
  known.set(key, { title: have.title || title, artist: have.artist || artist, url: have.url || webUrl(url), art: have.art || art });
}
const noteFound = (key, found) => note(key, { title: found?.t, artist: found?.a, url: found?.u, art: found?.art });
function buildKnown() {
  known = new Map();
  const entries = Object.entries(all);
  const noteItem = (item) => item && note(item.k, { title: item.t, artist: item.a, url: item.u, art: item.art });
  for (const [key, value] of entries) {
    if (/^(collection|wishlistview|othercollection|otherwishlist):/.test(key) && Array.isArray(value?.items)) value.items.forEach(noteItem);
  }
  for (const [key, value] of entries) {
    if (key.startsWith("newReleases:")) Object.values(value?.items ?? {}).forEach(noteItem);
  }
  for (const [key, value] of entries) {
    if (key.startsWith("release:") && value) note(key.slice("release:".length), value);
  }
  for (const { key, title, artist, url, art } of all["player:state"]?.queue ?? []) note(key, { title, artist, url, art });
  for (const [key, play] of Object.entries(all.plays ?? {})) note(key, { title: play?.t, artist: play?.a, url: play?.u, art: play?.art });
  for (const [key, found] of Object.entries(all.releaseNames ?? {})) noteFound(key, found);
}

function releaseRow(key) {
  const info = known.get(key) ?? {};
  return { id: key, name: info.title || key, artist: info.artist || "", url: info.url || "", art: info.art, incomplete: !info.title || !info.url };
}

function rowsFor(list) {
  if (list.kind === "albums") {
    return Object.entries(all.marks ?? {})
      .filter(([, mark]) => mark?.[list.field] === true)
      .map(([key]) => releaseRow(key));
  }
  if (list.kind === "plays") {
    return Object.entries(all.plays ?? {}).map(([key, play]) => ({ ...releaseRow(key), n: play?.n, at: play?.at }));
  }
  return Object.entries(all[list.watch] ?? {}).map(([id, entry]) => ({
    id, name: entry.name || `#${id}`, type: entry.label ? "Label" : "Artist", url: discographyUrl(entry.url), at: entry.at,
  }));
}

function count(list) {
  return list.kind === "albums"
    ? Object.values(all.marks ?? {}).filter((mark) => mark?.[list.field] === true).length
    : Object.keys(all[list.watch] ?? {}).length;
}

function drawTabs() {
  $("tabs").replaceChildren(...LISTS.map((list) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(list === current));
    button.append(list.label);
    const badge = document.createElement("span");
    badge.className = "count";
    badge.textContent = count(list).toLocaleString();
    button.append(badge);
    button.addEventListener("click", () => { current = list; page = 0; $("search").value = ""; draw(); });
    return button;
  }));
}

function drawColumns() {
  const sort = sortOf(current);
  $("columns").replaceChildren(...COLUMNS[current.kind].map((column) => {
    const th = document.createElement("th");
    th.scope = "col";
    if (column.className) th.className = column.className;
    if (!column.key) {
      const label = document.createElement("span");
      label.textContent = column.label;
      if (column.hiddenLabel) label.className = "visually-hidden";
      th.append(label);
      return th;
    }
    if (sort.key === column.key) th.setAttribute("aria-sort", sort.descending ? "descending" : "ascending");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = column.label;
    button.addEventListener("click", () => {
      sorts.set(current.id, { key: column.key, descending: sort.key === column.key ? !sort.descending : Boolean(column.descendingFirst) });
      page = 0;
      draw();
    });
    th.append(button);
    return th;
  }));
}

function draw() {
  drawTabs();
  drawColumns();
  $("description").textContent = current.text;
  const query = $("search").value.trim().toLocaleLowerCase();
  const rows = rowsFor(current);
  shown = rows
    .filter((row) => `${row.name} ${row.artist ?? ""}`.toLocaleLowerCase().includes(query))
    .sort((a, b) => compareRows(a, b, sortOf(current)));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  page = Math.min(page, pages - 1);
  $("table").hidden = !shown.length;
  const onPage = shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  $("list").replaceChildren(...onPage.map(drawRow));
  ReleaseNames.want(current.kind === "artists" ? [] : onPage.filter((row) => row.incomplete).map((row) => row.id));
  $("status").textContent = !rows.length
    ? "Nothing in this list yet."
    : !shown.length ? "Nothing matches that search." : `${shown.length.toLocaleString()} of ${rows.length.toLocaleString()} shown`;
  $("remove-all").disabled = !shown.length;
  $("remove-all").textContent = query ? "Remove all matching" : "Remove all";
  $("pagination").hidden = shown.length <= PAGE_SIZE;
  $("page-status").textContent = `Page ${page + 1} of ${pages}`;
  $("previous-page").disabled = page === 0;
  $("next-page").disabled = page >= pages - 1;
}

function cell(className, ...content) {
  const td = document.createElement("td");
  if (className) td.className = className;
  td.append(...content);
  return td;
}

// A release row's cover, title and artist cells' contents.
function releaseContent(row) {
  const cover = [];
  const src = coverSrc(row.art);
  if (src) {
    const img = document.createElement("img");
    img.className = "cover";
    img.alt = "";
    img.loading = "lazy";
    img.src = src;
    cover.push(img);
  }
  return [cover, [linkOrText(row.name, row.url, "name")], [linkOrText(row.artist, discographyUrl(row.url), "artist")]];
}

const removeLabel = (row) => `Remove ${row.name} from ${current.label.toLowerCase()}`;

// A name just looked up goes into its row where it stands: no redraw, so scrolling and focus
// stay, and the order is left until the next draw.
function fillRows(found) {
  for (const [key, entry] of Object.entries(found)) {
    const have = known.get(key);
    if (!entry?.t || (have?.title && have.url)) continue;
    noteFound(key, entry);
    const row = shown.find((r) => r.id === key);
    if (!row) continue;
    Object.assign(row, releaseRow(key));
    const tr = [...$("list").rows].find((r) => r.dataset.id === key);
    if (!tr) continue;
    releaseContent(row).forEach((content, i) => tr.cells[i].replaceChildren(...content));
    tr.querySelector("button").setAttribute("aria-label", removeLabel(row));
  }
}

function drawRow(row) {
  const tr = document.createElement("tr");
  tr.dataset.id = row.id;
  if (current.kind !== "artists") {
    const [cover, name, artist] = releaseContent(row);
    tr.append(cell("cover-cell", ...cover), cell("", ...name), cell("", ...artist));
    if (current.kind === "plays") {
      const played = row.at ? new Date(row.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
      tr.append(cell("muted-cell", row.n?.toLocaleString() ?? ""), cell("muted-cell", played));
    }
  } else {
    tr.append(cell("", linkOrText(row.name, row.url, "name")), cell("muted-cell", row.type), cell("muted-cell", row.at ? new Date(row.at).toLocaleDateString() : ""));
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", removeLabel(row));
  remove.addEventListener("click", () => removeIds([row.id]));
  tr.append(cell("action", remove));
  return tr;
}

async function removeIds(ids) {
  if (current.kind === "albums") await Marks.setMany(ids, current.field, null);
  else await current.remove(ids);
  if (current.kind !== "artists") await ReleaseNames.forget(ids);
  // storage.onChanged redraws; read again at once in case it is slow.
  await load();
}

$("remove-all").addEventListener("click", async () => {
  const n = shown.length;
  if (!n || !window.confirm(`Remove ${n.toLocaleString()} ${n === 1 ? "item" : "items"} from ${current.label.toLowerCase()}? This can't be undone.${current.removeNote ?? ""}`)) return;
  await removeIds(shown.map((row) => row.id));
});
$("search").addEventListener("input", () => { page = 0; draw(); });
$("previous-page").addEventListener("click", () => { page -= 1; draw(); });
$("next-page").addEventListener("click", () => { page += 1; draw(); });

async function load() {
  all = await browser.storage.local.get(null);
  buildKnown();
  draw();
}

const WATCHED = /^(marks|plays|favoriteArtists|browsedArtists|dislikedArtists)$/;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (Object.keys(changes).some((key) => WATCHED.test(key))) load();
  else if (changes.releaseNames) {
    all.releaseNames = changes.releaseNames.newValue ?? {};
    fillRows(all.releaseNames);
  }
});
Platform.onMessage((message) => {
  if (message?.type === "cached-lists:where") {
    return browser.tabs.getCurrent().then((tab) => ({ tabId: tab.id, windowId: tab.windowId }));
  }
});
load();
