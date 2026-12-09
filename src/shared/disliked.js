// Artists and labels you dislike, kept only in the extension (docs/plan-discover.md): their
// releases are hidden on the Discover page and among the feed's new releases and listening
// suggestions, while those filters are on. Added and removed with the button on the artist's
// own pages (artist-star.js), removed in the hub too. Matched by account only, never by name
// (decided 2026-12-09: two artists can share a name).
// storage.local "dislikedArtists": { "<band id>": { name, url, label, at } }, user data (never
// cleared with the caches). Defines globalThis.Disliked.
(() => {
  if (globalThis.Disliked) return;
  const KEY = "dislikedArtists";

  async function load() {
    const { [KEY]: list } = await browser.storage.local.get(KEY);
    return list ?? {};
  }

  // One change at a time, as in Marks: two quick clicks would otherwise both read the old list.
  let queue = Promise.resolve();
  function change(edit) {
    const run = queue.then(async () => {
      const list = await load();
      edit(list);
      await browser.storage.local.set({ [KEY]: list });
      return list;
    });
    queue = run.catch(() => {});
    return run;
  }

  // band: { id, name, url, label } from the artist's page. Returns the new list.
  const toggle = (band) => change((list) => {
    const id = String(band.id);
    if (list[id]) delete list[id];
    else list[id] = { name: band.name ?? "", url: band.url ?? "", label: Boolean(band.label), at: Date.now() };
  });
  const remove = (id) => change((list) => { delete list[String(id)]; });

  // Whether any of these accounts (a release's seller, its label) is on the list.
  const has = (list, ...ids) => ids.some((id) => id != null && id !== "" && Boolean(list[String(id)]));

  function watch(callback) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[KEY]) callback(changes[KEY].newValue ?? {});
    });
  }

  globalThis.Disliked = { KEY, load, toggle, remove, has, watch };
})();
