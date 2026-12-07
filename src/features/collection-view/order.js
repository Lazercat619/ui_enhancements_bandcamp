// Custom order of the collection toolkit view: pure functions, unit-tested in test/tests.js.
// The order is a list of item keys ("a123", "t456"), stored apart from the cache as
// storage.local "order:<fanId>" = { keys, updated }, so refreshing or clearing the cache keeps it.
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

  function exportFile({ fanId, keys }) {
    return JSON.stringify({ format: FORMAT, version: 1, fanId, exported: new Date().toISOString(), order: keys }, null, 1);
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
    return { keys, fanId: data.fanId ?? null };
  }

  globalThis.CollectionOrder = { FORMAT, merge, moveTo, moveBefore, moveAfter, exportFile, parseFile };
})();
