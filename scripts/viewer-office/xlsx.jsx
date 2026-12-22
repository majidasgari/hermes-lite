// Read-only XLSX view for the files tab (same @xlsx-editor.dev/react engine as max-file-manager).
import '@xlsx-editor.dev/core/styles/editor.css'
import { createRoot } from 'react-dom/client'
import { useMemo } from 'react'
import { setHarfBuzzWasmUrl } from '@xlsx-editor.dev/core/layout'
import { XlsxEditor } from '@xlsx-editor.dev/react'
import { setOfficeToken } from './fonts.js'
import { loadWorkbookFonts } from './xlsx-fonts.js'

setHarfBuzzWasmUrl(new URL('./office/harfbuzz.wasm', location.href).href)

function App({ bytes, theme }) {
  // XlsxEditor.Root wants a loader (stable by identity), not an array or promise.
  const fonts = useMemo(() => () => loadWorkbookFonts(bytes), [bytes])
  return (
    <XlsxEditor.Root document={bytes} mode="view" fonts={fonts} colorMode={theme}>
      <XlsxEditor.Viewport className="office-fill" style={{ height: '100%' }} label={false}>
        <XlsxEditor.StatusMessage />
        <XlsxEditor.Content />
        <div className="office-xlsx-foot">
          <XlsxEditor.SheetTabs />
          <XlsxEditor.ZoomControl />
        </div>
      </XlsxEditor.Viewport>
    </XlsxEditor.Root>
  )
}

export function mount(host, bytes, opts) {
  setOfficeToken(opts.token)
  createRoot(host).render(<App bytes={bytes} theme={opts.theme} />)
}
