// Read-only DOCX view for the files tab: the same @docx-editor.dev/react engine max-file-manager
// renders in its preview panel, mounted standalone from bytes.
import '@docx-editor.dev/core/styles/editor.css'
import { createRoot } from 'react-dom/client'
import { setHarfBuzzWasmUrl } from '@docx-editor.dev/core/layout'
import { DocxEditor, useFonts } from '@docx-editor.dev/react'
import { packagedFonts } from '@docx-editor.dev/fonts'
import { setOfficeToken, systemFonts } from './fonts.js'

setHarfBuzzWasmUrl(new URL('./office/harfbuzz.wasm', location.href).href)

function App({ bytes, theme }) {
  const fonts = useFonts(systemFonts, packagedFonts())
  return (
    <DocxEditor
      document={bytes}
      mode="view"
      chrome={false}
      colorMode={theme}
      className="office-fill"
      fonts={fonts}
    />
  )
}

export function mount(host, bytes, opts) {
  setOfficeToken(opts.token)
  createRoot(host).render(<App bytes={bytes} theme={opts.theme} />)
}
