// Builds vendor/viewer/office from max-file-manager's node_modules with esbuild (same libs as
// the Electron app). The XLSX engine 0.1.0-beta.2 paints one code point at a time, which leaves
// Arabic/Persian unjoined and in logical order; max-file-manager patches that paint loop at build
// time in electron.vite.config.ts. The same rewrite is applied here through an esbuild plugin.
import { createRequire } from 'node:module'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../..')
const mm = process.env.MAX_FILE_MANAGER || '/data/Codes/max-file-manager'
const out = path.join(repo, 'vendor/viewer/office')
const require = createRequire(path.join(mm, 'package.json'))
const esbuild = require('esbuild')

const SPAN_TEXT = 'function spanText(ctx, span, baseline, last, clip) {'
const GLYPH_LOOP = `  const [from, to] = glyphsInClip(span, clip);
  for (let i = from; i < to; ) {
    const cp = text.codePointAt(i);
    const n = cp > 65535 ? 2 : 1;
    if (cp !== 32) g.fillText(text.slice(i, i + n), span.positions[i] ?? span.x, baseline);
    i += n;
  }
`
const WHOLE_RUN = `  const rtl = rtlText(text);
  g.save();
  g.direction = rtl ? "rtl" : "ltr";
  g.textAlign = "left";
  g.fillText(text, span.x, baseline);
  g.restore();
`
const RTL_HELPER = `var RTL_TEXT = /[\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF]/;
function rtlText(text) {
  for (const ch of text) {
    if (!/\\p{L}/u.test(ch)) continue;
    return RTL_TEXT.test(ch);
  }
  return false;
}
`

const xlsxDist = path.join(path.dirname(require.resolve('@xlsx-editor.dev/core/package.json')), 'dist')
let xlsxPaintFile = null
for (const name of readdirSync(xlsxDist)) {
  if (!name.endsWith('.js')) continue
  const candidate = path.join(xlsxDist, name)
  if (readFileSync(candidate, 'utf8').includes(SPAN_TEXT)) { xlsxPaintFile = candidate; break }
}
if (!xlsxPaintFile) throw new Error('xlsx-rtl-paint: spanText is gone from @xlsx-editor.dev/core')

const xlsxRtlPaint = {
  name: 'xlsx-rtl-paint',
  setup(build) {
    build.onLoad({ filter: /\.js$/ }, (args) => {
      if (path.normalize(args.path) !== path.normalize(xlsxPaintFile)) return undefined
      let code = readFileSync(args.path, 'utf8')
      if (!code.includes(GLYPH_LOOP)) throw new Error('xlsx-rtl-paint: the glyph loop changed')
      code = code.replace(SPAN_TEXT, RTL_HELPER + SPAN_TEXT).replace(GLYPH_LOOP, WHOLE_RUN)
      return { contents: code, loader: 'js' }
    })
  }
}

rmSync(out, { recursive: true, force: true })
mkdirSync(path.join(out, 'assets'), { recursive: true })
await esbuild.build({
  absWorkingDir: repo,
  entryPoints: [path.join(here, 'docx.jsx'), path.join(here, 'pptx.jsx'), path.join(here, 'xlsx.jsx')],
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: out,
  entryNames: '[name]',
  chunkNames: 'chunks/[name]-[hash]',
  assetNames: 'assets/[name]-[hash]',
  loader: { '.ttf': 'file', '.otf': 'file', '.woff': 'file', '.woff2': 'file', '.wasm': 'file', '.png': 'file', '.svg': 'dataurl' },
  jsx: 'automatic',
  jsxImportSource: 'react',
  nodePaths: [path.join(mm, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  plugins: [xlsxRtlPaint]
})
const fontsAssets = path.join(mm, 'node_modules/@docx-editor.dev/fonts/assets')
cpSync(fontsAssets, path.join(out, 'assets'), { recursive: true })
cpSync(path.join(mm, 'node_modules/@docx-editor.dev/core/dist/harfbuzz.wasm'), path.join(out, 'harfbuzz.wasm'))
