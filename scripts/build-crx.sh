#!/usr/bin/env sh
# Builds the Chrome .crx package from src/ (via dist/chrome/).
#
#   sh scripts/build-crx.sh                stage dist/chrome/, then pack dist/ui-enhancements-for-bandcamp-<version>.crx
#   sh scripts/build-crx.sh --zip-only     stop after the checked .zip (for the Chrome Web Store; no Chrome or key needed)
#   sh scripts/build-crx.sh --test         also run the unit and smoke tests first (needs Python and Firefox)
#   sh scripts/build-crx.sh --key PATH     sign with an existing .pem private key (default: dist/ui-enhancements-for-bandcamp.pem)
#   sh scripts/build-crx.sh --chrome PATH  path to Chrome, Chromium, or Edge (auto-detected if omitted)
#
# Stops on any problem: missing tools, missing vendored files, a version mismatch between
# src/manifest.json and package.json, failing tests, or files that shouldn't ship.
# Keep the generated .pem private key safe and outside git: it is required to sign updates
# with the same extension ID.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

run_tests=no
zip_only=no
key_path=""
chrome_bin=""
while [ $# -gt 0 ]; do
  case "$1" in
    --test) run_tests=yes ;;
    --zip-only) zip_only=yes ;;
    --key)
      [ $# -ge 2 ] || { echo "Missing argument for --key" >&2; exit 2; }
      key_path="$2"
      shift
      ;;
    --chrome)
      [ $# -ge 2 ] || { echo "Missing argument for --chrome" >&2; exit 2; }
      chrome_bin="$2"
      shift
      ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

step() { printf '\n== %s\n' "$1"; }
fail() { echo "ERROR: $1" >&2; exit 1; }

to_native_path() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -w "$1"
  else
    printf '%s\n' "$1"
  fi
}

find_chrome() {
  if [ -n "$chrome_bin" ]; then
    [ -x "$chrome_bin" ] || [ -f "$chrome_bin" ] || fail "Chrome executable not found at: $chrome_bin"
    return 0
  fi
  for candidate in \
    google-chrome \
    chromium \
    chromium-browser \
    microsoft-edge \
    "/c/Program Files/Google/Chrome/Application/chrome.exe" \
    "/c/Program Files (x86)/Google/Chrome/Application/chrome.exe" \
    "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
    "/c/Program Files/Microsoft/Edge/Application/msedge.exe" \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
  do
    if command -v "$candidate" >/dev/null 2>&1; then
      chrome_bin=$(command -v "$candidate")
      return 0
    elif [ -f "$candidate" ]; then
      chrome_bin="$candidate"
      return 0
    fi
  done
  if [ -n "${LOCALAPPDATA:-}" ]; then
    local_chrome="$(cygpath -u "$LOCALAPPDATA" 2>/dev/null || printf '%s' "$LOCALAPPDATA")/Google/Chrome/Application/chrome.exe"
    if [ -f "$local_chrome" ]; then
      chrome_bin="$local_chrome"
      return 0
    fi
  fi
  fail "Chrome/Chromium executable not found. Pass --chrome PATH."
}

step "Checking tools"
command -v node >/dev/null || fail "Node.js is needed (https://nodejs.org)."
if [ "$zip_only" = no ]; then
  find_chrome
  echo "Using browser: $chrome_bin"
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

step "Staging dist/chrome"
node scripts/build.mjs --target chrome --zip
zip_pkg="dist/ui-enhancements-for-bandcamp-$version-chrome.zip"
[ -f "$zip_pkg" ] || fail "scripts/build.mjs didn't produce $zip_pkg."

step "Checking the package's contents"
node -e '
  const fs = require("fs");
  const buf = fs.readFileSync(process.argv[1]);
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
' "$zip_pkg"

if [ "$zip_only" = yes ]; then
  step "Done"
  size=$(wc -c < "$zip_pkg" | tr -d ' ')
  echo "Package: $root/$zip_pkg"
  echo "Size:    $((size / 1024)) KB"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "SHA-256: $(sha256sum "$zip_pkg" | cut -d' ' -f1)"
  fi
  exit 0
fi

step "Packing .crx"
default_key="$root/dist/ui-enhancements-for-bandcamp.pem"
if [ -n "$key_path" ]; then
  [ -f "$key_path" ] || fail "Private key file not found: $key_path"
  use_key=$(cd "$(dirname "$key_path")" && pwd)/$(basename "$key_path")
elif [ -f "$default_key" ]; then
  use_key="$default_key"
else
  use_key=""
fi

rm -f "$root/dist/chrome.crx" "$root/dist/chrome.pem"
tmp_profile=$(mktemp -d "${TMPDIR:-/tmp}/bcui-crx-XXXXXX")
cleanup() { rm -rf "$tmp_profile"; }
trap cleanup EXIT

native_dir=$(to_native_path "$root/dist/chrome")
native_profile=$(to_native_path "$tmp_profile")

if [ -n "$use_key" ]; then
  echo "Signing with key: $use_key"
  native_key=$(to_native_path "$use_key")
  "$chrome_bin" --no-first-run --user-data-dir="$native_profile" --pack-extension="$native_dir" --pack-extension-key="$native_key" || true
else
  "$chrome_bin" --no-first-run --user-data-dir="$native_profile" --pack-extension="$native_dir" || true
fi

# On Windows, Chrome may detach briefly while writing the output files.
tries=0
while [ ! -f "$root/dist/chrome.crx" ] && [ "$tries" -lt 40 ]; do
  sleep 0.25
  tries=$((tries + 1))
done
[ -f "$root/dist/chrome.crx" ] || fail "Chrome did not produce dist/chrome.crx."

crx="dist/ui-enhancements-for-bandcamp-$version.crx"
mv -f "$root/dist/chrome.crx" "$root/$crx"
if [ -z "$use_key" ] && [ -f "$root/dist/chrome.pem" ]; then
  mv -f "$root/dist/chrome.pem" "$default_key"
  use_key="$default_key"
fi

step "Done"
size=$(wc -c < "$crx" | tr -d ' ')
echo "Package: $root/$crx"
echo "Size:    $((size / 1024)) KB"
if command -v sha256sum >/dev/null 2>&1; then
  echo "SHA-256: $(sha256sum "$crx" | cut -d' ' -f1)"
fi
echo "Key:     $use_key (keep private; reuse with --key to keep the same extension ID)"
