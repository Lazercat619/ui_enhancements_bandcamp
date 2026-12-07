// Runs in the extension's isolated context on https://bandcamp.com/yum and relays requests
// from the Code Sifter page to yum-main.js, which runs in the page's context.
(() => {
  if (window.__codeSifterBridge) return;
  window.__codeSifterBridge = true;

  const REQUEST = "codesifter:check";
  const RESULT = "codesifter:result";
  const pending = new Map();
  let nextId = 1;

  document.addEventListener(RESULT, (event) => {
    let message;
    try { message = JSON.parse(event.detail); } catch { return; }
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message.result);
    }
  });

  function ask(action, code, timeoutMs, onTimeout) {
    const id = nextId++;
    return new Promise((resolve) => {
      pending.set(id, resolve);
      document.dispatchEvent(new CustomEvent(REQUEST, { detail: JSON.stringify({ id, action, code, timeoutMs }) }));
      // Backstop in case yum-main.js never answers.
      setTimeout(() => {
        if (pending.delete(id)) resolve(onTimeout);
      }, timeoutMs + 5000);
    });
  }

  browser.runtime.onMessage.addListener((message) => {
    if (message?.type === "yum:ping") {
      return Promise.resolve({ ready: !!document.getElementById("code-input") });
    }
    if (message?.type === "yum:check" && typeof message.code === "string") {
      return ask("check", message.code, message.timeoutMs ?? 15000,
        { status: "unavailable", reason: "the page script did not answer" });
    }
    if (message?.type === "yum:redeem" && typeof message.code === "string") {
      return ask("redeem", message.code, message.timeoutMs ?? 15000,
        { status: "unavailable", reason: "the page script did not answer" });
    }
    if (message?.type === "yum:details" && typeof message.code === "string") {
      return ask("details", message.code, 15000, { ok: false, reason: "timeout" });
    }
  });
})();
