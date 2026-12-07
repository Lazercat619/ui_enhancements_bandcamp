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

  // Changes are read, changed and written one after another: two quick clicks would otherwise
  // both read the old marks, and the second write would undo the first.
  let queue = Promise.resolve();

  // Sets one field ("l" listened, "f" favorite) on many releases at once.
  function setMany(keys, field, on) {
    const run = queue.then(async () => {
      const marks = await load();
      for (const key of keys) {
        const entry = { ...marks[key] };
        if (on) entry[field] = true; else delete entry[field];
        if (Object.keys(entry).length) marks[key] = entry; else delete marks[key];
      }
      await browser.storage.local.set({ [KEY]: marks });
      return marks;
    });
    queue = run.catch(() => {});
    return run;
  }

  const set = (key, field, on) => setMany([key], field, on);

  function watch(callback) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[KEY]) callback(changes[KEY].newValue ?? {});
    });
  }

  globalThis.Marks = { load, set, setMany, watch };
})();
