#!/usr/bin/env sh
# Builds the .xpi package to upload to addons.mozilla.org (AMO), from src/.
#
#   sh scripts/build-xpi.sh          lint, then build dist/ui-enhancements-for-bandcamp-<version>.xpi
#   sh scripts/build-xpi.sh --test   also run the unit and smoke tests first (needs Python and Firefox)
#   sh scripts/build-xpi.sh --sign   also have Mozilla sign it for you alone (AMO's unlisted channel):
#                                    dist/ui-enhancements-for-bandcamp-<version>-signed.xpi installs
#                                    for good in release Firefox. Needs AMO API credentials (below).
#
# Stops on any problem: missing vendored files, a version mismatch between src/manifest.json and
# package.json, lint errors, failing tests, or files in the package that shouldn't ship.
#
# Signing: create an API key and secret at https://addons.mozilla.org/developers/addon/api/key/
# and set WEB_EXT_API_KEY and WEB_EXT_API_SECRET in the environment, or put those two lines in
# .env (git-ignored; only those two names are read from it). The package is uploaded to Mozilla;
# AMO signs each version once, so bump the version in src/manifest.json and package.json first.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

run_tests=no
sign=no
for arg in "$@"; do
  case "$arg" in
    --test) run_tests=yes ;;
    --sign) sign=yes ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

step() { printf '\n== %s\n' "$1"; }
fail() { echo "ERROR: $1" >&2; exit 1; }

step "Checking tools"
command -v node >/dev/null || fail "Node.js is needed (https://nodejs.org)."
if [ ! -x node_modules/.bin/web-ext ] && [ ! -f node_modules/web-ext/package.json ]; then
  echo "Installing web-ext (npm ci)…"
  npm ci --no-audit --no-fund
fi

if [ "$sign" = yes ]; then
  step "Checking signing credentials"
  # From the environment, else only these two names from .env (never the rest of it).
  for name in WEB_EXT_API_KEY WEB_EXT_API_SECRET; do
    eval "current=\${$name:-}"
    if [ -z "$current" ] && [ -f .env ]; then
      current=$(sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}$name[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 | tr -d '\r' | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")
      [ -n "$current" ] && export "$name=$current"
    fi
    [ -n "$current" ] || fail "$name isn't set: see the top of this script for how to get AMO API credentials."
  done
  echo "AMO API key and secret found (not shown)."
fi

step "Checking versions"
version=$(node -p "require('./src/manifest.json').version")
pkg_version=$(node -p "require('./package.json').version")
[ "$version" = "$pkg_version" ] || fail "src/manifest.json says $version but package.json says $pkg_version: make them match."
echo "Version $version"

step "Checking vendored files (tesseract.js for Yum Code Tester)"
[ -f src/vendor/tesseract/VERSIONS ] || fail "src/vendor/tesseract is missing: run  npm run vendor  first."
cat src/vendor/tesseract/VERSIONS

if [ "$run_tests" = yes ]; then
  step "Running tests"
  python test/run.py
  python test/smoke.py
fi

step "Staging dist/firefox"
node scripts/build.mjs --target firefox

step "Linting (web-ext lint)"
# Fails on errors. The 3 known warnings come from the bundled tesseract.js and are expected.
npx --no-install web-ext lint --source-dir dist/firefox

step "Building"
name="ui-enhancements-for-bandcamp-$version.xpi"
npx --no-install web-ext build --source-dir dist/firefox --artifacts-dir dist --overwrite-dest --filename "$name"
xpi="dist/$name"
[ -f "$xpi" ] || fail "web-ext didn't produce $xpi."

step "Checking the package's contents"
# Nothing but extension files: no secrets, profiles, tests or editor files.
node -e '
  const fs = require("fs");
  const buf = fs.readFileSync(process.argv[1]);
  // Read the zip central directory (no extra tools needed).
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) { console.error("not a zip file"); process.exit(1); }
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    const nameLen = buf.readUInt16LE(at + 28), extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32);
    names.push(buf.toString("utf8", at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extra + comment;
  }
  const bad = names.filter((n) => /(^|\/)(\.env|\.firefox-profile|node_modules|test|temp|\.git|\.idea|__pycache__)(\/|$)|(^|\/)\.[^/]+$|\.(map|log|py|md\.bak)$/.test(n));
  if (!names.includes("manifest.json")) { console.error("manifest.json is not at the top of the package"); process.exit(1); }
  if (bad.length) { console.error("Files that should not ship:\n  " + bad.join("\n  ")); process.exit(1); }
  console.log(names.length + " files, manifest.json at the top, nothing unexpected.");
' "$xpi"

if [ "$sign" = yes ]; then
  step "Signing (AMO, unlisted channel)"
  # web-ext reads WEB_EXT_API_KEY and WEB_EXT_API_SECRET itself. It uploads src/ as a package,
  # waits for Mozilla's automatic checks, and downloads the signed file into a folder of its own.
  signdir="dist/signing"
  rm -rf "$signdir"
  mkdir -p "$signdir"
  npx --no-install web-ext sign --no-config-discovery --source-dir dist/firefox --artifacts-dir "$signdir" --channel unlisted     || fail "Signing failed (see above). A version AMO has already signed can't be signed again: bump the version."
  signed_src=$(ls -t "$signdir"/*.xpi 2>/dev/null | head -n 1)
  [ -n "$signed_src" ] || fail "web-ext didn't download a signed package into $signdir."
  signed="dist/ui-enhancements-for-bandcamp-$version-signed.xpi"
  mv "$signed_src" "$signed"
  rm -rf "$signdir"
fi

step "Done"
size=$(wc -c < "$xpi" | tr -d ' ')
echo "Package: $root/$xpi"
echo "Size:    $((size / 1024)) KB"
if command -v sha256sum >/dev/null; then echo "SHA-256: $(sha256sum "$xpi" | cut -d' ' -f1)"; fi
if [ "$sign" = yes ]; then
  echo
  echo "Signed:  $root/$signed"
  echo "Install it in Firefox: about:addons → gear menu → Install Add-on From File…"
  exit 0
fi
echo
echo "Upload it at https://addons.mozilla.org/developers/addon/submit/ (or as a new version of the"
echo "existing listing). Reviewers may ask where the bundled tesseract.js files come from: they are"
echo "unmodified npm releases, listed in src/vendor/tesseract/VERSIONS and fetched by scripts/fetch-vendor.sh."
