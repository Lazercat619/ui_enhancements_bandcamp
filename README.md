# Code Sifter

A Firefox extension (desktop and Android, Firefox 161+) that finds a Bandcamp download code
that hasn't been redeemed yet, from a list of codes or a picture of a code sheet. It only
checks codes, and redeems one only when you press **Redeem code**.

## How it works

1. Click the toolbar button to open the Code Sifter page.
2. Add codes: paste them, or read them from a picture (choose a file, paste or drop an image,
   give a picture address, or on desktop right-click an image → **Read Bandcamp codes**).
   OCR runs inside the extension with [tesseract.js](https://github.com/naptha/tesseract.js).
   Codes OCR was unsure of, or that contain easily confused characters, are listed for you to compare with the picture.
3. **Find a valid code** checks the codes one at a time and stops at the first valid one;
   **Check all** checks every code. Used and unknown codes are removed from the list (with Undo).
4. Press **Redeem code** to claim the valid code. Code Sifter checks it once more, presses
   Redeem on the Bandcamp tab and switches to that tab, where the download page opens.

Checking happens on `https://bandcamp.com/yum`, which Code Sifter opens in a background tab.
It types each code into the page's code box, which makes the page check it, and reads
Bandcamp's answer. It waits 1 s between codes. With **Retry invalid codes using common
variations** ticked (off by default), once the whole list is checked it goes back to the codes
Bandcamp didn't know and tries each with one easily confused character swapped (5/s, 4/d, q/g,
l/i…), since OCR often misreads these.

When it finds a valid code it also shows Bandcamp's slim player for the album, and an **Open
the album page** button. A list of codes is assumed to be for one album, so it looks this up
once, for the first valid code. It reads the album from `bandcamp.com/yum?code=…`, which,
logged in, only asks "add this to your collection?": the code stays valid until you answer.
It skips this when you're logged out, where that address may redeem the code at once, and on
Android, where it hasn't been tried.

## Develop

Needs Firefox 161+ and, for the npm scripts, Node.js.

```sh
npm install
npm start               # Firefox with the extension loaded, reloads on change
npm run start:android   # on a phone over USB (adb)
npm run lint            # checks the manifest and code against addons.mozilla.org rules
npm run build           # packages a .zip into dist/
```

Without Node: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**
and pick `src/manifest.json`.

### Tests

Need Python 3 and Firefox, nothing else. Neither contacts Bandcamp.

```sh
python test/run.py     # unit tests, the page script against a fake redeem page, and OCR on generated sheets
python test/smoke.py   # loads the extension into headless Firefox and reads a picture on its page
```

`test/run.py` also reads any pictures in `temp/` (ignored by git) and prints the codes it finds.

### Layout

- `src/manifest.json`: the manifest
- `src/background/`: toolbar button and the image menu
- `src/app/`: the Code Sifter page
- `src/content/`: scripts on the Bandcamp redeem page: `yum-main.js` runs in the page's
  context and drives its code box, `yum-bridge.js` relays messages to it
- `src/lib/`: finding codes in text, the checking loop, OCR
- `src/vendor/tesseract/`: tesseract.js 7, its WebAssembly core and English data, bundled
  because add-ons may not load code from the network. `scripts/fetch-vendor.sh` downloads them again.
- `docs/notes.md`: planning notes
