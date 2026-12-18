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

// The toolbar button's right-click menu. Menus are kept by the browser once made, so they are
// made on install and update. Firefox for Android has no menus API.
const ACTION_MENU = [
  { id: "action:sifter", title: "Yum code tester", page: SIFTER },
  { id: "action:cached-lists", title: "Saved lists", page: CACHED_LISTS },
  { id: "action:collection-cache", title: "Collection export", page: COLLECTION_CACHE },
  { id: "action:hub", title: "Settings", page: HUB },
];

if (browser.contextMenus) {
  browser.runtime.onInstalled.addListener(async () => {
    await browser.contextMenus.removeAll();
    for (const { id, title } of ACTION_MENU) {
      browser.contextMenus.create({ id, title, contexts: ["action"] });
    }
  });
  browser.contextMenus.onClicked.addListener((info) => {
    const item = ACTION_MENU.find((entry) => entry.id === info.menuItemId);
    if (item) openPage(item.page);
  });
}

Platform.onMessage((message) => {
  if (message?.type === "open:sifter") return openPage(SIFTER);
  if (message?.type === "open:collection-cache") return openPage(COLLECTION_CACHE);
  if (message?.type === "open:cached-lists") return openPage(CACHED_LISTS);
  if (message?.type === "open:hub") return openPage(HUB); // e.g. "Set up in the extension's settings" on a playlist page
});
