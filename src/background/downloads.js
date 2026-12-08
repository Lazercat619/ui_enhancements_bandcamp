// Bulk download of your purchases (collection toolkit view): the page prepares each file with
// Bandcamp and asks here to save it with the downloads API, then asks how it's going. Each call
// is short, so it doesn't matter that this event page unloads when idle; the browser keeps
// downloading meanwhile. Loaded before background.js.
(() => {
  const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*(bcbits|bandcamp)\.com\//;

  // A name Windows, macOS and Linux all accept: no reserved characters, not too long.
  function safeName(name) {
    const clean = String(name ?? "").replace(/[\u0000-\u001f<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+|[.\s]+$/g, "");
    return clean.slice(0, 150) || "Bandcamp download";
  }

  // filename: "Artist - Title.ext"; saved in a "Bandcamp" folder inside the download folder.
  // Bandcamp's links don't carry the name, and Firefox would save them as a bare number.
  async function start({ url, filename }) {
    if (!ALLOWED.test(url ?? "")) throw new Error("not a Bandcamp download link");
    const dot = String(filename ?? "").lastIndexOf(".");
    const ext = dot > 0 ? filename.slice(dot + 1).replace(/[^a-z0-9]/gi, "").slice(0, 5) : "";
    const base = safeName(dot > 0 ? filename.slice(0, dot) : filename);
    const id = await browser.downloads.download({
      url,
      filename: `Bandcamp/${base}${ext ? `.${ext}` : ""}`,
      saveAs: false,
      conflictAction: "uniquify",
    });
    return { id };
  }

  // { state: "in_progress" | "complete" | "interrupted" | "missing", received, total, error, filename }
  async function state({ id }) {
    const [item] = await browser.downloads.search({ id });
    if (!item) return { state: "missing" };
    return {
      state: item.state,
      received: item.bytesReceived ?? 0,
      total: item.totalBytes > 0 ? item.totalBytes : null,
      error: item.error ?? null,
      filename: (item.filename ?? "").split(/[\\/]/).pop(),
    };
  }

  async function cancel({ id }) {
    await browser.downloads.cancel(id).catch(() => {});
    return { ok: true };
  }

  Platform.onMessage((message) => {
    switch (message?.type) {
      case "download:start": return start(message);
      case "download:state": return state(message);
      case "download:cancel": return cancel(message);
    }
  });
})();
