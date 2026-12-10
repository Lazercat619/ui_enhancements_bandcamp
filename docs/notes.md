# Bandcamp code checker: Firefox extension, planning notes

Research and the first design for Yum Code Tester, from 2026-12-04, before this project started.
Kept for its findings about Bandcamp's redeem page, which still hold. Where the design below
differs from what was built (1 s between codes, no right-click menu), `architecture.md` and the
code are current.

## Goal

A Firefox extension, like Yumify but with OCR, that finds a valid (unredeemed) Bandcamp
download code in a list **without redeeming it**. It must work on **Firefox for Android**
as well as desktop. Firefox only. The name is still to be decided, and it shouldn't look
like a copy of Yumify.

## Background

- Artists post sheets of download codes as images (e.g. on Reddit). Codes look like
  `xxxx-xxxx`: lowercase letters and digits. A sheet also shows the redeem page,
  e.g. `https://<artist>.bandcamp.com/yum`. Many codes are already used.
- Yumify (a Firefox add-on) takes pasted codes, one per line, and tries them one at a
  time in the code box of `https://bandcamp.com/yum`, with a delay between tries.
  It only checks which code is valid and doesn't redeem it. It has no OCR and isn't
  usable on the owner's phone.
- **`https://bandcamp.com/yum?code=<code>` redeems the code immediately**, as the
  owner found by testing. Never use it for checking.
  - 2026-12-06: on desktop, logged in, it redirects to `/add_to_collection?bounce=…` showing
    "add this to your collection?" (cover, title, artist, Yes/No). That looked harmless, but
    the page already carries a signed `/download?…&payment_id=…` link, and Yes and No both go
    to it (Yes adds `collection_add=1`). The page has the album's id but no link to the album page.
  - Tested 2026-12-06: after loading that page several times logged in, the code still checked
    as valid from a logged-out private window. So loading it logged in does **not** redeem.
    Yum Code Tester reads the album from it, only when logged in on desktop. Logged out is untested.
  - The verify answer for a valid code is only `{"ok":true,"errors":null}`: no album details.

## How Bandcamp's redeem page checks a code

Read from the page's script (`trackpipe/yum_2016-*.js`) on 2026-12-04, but never run
against the live page:

- The page uses Knockout. The code box is `<input id="code-input" data-bind="textInput: code.value">`
  inside `<form id="redeem-form" data-bind="submit: submit">`.
- When `code.value` changes to a complete code (pattern `^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$`),
  the page sets `code.state("loading")` and calls `POST /api/codes/1/verify` through
  `Crumb.ajax`, using the page's `api_params` and a crumb (security token). That call only
  checks the code. Redeeming is a separate step, `submit`, when Redeem is pressed.
- Answers (confirmed in the script on 2026-12-04): a **valid** code sets `code.state("check")`
  with no error; an **invalid** one sets `code.errorKey(<reason>)` and `code.state("")`.
  Known reasons: `invalid.already_redeemed`, `invalid.bad_format`, `invalid.demo_code`,
  `invalid.item_deleted`, `invalid.promo_not_found`, `invalid.unknown_error`, and a bare `invalid`
  (2026-12-08: a real code with one character misread, where made-up codes got `promo_not_found`). Changing
  `code.value` clears the previous error first. A redeem answer instead sends the page to
  `a.dest`.
- Knockout is the TKO build and is global: `window.ko` (with `ko.dataFor`). The view model is
  bound to `#yum` with `ko.applyBindings`.
- The verify call itself has no CAPTCHA. The page's reCAPTCHA keys are for login and signup.
- Bandcamp's headers don't block the page from being framed, but a page from another site
  can't script it (same-origin policy), and can't call the verify API itself (no CORS, and
  the crumb). That's why it has to be an extension, or a bookmarklet that runs inside the page.

Site Watcher has a bookmarklet built on the same internals, `src/site_watcher/web/static/yum_check.js`
in the site-watcher repo. It's a starting point for the content script:
- it sets `ko.dataFor(input).code.value(code)`
- it waits while `code.state() === "loading"` (up to 15 s)
- it reads `code.errorKey()`
- it waits 5 s between codes and stops at the first valid code or any unexpected answer
- it never submits

**The owner's first test of the bookmarklet on the phone (2026-12-04) didn't work.** The cause
isn't known yet. Firefox for Android doesn't run `javascript:` bookmarks at all, which is
a likely cause if that's the browser used. That's one more reason to build an extension.

## Planned design

- **Manifest V3 WebExtension, plain JavaScript.**
- **Permissions:** host permission for `https://bandcamp.com/yum*` only, plus `storage`.
  Images are read only when the user picks one.
- **Getting codes in:**
  - Paste codes into the extension's page.
  - Pick an image file, or paste an image address.
  - On desktop only, add a right-click menu item on images: "Read Bandcamp codes". (Removed 2026-12-07 at the
    user's request, with the `menus` permission.)
    Firefox for Android doesn't support extension menu items, so on the phone the image is
    saved or screenshotted, then picked.
- **OCR:** Tesseract.js (WebAssembly), bundled in the extension: worker, core `.wasm`
  and English data. Add-on rules don't allow downloading code at run time. The manifest CSP
  needs `'wasm-unsafe-eval'`.
  - Pre-process the image: grey, stretch the contrast, enlarge it 2x if small.
  - Use page segmentation mode 11 (sparse text).
  - Extract the codes with a regex: `(?<![A-Za-z0-9])([A-Za-z0-9]{4})\s?\p{Pd}\s?([A-Za-z0-9]{4})(?![A-Za-z0-9])`, lowercase, deduplicated.
  - Flag codes containing `l`, `1`, `i`, `0` or `o` (often misread), and let the user edit
    the list before checking.
- **Checking:**
  - Open `https://bandcamp.com/yum` (never with `?code=`).
  - In the page's own context, set each code in the box. In Firefox, either use
    `scripting.executeScript` with `world: "MAIN"`, or reach the page's objects from a
    content script with `window.wrappedJSObject`.
  - Wait for the answer, with a delay between codes that the user can set (default 5 s).
  - Stop at the first valid code, on any unexpected answer, or on a timeout.
  - **Never press Redeem.** Show a summary of each code with its reason.
- **On Android,** the extension's pop-up opens as a full screen (⋮ → Extensions).

## Risks to settle first

1. **Installing on Android:**
   - Every Firefox add-on must be signed by Mozilla. On desktop, an unlisted (privately
     signed) add-on installs from a file.
   - On Firefox for Android, add-ons normally come from addons.mozilla.org. Installing your
     own file may need Nightly or Beta with a custom add-on collection, or a hidden debug
     setting. **Check the current rules.**
   - The reliable path is a public listing on addons.mozilla.org marked as Android
     compatible, which means review by Mozilla and a public add-on.
2. **The redeem page's internals can change** (the code box, the Knockout view model,
   the error keys). Yumify has the same exposure. Show a clear message when they're not found.

## Suggested first step

Build a minimal version first: paste codes → check them on the redeem page → stop at the
first valid one. Leave OCR out. This proves the two risky parts (installing on the phone,
and checking without redeeming) before adding Tesseract.js.

## Testing

- Unit tests for code extraction and the checking loop.
- Use images generated in the tests (no real codes in the repo), and a fake redeem page
  that never contacts Bandcamp.
- Try it by hand with `web-ext run` on desktop, and on the phone with
  `web-ext run --target=firefox-android` over USB (adb).
