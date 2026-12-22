# foliate-js (vendored)

EPUB rendering for the optional reader window.

- Upstream: https://github.com/johnfactotum/foliate-js (MIT, see `LICENSE`)
- Revision: `78914aef4466eb960965702401634c2cb348e9b1` (2026-05-01)
- Files: `view.js`, `epub.js`, `epubcfi.js`, `paginator.js`, `fixed-layout.js`,
  `progress.js`, `overlayer.js`, `text-walker.js`, `search.js`, `tts.js`, `vendor/zip.js`

The library has no release and no build step, so it is copied rather than installed. Keep
these local patches when updating:

1. `view.js` — `makeBook` only accepts a local EPUB file: the PDF/MOBI/FB2/CBZ branches, their
   dynamic imports and the URL `fetch` helper are removed, so the reader can never reach the
   network and Vite does not bundle engines we do not ship.
2. `paginator.js` and `fixed-layout.js` — the section iframe keeps
   `sandbox="allow-same-origin"` **without** `allow-scripts`. EPUB scripted content is
   unsupported; in Chromium the document renders without scripts, so a malicious book cannot
   escape the iframe. Do not add `allow-scripts` back (WebKit needed it; Electron's Chromium does
   not).

The EPUB bytes come from `epub:read` in the main process; nothing here fetches a URL.
