// Event page: loaded on demand and unloaded when idle, so it keeps no state of its own.
const HUB = { url: browser.runtime.getURL("hub/hub.html"), where: "hub:where" };
const SIFTER = { url: browser.runtime.getURL("app/app.html"), where: "app:where" };
const MENU_ID = "read-codes";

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
});

// Firefox for Android has no context menus, so everything here is desktop only.
const menus = Platform.menus;
if (menus) {
  browser.runtime.onInstalled.addListener(() => {
    menus.create({ id: MENU_ID, title: "Read Bandcamp codes", contexts: ["image"] });
  });

  menus.onClicked.addListener((info) => {
    if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
    const url = info.srcUrl;
    // permissions.request must run while the click still counts as user input, so before any await.
    const asked = /^https?:/.test(url)
      ? browser.permissions.request({ origins: [`${new URL(url).origin}/*`] }).catch(() => false)
      : Promise.resolve(true);
    asked.then(async () => {
      await browser.storage.session.set({ pendingImage: { url, at: Date.now() } });
      await openPage(SIFTER);
    });
  });
}
