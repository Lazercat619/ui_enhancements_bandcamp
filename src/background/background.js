// Event page: loaded on demand and unloaded when idle, so it keeps no state of its own.
const HUB = { url: browser.runtime.getURL("hub/settings.html"), where: "hub:where" };
const SIFTER = { url: browser.runtime.getURL("app/code_tester.html"), where: "app:where" };
const COLLECTION_CACHE = { url: browser.runtime.getURL("hub/collection_cache.html"), where: "collection-cache:where" };
const CACHED_LISTS = { url: browser.runtime.getURL("hub/cached_lists.html"), where: "cached-lists:where" };

// Bring an extension page forward, or open it. Each page answers its `where` message with its tab.
async function openPage(page) {
  const where = await browser.runtime.sendMessage({ type: page.where }).catch(() => null);
  if (where?.tabId != null) {
    await browser.tabs.update(where.tabId, { active: true });
    if (where.windowId != null && browser.windows) {
      await browser.windows.update(where.windowId, { focused: true }).catch(() => {});
    }
    return;
  }
  await browser.tabs.create({ url: page.url });
}

browser.action.onClicked.addListener(() => openPage(HUB));

Platform.onMessage((message) => {
  if (message?.type === "open:sifter") return openPage(SIFTER);
  if (message?.type === "open:collection-cache") return openPage(COLLECTION_CACHE);
  if (message?.type === "open:cached-lists") return openPage(CACHED_LISTS);
  if (message?.type === "open:hub") return openPage(HUB); // e.g. "Set up in the extension's settings" on a playlist page
});
