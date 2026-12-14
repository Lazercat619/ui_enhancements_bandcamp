// Custom order of the collection toolkit view: pure functions, unit-tested in test/tests.js.
// The order is a list of item keys ("a123", "t456"), stored apart from the cache as
// storage.local "order:<fanId>" = { keys, updated }, so refreshing or clearing the cache keeps it.
//
// Folders (optional, one level, one folder per item): storage.local "folders:<fanId>" =
// { list: [{ id, name }], of: { itemKey: folderId } }. Items not in `of` are in no folder.
(() => {
  const FORMAT = "ui-enhancements-for-bandcamp/collection";

  // The order to show: items not in the saved order yet (new purchases) on top, in the cache's
  // order (newest purchase first), then the saved order without items no longer collected.
  // With no saved order this is simply newest purchase first.
  function merge(saved, itemKeys) {
    const present = new Set(itemKeys);
    const kept = (saved ?? []).filter((key) => present.has(key));
    const known = new Set(kept);
    return [...new Set([...itemKeys.filter((key) => !known.has(key)), ...kept])];
  }

  // Moves `keys` as one block, in their current relative order, so the block starts at `index`
  // (0-based) of the order without them. Index past the end: to the bottom.
  function moveTo(order, keys, index) {
    const moving = new Set(keys);
    const block = order.filter((key) => moving.has(key));
    const rest = order.filter((key) => !moving.has(key));
    const at = Math.max(0, Math.min(index, rest.length));
    return [...rest.slice(0, at), ...block, ...rest.slice(at)];
  }

  // Moves `keys` just before `beforeKey`, or to the bottom when it's null or one of them.
  function moveBefore(order, keys, beforeKey) {
    const moving = new Set(keys);
    const rest = order.filter((key) => !moving.has(key));
    const at = beforeKey == null || moving.has(beforeKey) ? rest.length : rest.indexOf(beforeKey);
    return moveTo(order, keys, at < 0 ? rest.length : at);
  }

  function moveAfter(order, keys, afterKey) {
    const moving = new Set(keys);
    const rest = order.filter((key) => !moving.has(key));
    const at = rest.indexOf(afterKey);
    return moveTo(order, keys, at < 0 ? rest.length : at + 1);
  }

  // ---- Folders ----

  const emptyFolders = () => ({ list: [], of: {} });

  function addFolder(folders, name) {
    const clean = String(name ?? "").trim().slice(0, 80);
    if (!clean) throw new Error("a folder needs a name");
    if (folders.list.some((f) => f.name.toLowerCase() === clean.toLowerCase())) throw new Error(`there's already a folder called "${clean}"`);
    const id = `f${Math.max(0, ...folders.list.map((f) => Number(f.id.slice(1)) || 0)) + 1}`;
    return { folders: { list: [...folders.list, { id, name: clean }], of: { ...folders.of } }, id };
  }

  function renameFolder(folders, id, name) {
    const clean = String(name ?? "").trim().slice(0, 80);
    if (!clean) throw new Error("a folder needs a name");
    if (folders.list.some((f) => f.id !== id && f.name.toLowerCase() === clean.toLowerCase())) throw new Error(`there's already a folder called "${clean}"`);
    return { list: folders.list.map((f) => (f.id === id ? { ...f, name: clean } : f)), of: { ...folders.of } };
  }

  // Deleting a folder leaves its items in no folder; they stay in the collection.
  function deleteFolder(folders, id) {
    const of = Object.fromEntries(Object.entries(folders.of).filter(([, folder]) => folder !== id));
    return { list: folders.list.filter((f) => f.id !== id), of };
  }

  // Puts `keys` in folder `id`, or in no folder when id is null.
  function assign(folders, keys, id) {
    const of = { ...folders.of };
    for (const key of keys) {
      if (id) of[key] = id; else delete of[key];
    }
    return { list: folders.list, of };
  }

  // Keeps only valid folders and assignments to them (for imported files and old data).
  function cleanFolders(raw, ownedKeys) {
    const list = [];
    const seen = new Set();
    for (const f of Array.isArray(raw?.list) ? raw.list : []) {
      const name = typeof f?.name === "string" ? f.name.trim().slice(0, 80) : "";
      if (typeof f?.id !== "string" || !/^f\d+$/.test(f.id) || !name || seen.has(f.id)) continue;
      seen.add(f.id);
      list.push({ id: f.id, name });
    }
    const owned = ownedKeys ? new Set(ownedKeys) : null;
    const of = {};
    for (const [key, id] of Object.entries(raw?.of && typeof raw.of === "object" ? raw.of : {})) {
      if (seen.has(id) && /^[at]\d+$/.test(key) && (!owned || owned.has(key))) of[key] = id;
    }
    return { list, of };
  }

  // ---- File ----

  function exportFile({ fanId, keys, folders, favorites }) {
    const data = { format: FORMAT, version: 1, fanId, exported: new Date().toISOString(), order: keys };
    if (folders?.list.length) data.folders = folders;
    if (favorites) data.favorites = favorites;
    return JSON.stringify(data, null, 1);
  }

  // → { keys, fanId } or throws with a message for the user.
  function parseFile(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("this isn't an exported order (not JSON)");
    }
    if (data?.format !== FORMAT) throw new Error("this isn't an order exported by UI Enhancements for Bandcamp");
    if (data.version !== 1) throw new Error(`this file is from a newer version (format ${data.version})`);
    if (!Array.isArray(data.order)) throw new Error("the file has no order in it");
    const keys = [...new Set(data.order.filter((key) => typeof key === "string" && /^[at]\d+$/.test(key)))];
    const favorites = Array.isArray(data.favorites) ? [...new Set(data.favorites.filter((key) => typeof key === "string" && /^[at]\d+$/.test(key)))] : null;
    return { keys, fanId: data.fanId ?? null, folders: data.folders ? cleanFolders(data.folders) : null, favorites };
  }

  // ---- Reading the collection (collection-view.js fetchAll, refreshCache) ----

  // Pages through Bandcamp's collection API, newest first. fetchPage(count, token) reads one page:
  // { items (as cached), keys ("a123", one per item), next (the token for the page after), more }.
  // With `known` (a Set of keys, for Refresh): one small request of 20 first; only when all 20 are
  // new, the rest of the new ones are read, up to the first page that has an item already known.
  // Without it, every page, `page` items each. wait() runs between requests.
  async function readPages(fetchPage, { known = null, page = 500, firstToken = null, wait = () => Promise.resolve() } = {}) {
    const items = [];
    let token = firstToken;
    let count = known ? 20 : page;
    for (;;) {
      const got = await fetchPage(count, token);
      items.push(...got.items);
      if (known && got.keys.some((key) => known.has(key))) return items;
      if (!got.more || !got.items.length || !got.next) return items;
      token = got.next;
      count = page;
      await wait();
    }
  }

  // Refresh's merge: the cached items with those read now that aren't cached yet ({ k } each,
  // the cached copy kept for the others). null when none is new: the cache stays as it is.
  function addNewItems(cached, recent) {
    const merged = new Map(cached.map((item) => [item.k, item]));
    let added = 0;
    for (const item of recent) {
      if (merged.has(item.k)) continue;
      merged.set(item.k, item);
      added += 1;
    }
    return added ? [...merged.values()] : null;
  }

  globalThis.CollectionOrder = {
    FORMAT, merge, moveTo, moveBefore, moveAfter, exportFile, parseFile,
    emptyFolders, addFolder, renameFolder, deleteFolder, assign, cleanFolders,
    readPages, addNewItems,
  };
})();
