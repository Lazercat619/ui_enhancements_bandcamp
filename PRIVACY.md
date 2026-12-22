# Privacy Policy: UI Enhancements for Bandcamp

Last updated: 2026-12-22

UI Enhancements for Bandcamp is a browser extension for Firefox and Chrome. This policy explains
what it does with your data.

## Summary

The extension never sends your data to the developer, and never sells it. It has no analytics,
tracking or advertising of its own. It talks to Bandcamp to do its work, and sends the tracks you
play to Last.fm only if you connect a Last.fm account.

## What the extension accesses

- **Bandcamp pages and data.** The extension runs on bandcamp.com and talks to Bandcamp's servers
  (bandcamp.com, its artist subdomains and its image server, bcbits.com) in the same way
  Bandcamp's own pages do, while you are logged in. It uses this to show your collection,
  wishlist, followed artists, new releases, discographies, playlists and similar information.
- **What you play.** When you play music in the extension's player, it reports the plays to
  Bandcamp (the track, how far it played, and the release's page), as Bandcamp's own player does.
  Bandcamp uses these for its play statistics and artists' streaming limits.
- **Your Subsonic login.** For playlist editing, the extension reads your Subsonic login from your
  Bandcamp account settings (and creates one there if you have none). It is kept only in memory
  and is gone when the browser closes. It is used only to talk to Bandcamp's own Subsonic server.
- **Pictures for Yum Code Tester.** If you give Yum Code Tester the address of a picture, the
  extension asks your permission to load that one website, then downloads the picture to read the
  codes in it. Text recognition runs entirely inside your browser.
- **Downloads.** When you ask it to, the extension saves files from Bandcamp to your computer
  through the browser's downloads.

## Last.fm scrobbling (optional)

Nothing is sent to Last.fm unless you connect an account on the extension's settings page and
give the browser's permission to contact Last.fm. You approve the connection on Last.fm's own
site, so the extension never sees your Last.fm password.

While you are connected and scrobbling is on, the extension sends Last.fm the tracks you play in
its player: the artist, track title, album, album artist, track number, length and the time you
started listening, with the key that identifies your Last.fm connection. Last.fm handles this data
under its own privacy policy (https://www.last.fm/legal/privacy).

Your Last.fm user name and connection key are stored in your browser. Plays that couldn't be sent
are kept there for up to a day to be tried again. You can turn scrobbling off or disconnect at any
time on the settings page.

## What the extension stores

Your settings, cached Bandcamp data, custom orders, folders, favorites, hidden albums and
"listened" marks are stored in your browser's extension storage on your own computer. The extension
doesn't upload this storage anywhere; changes you make to your Bandcamp account, such as your
wishlist, playlists or hidden albums, are sent to Bandcamp. You can clear the cached data from the
extension's settings page, and
uninstalling the extension removes everything it stored.

## Chrome Web Store Limited Use

The extension's use of the information it handles complies with the Chrome Web Store User Data
Policy, including the Limited Use requirements. Data is used only to provide the extension's
features to you. It is not transferred to anyone except Bandcamp and, if you connect an account,
Last.fm, as described above. It is not used for advertising, and the developer never receives it.

## Changes

If this policy changes, the new version will be posted at this address with a new date.

## Contact

Questions can be asked by opening an issue at
https://github.com/Lazercat619/ui_enhancements_bandcamp/issues
