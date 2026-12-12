// web-ext settings, read by `npm start` (web-ext run). The extension runs in a Firefox profile
// kept in .firefox-profile/ (git-ignored), so its data (settings, the collection cache, marks)
// and your Bandcamp login survive closing Firefox. `npm run start:fresh` uses a throwaway one.
// The path must be absolute: Firefox doesn't start with a relative profile path.
import path from "node:path";

export default {
  sourceDir: "dist/firefox",
  run: {
    firefoxProfile: path.resolve(".firefox-profile"),
    profileCreateIfMissing: true,
    keepProfileChanges: true,
  },
};
