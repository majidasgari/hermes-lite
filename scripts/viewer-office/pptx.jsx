// Read-only PPTX view for the files tab (same @pptx-editor.dev/react engine as max-file-manager).
import '@pptx-editor.dev/core/styles/editor.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { setHarfBuzzWasmUrl } from '@pptx-editor.dev/core/layout'
import { PptxEditor, useFonts } from '@pptx-editor.dev/react'
import { packagedFonts } from '@docx-editor.dev/fonts'
import { setOfficeToken, systemFonts, systemFontFamilies } from './fonts.js'

setHarfBuzzWasmUrl(new URL('./office/harfbuzz.wasm', location.href).href)

function App({ bytes, theme }) {
  const fonts = useFonts(systemFonts, packagedFonts())
  const [families, setFamilies] = useState(undefined)
  useEffect(() => {
    let live = true
    void systemFontFamilies().then((list) => {
      if (live) setFamilies(list)
    })
    return () => {
      live = false
    }
  }, [])
  return (
    <PptxEditor
      document={bytes}
      mode="view"
      toolbar={false}
      menu={false}
      slideRail={false}
      notesPane={false}
      colorMode={theme}
      fonts={fonts}
      fontFamilies={families}
      className="office-fill"
    />
  )
}

export function mount(host, bytes, opts) {
  setOfficeToken(opts.token)
  createRoot(host).render(<App bytes={bytes} theme={opts.theme} />)
}
