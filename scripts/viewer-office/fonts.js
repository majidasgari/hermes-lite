// System fonts for the DOCX/PPTX viewers, read from hermes-lite's loopback font endpoints
// (the same resolver max-file-manager's office-fonts.ts builds over its main-process catalog).
import { defineFontResolver } from '@docx-editor.dev/core'

let token = ''
let famList = null

export function setOfficeToken(t) {
  token = t || ''
}

export async function systemFontFamilies() {
  if (famList) return famList
  try {
    const r = await fetch('/fonts/families?t=' + encodeURIComponent(token))
    famList = r.ok ? await r.json() : []
  } catch {
    famList = []
  }
  return famList
}

const faceKey = (face) => `${face.family.trim().toLowerCase()}|${face.weight}|${face.style}`

export async function fontFaceBytes(family, weight, style) {
  try {
    const r = await fetch(
      '/fonts/face?t=' + encodeURIComponent(token) +
      '&family=' + encodeURIComponent(family) +
      '&weight=' + encodeURIComponent(weight) +
      '&style=' + encodeURIComponent(style)
    )
    if (!r.ok) return null
    return new Uint8Array(await r.arrayBuffer())
  } catch {
    return null
  }
}

export const systemFonts = defineFontResolver(async (request) => {
  if (request.signal?.aborted) throw request.signal.reason
  const installed = await systemFontFamilies()
  const have = new Set(installed.map((family) => family.trim().toLowerCase()))
  const resolved = new Set((request.resolvedFaces ?? []).map(faceKey))
  const faces = request.faces?.length
    ? request.faces
    : request.families.map((family) => ({ family, weight: 400, style: 'normal' }))
  const sources = []
  const seen = new Set()
  for (const face of faces) {
    const key = faceKey(face)
    if (resolved.has(key) || seen.has(key)) continue
    if (!have.has(face.family.trim().toLowerCase())) continue
    seen.add(key)
    const bytes = await fontFaceBytes(face.family, face.weight, face.style)
    if (!bytes) continue
    sources.push({ request: face, id: `system:${key}`, bytes, hash: `system:${key}`, faceIndex: 0 })
  }
  return { sources, supportedFamilies: installed }
})
