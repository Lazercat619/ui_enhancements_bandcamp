// One scan at a time across tabs (background/scan-lock.js), page side. Defines globalThis.ScanLock.
//   const lock = await ScanLock.acquire({ what: "collection", title: "…" });
//   if (lock.busy) → show ScanLock.busyText(lock.busy) and don't scan
//   … scan … ; lock.release();
// While held, the lock is renewed every 10 s; leaving the page releases it.
// lock: a lock of another name, apart from the scans' ("feed": the new releases tab's catch-up).
// yields: small work that gives way (the Saved lists name lookups): a scan asking for the lock
// takes it over instead of being refused.
(() => {
  if (globalThis.ScanLock) return;
  const RENEW = 10 * 1000;
  const send = (message) => browser.runtime.sendMessage(message).catch(() => null);

  async function acquire({ what = "", title = "", lock, yields } = {}) {
    // Each holder has an id of its own, so a release that arrives late (the page before, in the
    // same tab, or a read this page cancelled) can't free the lock a newer scan holds.
    const id = crypto.randomUUID();
    const answer = await send({ type: "scan:begin", id, lock, what, title: title || document.title, url: location.href, yields });
    // No answer (the extension reloaded): scan anyway rather than never.
    if (answer?.busy) return { busy: answer.busy };
    const timer = setInterval(() => send({ type: "scan:alive", id, lock }), RENEW);
    const onHide = () => release();
    let released = false;
    function release() {
      if (released) return;
      released = true;
      clearInterval(timer);
      removeEventListener("pagehide", onHide);
      send({ type: "scan:end", id, lock });
    }
    addEventListener("pagehide", onHide);
    return { busy: null, release };
  }

  function busyText(busy) {
    const where = busy.what === "discography" ? "an artist's discography" : busy.what === "collection" ? "a collection" : busy.what === "library" ? "a collection and wishlist" : "something";
    const name = busy.title ? ` (${busy.title})` : "";
    return `Another tab is already scanning ${where}${name}. Only one scan may run at a time.`;
  }

  globalThis.ScanLock = { acquire, busyText };
})();
