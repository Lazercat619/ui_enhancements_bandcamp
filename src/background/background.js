// Event page: loaded on demand and unloaded when idle, so it keeps no state of its own.
const APP_URL = browser.runtime.getURL("app/app.html");
const MENU_ID = "read-codes";

// Bring the Code Sifter page forward, or open it.
async function openApp() {
  const where = await browser.runtime.sendMessage({ type: "app:where" }).catch(() => null);
  if (where?.tabId != null) {
    await browser.tabs.update(where.tabId, { active: true });
    if (where.windowId != null && browser.windows) {
      await browser.windows.update(where.windowId, { focused: true }).catch(() => {});
    }
    return;
  }
  await browser.tabs.create({ url: APP_URL });
}

browser.action.onClicked.addListener(openApp);

// Firefox for Android has no context menus, so everything here is desktop only.
if (browser.menus) {
  browser.runtime.onInstalled.addListener(() => {
    browser.menus.create({ id: MENU_ID, title: "Read Bandcamp codes", contexts: ["image"] });
  });

  browser.menus.onClicked.addListener((info) => {
    if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
    const url = info.srcUrl;
    // permissions.request must run while the click still counts as user input, so before any await.
    const asked = /^https?:/.test(url)
      ? browser.permissions.request({ origins: [`${new URL(url).origin}/*`] }).catch(() => false)
      : Promise.resolve(true);
    asked.then(async () => {
      await browser.storage.session.set({ pendingImage: { url, at: Date.now() } });
      await openApp();
    });
  });
}
