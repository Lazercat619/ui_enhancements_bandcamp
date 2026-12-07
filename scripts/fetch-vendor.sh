#!/usr/bin/env sh
# Downloads tesseract.js and its WebAssembly core and English data into src/vendor/tesseract.
# Firefox add-ons may not load code from the network, so these files ship inside the extension.
set -eu

TESSERACT_JS=7.0.0
TESSERACT_CORE=7.0.0
ENG_DATA=1.0.0

root=$(cd "$(dirname "$0")/.." && pwd)
dest="$root/src/vendor/tesseract"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fetch() { # name url
  mkdir -p "$work/$1"
  curl -fsSL "$2" | tar -xz -C "$work/$1"
}
fetch js   "https://registry.npmjs.org/tesseract.js/-/tesseract.js-$TESSERACT_JS.tgz"
fetch core "https://registry.npmjs.org/tesseract.js-core/-/tesseract.js-core-$TESSERACT_CORE.tgz"
fetch eng  "https://registry.npmjs.org/@tesseract.js-data/eng/-/eng-$ENG_DATA.tgz"

rm -rf "$dest"
mkdir -p "$dest/core" "$dest/lang"
cp "$work/js/package/dist/tesseract.min.js" "$work/js/package/dist/worker.min.js" "$dest/"
cp "$work/js/package/LICENSE.md" "$dest/LICENSE-tesseract.js.md"
cp "$work/js/package/dist/tesseract.min.js.LICENSE.txt" "$work/js/package/dist/worker.min.js.LICENSE.txt" "$dest/"
# Only the LSTM builds are needed: the extension runs the LSTM engine alone.
for v in lstm simd-lstm relaxedsimd-lstm; do
  cp "$work/core/package/tesseract-core-$v.wasm.js" "$dest/core/"
done
cp "$work/core/package/LICENSE" "$dest/LICENSE-tesseract.js-core"
cp "$work/eng/package/4.0.0_best_int/eng.traineddata.gz" "$dest/lang/"

cat > "$dest/VERSIONS" <<V
tesseract.js        $TESSERACT_JS
tesseract.js-core   $TESSERACT_CORE
@tesseract.js-data/eng $ENG_DATA (4.0.0_best_int)
V
echo "Vendored tesseract files into $dest"
