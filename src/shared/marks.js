// Your own marks on releases, kept only in the extension: Listened and favorite. One shared
// place, so a release marked on an artist's page shows the same mark everywhere.
// storage.local "marks": { "<a|t><id>": { l: true, f: true } }. Defines globalThis.Marks.
(() => {
  if (globalThis.Marks) return;
  const KEY = "marks";

  async function load() {
    const { [KEY]: marks } = await browser.storage.local.get(KEY);
    return marks ?? {};
  }

  // field: "l" (listened) or "f" (favorite)
  async function set(key, field, on) {
    const marks = await load();
    const entry = { ...marks[key] };
    if (on) entry[field] = true; else delete entry[field];
    if (Object.keys(entry).length) marks[key] = entry; else delete marks[key];
    await browser.storage.local.set({ [KEY]: marks });
    return marks;
  }

  function watch(callback) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[KEY]) callback(changes[KEY].newValue ?? {});
    });
  }

  globalThis.Marks = { load, set, watch };
})();
