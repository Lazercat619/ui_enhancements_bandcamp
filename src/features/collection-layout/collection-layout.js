// Collection and wishlist layout, on fan pages (bandcamp.com/<name>, bandcamp.com/<name>/wishlist).
// All the work is in collection-layout.css; this only passes the settings to it.
Toolkit.follow("collectionLayout", (settings) =>
  Toolkit.setLayoutAttributes("bct-collection", settings, {
    fullWidth: "wide",
    hideCollectedBy: "no-collected-by",
    hideFavoriteTrack: "no-fav-track",
    hideItemMenus: "no-item-menus",
  }));
