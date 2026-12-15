# Building and signing the extension

`scripts/build-xpi.sh` turns `src/` into the `.xpi` package Firefox installs, and can have
Mozilla sign it; `scripts/build-crx.sh` makes Chrome's `.crx` (see [Chrome](#chrome-crx)). Both
first stage the files with `scripts/build.mjs`, which copies `src/` into `dist/firefox/` or
`dist/chrome/` and changes the manifest for that browser. Run them from the repository folder
(Git Bash on Windows):

```sh
sh scripts/build-xpi.sh            # checks, lint, build
sh scripts/build-xpi.sh --test     # the same, with the unit and smoke tests first
sh scripts/build-xpi.sh --sign     # the same, then Mozilla signs it for you alone (unlisted)
sh scripts/build-xpi.sh --help     # the options, from the top of the script
```

`npm run build:xpi` runs the same script; options go after `--`, for example
`npm run build:xpi -- --test --sign`.

## What you need

- **Node.js.** The script installs `web-ext` (`npm ci`) the first time if it's missing.
- **The bundled tesseract.js files** (OCR for Yum Code Tester) in `src/vendor/tesseract/`. If the
  script says they're missing, run `npm run vendor` (`scripts/fetch-vendor.sh`).
- **The Last.fm API key and shared secret**, for scrobbling: `LASTFM_API_KEY` and
  `LASTFM_API_SECRET` in `.env` (git-ignored). `scripts/build.mjs` writes them into the built
  `shared/lastfm-keys.js` (in `src/` it stays empty). Without them the build still works, prints a
  warning, and the hub shows scrobbling as unavailable: don't publish a release built that way.
  They aren't secret from users (anyone can unpack the extension), but they're kept out of the
  public repository.
- **For `--test`:** Python and Firefox (`test/run.py`, `test/smoke.py`).
- **For `--sign`:** AMO API credentials (see [Signing](#signing-for-yourself---sign)).

## What the script does, in order

1. **Checks the tools:** Node.js, and `web-ext` in `node_modules`.
2. **Checks the signing credentials** (only with `--sign`), before anything is built.
3. **Checks the versions:** `src/manifest.json` and `package.json` must have the same version.
4. **Checks the vendored files:** `src/vendor/tesseract/VERSIONS` must be there; its contents
   are printed.
5. **Runs the tests** (only with `--test`): `python test/run.py`, then `python test/smoke.py`.
6. **Stages** `dist/firefox/` (`node scripts/build.mjs --target firefox`): `src/` without Chrome's
   PNG icons.
7. **Lints** with `web-ext lint --source-dir dist/firefox`. It fails on errors. Three warnings
   from the bundled tesseract.js are known and expected.
8. **Builds** `dist/ui-enhancements-for-bandcamp-<version>.xpi` (unsigned) from `dist/firefox/`.
9. **Checks the package's contents:** `manifest.json` at the top, and no files that shouldn't
   ship (`.env`, `.firefox-profile`, `node_modules`, `test`, `temp`, `.git`, `.idea`,
   `__pycache__`, hidden files, `.map`, `.log`, `.py`).
10. **Signs** (only with `--sign`): see below.
11. **Prints** the package's path, size and SHA-256 (and the signed file's path).

It stops at the first problem with an `ERROR:` line saying what to fix.

## Chrome (`.crx`)

```sh
sh scripts/build-crx.sh                  # stage dist/chrome/ and pack the .crx
sh scripts/build-crx.sh --test           # the same, with the unit and smoke tests first
sh scripts/build-crx.sh --zip-only       # stop at the checked .zip (Chrome Web Store, releases; no Chrome or key)
sh scripts/build-crx.sh --key PATH       # sign with an existing .pem key
sh scripts/build-crx.sh --chrome PATH    # Chrome, Chromium or Edge to pack with (found if left out)
```

`npm run build:crx` runs the same script; `npm run build:chrome` only stages `dist/chrome/` and
writes `dist/ui-enhancements-for-bandcamp-<version>-chrome.zip`. The script checks Node.js, a
Chrome to pack with, the versions and the vendored files, stages `dist/chrome/` with its zip
(`node scripts/build.mjs --target chrome --zip`), checks the zip's contents as the `.xpi`'s are
checked, and has Chrome pack `dist/chrome/` into `dist/ui-enhancements-for-bandcamp-<version>.crx`.

Chrome's manifest differs from Firefox's (`scripts/build.mjs`): a service worker
(`background/worker.js`, written by the build, `importScripts` the background scripts in the
manifest's order) in place of the event page, no `browser_specific_settings`, the PNG icons, and
the `offscreen` and `unlimitedStorage` permissions.

The Chrome copy of tesseract.js is also patched (`CHROME_VENDOR_PATCHES` in `scripts/build.mjs`):
the Chrome Web Store rejected 0.4.x for remotely hosted code (violation "Blue Argon",
2026-12-15) because of tesseract's built-in `cdn.jsdelivr.net` defaults for its worker, core
and language data. `lib/ocr.js` always passes local paths, so those defaults were never used;
the build replaces them with empty strings and fails if any pattern doesn't match exactly once
(after a tesseract update) or if a CDN URL is left anywhere in `dist/chrome/`. Firefox keeps the
unmodified npm files, as accepted by AMO.

Without `--key` and without `dist/ui-enhancements-for-bandcamp.pem`, Chrome makes a new key and
the script keeps it there. The key decides the extension's ID: keep it private and reuse it (see
[Chrome release key](#chrome-release-key)).

## Before each release

1. Bump the version in `src/manifest.json`, `package.json` and `package-lock.json` (for
   example 0.3.9 → 0.3.10). AMO accepts each version number once, whether signed unlisted or listed.
2. Commit the changes.
3. Run `sh scripts/build-xpi.sh --test` and check that everything passes.

## Releases on GitHub

`.github/workflows/release.yml` publishes a release on the repository's Releases tab whenever a
version tag is pushed. After the version bump is committed and pushed to `main`:

```sh
git tag v0.4.9                            # the commit on main with version 0.4.9
git push --atomic origin main v0.4.9      # main and the tag together
```

For release notes with bullet points, make an annotated tag: the first line is its subject
(the release is titled with the tag name anyway), the rest is the notes, in Markdown. Git drops
lines starting with `#` unless you add `--cleanup=verbatim`; check with `git tag -n99 v0.4.9`.

```sh
git tag -a v0.4.9 -F tag-notes.md         # tag-notes.md: "v0.4.9", a blank line, then "- item" lines
```

The workflow:

1. Checks that the tag is `v` + the version in `src/manifest.json`, and that the tagged commit
   is on `main` (push `main` before or with the tag, never after).
2. Runs `sh scripts/build-xpi.sh` and `sh scripts/build-crx.sh --zip-only` to build the Firefox
   `.xpi` and the Chrome `.zip` (the package the Chrome Web Store takes; no `.crx` since
   2026-12-15). The run fails if the `LASTFM_API_KEY` or `LASTFM_API_SECRET` secret isn't set (the Last.fm ones are passed to
   `scripts/build.mjs` as environment variables, in place of `.env`). The tests aren't run: they need Firefox. Run `--test` locally before tagging.
3. Creates the release named after the tag, with the notes taken from an annotated tag's message
   (all but its first line, rendered as Markdown) or, for a lightweight tag or one with only a
   subject line, from the tagged commit's message, and
   `ui-enhancements-for-bandcamp-<version>.xpi` and
   `ui-enhancements-for-bandcamp-<version>-chrome.zip` attached.

The `.xpi` is **unsigned**: release Firefox loads it only temporarily. For a permanent install,
sign it with `--sign` (below) or install it from AMO. The Chrome `.zip` is unsigned: upload it to
the Chrome Web Store, which signs it, or load `dist/chrome/` unpacked (chrome://extensions,
Developer mode, Load unpacked).

### Chrome release key

Only for a `.crx` built locally with `sh scripts/build-crx.sh`; releases no longer use it, and
the `CHROME_EXTENSION_PRIVATE_KEY` secret can be deleted. Generate the key once with
`sh scripts/build-crx.sh`; without `--key`, the script creates
`dist/ui-enhancements-for-bandcamp.pem`. Set the repository Actions secret
`CHROME_EXTENSION_PRIVATE_KEY` to the contents of that PEM file. Back up this key securely and
keep using the same key for every release: Chrome derives the extension ID from it, so replacing
it changes the ID and prevents existing installs from receiving updates.

If a run fails, fix the problem, then move the tag (`git tag -f v0.4.9 <commit>`,
`git push -f origin v0.4.9`); if the release was already created, delete it on GitHub first.

## Signing for yourself (`--sign`)

Firefox only installs add-ons signed by Mozilla for good. An unsigned package only loads
temporarily (about:debugging → This Firefox → Load Temporary Add-on) and is gone when Firefox
restarts. `--sign` uses AMO's **unlisted** channel: Mozilla signs the package after automatic
checks (usually minutes), it isn't published on addons.mozilla.org, and you install the file
yourself.

### One-time setup

1. Sign in at https://addons.mozilla.org and open **Developer Hub → Manage API Keys**
   (https://addons.mozilla.org/developers/addon/api/key/). Generate credentials: a JWT issuer
   (the key, like `user:12345:67`) and a JWT secret.
2. Give them to the script in **one** of these ways:
   - in the environment:
     ```sh
     export WEB_EXT_API_KEY="user:12345:67"
     export WEB_EXT_API_SECRET="…"
     ```
   - or as two lines in `.env` at the repository's top (git-ignored, never committed):
     ```
     WEB_EXT_API_KEY=user:12345:67
     WEB_EXT_API_SECRET=…
     ```
     The script reads only these two names from `.env`. `export`, quotes and Windows line
     endings are fine.
3. Keep the secret private: anyone with it can upload add-ons as you. If it leaks, revoke it
   on the same AMO page and generate new credentials.

### Each time

```sh
sh scripts/build-xpi.sh --test --sign
```

After the usual steps, it runs `web-ext sign --channel unlisted`: it uploads `dist/firefox/` to AMO,
waits for the signing and downloads the result. The signed file is saved as:

```
dist/ui-enhancements-for-bandcamp-<version>-signed.xpi
```

Install it in Firefox: **about:addons → gear menu → Install Add-on From File…**, then pick the
signed file. It stays installed across restarts and updates in place when you install a newer
signed version.

The first signing creates the add-on on AMO (unlisted, under the ID in
`src/manifest.json`: `ui-enhancements-bandcamp@lazercat619`). Later signings add versions
to it.

## Publishing on addons.mozilla.org (listed)

`--sign` doesn't publish. To make the extension public (also the reliable way to install it
on Firefox for Android; see `docs/notes.md`, "Installing on Android"):

1. Bump the version and run `sh scripts/build-xpi.sh --test` (without `--sign`).
2. Upload `dist/ui-enhancements-for-bandcamp-<version>.xpi` at
   https://addons.mozilla.org/developers/addon/submit/, or as a new version of the existing
   add-on in the Developer Hub.
3. Fill in the listing (name, summary, description, categories, screenshots, support links,
   privacy notes) and mark it compatible with Firefox for Android if wanted.
4. Mozilla reviews listed add-ons. The add-on was accepted on 2026-12-14. Reviewers may ask
   about the bundled tesseract.js files:
   they're unmodified npm releases, listed with their versions in
   `src/vendor/tesseract/VERSIONS` and fetched by `scripts/fetch-vendor.sh`. The rest of the
   code isn't minified or generated, so no separate source archive is needed. The validator's
   three `DANGEROUS_EVAL` warnings come from those files; they were explained in the notes to
   reviewers rather than patched (patching would make them modified minified code, which needs a
   source archive).

An add-on can have unlisted and listed versions, but each version number is used once
across both.

## Mozilla's add-on policies

Checked against https://extensionworkshop.com/documentation/publish/add-on-policies/ (last
updated 2026-12-01) on 2026-12-08:

- **Self-contained:** no remote code. OCR uses the bundled tesseract.js (its WebAssembly core
  and English data load from the extension). No `eval` or `new Function` in the extension's
  own code.
- **Data:** nothing is sent to the developer or any third party; only bandcamp.com (as part of
  what each feature does) and a picture address you give Yum Code Tester. Everything kept stays in
  the extension's storage. The manifest declares `"data_collection_permissions": { "required":
  ["none"] }` with no `optional` list (Firefox's built-in data consent,
  https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/):
  - Optional data collection is off until the user opts in after installing; it suits a feature
    that sends data only once switched on. Every feature here talks to Bandcamp from the start,
    so nothing fits that list.
  - The page defines transmission as data handled "outside the add-on or the local browser".
    Read literally that could include Bandcamp, so the reasoning goes in the reviewers' notes
    (below). If a reviewer disagrees, the cautious declaration is `"required":
    ["websiteActivity", "websiteContent"]`, which Firefox shows at install.
  - Built-in consent needs Firefox 140 (desktop) and 142 (Android): `strict_min_version` is
    `140.0` (`gecko`) and `142.0` (`gecko_android`), as the page suggests for new extensions.
- **Encrypted connections only:** Yum Code Tester takes `https://` picture addresses (and `data:`);
  an `http://` address gets a message saying Mozilla's policies don't allow it. The optional
  permission is `https://*/*` only.
- **Private browsing:** `"incognito": "not_allowed"`, so the extension never runs in private
  windows. Its storage is shared with normal windows and isn't cleared when a private session
  ends, so running there would keep private-window data.
- **No surprises:** everything that changes your Bandcamp account (wishlist, Dismiss, favorite
  track and comment, Redeem) is a direct click.

For the listing and the reviewers' notes:

- Say what it can change on your Bandcamp account, always on a click, and that most
  features need a Bandcamp login. Keep "Unofficial" in the description.
- Explain how to test without an account: dark mode, the discography table, Yum Code Tester's OCR
  and the player work on public pages.
- Describe Yum Code Tester plainly: it checks codes you already have (from your picture or typed),
  1 second apart, and redeems only when you press Redeem.
- tesseract.js is an unmodified npm release (`src/vendor/tesseract/VERSIONS`,
  `scripts/fetch-vendor.sh`).
- Why "no data collection": suggested wording for the notes to reviewers:

  > The extension declares no data collection. Its only network traffic is to bandcamp.com,
  > the site it enhances: the same requests Bandcamp's own pages make (reading release
  > details, your collection and wishlist; adding to or removing from your wishlist, setting
  > an album's favorite track and comment, dismissing a new release, checking or redeeming a
  > download code), sent with your existing Bandcamp login and only to Bandcamp. Nothing is
  > sent to the developer or any other party, and there are no analytics. Everything the
  > extension keeps (settings, caches, play counts, favorites) stays in its own storage in the
  > browser. The one other request is a picture address the user types into Yum Code Tester
  > (https only), downloaded to read codes from it.

## Troubleshooting

| Message | What to do |
| --- | --- |
| `WEB_EXT_API_KEY isn't set` (or `…SECRET`) | Set the credentials (see One-time setup). |
| `src/manifest.json says X but package.json says Y` | Make the two versions match. |
| `src/vendor/tesseract is missing` | Run `npm run vendor`. |
| Lint errors | Fix what `web-ext lint` lists. The three tesseract.js warnings alone don't stop the build. |
| `Files that should not ship` | Move the listed files out of `src/`. |
| `Chrome/Chromium executable not found` | Pass `--chrome PATH` to `build-crx.sh`. |
| `Chrome did not produce dist/chrome.crx` | Chrome refused to pack (its own error is printed above, if any): check that `--key` points at a valid `.pem` and that `dist/chrome/manifest.json` exists. |
| `Signing failed` saying the version exists | That version was already signed or uploaded: bump the version. |
| `Signing failed` with an authentication error | Wrong or revoked key or secret: check them on AMO's API keys page. |
| Signing waits a long time | Mozilla's checks are taking a while. `web-ext` keeps waiting; if it gives up, the signed file can also be downloaded from the add-on's page in the Developer Hub. |
