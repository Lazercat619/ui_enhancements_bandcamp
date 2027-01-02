import { extractCodes, hasLookalikes, lookalikeVariants, mergeCodes } from "../src/lib/codes.js";
import { runChecks, remainingCodes, describe } from "../src/lib/checker.js";
import { createOcr } from "../src/lib/ocr.js";

const log = document.getElementById("log");
const report = { passed: 0, failed: [], samples: [] };
const print = (line, cls) => {
  const span = document.createElement("span");
  if (cls) span.className = cls;
  span.textContent = `${line}\n`;
  log.append(span);
};

async function test(name, fn) {
  try {
    await fn();
    report.passed++;
    print(`ok   ${name}`);
  } catch (err) {
    report.failed.push(`${name}: ${err.message}`);
    print(`FAIL ${name}: ${err.message}`, "fail");
  }
}
function eq(actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`expected ${e}, got ${a}`);
}

// --- Feature settings (src/features/settings.js) ----------------------------------------
// A stand-in for browser.storage.local, enough for Toolkit.load and Toolkit.update.
function fakeStorage(saved = {}) {
  const data = structuredClone(saved);
  globalThis.browser = { storage: {
    local: { get: async (key) => (key in data ? { [key]: structuredClone(data[key]) } : {}), set: async (o) => Object.assign(data, structuredClone(o)) },
    onChanged: { addListener() {} },
  } };
  return data;
}
await test("settings: defaults fill in what isn't saved", async () => {
  // The removed collection layout's saved settings: not a feature any more.
  fakeStorage({ features: { collectionLayout: { enabled: true, fullWidth: false, view: "list" } } });
  const all = await Toolkit.load();
  eq(["collectionLayout" in all, all.collectionView.gridSize, all.collectionView.fullWidth], [false, 180, false]);
  eq(all.discographyTable, Toolkit.FEATURES.discographyTable);
});
await test("settings: the cover size is the custom profile layout's, carried over from the collection layout's", async () => {
  fakeStorage({ features: { collectionLayout: { gridSize: 250 } } });
  let all = await Toolkit.load();
  eq(all.collectionView.gridSize, 250);
  // Its own once saved there; out of range: 100 to 300.
  fakeStorage({ features: { collectionLayout: { gridSize: 250 }, collectionView: { gridSize: 140 } } });
  eq((await Toolkit.load()).collectionView.gridSize, 140);
  fakeStorage({ features: { collectionLayout: { gridSize: 400 } } });
  eq((await Toolkit.load()).collectionView.gridSize, 300);
});
await test("settings: full width is the custom profile layout's, narrow only if it was before", async () => {
  // Before 2026-12-09 the toolkit view was narrow only with the collection layout on and its full width off.
  const wide = async (features) => { fakeStorage({ features }); const all = await Toolkit.load(); return all.collectionView.fullWidth; };
  eq(await wide({}), true);
  eq(await wide({ collectionLayout: { enabled: true, fullWidth: false } }), false);
  eq(await wide({ collectionLayout: { enabled: false, fullWidth: false } }), true);
  eq(await wide({ collectionLayout: { enabled: true, fullWidth: false }, collectionView: { fullWidth: true } }), true);
});
await test("settings: update changes one feature and keeps the rest", async () => {
  const data = fakeStorage({ features: { collectionView: { enabled: true } } });
  await Toolkit.update("discographyTable", { enabled: true });
  await Toolkit.update("scanSettings", { delay: 2500 });
  eq([data.features.collectionView.enabled, data.features.discographyTable.enabled, data.features.scanSettings.delay], [true, true, 2500]);
});
await test("settings: features are on until turned off; the item extras are off", async () => {
  fakeStorage({});
  const all = await Toolkit.load();
  const ids = ["collectionView", "newReleasesTab", "feedFilters", "discoverFilters", "playlists", "player", "darkMode", "supporterCards", "discographyTable"];
  eq(ids.map((id) => all[id].enabled), ids.map(() => true));
  eq([all.collectionView.showGenreTags, all.collectionView.showFavoriteTrack], [false, false]);
  eq(all.collectionView.showCollectedCount, true);
  eq(all.collectionView.playWholeAlbum, false);
  eq(all.collectionView.showGiftLink, false);
  // One turned off in the hub stays off; the new releases tab follows the profile layout.
  fakeStorage({ features: { darkMode: { enabled: false }, collectionView: { enabled: false } } });
  const off = await Toolkit.load();
  eq([off.darkMode.enabled, off.collectionView.enabled, off.newReleasesTab.enabled, off.player.enabled], [false, false, false, true]);
});
await test("settings: the scan delay is shared, carried over from the discography table's, 0.25 to 3 s", async () => {
  const delay = async (features) => { fakeStorage({ features }); return (await Toolkit.load()).scanSettings.delay; };
  eq(await delay({}), 1000);
  eq(await delay({ discographyTable: { delay: 2000 } }), 2000);
  eq(await delay({ discographyTable: { delay: 2000 }, scanSettings: { delay: 750 } }), 750);
  eq(await delay({ discographyTable: { delay: 10000 } }), 3000);
  eq(await delay({ scanSettings: { delay: 100 } }), 250);
  eq(await delay({ scanSettings: { delay: "nonsense" } }), 1000);
});
// --- How a scan slows down when throttled (src/shared/scan-pace.js) ---------------------
await test("scan pace: 429 and 503 are what a scan waits for, nothing else", () => {
  const yes = (message) => ScanPace.isThrottled(new Error(message));
  eq([yes("details: HTTP 429"), yes("release page: HTTP 503"), yes("wishlist_items: HTTP 429")], [true, true, true]);
  // Not a throttle: a missing page, a refusal, or a status that only starts with 429.
  eq([yes("details: HTTP 404"), yes("no details"), yes("HTTP 4291"), ScanPace.isThrottled(null)], [false, false, false, false]);
});
await test("scan pace: one pause at a time, however many readers see the 429", async () => {
  const pace = ScanPace.create({ first: 20, max: 4000, tries: 3 });
  eq(pace.tries, 3);
  eq(pace.left(), 0); // nothing to wait for until Bandcamp asks
  eq(pace.pause(), 20);
  // While that pause runs another reader gets 0: it waits the pause out rather than adding one.
  eq([pace.pause(), pace.left() > 0], [0, true]);
  eq(await pace.settle(), true); // waited out, not stopped
  eq(pace.left(), 0);
});
await test("scan pace: the wait doubles up to max, and a release read fine starts it over", async () => {
  const pace = ScanPace.create({ first: 1, max: 4, tries: 3 });
  const next = async () => { const ms = pace.pause(); await pace.settle(); return ms; };
  eq([await next(), await next(), await next(), await next()], [1, 2, 4, 4]);
  pace.ok();
  eq(await next(), 1);
});
await test("scan pace: a pause is waited out in steps and Stop ends it early", async () => {
  const pace = ScanPace.create({ first: 10000, max: 10000, tries: 3 });
  pace.pause();
  const seen = [];
  let stop = false;
  setTimeout(() => { stop = true; }, 60);
  const started = Date.now();
  const over = await pace.settle(() => stop, (left) => seen.push(left));
  // Stopped, not waited out: it didn't sit through the 10 s.
  eq([over, Date.now() - started < 3000, seen.length > 0, seen[0]], [false, true, true, 10]);
  eq(pace.left() > 0, true); // the pause is still on: the scan ended, it didn't ride it out
});
await test("settings: a saved Also bought (np) or Follows (nf) choice is dropped: both are Fan activity now", async () => {
  fakeStorage({ features: { feedFilters: { enabled: true, kindsOff: ["np", "df", "nf"] } } });
  eq((await Toolkit.load()).feedFilters.kindsOff, ["df"]);
});
await test("cache kinds: your data and other data, from what's stored now", () => {
  const all = {
    library: { fanId: 9, owned: ["a1"], wishlist: ["t2"] },
    "collection:9": { items: [{ k: "a3" }] }, "cvmeta:collection:9": { n: 1 }, "wishlistview:9": { items: [{ k: "a4" }] },
    "newReleases:9": { items: { a5: { k: "a5" } } }, "following:9": { list: [{ band_id: 100 }] }, "followedgenres:9": { list: [] },
    // Yours: owned, wishlisted, in the cached collection or wishlist, a new release; an artist you follow.
    "release:a1": {}, "release:t2": {}, "release:a3": {}, "release:a4": {}, "release:a5": {}, "artist:100": {},
    // Others: a release that's none of those (even by an artist you follow), an artist you don't follow, other fans.
    "release:a6": {}, "artist:200": {}, "fan:bob": {}, "othercollection:7": {}, "cvmeta:othercollection:7": {},
    "otherwishlist:7": { items: [{ k: "a7" }] }, "cvmeta:otherwishlist:7": {}, "release:a7": {},
    "otherfollowing:7": {}, "otherfollowedgenres:7": {},
    // Neither: user data and state.
    features: {}, marks: {}, plays: {}, "order:9": [], "newReleasesDismissed:9": {}, newReleasesState: {}, cacheUsed: {}, genres: {},
  };
  const { mine, others } = CacheKinds.classify(all);
  eq(mine.sort(), ["artist:100", "collection:9", "cvmeta:collection:9", "followedgenres:9", "following:9", "library", "newReleases:9",
    "release:a1", "release:a3", "release:a4", "release:a5", "release:t2", "wishlistview:9"]);
  // Another fan's wishlist, and a release only on it, are other data.
  eq(others.sort(), ["artist:200", "cvmeta:othercollection:7", "cvmeta:otherwishlist:7", "fan:bob", "othercollection:7", "otherfollowedgenres:7",
    "otherfollowing:7", "otherwishlist:7", "release:a6", "release:a7"]);
  // Nothing known about you yet (no library, no following list): releases and artists are other data.
  eq(CacheKinds.classify({ "release:a1": {}, "artist:100": {} }), { mine: [], others: ["release:a1", "artist:100"] });
  eq(["release:a1", "cvmeta:wishlistview:9", "newReleasesDismissed:9", "newReleasesState", "cacheUsed", "marks"].map(CacheKinds.isCache),
    [true, true, false, false, false, false]);
});
await test("cache expiry: other data goes once unused for the setting, your data never", () => {
  const day = 20_000, max = CacheExpiry.monthsToDays(6);
  const all = {
    library: { owned: ["a1"], wishlist: [] }, "release:a1": {}, "collection:9": { items: [] },
    "release:a2": {}, "release:a3": {}, "fan:bob": {}, "artist:5": {}, "release:a4": {},
  };
  const used = { library: day - 900, "release:a1": day - 900, "release:a2": day - max - 1, "release:a3": day - max, "fan:bob": day - 400, "artist:5": day - 1, "release:gone": day };
  const { remove, used: next } = CacheExpiry.stale(all, used, day, max);
  eq(remove.sort(), ["fan:bob", "release:a2"]);
  // Yours kept however old; a4 had no day: today's; "release:gone" is no longer stored: dropped.
  eq(next, { library: day - 900, "release:a1": day - 900, "collection:9": day, "release:a3": day - max, "artist:5": day - 1, "release:a4": day });
  eq([CacheExpiry.monthsToDays(6), CacheExpiry.monthsToDays(1), CacheExpiry.monthsToDays(24)], [183, 31, 732]);
});
await test("cache expiry: last uses carried over from releaseSeen and visits", () => {
  const D = 24 * 60 * 60 * 1000, now = 20_000 * D;
  const all = {
    releaseSeen: { a1: 19_990 },
    visits: { "u:bob": now - 2 * D, "h:x.bandcamp.com": now - 3 * D },
    "release:a1": {}, "fan:bob": { at: now - 90 * D }, "othercollection:7": { fetched: now - 50 * D, username: "Bob" },
    "artist:5": { at: now - 90 * D, host: "x.bandcamp.com" }, "artist:6": { at: now - 40 * D }, "fan:nodate": {},
  };
  eq(CacheExpiry.migrated(all, { "release:a1": 19_999 }),
    { "release:a1": 19_999, "fan:bob": 19_998, "othercollection:7": 19_998, "artist:5": 19_997, "artist:6": 19_960 });
});
await test("settings: the cache settings in months, carried over from the days and months before", async () => {
  fakeStorage({});
  let all = await Toolkit.load();
  eq([all.newReleasesTab.keepMonths, all.cachedData.unusedMonths, "keepDays" in all.newReleasesTab, "releaseMonths" in all.cachedData], [6, 6, false, false]);
  // The new releases tab's days: 90 → 3 months, 14 → at least 1, 180 → 6.
  for (const [days, months] of [[90, 3], [14, 1], [180, 6]]) {
    fakeStorage({ features: { newReleasesTab: { keepDays: days } } });
    eq((await Toolkit.load()).newReleasesTab.keepMonths, months);
  }
  // Other data: the longer of the two before.
  fakeStorage({ features: { cachedData: { keepDays: 180, releaseMonths: 2 } } });
  eq((await Toolkit.load()).cachedData.unusedMonths, 6);
  fakeStorage({ features: { cachedData: { keepDays: 60, releaseMonths: 12 } } });
  eq((await Toolkit.load()).cachedData.unusedMonths, 12);
  fakeStorage({ features: { cachedData: { unusedMonths: 99, releaseMonths: 2 }, newReleasesTab: { keepMonths: 0.2, keepDays: 180 } } });
  all = await Toolkit.load();
  eq([all.cachedData.unusedMonths, all.newReleasesTab.keepMonths], [24, 1]);
});
await test("settings: the Discover filters are on, and each filter off", async () => {
  fakeStorage({});
  const all = await Toolkit.load();
  eq(all.discoverFilters, { enabled: true, hideListened: false, hideDisliked: false, hideTracks: false, nyp: false, coverSize: 200 });
  eq(all.feedFilters.hideDisliked, false);
  // The cover size: Bandcamp's own (200) by default, 150 to 250 px.
  fakeStorage({ features: { discoverFilters: { coverSize: 900 } } });
  eq((await Toolkit.load()).discoverFilters.coverSize, 250);
  fakeStorage({ features: { discoverFilters: { coverSize: 20 } } });
  eq((await Toolkit.load()).discoverFilters.coverSize, 150);
  // Saved by the earlier slider (steps of 2, Bandcamp's own was 194).
  fakeStorage({ features: { discoverFilters: { coverSize: 194 } } });
  eq((await Toolkit.load()).discoverFilters.coverSize, 200);
  fakeStorage({ features: { discoverFilters: { coverSize: 176 } } });
  eq((await Toolkit.load()).discoverFilters.coverSize, 180);
  fakeStorage({ features: { discoverFilters: { coverSize: 120 } } });
  eq((await Toolkit.load()).discoverFilters.coverSize, 150);
});

// --- Disliked artists and labels (src/shared/disliked.js) ---------------------------------
await test("disliked: a click adds an artist, another removes it; the hub's × removes one", async () => {
  const data = fakeStorage({});
  await Disliked.toggle({ id: 42, name: "Neotropolis Records", url: "https://neotropolisrecords.bandcamp.com", label: true });
  await Disliked.toggle({ id: "7", name: "Someone", url: "https://someone.bandcamp.com" });
  eq(Object.keys(data.dislikedArtists).sort(), ["42", "7"]);
  eq([data.dislikedArtists["42"].label, data.dislikedArtists["7"].label, data.dislikedArtists["7"].url], [true, false, "https://someone.bandcamp.com"]);
  await Disliked.toggle({ id: "7", name: "Someone" });
  eq(Object.keys(data.dislikedArtists), ["42"]);
  await Disliked.remove(42);
  eq(data.dislikedArtists, {});
});
await test("disliked: matched by account id only", () => {
  const list = { 42: { name: "A" } };
  eq([Disliked.has(list, "42"), Disliked.has(list, 42), Disliked.has(list, "7", 42), Disliked.has(list, "7", null), Disliked.has(list), Disliked.has(list, "")],
    [true, true, true, false, false, false]);
});

// --- Discover filters (src/features/discover-filters/discover-rules.js) ---------------------
await test("discover: a result's fields, as the API gives them", () => {
  // From /api/discover/1/discover_web, 2026-12-09 (trimmed).
  const r = { itemId: 1985761330, itemType: "a", bandId: 43958527, albumArtist: "King Gizzard & The Lizard Wizard", bandName: "bootleg gizzard",
    isSetPrice: false, price: { amount: 0, currency: "USD", is_money: true }, trackCount: 50, isFreeDownload: false };
  eq(DiscoverRules.pick(r), { id: "1985761330", type: "a", band: "43958527", tracks: 50, set: false, amount: 0, currency: "USD" });
  eq(DiscoverRules.pick({ itemId: 5, itemType: "t" }), { id: "5", type: "t", band: "", tracks: null, set: false, amount: null, currency: "" });
});
await test("discover: each filter hides only its own results", () => {
  const off = { hideListened: false, hideDisliked: false, hideTracks: false, nyp: false };
  const item = (o) => ({ id: "1", type: "a", band: "9", tracks: 8, set: false, amount: 900, ...o });
  const ctx = { isListened: (key) => key === "a2", disliked: { 9: { name: "Label", label: true } } };
  const why = (o, s) => DiscoverRules.hiddenBy(item(o), { ...off, ...s }, ctx);
  eq([why({}, {}), why({ id: "2" }, {}), why({ type: "t" }, {}), why({ amount: 0 }, {})], [null, null, null, null]); // all off
  eq([why({}, { hideDisliked: true }), why({ band: "8" }, { hideDisliked: true })], ["disliked", null]);
  eq([why({ id: "2", band: "8" }, { hideListened: true }), why({ id: "3", band: "8" }, { hideListened: true }), why({ id: "2", type: "t", band: "8" }, { hideListened: true })], ["listened", null, null]);
  eq([why({ type: "t", band: "8" }, { hideTracks: true }), why({ tracks: 1, band: "8" }, { hideTracks: true }), why({ tracks: 2, band: "8" }, { hideTracks: true }), why({ tracks: null, band: "8" }, { hideTracks: true })],
    ["tracks", "tracks", null, null]);
  // Name your price: no minimum and not a set price; $1 or more, a set price, or no price known: hidden.
  eq([why({ amount: 0, band: "8" }, { nyp: true }), why({ amount: 100, band: "8" }, { nyp: true }), why({ amount: 0, set: true, band: "8" }, { nyp: true }), why({ amount: null, band: "8" }, { nyp: true })],
    [null, "nyp", "nyp", "nyp"]);
  // No data (drawn before the filters started), or not a release: never hidden.
  eq([DiscoverRules.hiddenBy(undefined, { ...off, nyp: true }, ctx), why({ type: "s" }, { nyp: true, hideDisliked: true })], [null, null]);
});

delete globalThis.browser;

// --- Release labels (src/shared/release-format.js) -------------------------------------------
// The cases checked against Bandcamp's pages on 2026-12-07 (docs/plan-discography-details.md).
const price = (o) => ({ min: 0, set: false, free: false, currency: "GBP", preorder: false, purchasable: true, digital: true, ...o });
await test("prices: free, name your price, minimum, fixed, not for sale, preorder", () => {
  const L = ReleaseFormat.priceLabel;
  eq([
    L(price({ free: true, purchasable: false, currency: "USD" })),
    L(price({})),
    L(price({ min: 0.5 })).replace(/\s/g, " "),
    L(price({ min: 9, set: true })),
    L(price({ purchasable: false })),
    L(price({ min: 13, currency: "EUR", preorder: true })).endsWith("or more · Preorder"),
  ], ["Free", "Name your price", "£0.50 or more", "£9", "Not for sale", true]);
  eq(L(price({ min: 0.5 }), { short: true }).replace(/\s/g, " "), "£0.50"); // the discography table's Price column
  // A real fixed-price album (sandboaxtrials2electricboogaloo, "2nd one", checked 2026-12-08):
  // Bandcamp's details answer { price: 9, is_set_price: true, currency: "USD" }; its page shows "$9".
  eq(L(price({ min: 9, set: true, currency: "USD" })), "$9");
  // Both real answers, read the way the extension reads them (Releases.fromApi): the fixed-price
  // album, and a not-for-sale one (citiesaviv, "Immortal Flame", checked 2026-12-08: Bandcamp
  // stopped offering not-for-sale releases in 2013; the answer keeps a stale price of 100).
  const real = (o) => L(Releases.fromApi({ type: "a", tracks: [], ...o }).price);
  eq([
    real({ price: 9, is_set_price: true, currency: "USD", free_download: false, is_purchasable: true }),
    real({ price: 100, is_set_price: false, currency: "USD", free_download: false, is_purchasable: false }),
  ], ["$9", "Not for sale"]);
});
await test("prices: sort order is free, name your price, by amount, not for sale", () => {
  const R = ReleaseFormat.priceRank;
  const order = [price({ min: 5 }), price({ purchasable: false }), price({}), price({ free: true }), price({ min: 0.5 })]
    .map((p) => [R(p), ReleaseFormat.priceLabel(p)]).sort((a, b) => a[0] - b[0]).map((x) => x[1].replace(/\s/g, " "));
  eq(order, ["Free", "Name your price", "£0.50 or more", "£5 or more", "Not for sale"]);
});
await test("preorders: flagged and not released yet", () => {
  const P = ReleaseFormat.isPreorder, now = Date.UTC(2026, 11, 10);
  eq([P(true, null, now), P(true, now + 1, now), P(true, now - 1, now), P(false, now + 1, now), P(undefined, null, now)],
     [true, true, false, false, false]);
});
await test("cover ribbon: Pre-order, else New for a purchase after the page's date", () => {
  const C = ReleaseFormat.coverRibbon, since = Date.UTC(2026, 11, 19);
  eq([C(true, since + 1, since), C(true, null, null), C(false, since + 1, since), C(false, since - 1, since),
      C(false, since, since), C(false, since + 1, null), C(false, null, since)],
     ["Pre-order", "Pre-order", "New", "", "", "", ""]);
});
await test("durations", () => {
  eq([ReleaseFormat.duration(186), ReleaseFormat.duration(4659), ReleaseFormat.longDuration(368), ReleaseFormat.longDuration(4659)],
     ["3:06", "1:17:39", "6 min", "1 h 18 min"]);
});

// --- Custom order (src/features/collection-view/order.js) ----------------------------------------
await test("order: new purchases on top, newest first; removed items drop out", () => {
  const O = CollectionOrder;
  eq(O.merge(null, ["a3", "a2", "a1"]), ["a3", "a2", "a1"]);
  eq(O.merge(["a1", "a9", "a2"], ["a4", "a3", "a2", "a1"]), ["a4", "a3", "a1", "a2"]);
});
await test("order: move a block to a position, before or after an item", () => {
  const O = CollectionOrder, order = ["a1", "a2", "a3", "a4", "a5"];
  eq(O.moveTo(order, ["a4", "a2"], 0), ["a2", "a4", "a1", "a3", "a5"]);
  eq(O.moveTo(order, ["a1"], 99), ["a2", "a3", "a4", "a5", "a1"]);
  eq(O.moveBefore(order, ["a5"], "a2"), ["a1", "a5", "a2", "a3", "a4"]);
  eq(O.moveBefore(order, ["a1"], null), ["a2", "a3", "a4", "a5", "a1"]);
  eq(O.moveAfter(order, ["a1", "a2"], "a4"), ["a3", "a4", "a1", "a2", "a5"]);
});
await test("order: export and import round trip; bad files refused", () => {
  const O = CollectionOrder;
  const back = O.parseFile(O.exportFile({ fanId: 7, keys: ["a1", "t2", "a1", "x3"] }));
  eq([back.keys, back.fanId], [["a1", "t2"], 7]);
  const errors = ["{", "{}", JSON.stringify({ format: O.FORMAT, version: 2, order: [] })].map((text) => {
    try { O.parseFile(text); return "accepted"; } catch (err) { return err.message.split(" ")[0]; }
  });
  eq(errors, ["this", "this", "this"]);
});

await test("folders: add, rename, assign, delete; names must differ", () => {
  const O = CollectionOrder;
  let { folders, id } = O.addFolder(O.emptyFolders(), " Synthwave ");
  const second = O.addFolder(folders, "Jazz");
  folders = O.assign(second.folders, ["a1", "a2"], id);
  folders = O.assign(folders, ["a2"], second.id);
  folders = O.assign(folders, ["a3"], id);
  folders = O.assign(folders, ["a3"], null);
  eq([id, second.id, folders.of], ["f1", "f2", { a1: "f1", a2: "f2" }]);
  const dup = (() => { try { O.addFolder(folders, "jazz"); return "accepted"; } catch { return "refused"; } })();
  folders = O.renameFolder(folders, "f2", "Jazz fusion");
  folders = O.deleteFolder(folders, "f1");
  eq([dup, folders.list, folders.of, O.addFolder(folders, "New").id], ["refused", [{ id: "f2", name: "Jazz fusion" }], { a2: "f2" }, "f3"]);
});
await test("folders: travel in the export file, cleaned on import", () => {
  const O = CollectionOrder;
  const folders = { list: [{ id: "f1", name: "Keep" }, { id: "bad", name: "x" }], of: { a1: "f1", a2: "f9", nope: "f1" } };
  eq(O.parseFile(O.exportFile({ fanId: 7, keys: ["a1"], folders })).folders, { list: [{ id: "f1", name: "Keep" }], of: { a1: "f1" } });
  eq(O.parseFile(O.exportFile({ fanId: 7, keys: ["a1"], folders: O.emptyFolders() })).folders, null);
  eq(O.cleanFolders({ list: [{ id: "f1", name: "A" }], of: { a1: "f1", a2: "f1" } }, ["a2"]).of, { a2: "f1" });
});
await test("favorites: travel in the export file; none in older files", () => {
  const O = CollectionOrder;
  eq(O.parseFile(O.exportFile({ fanId: 7, keys: ["a1"], favorites: ["a1", "t2", "a1", "bad"] })).favorites, ["a1", "t2"]);
  eq(O.parseFile(O.exportFile({ fanId: 7, keys: ["a1"] })).favorites, null);
});

// A fake collection API for CollectionOrder.readPages: `keys` newest first, `pageSize` a page at most.
function fakeCollection(keys) {
  const asked = [];
  const fetchPage = async (count, token) => {
    asked.push(count);
    const from = token == null ? 0 : Number(token);
    const items = keys.slice(from, from + count).map((k) => ({ k }));
    const end = from + items.length;
    return { items, keys: items.map((i) => i.k), next: items.length ? String(end) : undefined, more: end < keys.length };
  };
  return { asked, fetchPage };
}
await test("collection: a full read pages through everything", async () => {
  const keys = Array.from({ length: 12 }, (_, i) => `a${i}`);
  const api = fakeCollection(keys);
  let waits = 0;
  const items = await CollectionOrder.readPages(api.fetchPage, { page: 5, wait: async () => { waits += 1; } });
  eq(items.map((i) => i.k), keys);
  eq([api.asked, waits], [[5, 5, 5], 2]);
});
await test("collection: Refresh asks for 20, and goes on only while all are new", async () => {
  const keys = Array.from({ length: 100 }, (_, i) => `a${i}`);
  // 3 new: one request of 20, which reaches known items.
  let api = fakeCollection(keys);
  let items = await CollectionOrder.readPages(api.fetchPage, { known: new Set(keys.slice(3)), page: 50 });
  eq([api.asked, items.length], [[20], 20]);
  // Nothing new: still one request.
  api = fakeCollection(keys);
  await CollectionOrder.readPages(api.fetchPage, { known: new Set(keys), page: 50 });
  eq(api.asked, [20]);
  // 20 new exactly: the first page is all new, so the next is read (and has known ones).
  api = fakeCollection(keys);
  await CollectionOrder.readPages(api.fetchPage, { known: new Set(keys.slice(20)), page: 50 });
  eq(api.asked, [20, 50]);
  // 85 new: pages of 50 until one has a known item.
  api = fakeCollection(keys);
  items = await CollectionOrder.readPages(api.fetchPage, { known: new Set(keys.slice(85)), page: 50 });
  eq([api.asked, items.length], [[20, 50, 50], 100]);
  // All new, and Bandcamp has no more: stops at the end.
  api = fakeCollection(keys.slice(0, 30));
  items = await CollectionOrder.readPages(api.fetchPage, { known: new Set(["zzz"]), page: 50 });
  eq([api.asked, items.length], [[20, 50], 30]);
});
await test("collection: Refresh adds only the items not cached yet", () => {
  const cached = [{ k: "a2", t: "kept" }, { k: "a3" }];
  const merged = CollectionOrder.addNewItems(cached, [{ k: "a1" }, { k: "a2", t: "read again" }]);
  eq(merged, [{ k: "a2", t: "kept" }, { k: "a3" }, { k: "a1" }]);
  eq(CollectionOrder.addNewItems(cached, [{ k: "a2" }, { k: "a3" }]), null);
  eq(CollectionOrder.addNewItems(cached, []), null);
});

await test("bulk download: Bandcamp's preparing answer, script-wrapped or plain", () => {
  const P = BulkDownload.parseAnswer;
  eq([
    P('if ( window.Downloads ) { Downloads.statResult ( {"result":"ok","download_url":"x"} ) };'),
    P('{"result":"err","errortype":"ExpirationError"}'),
    P("<html>nope</html>"),
  ], [{ result: "ok", download_url: "x" }, { result: "err", errortype: "ExpirationError" }, null]);
  eq([BulkDownload.fileName({ type: "album", artist: "A", title: "B" }, "flac"), BulkDownload.fileName({ type: "track", artist: "A", title: "B" }, "aac-hi")],
     ["A - B.zip", "A - B.m4a"]);
});

// --- New releases tab (src/features/new-releases/new-releases-data.js) ----------------------------
// --- Player: track list and queue (src/shared/player-data.js) ---
await test("releases: tracks say whether they can be streamed", async () => {
  // From a real album where only track 7 of 8 streams (album-details answer, trimmed).
  const r = Releases.fromApi({ type: "a", tracks: [
    { track_num: 6, title: "The Banquet", duration: 200, track_id: 3183798846, is_streamable: false },
    { track_num: 7, title: "The Road to Redemption", duration: 220, track_id: 3884325850, is_streamable: true },
    { track_num: 8, title: "Old answer without the flag", duration: 10, track_id: 1 },
  ] });
  eq(r.tracks.map((t) => t.s), [false, true, true]);
});

await test("releases: genre tags, without place tags", () => {
  // Tags as Bandcamp's album-details answer gives them (checked 2026-12-08); places have isloc.
  const r = Releases.fromApi({ type: "a", tracks: [], tags: [
    { name: "ambient", norm_name: "ambient", isloc: false },
    { name: "Brooklyn", norm_name: "brooklyn", isloc: true, loc_id: 2047144689 },
    { name: "drone", norm_name: "drone" },
  ] });
  eq(r.tags, ["ambient", "drone"]);
  eq(Releases.fromApi({ type: "a", tracks: [] }).tags, []);
});

await test("releases: supporters from the release page, more past what it lists", () => {
  // As a release page holds them (collectors-data, checked 2026-12-10): icons and reviews are
  // two lists apart; Bandcamp says when it has more.
  const page = (blob) => `<div id="collectors-data" data-blob="${JSON.stringify(blob).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></div>`;
  const fan = (id) => ({ fan_id: id, username: `u${id}`, name: "A & B" });
  eq(Releases.fansFrom(page({ thumbs: [fan(1), fan(2)], reviews: [fan(3)], more_thumbs_available: false, more_reviews_available: false })), { n: 3, more: false });
  eq(Releases.fansFrom(page({ thumbs: Array.from({ length: 80 }, (_, i) => fan(i)), reviews: [], more_thumbs_available: true })), { n: 80, more: true });
  eq(Releases.fansFrom(page({ thumbs: [], reviews: [fan(1)], more_reviews_available: true })), { n: 1, more: true });
  eq(Releases.fansFrom(page({ thumbs: [], reviews: [] })), { n: 0, more: false });
  eq(Releases.fansFrom("<html>no supporters data</html>"), null);
});

await test("releases: an album's favorite track choices, as Bandcamp's collection grid reads them", async () => {
  const realFetch = globalThis.fetch;
  const asked = [];
  let answer = null;
  globalThis.fetch = async (url) => { asked.push(url); return answer; };
  try {
    // From /fan_fav_track_candidates, 2026-12-14 (trimmed): a track without an id is left out.
    answer = { ok: true, json: async () => ({ ok: true, tracks: [
      { track_id: 11, title: "One", track_num: 1 }, { track_id: 12, track_num: 2 }, { title: "No id", track_num: 3 },
    ] }) };
    eq(await Releases.favCandidates({ albumId: 77 }), { tracks: [{ id: 11, title: "One", num: 1 }, { id: 12, title: "", num: 2 }] });
    eq(asked, ["https://bandcamp.com/fan_fav_track_candidates?album_id=77"]);
    const fails = async (args) => { try { await Releases.favCandidates(args); return null; } catch (err) { return err.message; } };
    // Not a number: never asked.
    eq(await fails({ albumId: "77&x=1" }), "bad album id");
    eq(asked.length, 1);
    answer = { ok: false, status: 403 };
    eq(await fails({ albumId: 77 }), "HTTP 403");
    answer = { ok: true, json: async () => ({ ok: false, error_message: "not yours" }) };
    eq(await fails({ albumId: 77 }), "not yours");
    answer = { ok: true, json: async () => ({ ok: true }) };
    eq(await fails({ albumId: 77 }), "no tracks");
  } finally {
    globalThis.fetch = realFetch;
  }
});

// --- The covers' add to queue button (src/shared/queue-button.js) ---------------------------------

await test("queue button: hidden while queued, sends its release, ticks on its own answer only, shows a refusal", async () => {
  const sent = [];
  const errors = [];
  let coverClicks = 0;
  const onSend = (event) => sent.push(event.detail);
  const answer = (detail) => document.dispatchEvent(new CustomEvent("bct-player-enqueued", { detail }));
  document.addEventListener("bct-player-enqueue-list", onSend);
  const had = globalThis.browser;
  let changed = null; // the button's storage listener
  globalThis.browser = { storage: {
    local: { get: async () => ({ "player:state": { queue: [{ key: "a9", url: "https://x.bandcamp.com/album/nine", pick: null }] } }) },
    onChanged: { addListener: (f) => { changed = f; } },
  } };
  const queue = (list) => changed({ "player:state": { newValue: list && { queue: list } } }, "local");
  try {
    // Already queued when the page opened; hidden until it's removed (or the queue closed).
    const make = (key, pick = null) => QueueButton.make("x", () => ({ url: `https://x.bandcamp.com/album/${key}`, key, pick }), () => {});
    const isQueued = (b) => b.classList.contains("bct-qb-queued");
    const nine = make("a9");
    await new Promise((resolve) => setTimeout(resolve, 0));
    eq(isQueued(nine), true);
    const one = make("a1", "featured");
    eq(isQueued(one), false);
    queue([{ key: "a1", url: "https://x.bandcamp.com/album/a1", pick: "77" }]);
    eq([isQueued(nine), isQueued(one), isQueued(make("a1"))], [false, true, true]);
    queue([{ key: null, url: "https://x.bandcamp.com/album/a9/" }]); // known by its address only
    eq([isQueued(nine), isQueued(one)], [true, false]);
    queue(null);
    eq([isQueued(nine), isQueued(one)], [false, false]);

    const cover = document.createElement("div");
    cover.addEventListener("click", () => { coverClicks += 1; });
    const button = QueueButton.make("Some album", () => ({ url: "https://x.bandcamp.com/album/a", key: "a1", pick: null }), (text) => errors.push(text));
    cover.append(button);
    button.click();
    eq([sent.length, sent[0].list[0].key, button.disabled, coverClicks], [1, "a1", true, 0]);
    answer({ id: null, added: 3 }); // another request's answer
    eq([button.disabled, button.classList.contains("bct-qb-done")], [true, false]);
    answer({ id: sent[0].id, added: 0, skipped: 1, error: null });
    eq([button.disabled, button.classList.contains("bct-qb-done"), button.title], [false, true, "Already in the queue"]);
    button.click();
    answer({ id: sent[1].id, added: 0, error: "the player is off" });
    eq([button.disabled, errors], [false, ["Couldn't add it to the queue: the player is off"]]);
  } finally {
    if (had) globalThis.browser = had; else delete globalThis.browser;
    document.removeEventListener("bct-player-enqueue-list", onSend);
  }
});

// --- The search fields' clear button (src/shared/search-clear.js) --------------------------------
await test("search clear: the X empties the field, tells its listener once and focuses it", () => {
  const input = document.createElement("input");
  input.type = "search";
  const box = SearchClear.wrap(input);
  eq([box.className, [...box.children].map((c) => c.tagName)], ["bct-clear", ["INPUT", "BUTTON"]]);
  const button = box.lastChild;
  eq([box.firstChild === input, button.type, button.getAttribute("aria-label")], [true, "button", "Clear search"]);
  document.body.append(box);
  try {
    input.value = "abc";
    const heard = [];
    box.addEventListener("input", () => heard.push(input.value));
    button.click();
    eq([input.value, heard, document.activeElement === input], ["", [""], true]);
  } finally {
    box.remove();
  }
});

// Features share Bandcamp's pages, so a class two of them give their elements gets both features'
// styles, and one may remove the other's elements (bct-sc, 2026-12-30: the supporter cards' lines
// side by side). A feature is a folder; each file in shared/ is its own.
await test("class names: no two features give their elements the same one", async () => {
  const files = [...new Set(Object.values(ContentScripts.FEATURES).flatMap((f) => [...(f.lib ?? []), ...f.js]))];
  const owners = new Map(); // class -> the features giving it
  await Promise.all(files.map(async (file) => {
    const response = await fetch(`../src/${file}`);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    const owner = file.startsWith("shared/") ? file : file.split("/").slice(0, 2).join("/");
    // Where an element gets its classes: el("tag", …), className = …, class="…"; the strings
    // from there to the end of the line that are class names only (not selectors).
    for (const [, rest] of (await response.text()).matchAll(/(?:\bel\(\s*["'`]\w+["'`],|\bclassName\s*=(?!=)|\bclass=(?=["']))(.*)/g)) {
      for (const [, , names] of rest.matchAll(/(["'`])([\w\s-]+)\1/g)) {
        for (const name of names.split(/\s+/).filter((n) => n.startsWith("bct-"))) {
          if (!owners.has(name)) owners.set(name, new Set());
          owners.get(name).add(owner);
        }
      }
    }
  }));
  // The search still finds them: a card's and a shared file's.
  eq([[...(owners.get("bct-sc") ?? [])], [...(owners.get("bct-clear") ?? [])]], [["features/supporter-cards"], ["shared/search-clear.js"]]);
  eq([...owners].filter(([, by]) => by.size > 1).map(([name, by]) => `${name}: ${[...by].sort().join(", ")}`), []);
});

await test("content scripts: the features with search fields load the clear button", () => {
  const off = Object.fromEntries(Object.keys(ContentScripts.FEATURES).map((id) => [id, { enabled: false }]));
  for (const [id, script] of [["collectionView", "features/collection-view/collection-view.js"], ["newReleasesTab", "features/new-releases/new-releases.js"], ["discographyTable", "features/discography-table/discography-table.js"]]) {
    const [reg] = ContentScripts.registrations({ ...off, [id]: { enabled: true } });
    const own = reg.js.indexOf(script);
    eq([reg.js.includes("shared/search-clear.js"), reg.js.indexOf("shared/search-clear.js") < own, reg.css[0]], [true, true, "shared/search-clear.css"]);
  }
});

await test("content scripts: the collection view and new releases load the queue button first", () => {
  const off = Object.fromEntries(Object.keys(ContentScripts.FEATURES).map((id) => [id, { enabled: false }]));
  for (const [id, script] of [["collectionView", "features/collection-view/collection-view.js"], ["newReleasesTab", "features/new-releases/new-releases.js"]]) {
    const [reg] = ContentScripts.registrations({ ...off, [id]: { enabled: true } });
    const at = reg.js.indexOf("shared/queue-button.js");
    eq([at >= 0 && at < reg.js.indexOf(script), reg.css.includes("shared/queue-button.css")], [true, true]);
  }
});

await test("content scripts: only the features that are on are registered", async () => {
  const R = ContentScripts.registrations;
  const off = Object.fromEntries(Object.keys(ContentScripts.FEATURES).map((id) => [id, { enabled: false }]));
  eq(R(off), []);
  // Links opened in the same tab: the player's option, on both sites, only with the player on.
  const SAME_TAB = "features/same-tab-links/same-tab-links.js";
  const withSameTab = (player) => R({ ...off, player }).filter((r) => r.js.includes(SAME_TAB)).map((r) => r.id);
  eq(withSameTab({ enabled: true, sameTabLinks: true }), ["bct-bandcamp", "bct-artists"]);
  eq(withSameTab({ enabled: true, sameTabLinks: false }), []);
  eq(withSameTab({ enabled: false, sameTabLinks: true }), []);
  // Firefox for Android: the player and its same-tab option are never loaded, whatever is saved.
  const android = R({ ...off, player: { enabled: true, sameTabLinks: true } }, { android: true });
  eq(android, []);
  eq(R({ ...off, player: { enabled: true }, darkMode: { enabled: true } }, { android: true }).some((r) => r.js.includes("features/player-bar/player-bar.js")), false);
  const some = { ...off, collectionView: { enabled: true }, player: { enabled: true }, supporterCards: { enabled: true } };
  const regs = R(some);
  eq(regs.map((r) => r.id), ["bct-bandcamp", "bct-bandcamp-main-idle", "bct-artists", "bct-artists-main-idle"]); // the player's nag script is on both sites
  const bc = regs[0];
  eq(bc.js.slice(0, 2), ["shared/platform.js", "features/settings.js"]);
  eq(new Set(bc.js).size, bc.js.length); // each file once
  eq(bc.js.includes("features/feed-filters/feed-filters.js"), false);
  eq(bc.js.indexOf("shared/marks.js") < bc.js.indexOf("features/collection-view/collection-view.js"), true);
  eq(regs[1].world, "MAIN");
  eq(regs[2].js.includes("features/discography-table/discography-table.js"), false);
  eq(regs[2].js.includes("features/player-bar/player-bar.js"), true);
  eq(regs[2].excludeMatches, ["https://bandcamp.com/*"]);
  // Every file named exists in the package.
  // The Discover filters: their page script at document_start; with them (or the feed filters)
  // on, the dislike button on artists' sites.
  const discover = R({ ...off, discoverFilters: { enabled: true } });
  eq(discover.map((r) => r.id), ["bct-bandcamp", "bct-bandcamp-main-start", "bct-artists"]);
  eq(discover[1].js, ["features/discover-filters/discover-filters-main.js"]);
  eq(discover[0].js.indexOf("shared/disliked.js") < discover[0].js.indexOf("features/discover-filters/discover-filters.js"), true);
  eq(discover[2].js, ["shared/platform.js", "features/settings.js", "shared/disliked.js", "features/artist-star/artist-star.js"]);
  eq(R({ ...off, feedFilters: { enabled: true } }).find((r) => r.id === "bct-artists")?.js.includes("features/artist-star/artist-star.js"), true);
  // With the album page layout on too: the button's script once.
  const both = R({ ...off, discoverFilters: { enabled: true }, supporterCards: { enabled: true } }).find((r) => r.id === "bct-artists");
  eq(both.js.filter((f) => f.endsWith("artist-star.js")).length, 1);
  const files = [...new Set(Object.values(ContentScripts.FEATURES).flatMap((f) => [...(f.lib ?? []), ...f.js, ...(f.css ?? []), ...(f.mainStart ?? []), ...(f.mainIdle ?? [])]))];
  const missing = [];
  for (const f of files) if (!(await fetch(`../src/${f}`)).ok) missing.push(f);
  eq(missing, []);
});

// --- Edit playlists (src/shared/md5.js, src/background/playlists.js) ----------------------------
await test("md5: the RFC 1321 test suite, and UTF-8 text", () => {
  // RFC 1321, appendix A.5.
  eq(Md5.hex(""), "d41d8cd98f00b204e9800998ecf8427e");
  eq(Md5.hex("a"), "0cc175b9c0f1b6a831c399e269772661");
  eq(Md5.hex("abc"), "900150983cd24fb0d6963f7d28e17f72");
  eq(Md5.hex("message digest"), "f96b697d7cb7938d525a2f31aaf161d0");
  eq(Md5.hex("abcdefghijklmnopqrstuvwxyz"), "c3fcd3d76192e4007dfb496cca67e13b");
  eq(Md5.hex("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"), "d174ab98d277d9f5a5611c2c9f419d9f");
  eq(Md5.hex("12345678901234567890123456789012345678901234567890123456789012345678901234567890"), "57edf4a22be3c955ac49da2e2107b67a");
  // Across a block boundary (55, 56 and 64 bytes), and text that isn't ASCII (UTF-8, as Subsonic hashes).
  eq(Md5.hex("a".repeat(55)), "ef1772b6dff9a122358552954ad0df65");
  eq(Md5.hex("a".repeat(56)), "3b0c8ac703f828b04c6c197006d17218");
  eq(Md5.hex("a".repeat(64)), "014842d480b571495a4a0363793f7367");
  eq(Md5.hex("é"), "66ddcd97cfdeabb2f6fb8a999b4bc76f"); // hashlib.md5("é".encode()) in Python
});
await test("playlists: the crumbs of Bandcamp's settings page", () => {
  const crumbs = { "api/subsonic_credentials/1/generate": "|api/subsonic_credentials/1/generate|1796853431|Bgmw9oxLPw/YpHIVDKAjFKVrFMU=" };
  const html = `<head><meta id="js-crumbs-data" data-crumbs="${JSON.stringify(crumbs).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></head>`;
  eq(Playlists.crumbsOf(html), crumbs);
  eq(Playlists.crumbsOf("<html>no crumbs</html>"), {});
});
await test("playlists: a request's form sends lists as name[] and Subsonic's salted token", () => {
  const body = Playlists.form([["playlistId", "pl:1"], ["songId[]", "t:1"], ["songId[]", "t:2"], ["songId[]", "t:1"]], { username: "U", password: "sesame" }, "c19b2d");
  eq(body.getAll("songId[]"), ["t:1", "t:2", "t:1"]); // the whole list, in order, duplicates kept
  eq(body.getAll("songId"), []); // never the repeated plain name: Bandcamp keeps only its last value
  eq([body.get("u"), body.get("t"), body.get("s"), body.get("f")], ["U", Md5.hex("sesamec19b2d"), "c19b2d", "json"]);
  eq(body.has("p"), false); // the password itself never goes out
});
await test("playlists: a backup's note says what the edit changes", () => {
  const d = Playlists.describeEdit;
  eq(d(["t:1", "t:2", "t:3"], ["t:1", "t:3"]), "before removing 1 track");
  eq(d(["t:1", "t:2"], ["t:2", "t:1"]), "before reordering");
  eq(d(["t:1"], ["t:1", "t:2", "t:3"]), "before adding 2 tracks");
  eq(d(["t:1", "t:2", "t:3"], ["t:3", "t:1"], { renamed: true }), "before removing 1 track, reordering and renaming");
  eq(d(["t:1", "t:2", "t:3"], ["t:1", "t:3", "t:4"]), "before removing 1 track and adding 1 track"); // the rest kept its order
  eq(d(["t:1", "t:1"], ["t:1"]), "before removing 1 track"); // a duplicate removed
  eq(d(["t:1"], ["t:1"], { described: true }), "before changing the description");
});
await test("playlists: what Bandcamp stored differently from what was sent", () => {
  const saved = (ids, name = "Mix", comment = "") => ({ playlist: { name, comment }, songs: ids.map((id) => ({ id })) });
  eq(Playlists.differences({ songIds: ["t:1", "t:2"], name: "Mix", comment: "" }, saved(["t:1", "t:2"])), []);
  // Bandcamp's bug: the list cut to its last track.
  eq(Playlists.differences({ songIds: ["t:1", "t:2", "t:3"] }, saved(["t:3"])), ["it has 1 track where 3 were sent"]);
  eq(Playlists.differences({ songIds: ["t:1", "t:2"] }, saved(["t:2", "t:1"])), ["its tracks are in another order"]);
  eq(Playlists.differences({ name: "New", comment: "x" }, saved([], "Old", "")), ["its name differs", "its description differs"]);
});

await test("player: reads a release page's tracks", () => {
  const tralbum = { id: 7, item_type: "album", url: "https://x.bandcamp.com/album/y", artist: "X", art_id: 362401019,
    current: { title: "Y" },
    trackinfo: [
      { track_num: 1, title: "One", duration: 191.2, track_id: 11, title_link: "/track/one", file: { "mp3-128": "https://s/1" } },
      { track_num: 2, title: "Two", duration: 60, track_id: 12, title_link: "/track/two", file: null },
    ] };
  const html = `<script data-tralbum="${JSON.stringify(tralbum).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></script>`;
  const r = PlayerData.releaseFromHtml(html, "https://x.bandcamp.com/album/y");
  eq(r.key, "a7");
  eq(r.title, "Y");
  eq(r.art, "https://f4.bcbits.com/img/a0362401019_2.jpg");
  eq(r.tracks.map((t) => [t.n, t.title, t.file, t.link]), [
    [1, "One", "https://s/1", "https://x.bandcamp.com/track/one"],
    [2, "Two", null, "https://x.bandcamp.com/track/two"],
  ]);
  eq(PlayerData.releaseFromHtml("<p>no data</p>", "https://x"), null);
});

await test("player: the wishlist plays each item's featured track, one after another", () => {
  const list = [
    { url: "https://a.bandcamp.com/album/x", key: "a1", title: "X", artist: "A", pick: "11" },
    { url: "https://b.bandcamp.com/album/y", key: "a2", title: "Y", artist: "B", pick: "22" },
    { url: "https://c.bandcamp.com/track/z", key: "t3", title: "Z", artist: "C", pick: "33" },
  ];
  const queue = list.map(PlayerData.pickedStub);
  eq(queue[1].tracks.length, 1);
  // Not read yet: Next and Previous still move one item along.
  eq(PlayerData.next(queue, { r: 0, t: 0 }), { r: 1, t: 0 });
  eq(PlayerData.previous(queue, { r: 2, t: 0 }), { r: 1, t: 0 });
  eq(PlayerData.previous(queue, { r: 0, t: 0 }), null);
  // Once read, only the featured track is kept (the first track if it isn't on the page).
  const read = { key: "a2", url: list[1].url, tracks: [{ id: 21, file: "f21" }, { id: 22, file: "f22" }, { id: 23, file: "f23" }] };
  queue[1] = PlayerData.onlyPicked(read, queue[1].pick);
  eq(queue[1].tracks.map((t) => t.id), [22]);
  eq(PlayerData.onlyPicked(read, "99").tracks.map((t) => t.id), [21]);
  eq(PlayerData.onlyPicked(read, null).tracks.length, 3);
  // "featured": the release's own featured track, from its page (new releases tab).
  eq(PlayerData.onlyPicked({ ...read, featured: 23 }, "featured").tracks.map((t) => t.id), [23]);
  eq(PlayerData.onlyPicked({ ...read, tracks: [{ id: 1, file: null }, ...read.tracks] }, "featured").tracks.map((t) => t.id), [21]);
  eq(PlayerData.next(queue, { r: 1, t: 0 }), { r: 2, t: 0 });
  eq(PlayerData.previous(queue, { r: 2, t: 0 }), { r: 1, t: 0 });
});

await test("player: adds albums to the end of the queue, skipping ones already in it", () => {
  const read = { key: "a1", url: "https://a.bandcamp.com/album/x", tracks: [{ id: 11, file: "f11" }, { id: 12, file: null }] };
  eq(PlayerData.entryFor(read), read); // a release already read goes in as it is
  const stub = PlayerData.entryFor({ url: "https://b.bandcamp.com/album/y", key: "a2", title: "Y", artist: "B", pick: null });
  eq([stub.pick, PlayerData.isRead(stub)], [null, false]);
  // Empty queue: everything goes in, repeats in the list once.
  let r = PlayerData.appendNew([], [read, stub, PlayerData.entryFor({ url: "https://b.bandcamp.com/album/y/", key: null })]);
  eq([r.queue.map((x) => x.key), r.added, r.skipped], [["a1", "a2"], 2, 1]);
  // Already in the queue: by key, or by address when the key isn't known.
  const more = [{ url: "https://other.bandcamp.com/album/z", key: "a1" }, { url: "https://b.bandcamp.com/album/y?from=feed" }, { url: "https://c.bandcamp.com/track/w", key: "t3" }];
  const before = r.queue;
  r = PlayerData.appendNew(before, more.map(PlayerData.entryFor));
  eq([r.queue.map((x) => x.key), r.added, r.skipped], [["a1", "a2", "t3"], 1, 2]);
  eq(before.length, 2); // the queue given isn't changed
  // A whole-release stub is read when its turn comes: Next goes into it, then on.
  const queue = [read, stub, PlayerData.entryFor({ url: "https://c.bandcamp.com/album/v", key: "a4" })];
  eq(PlayerData.next(queue, { r: 0, t: 0 }), { r: 1, t: 0 });
  eq(PlayerData.next(queue, { r: 1, t: 0 }), { r: 2, t: 0 });
  eq(PlayerData.previous(queue, { r: 1, t: 0 }), { r: 0, t: 0 });
  eq(PlayerData.onlyPicked({ ...read, tracks: [...read.tracks, { id: 13, file: "f13" }] }, stub.pick).tracks.length, 3);
});

await test("player: a play button while a queue plays: toggle, replace, jump or ask", () => {
  const album = (key, files, extra = {}) => ({ key, url: `https://x.bandcamp.com/album/${key}`, tracks: files.map((f, i) => ({ id: Number(`${key.slice(1)}${i}`), file: f })), ...extra });
  const one = [album("a1", ["f", "f", "f"])];
  const at = { r: 0, t: 1 };
  // Nothing queued, or one release: the new one replaces it.
  eq(PlayerData.playDecision([], null, { key: "a9" }), "replace");
  eq(PlayerData.playDecision(one, at, { key: "a9" }), "replace");
  // The release playing now: toggle at the same track or none given, else jump to the track.
  eq(PlayerData.playDecision(one, at, { key: "a1" }), "toggle");
  eq(PlayerData.playDecision(one, at, { key: "a1", track: 1 }), "toggle");
  eq(PlayerData.playDecision(one, at, { key: "a1", track: 2 }), { jump: { r: 0, t: 2 } });
  eq(PlayerData.playDecision(one, at, { url: "https://x.bandcamp.com/album/a1/", trackId: 10 }), { jump: { r: 0, t: 0 } });
  // Several queued: one not in it asks; one in it jumps there, by key or address.
  const queue = [...one, album("a2", ["f", "f"], { featured: 21 }), PlayerData.entryFor({ url: "https://y.bandcamp.com/album/s", key: "a3" }),
    PlayerData.entryFor({ url: "https://z.bandcamp.com/track/w", key: "t4", pick: "featured" })];
  eq(PlayerData.playDecision(queue, at, { key: "a9", url: "https://q.bandcamp.com/album/n" }), "ask");
  eq(PlayerData.playDecision(queue, at, { key: "a2" }), { jump: { r: 1, t: 0 } });
  eq(PlayerData.playDecision(queue, at, { key: "a2", pick: "featured" }), { jump: { r: 1, t: 1 } });
  eq(PlayerData.playDecision(queue, at, { url: "https://y.bandcamp.com/album/s", track: 3 }), { jump: { r: 2, t: 3 } });
  eq(PlayerData.playDecision(queue, at, { key: "t4", trackId: 77 }), { jump: { r: 3, t: 0 } }); // one track of it queued
  eq(PlayerData.playDecision(queue, { r: 3, t: 0 }, { key: "t4", pick: "88" }), "toggle");
  // One track of an album queued (a featured track): the whole album asked for isn't "in the
  // queue" (several queued: ask; that one alone: replace); its featured track asked for is.
  const featured = [PlayerData.entryFor({ url: "https://f.bandcamp.com/album/f", key: "a5", pick: "featured" }), PlayerData.entryFor({ url: "https://g.bandcamp.com/album/g", key: "a6", pick: "featured" })];
  eq(PlayerData.playDecision(featured, { r: 0, t: 0 }, { key: "a6", url: "https://g.bandcamp.com/album/g" }), "ask");
  eq(PlayerData.playDecision(featured, { r: 0, t: 0 }, { key: "a6", pick: "featured" }), { jump: { r: 1, t: 0 } });
  eq(PlayerData.playDecision(featured.slice(0, 1), { r: 0, t: 0 }, { key: "a5", pick: null }), "replace");
  eq(PlayerData.playDecision(featured.slice(0, 1), { r: 0, t: 0 }, { key: "a5", pick: "featured" }), "toggle");
});

await test("player: Space is left to what uses it", () => {
  const box = document.createElement("div");
  box.innerHTML = '<a href="#">link</a><div class="plain">text</div><input type="text"><button><span>go</span></button>' +
    '<div contenteditable="true"><b>edit</b></div><div role="button">role</div><div class="host"></div>';
  document.body.append(box);
  const shadow = box.querySelector(".host").attachShadow({ mode: "open" });
  shadow.innerHTML = "<textarea></textarea><p>text</p>";
  const uses = (node) => {
    let path = [];
    const read = (event) => { path = event.composedPath(); };
    window.addEventListener("keydown", read);
    node.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
    window.removeEventListener("keydown", read);
    return PlayerData.usesSpace(path);
  };
  const of = (selector) => uses(box.querySelector(selector));
  eq([of("a"), of(".plain"), uses(document.body), uses(shadow.querySelector("p"))], [false, false, false, false]);
  eq([of("input"), of("button span"), of("[contenteditable] b"), of("[role=button]"), uses(shadow.querySelector("textarea"))], [true, true, true, true, true]);
  box.remove();
});

await test("player: counts a play after 30 s, or half of a short track", () => {
  eq(PlayerData.playedEnough(29, 300), false);
  eq(PlayerData.playedEnough(30, 300), true);
  eq(PlayerData.playedEnough(20, 40), true); // half of a 40 s track
  eq(PlayerData.playedEnough(19, 40), false);
  eq(PlayerData.playedEnough(30, NaN), true); // length not known yet: 30 s
  const once = PlayerData.addPlay({}, "a1", 1000);
  eq(once, { a1: { n: 1, at: 1000 } });
  eq(PlayerData.addPlay(once, "a1", 2000), { a1: { n: 2, at: 2000 } });
  eq(PlayerData.addPlay(once, "t2", 3000), { a1: { n: 1, at: 1000 }, t2: { n: 1, at: 3000 } });
});

await test("player: a play keeps the release's title, artist, address and picture", () => {
  // One picked track of an album: the album's title and address, not the track's.
  const album = { key: "a1", url: "https://x.bandcamp.com/album/a", title: "Album", artist: "A", art: "i.jpg", tracks: [{ id: 2, title: "Second", link: "https://x.bandcamp.com/track/s", file: "f" }] };
  const first = PlayerData.addPlay({ a1: { n: 2, at: 5 } }, "a1", 1000, PlayerData.onlyPicked(album, "2"));
  eq(first.a1, { n: 3, at: 1000, t: "Album", a: "A", u: "https://x.bandcamp.com/album/a", art: "i.jpg" });
  // What a later play doesn't know stays.
  eq(PlayerData.addPlay(first, "a1", 2000, { title: "", artist: "B", art: null }).a1, { n: 4, at: 2000, t: "Album", a: "B", u: "https://x.bandcamp.com/album/a", art: "i.jpg" });
  eq(PlayerData.addPlay(first, "a1", 3000).a1, { ...first.a1, n: 4, at: 3000 });
});

await test("player: a prepared next track matches only while that same entry comes next", () => {
  const album = { key: "a1", tracks: [{ file: "x", d: 200 }, { file: null, d: 100 }, { file: "y", d: 180 }] };
  const other = { key: "a2", tracks: [{ file: "z", d: 240 }] };
  const queue = [album, other];
  // Track 1 can't stream: after track 0 comes track 2.
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 0 }, true, { release: album, t: 2 }), true);
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 0 }, true, { release: album, t: 1 }), false);
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 2 }, true, { release: other, t: 0 }), true);
  // Not across releases with continueQueue off; nothing after the last track.
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 2 }, false, { release: other, t: 0 }), false);
  eq(PlayerData.preparedMatches(queue, { r: 1, t: 0 }, true, { release: other, t: 0 }), false);
  // The same release read again (a new object, as after a shuffle or a new queue): no match.
  eq(PlayerData.preparedMatches([album, { ...other }], { r: 0, t: 2 }, true, { release: other, t: 0 }), false);
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 0 }, true, null), false);
});

await test("player: when to prepare, how long to crossfade, and the fade's volumes", () => {
  eq(PlayerData.shouldPrepare(31, 0), false);
  eq(PlayerData.shouldPrepare(30, 0), true);
  eq(PlayerData.shouldPrepare(32, 2), true); // the crossfade's seconds earlier
  eq(PlayerData.shouldPrepare(NaN, 0), false); // length not known yet
  const on = { crossfade: true, crossfadeSeconds: 2 };
  eq(PlayerData.crossfadeLength({ crossfade: false, crossfadeSeconds: 2 }, 200, 200, false), 0);
  eq(PlayerData.crossfadeLength(on, 200, 200, false), 2);
  eq(PlayerData.crossfadeLength(on, 200, 200, true), 2); // same album: crossfades unless skipped
  eq(PlayerData.crossfadeLength({ ...on, crossfadeSkipAlbum: true }, 200, 200, true), 0);
  eq(PlayerData.crossfadeLength({ ...on, crossfadeSkipAlbum: true }, 200, 200, false), 2);
  eq(PlayerData.crossfadeLength(on, 3.9, 200, false), 0); // shorter than twice the period
  eq(PlayerData.crossfadeLength(on, 200, 4, false), 2);
  eq(PlayerData.crossfadeLength(on, 200, 0, false), 0); // next length not known
  eq(PlayerData.crossfadeLength({ crossfade: true, crossfadeSeconds: 40 }, 600, 600, false), 12); // at most 12
  eq(PlayerData.crossfadeLength({ crossfade: true }, 200, 200, false), 4); // 4 s by default
  eq(PlayerData.fadeVolumes(0, 1), { from: 1, to: 0 });
  eq(PlayerData.fadeVolumes(1, 0.5), { from: 0, to: 0.5 });
  eq(PlayerData.fadeVolumes(0.5, 1), { from: 0.707107, to: 0.707107 }); // equal power: no dip
  eq(PlayerData.fadeVolumes(2, 1), { from: 0, to: 1 });
});

await test("player: moves through the queue, skipping tracks that can't stream", () => {
  const rel = (files) => ({ tracks: files.map((f) => ({ file: f })) });
  const queue = [rel(["a", null, "c"]), rel([null, "e"]), { tracks: [{ title: "not read yet" }] }];
  eq(PlayerData.next(queue, { r: 0, t: 0 }), { r: 0, t: 2 });
  eq(PlayerData.next(queue, { r: 0, t: 2 }), { r: 1, t: 1 });
  eq(PlayerData.next(queue, { r: 0, t: 2 }, false), null);
  eq(PlayerData.next(queue, { r: 1, t: 1 }), { r: 2, t: 0 });
  eq(PlayerData.next(queue, { r: 2, t: 0 }), null);
  eq(PlayerData.previous(queue, { r: 1, t: 1 }), { r: 0, t: 2 });
  eq(PlayerData.previous(queue, { r: 0, t: 0 }), null);
  eq(PlayerData.firstPlayable(queue[1]), 1);
  eq(PlayerData.positionNow({ pos: 10, posAt: 1000, playing: true }, 3500), 12.5);
  eq(PlayerData.positionNow({ pos: 10, posAt: 1000, playing: false }, 3500), 10);
  eq([PlayerData.time(65), PlayerData.time(3725)], ["1:05", "1:02:05"]);
});

await test("supporter cards: read a fan's profile", () => {
  const blob = (o) => `<div id="pagedata" data-blob="${JSON.stringify(o).replace(/"/g, "&quot;")}"></div>`;
  const page = blob({
    fan_data: { name: "wolfnotdog", followers_count: 1, following_bands_count: 95, following_fans_count: 0, fav_genre: "Electronic", is_own_page: false },
    current_fan: { is_following: false, collection_count: 208 },
    collection_data: { item_count: 208 }, wishlist_data: { item_count: 16 },
  }) + '<div class="genre-wrapper">Electronic, 1,018 items in common</div><collection-playlists-tab\n  num-playlists="1"\n></collection-playlists-tab>';
  const fan = Fans.parseProfile(page);
  eq([fan.name, fan.items, fan.inCommon, fan.artists, fan.followers, fan.following, fan.wishlist, fan.own, fan.playlists],
    ["wolfnotdog", 208, 1018, 95, 1, false, 16, false, 1]);
  // Logged out: no "in common", no follow state.
  const out = Fans.parseProfile(blob({ fan_data: { name: "x", followers_count: 3 }, collection_data: { item_count: 5 } }));
  eq([out.items, out.inCommon, out.following, out.followers, out.artists], [5, null, null, 3, null]);
  // Your own page: everything a library read will go through, hidden items too (2026-12-22).
  const own = Fans.parseProfile(blob({
    fan_data: { name: "me", is_own_page: true },
    collection_data: { item_count: 1053 }, hidden_data: { item_count: 3602 }, wishlist_data: { item_count: 21 },
  }));
  eq([Fans.libraryTotal(own), Fans.libraryTotal(fan)], [4676, null]);
});

await test("artist cards: read band details and the artist's page", () => {
  const a = Artists.fromDetails({
    name: "Solitude Solutions", location: "Tokyo, Japan", bandcamp_url: "https://solitudesolutions.bandcamp.com",
    discography: [
      { item_id: 2978512325, item_type: "album", release_date: "15 Nov 2026 00:00:00 GMT" },
      { item_id: 11, item_type: "track" },
      { item_id: 2978512325, item_type: "album" }, // listed twice: counted once
      { item_id: 12, item_type: "merch" },
    ],
  });
  eq([a.name, a.location, a.count, a.keys], ["Solitude Solutions", "Tokyo, Japan", 2, ["a2978512325", "t11"]]);
  // Other artists its releases are credited to (its own name, case and spacing ignored, isn't one).
  const rel = (artist_name, i) => ({ item_id: i, item_type: "album", artist_name });
  eq(Artists.fromDetails({ name: "Hiraeth Records", discography: ["Zuwe", "Pizza Hotline", "glaciære", "zuwe "].map(rel) }).artists, 3);
  eq(Artists.fromDetails({ name: "Ana", discography: ["Ana", " ana", "Ana & Bo"].map(rel) }).artists, 1);
  const attr = (name, o) => `<div data-${name}="${JSON.stringify(o).replace(/"/g, "&quot;")}"></div>`;
  // The genre's name from the page's own list, or the built-in one without it.
  eq(Artists.fromPage(attr("band", { genre_id: 23, is_label: true }) + attr("blob", { signup_params: { genres: [{ id: 23, name: "rock" }] } })), { genre: "rock", label: true });
  eq(Artists.fromPage(attr("band", { genre_id: 3, is_label: false })), { genre: "ambient", label: false });
  eq(Artists.fromPage("<p>no band data</p>"), { genre: null, label: null });
  // A single-release artist's page redirects to the release: artist or label from the community page.
  eq(Artists.labelFromCommunity(attr("blob", { community: { band: { id: 2169643551, is_label: false } } })), false);
  eq(Artists.labelFromCommunity(attr("blob", {})), null);
});

await test("new releases: dismissed releases are never added again", () => {
  const N = NewReleasesData;
  const item = (k, pub) => ({ k, type: k[0], t: k, pub });
  const now = Date.UTC(2026, 11, 8);
  const merged = N.merge({}, [item("a1", now), item("a2", now)], now, { a2: now });
  eq(Object.keys(merged), ["a1"]);
  eq(Object.keys(N.merge(merged, [item("a2", now)], now, { a2: now })), ["a1"]);
  eq(Object.keys(N.merge(merged, [item("a2", now)], now)).sort(), ["a1", "a2"]);
});

await test("new releases: the details summary is kept when the feed lists a release again", () => {
  const N = NewReleasesData;
  const d = N.detailsSummary({ tracks: [{ d: 100 }, { d: 50.5 }], release: 5, price: { free: true, preorder: false, min: 0 } });
  eq(d, { n: 2, s: 150.5, r: 5, pr: { f: true, p: false } });
  eq(N.detailsSummary({ tracks: [] }), { n: 0, s: 0, r: null, pr: null });
  eq(N.detailsSummary({ tracks: [], tags: ["ambient", "drone"] }).g, ["ambient", "drone"]);
  const stored = { a1: { k: "a1", t: "old", bid: "7", d, seen: 3 } };
  eq(N.merge(stored, [{ k: "a1", t: "new", bid: "" }], 9).a1, { k: "a1", t: "new", bid: "7", d, seen: 3 });
});

await test("new releases: read Bandcamp's item, name your price, merge keeps everything", () => {
  const N = NewReleasesData;
  const item = (id, date, price = 0, set = false) => N.fromJson({ tralbum_type: "a", tralbum_id: id, item_title: `T${id}`, band_name: "B",
    publish_date: date, price, is_set_price: set, currency: "USD", is_purchasable: true });
  const a = item(1, "05 Dec 2026 22:16:19 GMT"), b = item(2, "01 Dec 2026 10:00:00 GMT", 5), c = item(3, "01 Sep 2026 10:00:00 GMT");
  eq([a.k, a.pub, N.isNameYourPrice(a), N.isNameYourPrice(b), N.isNameYourPrice(item(4, "", 9, true))],
     ["a1", Date.UTC(2026, 11, 5, 22, 16, 19), true, false, false]);
  const now = Date.UTC(2026, 11, 7);
  // c is three months old: kept (only the cleanup removes old releases).
  const first = N.merge(null, [b, c], now - 1000);
  const second = N.merge(first, [a, b], now);
  eq([Object.keys(first), N.sorted(second).map((x) => x.k), second.a2.seen, second.a1.seen], [["a2", "a3"], ["a1", "a2", "a3"], now - 1000, now]);
  eq(N.fromJson({ story_type: "nr", tralbum_type: "a", tralbum_id: 9, publish_date: null, story_date: "07 Dec 2026 21:10:18 GMT" }).pub, Date.UTC(2026, 11, 7, 21, 10, 18));
  // New: found since the last opening and not older than what was known then.
  const day = 24 * 3600 * 1000;
  const items = {
    a1: { k: "a1", pub: 10 * day, seen: 100 }, a2: { k: "a2", pub: 12 * day, seen: 100 },
    a3: { k: "a3", pub: 13 * day, seen: 300 },   // newer release, found later: New
    a4: { k: "a4", pub: 5 * day, seen: 300 },    // older release found by looking back: not New
  };
  eq([[...N.newKeys(items, 200)], [...N.newKeys(items, null)], [...N.newKeys({ a4: items.a4 }, 200)]], [["a3"], [], []]);
  eq(N.merge(null, [a], 0).a1.seen, 0); // the first list counts as already known
});

await test("new releases: the stretches read are joined where they meet", () => {
  const { addRead } = NewReleasesData;
  eq(addRead(undefined, 10, 20), [[10, 20]]);
  eq(addRead([[10, 20]], 30, 40), [[30, 40], [10, 20]]); // apart, newest first
  eq(addRead([[30, 40], [10, 20]], 0, 5), [[30, 40], [10, 20], [0, 5]]);
  eq(addRead([[30, 40], [10, 20]], 20, 30), [[10, 40]]); // touching both
  eq(addRead([[10, 20]], 15, 25), [[10, 25]]); // overlapping
  eq(addRead([[10, 20]], 5, 12), [[5, 20]]);
  eq(addRead([[10, 20]], 12, 18), [[10, 20]]); // inside
  eq(addRead([[30, 40], [10, 20]], 5, 45), [[5, 45]]); // around both
  eq([addRead([[10, 20]], 30, 30), addRead([[10, 20]], 50, 40)], [[[10, 20]], [[10, 20]]]); // empty, inverted
});

await test("new releases: the next gap is the newest stretch not read", () => {
  const { nextGap } = NewReleasesData;
  const read = [[80, 90], [40, 60]];
  eq(nextGap([], 10, 100), { from: 10, to: 100 }); // nothing read
  eq(nextGap(read, 10, 100), { from: 90, to: 100 });
  eq(nextGap(read, 10, 90), { from: 60, to: 80 }); // between stretches
  eq(nextGap(read, 10, 85), { from: 60, to: 80 }); // the cursor inside one
  eq(nextGap(read, 10, 80), { from: 60, to: 80 });
  eq(nextGap(read, 10, 70), { from: 60, to: 70 });
  eq(nextGap(read, 70, 90), { from: 70, to: 80 }); // no lower than the floor
  eq(nextGap(read, 10, 50), { from: 10, to: 40 });
  eq([nextGap(read, 80, 90), nextGap([[10, 90]], 10, 90), nextGap([[0, 90]], 0, 50), nextGap([], 0, undefined)], [null, null, null, null]);
});

await test("new releases: late stories are those unlisted in a stretch already read", () => {
  const { late } = NewReleasesData;
  const store = { read: [[80, 90], [40, 60]], items: { a5: { k: "a5" } } };
  const keys = (list) => list.map((i) => i.k);
  const found = [["a1", 85], ["a2", 40], ["a3", 90], ["a4", 70], ["a5", 50], ["a6", null], ["a7", 55]].map(([k, pub]) => ({ k, pub }));
  eq(keys(late(found, store, { a7: 1 })), ["a1", "a2", "a3"]); // not the gap, listed, undated, dismissed
  eq(keys(late(found, store)), ["a1", "a2", "a3", "a7"]);
  eq(late(found, { items: {} }), []); // nothing read
});

await test("new releases: dated by the release day once it's out, if that's after publishing", () => {
  const N = NewReleasesData;
  const day = (d) => Date.UTC(2026, 11, d);
  const now = day(26) + 5000;
  const item = (k, pub, r) => ({ k, pub, seen: 1, ...(r === undefined ? {} : { d: { r } }) });
  const items = {
    a1: item("a1", day(20)), // details not read
    a2: item("a2", day(17), day(26)), // out since
    a3: item("a3", day(18), day(30)), // still to come
    a4: item("a4", day(19), Date.UTC(1998, 0, 1)), // a reissue
    a5: item("a5", day(16) + 9000, day(16)), // out the day it was published
    a6: item("a6", null, day(10)), // no publish date
  };
  eq(Object.values(items).map((i) => N.dateOf(i, now)), [day(20), day(26), day(18), day(19), day(16) + 9000, null]);
  eq(N.sorted(items, now).map((i) => i.k), ["a2", "a1", "a4", "a3", "a5", "a6"]);
  // Published before the range, out within it: kept by the cleanup.
  const old = { items: { a7: item("a7", now - 40 * 864e5, now - 5 * 864e5), a8: item("a8", now - 40 * 864e5) } };
  eq(Object.keys(N.prune(old, now, 1).store.items), ["a7"]);
});

await test("new releases: the cleanup removes releases older than the range, and cuts what was read there", () => {
  const N = NewReleasesData;
  const day = 24 * 3600 * 1000, now = Date.UTC(2026, 11, 10);
  const oldest = N.rangeStart(now, 6);
  const back = { paused: true, pausedAt: now - 400 * day };
  const store = { rev: 4, fetched: now, items: {
    a1: { k: "a1", pub: now - 10 * day, seen: now }, a2: { k: "a2", pub: now - 200 * day, seen: now },
    a3: { k: "a3", pub: null, seen: now - 300 * day }, a4: { k: "a4", pub: null, seen: 0 }, // first list, undated: kept
  }, read: [[now - 10 * day, now], [now - 300 * day, now - 100 * day], [now - 500 * day, now - 400 * day]], back };
  const { store: next, changed } = N.prune(store, now, 6);
  eq([changed, Object.keys(next.items), next.rev, next.fetched], [true, ["a1", "a4"], 4, now]);
  eq(next.read, [[now - 10 * day, now], [oldest, now - 100 * day]]);
  eq(next.back, back); // the pause and when it was
  eq([Object.keys(store.items).length, store.read.length], [4, 3]); // not changed in place
  // Within the range: unchanged, the same object.
  const recent = { items: { a1: store.items.a1 }, read: [[now - 100 * day, now]], back };
  eq(N.prune(recent, now, 6), { store: recent, changed: false });
  eq(N.prune(recent, now, 3).changed, true); // 100 days back is past 3 months
});

// --- Collection search trimming (src/features/collection-search/search-trim-main.js) --------
// A stand-in for jQuery's Deferred: resolves with several values, like Bandcamp's search.
function fakeDeferred() {
  let state = null, values = [];
  const done = [], fail = [];
  const d = {
    resolve(...v) { state = "done"; values = v; done.forEach((f) => f(...v)); return d; },
    reject(...v) { state = "fail"; values = v; fail.forEach((f) => f(...v)); return d; },
    then(f, g) {
      if (state === "done") f?.(...values); else if (state === "fail") g?.(...values);
      else { if (f) done.push(f); if (g) fail.push(g); }
      return d;
    },
    promise() { return d; },
  };
  return d;
}
const searchCalls = [];
const pageJQuery = window.jQuery; // the fake redeem page's, used by the yum-main.js tests
window.jQuery = { Deferred: fakeDeferred };
window.FanCollectionAPI = {
  searchItems: (fanId, key, type) => { searchCalls.push(key); return fakeDeferred().resolve(["item"], [], {}, {}, {}, {}, key); },
};
await new Promise((r) => setTimeout(r, 400)); // search-trim-main.js looks for the API every 200 ms
const searchAnswer = (key) => new Promise((r) => FanCollectionAPI.searchItems(1, key, "collection").then((...v) => r(v)));
await test("search: sends trimmed text, answers under the text as typed", async () => {
  document.documentElement.setAttribute("data-bct-search-trim", "");
  searchCalls.length = 0;
  const answer = await searchAnswer("  schemes  ");
  eq([searchCalls, answer[0], answer[6]], [["schemes"], ["item"], "  schemes  "]);
});
await test("search: leaves text without outer spaces, and inner spaces, alone", async () => {
  searchCalls.length = 0;
  await searchAnswer("daft punk");
  eq(searchCalls, ["daft punk"]);
});
await test("search: off, sends the text as typed", async () => {
  document.documentElement.removeAttribute("data-bct-search-trim");
  searchCalls.length = 0;
  await searchAnswer(" schemes ");
  eq(searchCalls, [" schemes "]);
});
await test("search: a box with only spaces is emptied", () => {
  document.documentElement.setAttribute("data-bct-search-trim", "");
  const controls = Object.assign(document.createElement("div"), { className: "collection-controls" });
  const box = Object.assign(document.createElement("input"), { className: "search-box", value: "   " });
  controls.append(box); document.body.append(controls);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  const emptied = box.value;
  box.value = " a "; box.dispatchEvent(new Event("input", { bubbles: true }));
  eq([emptied, box.value], ["", " a "]);
  controls.remove();
  document.documentElement.removeAttribute("data-bct-search-trim");
});
window.jQuery = pageJQuery; delete window.FanCollectionAPI;

// --- Finding codes in text -------------------------------------------------------------
await test("extracts codes from OCR text", () => {
  eq(extractCodes("Mirage\nSweeps\nABCD-ef12\nRedeem at https://x.bandcamp.com/yum"), ["abcd-ef12"]);
});
await test("accepts look-alike dashes and a space around the dash", () => {
  eq(extractCodes("abcd – ef12  wxyz—9876 qqqq ~ rrrr"), ["abcd-ef12", "wxyz-9876", "qqqq-rrrr"]);
});
await test("accepts a bare eight-character line", () => {
  eq(extractCodes("abcdef12\nnot this one abcdef12x"), ["abcd-ef12"]);
});
await test("ignores longer words and removes duplicates", () => {
  eq(extractCodes("abcde-fghij abcd-efgh ABCD-EFGH IHNDIGS026.13 2026-12-06"), ["abcd-efgh"]);
});
await test("merges lists without duplicates", () => {
  eq(mergeCodes(["a", "b"], ["b", "c"]), ["a", "b", "c"]);
});
await test("flags look-alike characters", () => {
  eq(["lzfs-7ca7", "abcd-ef12", "bxzo-qqqq", "ab0d-wxyz", "abid-wxyz", "abcd-efgh"].map(hasLookalikes),
    [true, true, true, true, true, false]);
});

await test("look-alike variants change one character", () => {
  const v = lookalikeVariants("ws47-ugmx", 50);
  eq(v.includes("ws47-uqmx"), true);
  eq(v.every((x) => x.length === 9 && [...x].filter((ch, i) => ch !== "ws47-ugmx"[i]).length === 1), true);
  eq(lookalikeVariants("ws47-ugmx", 3).length, 3);
  eq(lookalikeVariants("hhhh-hhhh"), []);
});

await test("scan lock: a yielding holder gives way to a scan, not to another yielding one", async () => {
  let listener;
  const session = {};
  const platform = { onMessage: (f) => { listener = f; } };
  const api = { tabs: { onRemoved: { addListener() {} } }, storage: { session: {
    get: async (k) => (k in session ? { [k]: session[k] } : {}),
    set: async (o) => Object.assign(session, o),
    remove: async (k) => { delete session[k]; },
  } } };
  new Function("Platform", "browser", await (await fetch("../src/background/scan-lock.js")).text())(platform, api);
  const begin = (tab, id, yields) => listener({ type: "scan:begin", id, what: yields ? "names" : "collection", yields }, { tab: { id: tab } });
  eq(await begin(1, "a", true), { ok: true });
  eq((await begin(2, "b", true)).busy.what, "names");
  eq(await begin(3, "c"), { ok: true });
  await listener({ type: "scan:end", id: "a" }, { tab: { id: 1 } });
  eq(session.scanLock.tabId, 3);
  eq((await begin(1, "d", true)).busy.what, "collection");
});

// --- The checking loop -------------------------------------------------------------------
const noWait = async () => {};
const fakeCheck = (answers) => async (code) => answers[code] ?? { status: "invalid", reason: "invalid.promo_not_found" };

await test("'first' stops at the first valid code", async () => {
  const { results, stopped } = await runChecks({
    codes: ["a", "b", "c"], mode: "first", delayMs: 0, wait: noWait,
    check: fakeCheck({ a: { status: "redeemed" }, b: { status: "valid" } }),
  });
  eq(results.map((r) => r.status), ["redeemed", "valid"]);
  eq(stopped, null);
});
await test("'all' checks every code", async () => {
  const { results } = await runChecks({
    codes: ["a", "b", "c"], mode: "all", delayMs: 0, wait: noWait,
    check: fakeCheck({ a: { status: "valid" }, c: { status: "valid" } }),
  });
  eq(results.map((r) => r.status), ["valid", "invalid", "valid"]);
});
await test("'first' stops on an unexpected answer", async () => {
  const { results, stopped } = await runChecks({
    codes: ["a", "b", "c"], mode: "first", delayMs: 0, wait: noWait,
    check: fakeCheck({ b: { status: "timeout", reason: "15 s" } }),
  });
  eq(results.length, 2);
  eq(stopped, "unexpected");
});
await test("'all' goes on past a problem with one code", async () => {
  const { results, stopped } = await runChecks({
    codes: ["a", "b", "c", "d"], mode: "all", delayMs: 0, wait: noWait,
    check: fakeCheck({ b: { status: "timeout", reason: "15 s" }, c: { status: "unexpected", reason: "invalid.unknown_error" }, d: { status: "valid" } }),
  });
  eq(results.map((r) => r.status), ["invalid", "timeout", "unexpected", "valid"]);
  eq(stopped, null);
  eq(remainingCodes(["a", "b", "c", "d"], results), ["b", "c", "d"]); // kept to check again
});
await test("'all' stops after three problems in a row, or when the tab can't check", async () => {
  const three = await runChecks({
    codes: ["a", "b", "c", "d", "e"], mode: "all", delayMs: 0, wait: noWait,
    check: fakeCheck({ b: { status: "timeout" }, c: { status: "timeout" }, d: { status: "timeout" } }),
  });
  eq([three.results.length, three.stopped], [4, "unexpected"]);
  const tab = await runChecks({
    codes: ["a", "b", "c"], mode: "all", delayMs: 0, wait: noWait,
    check: fakeCheck({ a: { status: "unavailable", reason: "the Bandcamp tab didn't answer" } }),
  });
  eq([tab.results.length, tab.stopped], [1, "unexpected"]);
});
await test("a thrown error counts as unexpected", async () => {
  const { results, stopped } = await runChecks({
    codes: ["a"], mode: "first", delayMs: 0, wait: noWait, check: async () => { throw new Error("boom"); },
  });
  eq([results[0].status, results[0].reason, stopped], ["unexpected", "boom", "unexpected"]);
});
await test("waits between codes, not before the first", async () => {
  const waits = [];
  await runChecks({ codes: ["a", "b", "c"], mode: "all", delayMs: 5000, wait: async (ms) => waits.push(ms), check: fakeCheck({}) });
  eq(waits, [5000, 5000]);
});
await test("stop aborts during the wait", async () => {
  const controller = new AbortController();
  const checked = [];
  const run = runChecks({
    codes: ["a", "b"], mode: "all", delayMs: 60000, signal: controller.signal,
    check: async (c) => { checked.push(c); return { status: "redeemed" }; },
  });
  setTimeout(() => controller.abort(), 20);
  const { stopped } = await run;
  eq([checked, stopped], [["a"], "stopped"]);
});
await test("tries look-alikes when Bandcamp has no such code", async () => {
  const asked = [];
  const { results } = await runChecks({
    codes: ["ws47-ugmx", "zzzz-zzzz"], mode: "all", delayMs: 0, wait: noWait,
    variants: (c) => lookalikeVariants(c, 5),
    check: async (c) => {
      asked.push(c);
      if (c === "ws47-uqmx") return { status: "valid" };
      return { status: "invalid", reason: "invalid.promo_not_found" };
    },
  });
  eq(results[0].status, "valid");
  eq(results[0].actual, "ws47-uqmx");
  eq(results[1].tried, 5); // eight look-alikes exist, capped at five
  eq(asked.slice(0, 3), ["ws47-ugmx", "zzzz-zzzz", lookalikeVariants("ws47-ugmx")[0]]); // look-alikes come last
  eq(describe(results[0]), "Valid, not redeemed yet");
});
await test("tries look-alikes after a bare 'invalid' answer", async () => {
  // Bandcamp's answer for a real code with one character misread (2026-12-08).
  const { results, stopped } = await runChecks({
    codes: ["ehif-6yad"], mode: "first", delayMs: 0, wait: noWait,
    variants: (c) => lookalikeVariants(c),
    check: async (c) => (c === "ehlf-6yad" ? { status: "valid" } : { status: "invalid", reason: "invalid" }),
  });
  eq([results[0].status, results[0].actual, stopped], ["valid", "ehlf-6yad", null]);
});
await test("'first' finishes the list before trying look-alikes", async () => {
  const asked = [];
  const updates = [];
  const { results } = await runChecks({
    codes: ["ws47-ugmx", "good-0001"], mode: "first", delayMs: 0, wait: noWait,
    variants: (c) => lookalikeVariants(c), onUpdate: (r) => updates.push(r.code),
    check: async (c) => { asked.push(c); return c === "good-0001" ? { status: "valid" } : { status: "invalid", reason: "invalid.promo_not_found" }; },
  });
  eq([asked, results.map((r) => r.status), updates], [["ws47-ugmx", "good-0001"], ["invalid", "valid"], []]);
});
await test("look-alikes are reported with onUpdate", async () => {
  const updates = [];
  await runChecks({
    codes: ["ws47-ugmx"], mode: "all", delayMs: 0, wait: noWait,
    variants: (c) => lookalikeVariants(c), onUpdate: (r) => updates.push([r.code, r.actual]),
    check: async (c) => (c === "ws47-uqmx" ? { status: "redeemed" } : { status: "invalid", reason: "invalid.promo_not_found" }),
  });
  eq(updates, [["ws47-ugmx", "ws47-uqmx"]]);
});
await test("no look-alikes for a redeemed code", async () => {
  const { results } = await runChecks({
    codes: ["ws47-ugmx"], mode: "all", delayMs: 0, wait: noWait,
    variants: (c) => lookalikeVariants(c), check: async () => ({ status: "redeemed" }),
  });
  eq([results[0].tried, results[0].actual], [0, null]);
});
await test("replaces a misread code with the look-alike found", () => {
  eq(remainingCodes(["a", "b"], [{ code: "a", status: "valid", actual: "a2" }]), ["a2", "b"]);
});
await test("keeps valid and unchecked codes", () => {
  eq(remainingCodes(["a", "b", "c", "d"], [
    { code: "a", status: "redeemed" }, { code: "b", status: "valid" }, { code: "c", status: "invalid" },
  ]), ["b", "d"]);
});
await test("describes results", () => {
  eq(describe({ status: "invalid", reason: "invalid.promo_not_found" }), "Invalid code");
  eq(describe({ status: "redeemed" }), "Already redeemed");
});

// --- yum-main.js against the fake redeem page --------------------------------------------
function pageCheck(code, timeoutMs = 2000, action = "check") {
  const id = Math.random();
  return new Promise((resolve) => {
    const onResult = (e) => {
      const m = JSON.parse(e.detail);
      if (m.id !== id) return;
      document.removeEventListener("codesifter:result", onResult);
      resolve(m.result);
    };
    document.addEventListener("codesifter:result", onResult);
    document.dispatchEvent(new CustomEvent("codesifter:check", { detail: JSON.stringify({ id, action, code, timeoutMs }) }));
  });
}
fakeYum.answers = {
  "good-0001": "ok",
  "used-0001": "invalid.already_redeemed",
  "fail-0001": "@network",
  "slow-0001": "@silent",
  "oops-0001": "invalid.unknown_error",
  "bare-0001": "invalid",
};
await test("page: a valid code", async () => eq(await pageCheck("good-0001"), { status: "valid" }));
await test("page: a redeemed code", async () => eq((await pageCheck("used-0001")).status, "redeemed"));
await test("page: an unknown code", async () =>
  eq(await pageCheck("nope-0001"), { status: "invalid", reason: "invalid.promo_not_found" }));
await test("page: a bare 'invalid' answer is an unknown code", async () =>
  eq(await pageCheck("bare-0001"), { status: "invalid", reason: "invalid" }));
await test("page: a failed request is not taken as valid", async () =>
  eq((await pageCheck("fail-0001")).status, "unexpected"));
await test("page: unknown_error is unexpected", async () => eq((await pageCheck("oops-0001")).status, "unexpected"));
await test("page: no answer times out", async () => eq((await pageCheck("slow-0001", 300)).status, "timeout"));
await test("page: the same code can be checked twice", async () => {
  const before = fakeYum.requests.length;
  await pageCheck("good-0001");
  eq(fakeYum.requests.length, before + 1);
});
await test("page: checking never presses Redeem", () => eq(fakeYum.submits, 0));
await test("page: redeem presses Redeem for a valid code", async () => {
  const result = await pageCheck("good-0001", 2000, "redeem");
  eq([result.status, fakeYum.submits], ["redeeming", 1]);
});
await test("page: redeem does not press Redeem for a used code", async () => {
  eq((await pageCheck("used-0001", 2000, "redeem")).status, "redeemed");
  eq(fakeYum.submits, 1);
});
await test("page: nothing but verify requests were made", () => {
  eq(fakeYum.requests.every((c) => /^[a-z]{4}-\d{4}$/.test(c)), true);
});

// --- Which album a code is for ------------------------------------------------------------
const pageDetails = (code) => pageCheck(code, 2000, "details");
// Shaped like Bandcamp's "add this to your collection?" page (2026-12-06), with made-up values.
const collectionPage = (type, id) => `<menu-bar></menu-bar><div id="pgBd">
  <div id="collection-add">
    <h2>Hi someone, add this to your collection?</h2>
    <div class="redeem-item">
      <img src="https://f4.bcbits.com/img/a111_6.jpg" title="Night Drives Cover Art" alt="Night Drives Cover Art" />
      <div class="redeem-item-info"><div class="tralbum-title">Night Drives</div><div>by Test Artist</div></div>
    </div>
    <div class="buttons"><div class="button-wrap">
      <a href="https://bandcamp.com/download?from=code&amp;id=${id}&amp;payment_id=1&amp;sig=x&amp;type=${type}&amp;collection_add=1"><button class="button-blue">Yes</button></a>
      <a href="https://bandcamp.com/download?from=code&amp;id=${id}&amp;payment_id=1&amp;sig=x&amp;type=${type}"><button class="button-secondary">No</button></a>
    </div></div>
  </div></div>`;
fakeYum.pages = {
  "albm-0001": collectionPage("album", "123456"),
  "trck-0001": collectionPage("track", "777"),
  "none-0001": `<div id="yum"><p>Please enter your code:</p></div>`,
};
fakeYum.players = { "album=123456": "https://testartist.bandcamp.com/album/night-drives" }; // no track page
await test("album: logged out, the page is never loaded", async () => {
  fakeYum.setLoggedIn(false);
  eq(await pageDetails("albm-0001"), { ok: false, reason: "logged-out" });
  eq(fakeYum.pageRequests, []);
});
await test("album: read from the collection page", async () => {
  fakeYum.setLoggedIn(true);
  eq(await pageDetails("albm-0001"), {
    ok: true, title: "Night Drives", artist: "Test Artist", art: "https://f4.bcbits.com/img/a111_6.jpg",
    page: "https://testartist.bandcamp.com/album/night-drives",
    player: "https://bandcamp.com/EmbeddedPlayer/album=123456/size=large/bgcol=ffffff/linkcol=0687f5/tracklist=true/transparent=true/",
    playerTracks: 3, // full size with artwork; the page sizes it from the track count
  });
});
await test("album: a track code gets the track player, and no page if the player has none", async () => {
  const info = await pageDetails("trck-0001");
  eq([info.player.includes("/EmbeddedPlayer/track=777/size=large/"), info.player.includes("/tracklist=false/"), info.player.includes("artwork="), info.playerTracks, info.page], [true, true, false, 1, null]);
});
await test("album: any other page", async () => eq(await pageDetails("none-0001"), { ok: false, reason: "not-found" }));
await test("album: only /yum?code= was loaded, never a download link", () =>
  eq([fakeYum.pageRequests, fakeYum.playerRequests], [["albm-0001", "trck-0001", "none-0001"], ["album=123456", "track=777"]]));

// --- OCR -----------------------------------------------------------------------------------
const ocr = createOcr({ base: "../src/vendor/tesseract/" });

// A made-up code sheet in the usual layout: a picture, a title, the code and the redeem address.
async function drawSheet(codes, { cols, cardW, cardH, codePx }) {
  const rows = Math.ceil(codes.length / cols);
  const canvas = new OffscreenCanvas(cols * cardW, rows * cardH);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  codes.forEach((code, i) => {
    const x = (i % cols) * cardW, y = Math.floor(i / cols) * cardH;
    const s = cardH / 320;
    ctx.strokeStyle = "#ccc";
    ctx.strokeRect(x + 0.5, y + 0.5, cardW - 1, cardH - 1);
    const grad = ctx.createLinearGradient(x, y, x + 170 * s, y + 170 * s);
    grad.addColorStop(0, "#3a6"); grad.addColorStop(1, "#d74");
    ctx.fillStyle = grad;
    ctx.fillRect(x + 30 * s, y + 30 * s, 170 * s, 170 * s);
    ctx.fillStyle = "#000";
    ctx.font = `bold ${18 * s}px Arial, sans-serif`;
    ctx.fillText("Night Drives", x + 220 * s, y + 50 * s);
    ctx.font = `${18 * s}px Arial, sans-serif`;
    ctx.fillText("Test Artist", x + 220 * s, y + 75 * s);
    ctx.font = `bold ${codePx}px Arial, sans-serif`;
    ctx.fillText(code, x + 220 * s, y + 140 * s);
    ctx.font = `${16 * s}px Arial, sans-serif`;
    ctx.fillText("Redeem at https://testartist.bandcamp.com/yum", x + 30 * s, y + 250 * s);
  });
  return canvas.convertToBlob({ type: "image/png" });
}
function makeCodes(n, seed) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alikes, so misses are OCR's fault
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: n }, () => {
    const pick = () => Array.from({ length: 4 }, () => chars[Math.floor(rnd() * chars.length)]).join("");
    return `${pick()}-${pick()}`;
  });
}
// Tesseract misreads some characters on these sheets (5 and s, 4 and d, q and g…).
// A code counts as recoverable if it was read exactly or one look-alike swap away, since
// the checker tries those swaps. `minShare` is the share of codes that must be recoverable.
async function ocrTest(name, codes, layout, minShare) {
  await test(name, async () => {
    const t0 = performance.now();
    const { codes: found } = await ocr.read(await drawSheet(codes, layout));
    const exact = codes.filter((c) => found.includes(c));
    const near = codes.filter((c) => !found.includes(c) && found.some((f) => lookalikeVariants(f, 50).includes(c)));
    print(`     ${Math.round(performance.now() - t0)} ms: ${exact.length} exact, ${near.length} one swap away, ` +
      `${codes.length - exact.length - near.length} lost, of ${codes.length}`);
    const share = (exact.length + near.length) / codes.length;
    if (share < minShare) throw new Error(`only ${Math.round(share * 100)}% recoverable, want ${minShare * 100}%`);
  });
}
await ocrTest("ocr: large sheet, 2 columns", makeCodes(12, 7), { cols: 2, cardW: 600, cardH: 320, codePx: 44 }, 1);
await ocrTest("ocr: small sheet, 3 columns", makeCodes(30, 11), { cols: 3, cardW: 150, cardH: 64, codePx: 10 }, 0.5);

// Local sample sheets (temp/, not in the repo): print what OCR finds, for a person to compare.
const samples = await fetch("/__samples").then((r) => (r.ok ? r.json() : [])).catch(() => []);
for (const name of samples) {
  const t0 = performance.now();
  try {
    const blob = await fetch(`/temp/${encodeURIComponent(name)}`).then((r) => r.blob());
    const { codes, text } = await ocr.read(blob);
    report.samples.push({ name, ms: Math.round(performance.now() - t0), codes, flagged: codes.filter(hasLookalikes), text });
    print(`sample ${name}: ${codes.length} codes`);
  } catch (err) {
    report.samples.push({ name, error: String(err) });
    print(`sample ${name}: ${err}`, "fail");
  }
}
await ocr.terminate();

await test("PlayerData.releaseFromPlayerData: a private album from Bandcamp's player data", () => {
  const tracklist = {
    itemType: "album", itemId: 474005227, title: "Album", imageId: 1849432664, attribution: { name: "undersaken" }, nextCursor: null,
    tracks: [
      { id: 11, title: "One", artistName: "undersaken", duration: 270.4, url: "https://saken.bandcamp.com/track/one", streamUrl: "https://t4.bcbits.com/stream/x", isStreamingDisabled: false, album: { url: "https://saken.bandcamp.com/album/--51" } },
      { id: 12, title: "Two", artistName: "undersaken", duration: 100, url: "https://saken.bandcamp.com/track/two", streamUrl: "https://t4.bcbits.com/stream/y", isStreamingDisabled: true, album: { url: "https://saken.bandcamp.com/album/--51" } },
    ],
  };
  const r = PlayerData.releaseFromPlayerData(tracklist, "a474005227", "https://saken.bandcamp.com/album/--51");
  eq(r.key, "a474005227");
  eq(r.title, "Album");
  eq(r.artist, "undersaken");
  eq(r.art, "https://f4.bcbits.com/img/a1849432664_2.jpg");
  eq(r.tracks.length, 2);
  eq(r.tracks[0], { n: 1, title: "One", d: 270.4, id: 11, file: "https://t4.bcbits.com/stream/x", link: "https://saken.bandcamp.com/track/one" });
  eq(r.tracks[1].file, null); // streaming turned off
  eq(PlayerData.releaseFromPlayerData({ tracks: [] }, "a1", ""), null);
  eq(PlayerData.releaseFromPlayerData(null, "a1", ""), null);
});

await test("PlayerData.readTracklist: pages joined by next_cursor; no key, no request", async () => {
  const sent = [];
  const pages = [
    { tracklist: { title: "Long", tracks: [{ id: 1, title: "a", streamUrl: "s1" }], nextCursor: 49 } },
    { tracklist: { title: "Long", tracks: [{ id: 2, title: "b", streamUrl: "s2" }], nextCursor: null } },
  ];
  const fake = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => pages[sent.length - 1] }; };
  const r = await PlayerData.readTracklist("a5", "https://x.bandcamp.com/album/y", fake);
  eq(sent, [{ item_type: "album", item_id: 5 }, { item_type: "album", item_id: 5, next_cursor: 49 }]);
  eq(r.tracks.map((t) => t.id), [1, 2]);
  eq(await PlayerData.readTracklist("t9", "", async (u, i) => { sent.push(JSON.parse(i.body)); return { ok: false }; }), null);
  eq(sent.at(-1), { item_type: "track", item_id: 9 });
  eq(await PlayerData.readTracklist(null, "", () => { throw new Error("called"); }), null);
});

await test("PlayerData.withOwnedTracks: an album you own gets its bonus tracks from the player data", async () => {
  const page = { key: "a5", url: "https://x.bandcamp.com/album/y", owned: true, featured: 3, tracks: [{ n: 1, id: 3, title: "Preview", file: "p" }] };
  let asked = 0;
  const full = async () => {
    asked += 1;
    return { ok: true, json: async () => ({ tracklist: { tracks: [{ id: 1, title: "Bonus", streamUrl: "s1" }, { id: 3, title: "Preview", streamUrl: "s3" }] } }) };
  };
  const r = await PlayerData.withOwnedTracks(page, full);
  eq(r.tracks.map((t) => [t.id, t.file]), [[1, "s1"], [3, "s3"]]);
  eq([r.key, r.url, r.featured, r.owned], [page.key, page.url, 3, true]);
  // Not owned, or a track: no request.
  eq(await PlayerData.withOwnedTracks({ ...page, owned: undefined }, full), { ...page, owned: undefined });
  eq(await PlayerData.withOwnedTracks({ ...page, key: "t5" }, full), { ...page, key: "t5" });
  eq(asked, 1);
  // No more tracks there, or it fails: the page's.
  eq(await PlayerData.withOwnedTracks({ ...page, tracks: [...page.tracks, ...page.tracks] }, full), { ...page, tracks: [...page.tracks, ...page.tracks] });
  eq(await PlayerData.withOwnedTracks(page, async () => ({ ok: false })), page);
  eq(await PlayerData.withOwnedTracks(page, async () => { throw new Error("offline"); }), page);
  // Read once and kept: the same album again asks nothing (also while the first read runs),
  // until 30 minutes have passed; the tracks given are copies.
  let reads = 0;
  const counted = async (...args) => { reads += 1; return full(...args); };
  const t0 = Date.now();
  const [one, two] = await Promise.all([PlayerData.withOwnedTracks(page, counted, t0), PlayerData.withOwnedTracks(page, counted, t0)]);
  eq([reads, one.tracks.length, two.tracks.length], [1, 2, 2]);
  one.tracks[0].file = "changed";
  eq((await PlayerData.withOwnedTracks(page, counted, t0 + 60 * 1000)).tracks[0].file, "s1");
  eq(reads, 1);
  await PlayerData.withOwnedTracks(page, counted, t0 + 31 * 60 * 1000);
  eq(reads, 2);
  // A failed read isn't kept.
  let fails = 0;
  const failing = async () => { fails += 1; return { ok: false }; };
  await PlayerData.withOwnedTracks(page, failing);
  await PlayerData.withOwnedTracks(page, failing);
  eq(fails, 2);
  // The page says so: is_purchased.
  const html = (o) => `<script data-tralbum="${JSON.stringify({ id: 5, item_type: "album", trackinfo: [], ...o }).replace(/"/g, "&quot;")}"></script>`;
  eq(PlayerData.releaseFromHtml(html({ is_purchased: true }), "https://x.bandcamp.com/album/y").owned, true);
  eq("owned" in PlayerData.releaseFromHtml(html({ is_purchased: false }), "https://x.bandcamp.com/album/y"), false);
  // A label's page has an artists tab in its nav; an artist's doesn't.
  const nav = (links) => `<ol id="band-navbar">${links}</ol>`;
  const labelPage = nav('<li><a href="/music">music</a></li><li><a href="/artists" >artists</a></li>') + html({});
  eq(PlayerData.releaseFromHtml(labelPage, "https://x.bandcamp.com/album/y").label, true);
  eq("label" in PlayerData.releaseFromHtml(nav('<li><a href="/music">music</a></li>') + html({}), "https://x.bandcamp.com/album/y"), false);
  eq("label" in PlayerData.releaseFromHtml(html({}) + '<a href="/artists">x</a>', "https://x.bandcamp.com/album/y"), false);
});

await test("PlayerData.shuffleTracks: every track on its own, the playing one first, unread albums last", () => {
  const rel = (key, ids) => ({ key, url: `https://x.bandcamp.com/album/${key}`, title: key, artist: "A", art: null, pick: null,
    tracks: ids.map((id, i) => ({ n: i + 1, title: `t${id}`, d: 60, id, file: `f${id}`, link: null })) });
  const unread = { key: "a9", url: "https://x.bandcamp.com/album/a9", title: "a9", artist: "A", art: null, pick: null, tracks: [{ n: 1, title: "a9", id: null, d: 0 }] };
  const q = [rel("a1", [11, 12, 13]), rel("a2", [21, 22]), unread];
  let k = 0;
  const seq = [0.7, 0.2, 0.9, 0.4];
  const { queue, at } = PlayerData.shuffleTracks(q, { r: 1, t: 0 }, () => seq[k++ % seq.length]);
  eq(at, { r: 0, t: 0 });
  eq(queue[0].tracks.map((t) => t.id), [21]);
  eq(queue[0].pick, "21");
  eq(queue[0].key, "a2");
  eq(queue.length, 6);
  eq(queue.slice(0, 5).map((r) => r.tracks.length), [1, 1, 1, 1, 1]);
  eq(queue.slice(0, 5).map((r) => r.tracks[0].id).sort(), [11, 12, 13, 21, 22]);
  eq(queue[5], { ...unread, was: { o: 2 } });
  eq(q[0].tracks.length, 3); // the given queue is untouched
  // One album alone is shuffled too.
  const seen = new Set();
  for (let n = 0; n < 100; n++) seen.add(PlayerData.shuffleTracks([rel("a1", [1, 2, 3, 4])], { r: 0, t: 0 }).queue.map((r) => r.pick).join());
  eq([...seen].every((s) => s.startsWith("1,")), true);
  eq(seen.size > 3, true);
});

await test("PlayerData.unshuffleTracks: the order back, the playing track still playing", () => {
  const rel = (key, ids, extra = {}) => ({ key, url: `https://x.bandcamp.com/album/${key}`, title: key, artist: "A", art: null, pick: null,
    tracks: ids.map((id, i) => ({ n: i + 1, title: `t${id}`, d: 60, id, file: `f${id}` })), ...extra });
  const unread = PlayerData.entryFor({ url: "https://x.bandcamp.com/album/a9", key: "a9", title: "a9" });
  const picked = PlayerData.pickedStub({ url: "https://x.bandcamp.com/album/a8", key: "a8", title: "a8", pick: "featured", from: "feed" });
  const readPick = PlayerData.onlyPicked(rel("a7", [71, 72]), "72");
  const q = [rel("a1", [11, 12, 13], { from: "feed" }), unread, picked, rel("a2", [21, 22]), readPick];
  const seq = [0.7, 0.2, 0.9, 0.4, 0.1];
  let k = 0;
  const random = () => seq[k++ % seq.length];
  const shuffled = PlayerData.shuffleTracks(q, { r: 3, t: 1 }, random);
  eq([shuffled.queue[0].tracks[0].id, shuffled.queue.length], [22, 8]);
  const back = PlayerData.unshuffleTracks(shuffled.queue, shuffled.at);
  eq(back, { queue: q, at: { r: 3, t: 1 } });
  // Another track playing by then, in a release kept whole or not.
  const r = shuffled.queue.findIndex((x) => x.tracks[0].id === 13);
  eq(PlayerData.unshuffleTracks(shuffled.queue, { r, t: 0 }).at, { r: 0, t: 2 });
  // Shuffled twice: still back to the first order.
  const twice = PlayerData.shuffleTracks(shuffled.queue, shuffled.at, random);
  eq(PlayerData.unshuffleTracks(twice.queue, twice.at).queue, q);
  // Tracks removed while shuffled: the release's others stay one each, in order.
  const less = shuffled.queue.filter((x) => x.tracks[0].id !== 12);
  const rest = PlayerData.unshuffleTracks(less, { r: 0, t: 0 });
  eq(rest.queue.map((x) => [x.key, x.pick, x.tracks.map((t) => t.id), "was" in x]).slice(0, 2), [["a1", "11", [11], false], ["a1", "13", [13], false]]);
  eq([rest.queue.length, rest.at], [6, { r: 4, t: 1 }]); // the track playing, still
  // Added while shuffled: at the end, and playing there too.
  const more = [...shuffled.queue, rel("a5", [51, 52])];
  const added = PlayerData.unshuffleTracks(more, { r: more.length - 1, t: 1 });
  eq([added.queue.map((x) => x.key), added.at], [["a1", "a9", "a8", "a2", "a7", "a5"], { r: 5, t: 1 }]);
  // A whole release read since (readAll, or played) goes back in its place, whole.
  const i = shuffled.queue.findIndex((x) => x.key === "a9");
  const since = [...shuffled.queue];
  since[i] = PlayerData.reread(since[i], rel("a9", [91, 92]));
  eq(PlayerData.unshuffleTracks(since, { r: i, t: 1 }).queue[1].tracks.map((t) => t.id), [91, 92]);
  eq(PlayerData.unshuffleTracks(since, { r: i, t: 1 }).at, { r: 1, t: 1 });
});

await test("PlayerData: a shuffled entry's place survives being read again", async () => {
  const release = { key: "a1", url: "u", tracks: [{ id: 11, file: "f" }, { id: 12, file: "f" }] };
  const { queue } = PlayerData.shuffleTracks([release], { r: 0, t: 0 });
  eq(PlayerData.onlyPicked(queue[1], "12").was, queue[1].was);
  eq(PlayerData.reread(queue[1], release).was, queue[1].was);
  eq(PlayerData.reread({ pick: null, from: "feed" }, release), { ...release, from: "feed" });
  eq(PlayerData.withFrom(queue[1], "feed").was, queue[1].was);
  const whole = { ...PlayerData.entryFor({ url: "u2", key: "a2", title: "B" }), was: { o: 1 } };
  eq((await PlayerData.readAll([whole], async () => release))[0].was, { o: 1 });
});

await test("PlayerData.playDecision: a shuffled release is still that release", () => {
  const rel = (key, ids) => ({ key, url: `https://x.bandcamp.com/album/${key}`, pick: null, tracks: ids.map((id) => ({ id, file: "f" })) });
  const one = PlayerData.shuffleTracks([rel("a1", [11, 12, 13])], { r: 0, t: 1 }, () => 0);
  eq(PlayerData.playDecision(one.queue, one.at, { key: "a1" }), "toggle");
  eq(PlayerData.playDecision(one.queue, one.at, { key: "a9" }), "replace");
  const jump = PlayerData.playDecision(one.queue, one.at, { key: "a1", trackId: 13 }).jump;
  eq(one.queue[jump.r].tracks[jump.t].id, 13);
  const two = PlayerData.shuffleTracks([rel("a1", [11]), PlayerData.entryFor({ url: "https://x.bandcamp.com/album/a2", key: "a2" })], { r: 0, t: 0 });
  eq(PlayerData.playDecision(two.queue, two.at, { key: "a2", track: 3 }), { jump: { r: 1, t: 3 } });
  eq(PlayerData.playDecision(two.queue, two.at, { key: "a9" }), "ask");
});

await test("PlayerData.following: repeat off, all and one", () => {
  const rel = (...files) => ({ tracks: files.map((file) => ({ file })) });
  const unread = { tracks: [{ title: "u" }] };
  const queue = [rel("a", null, "b"), rel(null, "c")];
  const end = { r: 1, t: 1 };
  eq(PlayerData.following(queue, { r: 0, t: 0 }), { r: 0, t: 2 });
  eq(PlayerData.following(queue, end), null);
  eq(PlayerData.following(queue, end, true, "all"), { r: 0, t: 0 });
  eq(PlayerData.following(queue, { r: 0, t: 0 }, true, "all"), { r: 0, t: 2 });
  eq(PlayerData.following(queue, { r: 0, t: 2 }, true, "one"), { r: 0, t: 2 });
  // continueQueue off: "all" goes round the release playing.
  eq(PlayerData.following(queue, { r: 0, t: 2 }, false), null);
  eq(PlayerData.following(queue, { r: 0, t: 2 }, false, "all"), { r: 0, t: 0 });
  eq(PlayerData.following(queue, end, false, "all"), { r: 1, t: 1 });
  // A single track; an unread first entry; nothing that can play.
  eq(PlayerData.following([rel("a")], { r: 0, t: 0 }, true, "all"), { r: 0, t: 0 });
  eq(PlayerData.following([rel("a")], { r: 0, t: 0 }), null);
  eq(PlayerData.following([unread, rel("a")], { r: 1, t: 0 }, true, "all"), { r: 0, t: 0 });
  eq(PlayerData.following([rel(null, null)], { r: 0, t: 1 }, true, "all"), null);
  eq(PlayerData.following([], { r: 0, t: 0 }, true, "all"), null);
  eq([null, "all", "one"].map(PlayerData.nextRepeat), ["all", "one", null]);
  // Shuffled, continueQueue off: the release's other tracks still play, and nothing else's.
  const album = (key, ids) => ({ key, pick: null, tracks: ids.map((id) => ({ id, file: "f" })) });
  const mixed = PlayerData.shuffleTracks([album("a1", [1, 2, 3]), album("a2", [4, 5])], { r: 0, t: 0 }, () => 0).queue;
  const played = [];
  for (let at = { r: 0, t: 0 }; at; at = PlayerData.following(mixed, at, false)) played.push(mixed[at.r].tracks[at.t].id);
  eq(played.slice().sort(), [1, 2, 3]);
  const last = { r: mixed.findIndex((x) => x.tracks[0].id === played.at(-1)), t: 0 };
  eq(PlayerData.following(mixed, last, false, "all"), { r: 0, t: 0 });
});

await test("player: a prepared track with repeat", () => {
  const a = { tracks: [{ file: "x" }, { file: "y" }] };
  const b = { tracks: [{ file: "z" }] };
  const queue = [a, b];
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 0 }, true, { release: a, t: 0 }, "one"), true);
  eq(PlayerData.preparedMatches(queue, { r: 0, t: 0 }, true, { release: a, t: 1 }, "one"), false);
  eq(PlayerData.preparedMatches(queue, { r: 1, t: 0 }, true, { release: a, t: 0 }, "all"), true);
  eq(PlayerData.preparedMatches(queue, { r: 1, t: 0 }, true, { release: a, t: 0 }), false);
});

await test("PlayerData.readAll and appendNew after a shuffle", async () => {
  const unread = (key) => ({ key, url: `https://x.bandcamp.com/album/${key}`, title: key, artist: "A", art: null, pick: null, tracks: [{ n: 1, title: key, id: null, d: 0 }] });
  const out = await PlayerData.readAll([unread("a1"), unread("a2")], async (r) => (r.key === "a1" ? { ...r, tracks: [{ n: 1, title: "x", id: 5, d: 9, file: "f" }] } : null));
  eq(out[0].tracks[0].id, 5);
  eq(out[1].tracks[0].id, null); // couldn't be read: left as it was
  // Two tracks of one album are different queue entries; the same track twice is not.
  const t1 = { key: "a1", url: "u", pick: "5", tracks: [{ id: 5 }] };
  eq(PlayerData.appendNew([t1], [{ key: "a1", url: "u", pick: "6", tracks: [{ id: 6 }] }]).added, 1);
  eq(PlayerData.appendNew([t1], [{ key: "a1", url: "u", pick: "5", tracks: [{ id: 5 }] }]).skipped, 1);
});
await test("PlayerData.playDecision: the feed's featured track alone doesn't jump into the album queued whole", () => {
  const whole = (key, n) => ({ key, url: `https://x.bandcamp.com/album/${key}`, pick: null, featured: 102,
    tracks: Array.from({ length: n }, (_, i) => ({ n: i + 1, title: `t${i}`, id: 101 + i, d: 60, file: "f" })) });
  const queue = [whole("a1", 5), whole("a2", 3), whole("a3", 4)];
  const at = { r: 0, t: 0 };
  // The feed's cover with track lists off: not the whole album, so it isn't found (several queued: ask).
  eq(PlayerData.playDecision(queue, at, { key: "a2", pick: "102", only: true }), "ask");
  eq(PlayerData.playDecision([whole("a2", 3)], at, { key: "a2", pick: "102", only: true }), "replace");
  // An album page's track row (no only): plays that track of the album queued whole, as before.
  eq(PlayerData.playDecision(queue, at, { key: "a2", pick: "102" }), { jump: { r: 1, t: 1 } });
  // The same featured track queued alone: found (toggle when it's the one playing).
  const single = [{ key: "a2", url: "https://x.bandcamp.com/album/a2", pick: "102", tracks: [{ n: 2, id: 102, file: "f" }] }, whole("a3", 2)];
  eq(PlayerData.playDecision(single, at, { key: "a2", pick: "102", only: true }), "toggle");
});

await test("PlayerData: a queue entry's from is kept when it's read", async () => {
  const stub = PlayerData.pickedStub({ url: "https://x.bandcamp.com/album/a", key: "a1", title: "A", pick: "featured", from: "feed" });
  eq(stub.from, "feed");
  eq(PlayerData.pickedStub({ url: "u", key: "a2" }).from, undefined);
  const release = { key: "a1", url: "https://x.bandcamp.com/album/a", featured: 12, tracks: [{ id: 11, file: "f" }, { id: 12, file: "f" }] };
  const read = PlayerData.onlyPicked(release, stub.pick, stub.from);
  eq([read.from, read.tracks.map((x) => x.id)], ["feed", [12]]);
  eq(PlayerData.onlyPicked(release, null, "discography").from, "discography");
  eq(PlayerData.onlyPicked(release, "11").from, undefined);
  const whole = PlayerData.withFrom({ key: "a1", url: "u", pick: null, tracks: [{ n: 1, title: "A", id: null, d: 0 }] }, "feed");
  const out = await PlayerData.readAll([whole], async () => release);
  eq([out[0].from, out[0].tracks.length], ["feed", 2]);
  eq(PlayerData.shuffleTracks(out, { r: 0, t: 0 }).queue.map((r) => r.from), ["feed", "feed"]);
});

await test("Platform.createStorageProxy: proxies storage.local and onChanged over runtime messaging", async () => {
  const listeners = new Set();
  const calls = [];
  const runtime = {
    onMessage: { addListener: (fn) => listeners.add(fn) },
    sendMessage: async (msg) => {
      calls.push(msg);
      if (msg.op === "get") return { result: { features: { darkMode: { enabled: true } } } };
      if (msg.op === "remove" && msg.keys === "bad") return { error: "disallowed storage operation" };
      return { result: undefined };
    },
  };
  const storage = Platform.createStorageProxy(runtime);
  eq(await storage.local.get("features"), { features: { darkMode: { enabled: true } } });
  await storage.local.set({ plays: { a1: { n: 1 } } });
  await storage.local.remove("player:state");
  let err = null;
  try { await storage.local.remove("bad"); } catch (e) { err = e.message; }
  eq(err, "disallowed storage operation");
  eq(calls.map((c) => c.op), ["get", "set", "remove", "remove"]);
  const seen = [];
  const fn = (changes, area) => seen.push([area, changes]);
  storage.onChanged.addListener(fn);
  for (const l of listeners) l({ type: "platform:storageChanged", area: "local", changes: { features: { newValue: {} } } });
  storage.onChanged.removeListener(fn);
  for (const l of listeners) l({ type: "platform:storageChanged", area: "local", changes: { features: { newValue: { x: 1 } } } });
  eq(seen, [["local", { features: { newValue: {} } }]]);
});

await test("Platform.pageFetch: calls fetch without binding globalThis and ignores DOM #content", async () => {
  const realFetch = globalThis.fetch;
  const hadContent = "content" in globalThis;
  const oldContent = globalThis.content;
  let receiver = "unset";
  globalThis.fetch = async function (url) {
    receiver = this;
    if (this === globalThis) throw new TypeError("Illegal invocation");
    return { ok: true, url };
  };
  try {
    // Simulate a page element with id="content" (Bandcamp profile pages have <div id="content">).
    globalThis.content = { nodeType: 1 };
    const res = await Platform.pageFetch("/test");
    eq([res.ok, res.url, receiver], [true, "/test", undefined]);
    // Simulate Firefox's content.fetch Xray method (expects `this === content`).
    globalThis.content = {
      async fetch(url) {
        if (this !== globalThis.content) throw new TypeError("bad this");
        return { ok: true, url, fromContent: true };
      },
    };
    const ffRes = await Platform.pageFetch("/ff");
    eq([ffRes.ok, ffRes.url, ffRes.fromContent], [true, "/ff", true]);
  } finally {
    globalThis.fetch = realFetch;
    if (hadContent) globalThis.content = oldContent;
    else delete globalThis.content;
  }
});

await test("Platform.storageKeysAllowed: only the keys allowed, never the whole storage", () => {
  const allowed = new Set(["player:state", "plays", "features"]);
  const ok = (keys) => Platform.storageKeysAllowed(keys, allowed);
  eq([ok("plays"), ok(["plays", "features"]), ok({ "player:state": {} })], [true, true, true]);
  eq([ok("marks"), ok(["plays", "marks"]), ok({ plays: {}, library: {} })], [false, false, false]);
  // get(null) and get() would read everything.
  eq([ok(null), ok(undefined), ok(5)], [false, false, false]);
});

await test("PlayerData.artistMusicUrl: an artist's home page goes to their discography, nothing else changes", () => {
  const music = PlayerData.artistMusicUrl;
  eq(music("https://someband.bandcamp.com/"), "https://someband.bandcamp.com/music");
  eq(music("https://someband.bandcamp.com/?from=discover_page#x"), "https://someband.bandcamp.com/music");
  eq(music("https://music.example.com/"), "https://music.example.com/music"); // the artist's own domain
  // A fan's profile, Bandcamp itself, Bandcamp Daily, a release, another page, not a web address.
  for (const href of ["https://bandcamp.com/somefan", "https://bandcamp.com/", "https://www.bandcamp.com/", "https://daily.bandcamp.com/",
    "https://someband.bandcamp.com/album/x", "https://someband.bandcamp.com/merch", "mailto:a@b.c", "javascript:void(0)", "not a url"]) {
    eq([href, music(href)], [href, null]);
  }
});

// --- Scrobbling to Last.fm (src/shared/scrobble.js) --------------------------------------------
await test("scrobble: Last.fm's rule, longer than 30 s and half the track or 4 minutes", () => {
  const ok = Scrobble.shouldScrobble;
  eq([ok(15, 30), ok(30, 30)], [false, false]); // 30 s isn't longer than 30 s
  eq([ok(15.4, 31), ok(15.5, 31)], [false, true]);
  eq([ok(239, 1200), ok(240, 1200)], [false, true]); // a long track: 4 minutes, not half
  eq([ok(100, 0), ok(100, NaN)], [false, false]); // length unknown
});
await test("scrobble: the hub's percent setting, still capped at 4 minutes", () => {
  const ok = Scrobble.shouldScrobble;
  eq([ok(17, 200, 10), ok(20, 200, 10)], [false, true]);
  eq([ok(179, 200, 90), ok(180, 200, 90)], [false, true]);
  eq([ok(199, 200, 100), ok(200, 200, 100)], [false, true]);
  eq([ok(239, 600, 90), ok(240, 600, 90)], [false, true]); // 90% of 10 minutes: 4 minutes first
  eq(ok(20, 30, 10), false); // still not for 30 s tracks
});
await test("scrobble: a play from the player's release and track", () => {
  const album = { key: "a1", title: "Album ", artist: "Band", tracks: [] };
  const started = Date.UTC(2026, 11, 14, 12, 0, 0) + 700;
  eq(Scrobble.playOf(album, { n: 3, title: "Song" }, started, 201.6),
    { artist: "Band", track: "Song", album: "Album", trackNumber: 3, duration: 202, timestamp: Date.UTC(2026, 11, 14, 12, 0, 0) / 1000 });
  // A compilation's track: its own artist, the release's as album artist.
  const comp = Scrobble.playOf({ ...album, artist: "Various" }, { n: 1, title: "Song", artist: "Someone" }, started, 0);
  eq([comp.artist, comp.albumArtist, comp.album, "duration" in comp], ["Someone", "Various", "Album", false]);
  // A single track has no album; on a label its "A - B" title is split into artist and track.
  const single = Scrobble.playOf({ key: "t9", title: "A - B", artist: "Band", label: true }, { n: 1, title: "A - B" }, started, 100);
  eq([single.artist, single.track, single.albumArtist, "album" in single, "trackNumber" in single], ["A", "B", undefined, false, false]);
  // A single by an artist (not a label) stays as it is.
  const artistSingle = Scrobble.playOf({ key: "t9", title: "A - B", artist: "Band" }, { n: 1, title: "A - B" }, started, 100);
  eq([artistSingle.artist, artistSingle.track], ["Band", "A - B"]);
  // A label's release with the artist in every title: split, the label is the album artist.
  const label = { key: "a5", title: "Comp", artist: "dream schemes audio", label: true,
    tracks: [{ n: 1, title: "Bassosula - Lake" }, { n: 2, title: "Other One - Song - Remix" }] };
  const lake = Scrobble.playOf(label, label.tracks[0], started, 100);
  eq([lake.artist, lake.track, lake.albumArtist, lake.album], ["Bassosula", "Lake", "dream schemes audio", "Comp"]);
  eq(Scrobble.playOf(label, label.tracks[1], started, 100).track, "Song - Remix");
  // An artist's album (not a label) with " - " in every title: nothing split.
  const frost = { key: "a6", title: "Frostland", artist: "Hiroyuki",
    tracks: [{ n: 1, title: "Sunlit Winter Taiga - Stage 1" }, { n: 2, title: "Matsu Kago's Theme - Pinecone Riot - Boss 1" }] };
  for (const t of frost.tracks) {
    const p = Scrobble.playOf(frost, t, started, 100);
    eq([p.artist, p.track], ["Hiroyuki", t.title]);
  }
  // Not every title has " - ": an ordinary album, nothing split.
  const plain = { ...album, tracks: [{ n: 1, title: "Love - Hate" }, { n: 2, title: "Song" }] };
  eq([Scrobble.playOf(plain, plain.tracks[0], started, 100).artist, Scrobble.playOf(plain, plain.tracks[0], started, 100).track], ["Band", "Love - Hate"]);
  // A track with its own artist: only its own name is taken off the front.
  const own = { ...album, artist: "Various", tracks: [{ n: 1, title: "Someone - Song", artist: "Someone" }, { n: 2, title: "Love - Hate", artist: "Other" }] };
  eq([Scrobble.playOf(own, own.tracks[0], started, 100).track, Scrobble.playOf(own, own.tracks[1], started, 100).track], ["Song", "Love - Hate"]);
  eq(Scrobble.playOf({ key: "a1", title: "X", artist: "" }, { title: "Song" }, started, 100), null);
  eq(Scrobble.playOf(album, { title: "" }, started, 100), null);
  eq(Scrobble.nowPlayingParams({ artist: "a", track: "t", timestamp: 5 }), { artist: "a", track: "t" });
});
await test("scrobble: requests are signed over the sorted parameters, without format", () => {
  const keys = { apiKey: "KEY", secret: "SECRET" };
  const p = Scrobble.signed("auth.getSession", { token: "TOK", empty: "", none: null }, keys);
  eq(p.api_sig, Md5.hex("api_keyKEYmethodauth.getSessiontokenTOKSECRET"));
  eq([p.format, "empty" in p, "none" in p], ["json", false, false]);
  const s = Scrobble.signed("track.scrobble", { "artist[0]": "B", "track[0]": "T", "timestamp[0]": 7 }, keys, "SK");
  eq(s.api_sig, Md5.hex("api_keyKEYartist[0]Bmethodtrack.scrobbleskSKtimestamp[0]7track[0]TSECRET"));
  eq(Scrobble.sign({ b: "2", a: "1", format: "json", callback: "x" }, "S"), Md5.hex("a1b2S"));
});
await test("scrobble: a batch's parameters are numbered", () => {
  eq(Scrobble.batchParams([{ artist: "A", track: "1", timestamp: 10 }, { artist: "B", track: "2", album: "", timestamp: 20 }]),
    { "artist[0]": "A", "track[0]": "1", "timestamp[0]": "10", "artist[1]": "B", "track[1]": "2", "timestamp[1]": "20" });
});
await test("scrobble: the queue drops repeats, plays older than a day, and keeps the newest", () => {
  const now = Date.UTC(2026, 11, 14);
  const at = (hoursAgo) => Math.floor(now / 1000) - hoursAgo * 3600;
  const p = (track, hoursAgo) => ({ artist: "A", track, timestamp: at(hoursAgo) });
  let q = Scrobble.enqueue([], p("x", 1), now);
  q = Scrobble.enqueue(q, p("x", 1), now); // the same play twice
  eq(q.length, 1);
  q = Scrobble.enqueue([p("old", 24), p("y", 23)], p("z", 0), now);
  eq(q.map((e) => e.track), ["y", "z"]);
  const many = Array.from({ length: Scrobble.MAX_QUEUE + 5 }, (_, i) => ({ artist: "A", track: String(i), timestamp: at(12) + i }));
  const kept = Scrobble.prune(many, now);
  eq([kept.length, kept[0].track], [Scrobble.MAX_QUEUE, "5"]);
});
await test("scrobble: Last.fm's errors say what to do", () => {
  const k = Scrobble.errorKind;
  eq([k(9), k(10), k(26), k(13)], ["session", "key", "key", "key"]);
  eq([k(0), k(11), k(16), k(29), k(-503)], ["retry", "retry", "retry", "retry", "retry"]);
  eq([k(6), k(4)], ["drop", "drop"]);
});
await test("scrobble: calls go by GET for auth, POST otherwise, and errors carry Last.fm's code", async () => {
  const keys = { apiKey: "KEY", secret: "SECRET" };
  const seen = [];
  const answer = (body, status = 200) => async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  eq(await Scrobble.call("auth.getToken", {}, { keys, fetchImpl: answer({ token: "T" }) }), { token: "T" });
  eq([seen[0].init, new URL(seen[0].url).searchParams.get("method")], [undefined, "auth.getToken"]);
  await Scrobble.call("track.scrobble", { "artist[0]": "A" }, { keys, sk: "SK", fetchImpl: answer({ scrobbles: {} }) });
  eq([seen[1].url, seen[1].init.method, seen[1].init.body.get("sk"), seen[1].init.body.get("format")], [Scrobble.API, "POST", "SK", "json"]);
  const failure = async (fetchImpl) => Scrobble.call("track.scrobble", {}, { keys, fetchImpl }).then(() => null, (err) => [err.code, err.kind]);
  eq(await failure(answer({ error: 9, message: "Invalid session key" }, 403)), [9, "session"]);
  eq(await failure(async () => { throw new TypeError("offline"); }), [0, "retry"]);
  eq(await failure(async () => new Response("<html>", { status: 503 })), [-503, "retry"]);
  eq(Scrobble.available(keys), true);
  eq(Scrobble.available({ apiKey: "", secret: "" }), false);
  eq(Scrobble.authUrl("a b", keys), "https://www.last.fm/api/auth/?api_key=KEY&token=a%20b");
});
await test("PlayerData: a compilation's tracks keep their own artist", () => {
  const r = PlayerData.releaseFromTralbum({ id: 1, url: "https://x.bandcamp.com/album/y", artist: "Various", current: { title: "Y" },
    trackinfo: [{ title: "A", artist: "Someone" }, { title: "B", artist: "Various" }, { title: "C", artist: null }] }, "");
  eq(r.tracks.map((t) => t.artist ?? null), ["Someone", null, null]);
});
await test("PlayerData: stream limits and play stats fields", () => {
  const data = { id: 1, url: "https://x.bandcamp.com/album/y", artist: "A", current: { title: "Y", band_id: 77 }, playing_from: "album page",
    play_cap_data: { streaming_limits_enabled: true, streaming_limit: 5 },
    trackinfo: [{ track_id: 10, play_count: 4, track_license_id: 3 }, { track_id: 11, has_free_download: true }, { track_id: 12, play_count: 0 }] };
  const r = PlayerData.releaseFromTralbum(data, "");
  eq([r.cap, r.stats], [5, { band: 77, from: "album page" }]);
  eq(r.tracks.map((t) => [t.plays ?? null, t.license ?? null, t.free ?? null]), [[4, 3, null], [null, null, true], [0, null, null]]);
  eq("cap" in PlayerData.releaseFromTralbum({ ...data, is_purchased: true }, ""), false);
  eq("cap" in PlayerData.releaseFromTralbum({ ...data, play_cap_data: { streaming_limits_enabled: false, streaming_limit: 5 } }, ""), false);
  eq("stats" in PlayerData.releaseFromTralbum({ ...data, current: { title: "Y" } }, ""), false);
  eq(PlayerData.releaseFromTralbum({ ...data, current: { title: "Y" }, band_id: 9 }, "").stats.band, 9);
});
await test("PlayerData: nearCap", () => {
  const r = { cap: 5 };
  eq([PlayerData.nearCap(r, { plays: 4 }), PlayerData.nearCap(r, { plays: 3 }), PlayerData.nearCap(r, {})], [true, false, false]);
  eq([PlayerData.nearCap(r, { plays: 9, free: true }), PlayerData.nearCap({}, { plays: 9 }), PlayerData.nearCap({ cap: 1 }, {})], [false, false, true]);
});
await test("PlayerData: statPhases", () => {
  eq(PlayerData.statPhases(5, 100, new Set()), []);
  eq(PlayerData.statPhases(10, 100, new Set()), []);
  eq(PlayerData.statPhases(11, 100, new Set()), ["partial"]);
  eq(PlayerData.statPhases(31, 100, new Set(["partial"])), ["thirty"]);
  eq(PlayerData.statPhases(95, 100, new Set()), ["partial", "thirty", "complete"]);
  eq(PlayerData.statPhases(95, 100, { partial: true, thirty: true, complete: true }), []);
  eq(PlayerData.statPhases(20, 0, new Set()), []);
  eq(PlayerData.statPhases(31, NaN, new Set()), ["thirty"]);
});
await test("PlayerData: statParams and captureUrl", () => {
  const r = { url: "https://x.bandcamp.com/album/y", stats: { band: 77, from: "album page" } };
  eq(PlayerData.statParams(r, { id: 10 }, "started", 123), { kind: "track play", track_id: 10, from: "album page", from_url: r.url, phase: "started", reference_num: 123, band_id: 77 });
  eq(PlayerData.statParams(r, { id: 10, license: 3 }, "complete", 123, 200).stream_duration, 200);
  eq(PlayerData.statParams(r, { id: 10, license: 3 }, "complete", 123, 200).track_license_id, 3);
  eq(PlayerData.statParams({ url: "u" }, { id: 10 }, "started", 1), null);
  eq(PlayerData.statParams(r, {}, "started", 1), null);
  eq(PlayerData.captureUrl("https://x.bandcamp.com/album/y"), "https://x.bandcamp.com/capture_play");
  eq(PlayerData.captureUrl("https://bandcamp.com/x"), "https://bandcamp.com/capture_play");
  eq(PlayerData.captureUrl("https://music.artist.com/album/y"), "https://bandcamp.com/capture_play");
  eq(PlayerData.captureUrl("https://evilbandcamp.com/a"), "https://bandcamp.com/capture_play");
});

// --- Wishlist clicks sent behind the heart (src/shared/wishlist.js) ----------------------------
function wishQueue(send, waits = [0, 0]) {
  const calls = [], ends = [];
  const ended = () => new Promise((resolve) => { ends.wake = resolve; });
  const end = (...what) => { ends.push(what); ends.wake?.(); };
  const queue = Wishlist.queue({
    send: (item, on, attempt) => { calls.push([item, on, attempt]); return send(calls.length, item); },
    done: (item, on) => end("done", item, on),
    failed: (item, on) => end("failed", item, on),
    waits,
  });
  return { queue, calls, ends, ended };
}
await test("Wishlist.queue: a failure is tried again silently", async () => {
  const q = wishQueue(async (n) => { if (n < 3) throw new Error("no"); });
  const end = q.ended();
  q.queue.set("a1", "x", true);
  await end;
  eq(q.calls, [["x", true, 0], ["x", true, 1], ["x", true, 2]]);
  eq([q.ends, q.queue.busy()], [[["done", "x", true]], false]);
});
await test("Wishlist.queue: given up after the last try, back to what it was", async () => {
  const q = wishQueue(async () => { throw new Error("no"); });
  const end = q.ended();
  q.queue.set("a1", "x", true);
  await end;
  eq([q.calls.length, q.ends, q.queue.busy()], [3, [["failed", "x", false]], false]);
  eq([...q.queue.overlay(new Set(["a2"]))], ["a2"]);
});
await test("Wishlist.queue: a stored list without the waiting clicks doesn't undo them", async () => {
  const release = {};
  const q = wishQueue((n, item) => new Promise((resolve) => { release[item] = resolve; }));
  q.queue.set("a1", "x", true);
  q.queue.set("a2", "y", true);
  q.queue.set("a3", "z", false);
  const end = q.ended();
  release.x();
  await end;
  eq([...q.queue.overlay(new Set(["a1", "a3"]))].sort(), ["a1", "a2"]); // a1 saved, a2 and a3 waiting
  eq([...q.queue.overlay(new Set(["a3"]))], ["a2"]); // a1 removed elsewhere since
});
await test("Wishlist.queue: clicked again while waiting, the last click wins", async () => {
  const release = [];
  const q = wishQueue(() => new Promise((resolve) => release.push(resolve)));
  const end = q.ended();
  q.queue.set("a1", "x", true);
  q.queue.set("a1", "x", false);
  release[0]();
  while (release.length < 2) await new Promise((r) => setTimeout(r));
  release[1]();
  await end;
  eq([q.calls, q.ends], [[["x", true, 0], ["x", false, 0]], [["done", "x", false]]]);
});
await test("Wishlist.queue: a click ends the wait before the next try", async () => {
  const q = wishQueue(async (n) => { if (n === 1) throw new Error("no"); }, [60000]);
  const end = q.ended();
  q.queue.set("a1", "x", true);
  await new Promise((r) => setTimeout(r, 10));
  q.queue.set("a1", "x", false);
  await end;
  eq([q.calls, q.ends], [[["x", true, 0], ["x", false, 0]], [["done", "x", false]]]);
});

// --- Player bar on an album page (src/features/player-bar/player-bar.js) --------------------
await test("player bar: the playing track's pause icon stays when Bandcamp draws the rows again", async () => {
  // An album page's track list, with Bandcamp's own play and pause icons (its stylesheet, 2027-01-01).
  const page = document.createElement("div");
  page.innerHTML = `<style>.track_list .play_status::after { content: ""; display: block; width: 0; height: 0; border: 4px inset transparent; border-left: 7px solid #222; border-right: 0; } .track_list .play_status.playing::after { border: 0; border-left: 3px solid #2d2d2d; border-right: 3px solid #2d2d2d; width: 1px; height: 8px; }</style>
    <table id="track_table" class="track_list">${[1, 2].map((n) => `<tr class="track_row_view"><td class="play-col"></td><td class="title-col"><div class="title"><a href="https://x.bandcamp.com/track/t${n}"></a></div></td></tr>`).join("")}</table>`;
  const script = document.createElement("script");
  script.type = "application/json";
  script.dataset.tralbum = JSON.stringify({ id: 1, item_type: "album", url: "https://x.bandcamp.com/album/a", artist: "A", current: { title: "Album" },
    trackinfo: [1, 2].map((n) => ({ track_id: n, track_num: n, title: `T${n}`, duration: 60, title_link: `/track/t${n}`, file: { "mp3-128": `https://x.test/${n}` } })) });
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "../src/features/player-bar/player-bar.css";
  const cssLoaded = new Promise((resolve, reject) => { css.onload = resolve; css.onerror = () => reject(new Error("no stylesheet")); });
  page.append(script);
  document.body.append(page);
  document.head.append(css);
  // What Bandcamp does as its page player starts: each row's button is a new element.
  const drawRows = () => { for (const td of page.querySelectorAll(".play-col")) td.innerHTML = '<a role="button"><div class="play_status"></div></a>'; };
  const icons = () => [...page.querySelectorAll(".play_status")].map((s) => (getComputedStyle(s, "::after").borderRightWidth === "3px" ? "pause" : "play"));

  const release = PlayerData.releaseFromTralbum(JSON.parse(script.dataset.tralbum), location.href);
  const playing = (t, on = true) => ({ queue: [release], at: { r: 0, t }, playing: on, pos: 0, updated: Date.now(), volume: 1 });
  let stored = playing(1);
  let changed, apply;
  const api = {
    runtime: { sendMessage: async () => null, getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({ "player:state": stored }), set: async () => {} }, onChanged: { addListener(fn) { changed = fn; } } },
  };
  const toolkit = { ...Toolkit, follow: (id, fn) => { apply = fn; } };
  const set = (next) => { stored = next; changed({ "player:state": { newValue: next } }, "local"); };
  try {
    await cssLoaded;
    drawRows();
    new Function("browser", "Toolkit", await (await fetch("../src/features/player-bar/player-bar.js")).text())(api, toolkit);
    await apply({ ...Toolkit.FEATURES.player, enabled: true }); // a page opened while music plays
    eq(["opened", ...icons()], ["opened", "play", "pause"]);
    drawRows();
    eq(["drawn again", ...icons()], ["drawn again", "play", "pause"]);
    set(playing(0));
    eq(["another track", ...icons()], ["another track", "pause", "play"]);
    set(playing(0, false));
    eq(["paused", ...icons()], ["paused", "play", "play"]);
  } finally {
    stored = null;
    await apply?.({ ...Toolkit.FEATURES.player, enabled: false });
    page.remove();
    css.remove();
  }
});

print(`\n${report.passed} passed, ${report.failed.length} failed`, report.failed.length ? "fail" : "");
await fetch("/__result", { method: "POST", body: JSON.stringify(report) }).catch(() => {});


