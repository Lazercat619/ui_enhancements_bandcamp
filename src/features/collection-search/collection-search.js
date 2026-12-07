// Collection search: passes the setting to search-trim-main.js, which runs in the page's context
// and can't read the extension's storage, as an attribute on <html>.
Toolkit.follow("collectionSearch", (settings) => {
  document.documentElement.toggleAttribute("data-bct-search-trim", Boolean(settings.enabled));
});
