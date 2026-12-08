// Collection search: ignores spaces before and after the text in Bandcamp's collection search.
// On whenever the collection toolkit view is (it has no setting of its own; the toolkit view's
// own search trims too). Passed to search-trim-main.js, which runs in the page's context and
// can't read the extension's storage, as an attribute on <html>.
Toolkit.follow("collectionView", (settings) => {
  document.documentElement.toggleAttribute("data-bct-search-trim", Boolean(settings.enabled));
});
