// Bulk download, Bandcamp's side (docs/plan-collection-cache.md, Bulk download): from an item's
// download page to a link the browser can save. Runs in the collection page, because preparing
// a file can take minutes and the background page unloads when idle; the requests go out as
// the page's own (Platform.pageFetch), with your login, like Bandcamp's download page does.
// Defines globalThis.BulkDownload.
(() => {
  const FORMATS = [
    ["mp3-320", "MP3 320"], ["mp3-v0", "MP3 V0"], ["flac", "FLAC"], ["aac-hi", "AAC"],
    ["vorbis", "Ogg Vorbis"], ["alac", "ALAC"], ["wav", "WAV"], ["aiff-lossless", "AIFF"],
  ];
  const PREPARE_TIMEOUT = 240 * 1000; // Bandcamp's own page waits up to 220 s

  class DownloadError extends Error {
    constructor(message, skip = false) {
      super(message);
      this.skip = skip; // nothing to download (no such format, preorder…), not a failure
    }
  }

  function blobOf(html) {
    const match = html.match(/id="pagedata"[^>]*data-blob="([^"]*)"/) ?? html.match(/data-blob="([^"]*)"/);
    if (!match) return null;
    const text = match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  // The item's download page: the link for `format`, and the size Bandcamp shows.
  async function formatLink(pageUrl, format, signal) {
    const response = await Platform.pageFetch(pageUrl, { credentials: "include", signal });
    if (!response.ok) throw new DownloadError(`download page: HTTP ${response.status}`);
    const blob = blobOf(await response.text());
    const item = blob?.digital_items?.[0];
    if (!item) throw new DownloadError("no download on its page (are you logged in?)");
    if (item.is_preorder && !Object.keys(item.downloads ?? {}).length) throw new DownloadError("preorder, not out yet", true);
    const link = item.downloads?.[format];
    if (!link?.url) throw new DownloadError(`not offered in ${label(format)}`, true);
    return { url: link.url, size: link.size_mb ?? "", type: item.type ?? "album" };
  }

  // The answer is JSON wrapped in a script ("if ( window.Downloads ) { Downloads.statResult (
  // {...} ) };", checked 2026-12-07), or plain JSON.
  function parseAnswer(text) {
    const wrapped = text.match(/\(\s*(\{[\s\S]*\})\s*\)/)?.[1];
    for (const candidate of [text, wrapped]) {
      if (!candidate) continue;
      try {
        const data = JSON.parse(candidate);
        if (data && typeof data === "object") return data;
      } catch {
        // try the next form
      }
    }
    return null;
  }

  // Asks Bandcamp to prepare the file; resolves with the link to save.
  async function prepare(formatUrl, signal) {
    let url = formatUrl.replace("/download/", "/statdownload/").replace(/^http:/, "https:");
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeout = AbortSignal.timeout(PREPARE_TIMEOUT);
      const both = AbortSignal.any ? AbortSignal.any([signal, timeout]) : signal;
      let response;
      try {
        response = await Platform.pageFetch(`${url}&.rand=${Date.now()}&.vrs=1`, { credentials: "include", signal: both });
      } catch (err) {
        if (signal.aborted) throw err;
        throw new DownloadError(timeout.aborted ? "Bandcamp took too long to prepare it" : `preparing: ${err.message}`);
      }
      if (!response.ok) throw new DownloadError(`preparing: HTTP ${response.status}`);
      const data = parseAnswer(await response.text());
      if (!data) throw new DownloadError(`preparing: unexpected answer (${response.headers.get("content-type") || "no type"})`);
      if (data.result === "ok" && data.download_url) return data.download_url;
      if (data.retry_url && attempt === 0) {
        url = data.retry_url;
        continue;
      }
      throw new DownloadError(`Bandcamp: ${data.errortype || data.result || `no link (answer had ${Object.keys(data).join(", ") || "nothing"})`}`);
    }
    throw new DownloadError("Bandcamp gave no link");
  }

  // Albums come as a zip; a track as the bare file (an M4A for AAC, checked 2026-12-07).
  const TRACK_EXTENSIONS = { "mp3-320": "mp3", "mp3-v0": "mp3", flac: "flac", "aac-hi": "m4a", vorbis: "ogg", alac: "m4a", wav: "wav", "aiff-lossless": "aiff" };
  function fileName(item, format) {
    const ext = item.type === "track" ? TRACK_EXTENSIONS[format] ?? "bin" : "zip";
    return `${item.artist ?? ""} - ${item.title ?? ""}.${ext}`;
  }

  const label = (format) => FORMATS.find(([id]) => id === format)?.[1] ?? format;

  globalThis.BulkDownload = { FORMATS, label, formatLink, prepare, parseAnswer, fileName, DownloadError };
})();
