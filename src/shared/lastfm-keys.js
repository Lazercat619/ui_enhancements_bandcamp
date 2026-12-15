// The extension's Last.fm API account (docs/plan-scrobbling.md). Empty here on purpose: the key
// and shared secret are kept out of the repository, in .env (LASTFM_API_KEY, LASTFM_API_SECRET),
// and scripts/build.mjs writes them into this file in dist/firefox/ and dist/chrome/. Without
// them (a fresh clone, or loading src/ itself), scrobbling is unavailable and the hub says so.
// The secret still ships inside the built extension, as in every client-side scrobbler: without
// a user's session key it can't act for anyone. Defines globalThis.LastfmKeys.
globalThis.LastfmKeys ??= { apiKey: "", secret: "" };
