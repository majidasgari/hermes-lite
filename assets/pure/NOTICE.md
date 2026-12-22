# Pure icon set (embedded)

The SVG files in this folder are a small subset of the **Pure** icon theme
(https://github.com/mjkim0727/Pure-icon-theme), copied unmodified from the
`64/places` and `64/mimetypes` directories — the same subset bundled in
max-file-manager:

- `folder.svg`
- `image-x-generic.svg`, `video-x-generic.svg`, `audio-x-generic.svg`
- `package-x-generic.svg`, `text-x-generic.svg`, `text-x-script.svg`
- `x-office-document.svg`, `application-pdf.svg`
- `x-office-spreadsheet.svg`, `x-office-presentation.svg`, `unknown.svg`

`ui/pure-icons.js` inlines them as `data:image/svg+xml` URLs (built with
`encodeURIComponent` of each file above) so the file browser draws the same
icons on every install with no disk or icon-theme dependency.

## License

The Pure icon theme is licensed under the **GNU General Public License v3.0**
(see `LICENSE` next to this file). hermes-lite stays MIT; these SVG assets are
an aggregate work under their own license.

Upstream author: mjkim0727 and contributors.
