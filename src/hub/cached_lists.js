// Saved lists: view and edit the lists the extension keeps (favorite and listened albums, favorite,
// browsed and disliked artists). Opened from the hub's Tools. Everything is user data in
// storage.local (see docs/architecture.md, Storage); removing an entry here is the same as
// unticking it on Bandcamp's pages, whose scripts follow storage changes.
// Albums are only keys in "marks" ({ "a<id>": { l, f } }), so their titles come from the cached
// release details (release:<key>) or your cached collection and wishlist (collection:<fan>,
// wishlistview:<fan>); a key found in none shows as its key.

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
    id: "favoriteAlbums", label: "Favorite albums", kind: "albums", field: "f",
    text: "Releases you starred on artist pages, the discography table and your collection.",
  },
  {
    id: "listenedAlbums", label: "Listened albums", kind: "albums", field: "l",
    text: "Releases marked as listened to. The feed and Discover filters can hide these.",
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
  artists: [
    { key: "name", label: "Name" },
    { key: "type", label: "Type" },
    { key: "at", label: "Added" },
    { className: "action", label: "Remove", hiddenLabel: true },
  ],
};
// The sort of each list, kept while the page is open: { key, descending }.
const sorts = new Map();
const sortOf = (list) => sorts.get(list.id) ?? { key: "name", descending: false };

// Empty values go last whichever way the column is sorted.
function compareRows(a, b, { key, descending }) {
  const x = a[key], y = b[key];
  const xEmpty = x === undefined || x === "", yEmpty = y === undefined || y === "";
  if (xEmpty || yEmpty) return xEmpty === yEmpty ? names.compare(a.name, b.name) : xEmpty ? 1 : -1;
  const order = typeof x === "number" && typeof y === "number" ? x - y : names.compare(String(x), String(y));
  return (descending ? -order : order) || names.compare(a.name, b.name);
}

const artUrl = (id) => (id ? `https://f4.bcbits.com/img/a${String(id).padStart(10, "0")}_2.jpg` : "");

// What is known about a release key, from the caches (a few thousand items: built once per read).
let known = new Map();
function buildKnown() {
  known = new Map();
  for (const [key, value] of Object.entries(all)) {
    if (/^(collection|wishlistview|othercollection):/.test(key) && Array.isArray(value?.items)) {
      for (const item of value.items) if (item?.k && !known.has(item.k)) known.set(item.k, { title: item.t, artist: item.a, url: item.u, art: item.art });
    }
  }
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith("release:") || !value) continue;
    const k = key.slice("release:".length);
    const have = known.get(k) ?? {};
    known.set(k, { ...have, title: have.title || value.title, artist: have.artist || value.artist });
  }
}

// An artist's or label's discography: <their site>/music. Only web addresses become links.
function discographyUrl(saved) {
  try {
    const url = new URL(saved);
    return /^https?:$/.test(url.protocol) ? `${url.origin}/music` : "";
  } catch {
    return "";
  }
}

function rowsFor(list) {
  if (list.kind === "albums") {
    return Object.entries(all.marks ?? {})
      .filter(([, mark]) => mark?.[list.field] === true)
      .map(([key]) => {
        const info = known.get(key) ?? {};
        return { id: key, name: info.title || key, artist: info.artist || "", url: info.url || "", art: info.art, unknown: !info.title };
      });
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
      sorts.set(current.id, { key: column.key, descending: sort.key === column.key && !sort.descending });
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
  $("list").replaceChildren(...shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(drawRow));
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

function drawRow(row) {
  const tr = document.createElement("tr");
  const name = document.createElement(row.url ? "a" : "span");
  name.className = "name";
  if (row.url) {
    name.href = row.url;
    name.target = "_blank";
    name.rel = "noopener noreferrer";
  }
  name.textContent = row.name;
  if (current.kind === "albums") {
    const cover = [];
    if (row.art) {
      const img = document.createElement("img");
      img.className = "cover";
      img.alt = "";
      img.loading = "lazy";
      img.src = artUrl(row.art);
      cover.push(img);
    }
    tr.append(cell("cover-cell", ...cover), cell("", name), cell("", row.artist));
  } else {
    tr.append(cell("", name), cell("muted-cell", row.type), cell("muted-cell", row.at ? new Date(row.at).toLocaleDateString() : ""));
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", `Remove ${row.name} from ${current.label.toLowerCase()}`);
  remove.addEventListener("click", () => removeIds([row.id]));
  tr.append(cell("action", remove));
  return tr;
}

async function removeIds(ids) {
  if (current.kind === "albums") await Marks.setMany(ids, current.field, null);
  else await current.remove(ids);
  // storage.onChanged redraws; read again at once in case it is slow.
  await load();
}

$("remove-all").addEventListener("click", async () => {
  const n = shown.length;
  if (!n || !window.confirm(`Remove ${n.toLocaleString()} ${n === 1 ? "item" : "items"} from ${current.label.toLowerCase()}? This can't be undone.`)) return;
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

const WATCHED = /^(marks|favoriteArtists|browsedArtists|dislikedArtists)$/;
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((key) => WATCHED.test(key))) load();
});
Platform.onMessage((message) => {
  if (message?.type === "cached-lists:where") {
    return browser.tabs.getCurrent().then((tab) => ({ tabId: tab.id, windowId: tab.windowId }));
  }
});
load();
