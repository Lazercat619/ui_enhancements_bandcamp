// The add to queue button on the covers of your collection, your wishlist and the new releases
// tab: adds the release to the end of the player's queue (player-bar.js, "bct-player-enqueue-list").
// Shown by queue-button.css only while the player is on, and not on a release already in the queue
// (when the click would add nothing), until it's removed from it. Defines globalThis.QueueButton.
(() => {
  if (globalThis.QueueButton) return;

  const KEY = "player:state";
  let lastId = 0;

  // ---- What's in the queue ----
  // Buttons made, weakly: the new releases tab keeps covers it isn't showing, which must follow
  // the queue too, and a cover thrown away isn't kept for its button.
  const buttons = new Set(); // WeakRef of { button, entry }, held by the button (bctQueue)
  let byKey = new Map(); // release key -> its queue entries
  let noKey = []; // entries known by their page address only
  let sig = "";
  let watching = false;

  function paint({ button, entry }) {
    const item = entry();
    const queued = [...(byKey.get(item.key) ?? []), ...noKey].some((x) => PlayerData.sameRelease(x, item));
    button.classList.toggle("bct-qb-queued", queued);
  }

  // The player saves its state every few seconds (the position): painted only when the queue changed.
  function setQueue(queue) {
    const now = (queue ?? []).map((r) => `${r.key ?? r.url}|${r.pick ?? ""}`).join("\n");
    if (now === sig) return;
    sig = now;
    byKey = new Map();
    noKey = [];
    for (const r of queue ?? []) {
      if (!r.key) noKey.push(r);
      else if (byKey.has(r.key)) byKey.get(r.key).push(r);
      else byKey.set(r.key, [r]);
    }
    for (const ref of buttons) {
      const made = ref.deref();
      if (made) paint(made);
      else buttons.delete(ref);
    }
  }

  function watch() {
    if (watching) return;
    watching = true;
    const read = () => browser.storage.local.get(KEY).then((stored) => setQueue(stored[KEY]?.queue)).catch(() => {});
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && KEY in changes) setQueue(changes[KEY].newValue?.queue);
    });
    // Back to a page kept by the browser, which heard no changes meanwhile.
    window.addEventListener("pageshow", (event) => { if (event.persisted) read(); });
    read();
  }

  // A new button for the caller to place. entry(): what to add ({ url, key, title, artist, art,
  // pick, from }), asked for at the click; onError(text): a line to show when it can't be added.
  function make(title, entry, onError) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bct-qb"; // the icon is drawn by the stylesheet
    button.title = "Add to queue";
    button.setAttribute("aria-label", `Add to queue: ${title}`);
    // Its own click only: not the cover's link, nor the player's click on the cover.
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      add(button, entry(), onError);
    });
    watch();
    button.bctQueue = { button, entry };
    buttons.add(new WeakRef(button.bctQueue));
    paint(button.bctQueue);
    return button;
  }

  // A tick for 2 s says it's in the queue; then the button goes (bct-qb-queued). `id` tells this answer from another click's.
  function add(button, item, onError) {
    if (!item?.url) return;
    const id = `queue-button-${++lastId}`;
    button.disabled = true;
    const done = (event) => {
      if (event.detail?.id !== id) return;
      document.removeEventListener("bct-player-enqueued", done);
      button.disabled = false;
      const { added = 0, error = null } = event.detail;
      if (error) {
        onError(`Couldn't add it to the queue: ${error}`);
        return;
      }
      button.classList.add("bct-qb-done");
      button.title = added ? "Added to the queue" : "Already in the queue";
      clearTimeout(button.bctTimer);
      button.bctTimer = setTimeout(() => {
        button.classList.remove("bct-qb-done");
        button.title = "Add to queue";
      }, 2000);
    };
    document.addEventListener("bct-player-enqueued", done);
    document.dispatchEvent(new CustomEvent("bct-player-enqueue-list", { detail: { id, list: [item] } }));
  }

  globalThis.QueueButton = { make };
})();
