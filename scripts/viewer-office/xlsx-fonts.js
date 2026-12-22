// Workbook fonts for the XLSX viewer: family names from the package, served faces from the
// loopback font endpoints, plus the engine's packaged substitutes (ported from
// max-file-manager's xlsx-fonts.ts / xlsx-font-core.ts).
import { FONT_FAMILY_CHOICES, loadSubstituteFonts } from '@xlsx-editor.dev/core/editor'
import { strFromU8, unzipSync } from 'fflate'
import { systemFontFamilies, fontFaceBytes } from './fonts.js'

const MAX_FAMILIES = 24

function workbookFontNames(bytes) {
  let files
  try {
    files = unzipSync(bytes)
  } catch {
    return []
  }
  const text = (name) => {
    const part = files[name]
    return part ? strFromU8(part) : ''
  }
  const names = new Set()
  const add = (value) => {
    const name = value?.trim()
    if (!name || name.startsWith('+') || names.size >= MAX_FAMILIES) return
    names.add(name)
  }
  for (const match of text('xl/styles.xml').matchAll(/<name\b[^>]*\bval="([^"]+)"/g)) add(match[1])
  const theme = text('xl/theme/theme1.xml')
  for (const match of theme.matchAll(/<a:(?:latin|cs)\b[^>]*\btypeface="([^"]+)"/g)) add(match[1])
  for (const match of theme.matchAll(/<a:font\b[^>]*\btypeface="([^"]+)"/g)) add(match[1])
  return [...names]
}

function pickFallbackFamily(installed, candidates) {
  const byLower = new Map()
  for (const f of installed) {
    const trimmed = f.trim()
    if (trimmed && !byLower.has(trimmed.toLowerCase())) byLower.set(trimmed.toLowerCase(), trimmed)
  }
  for (const candidate of candidates) {
    const hit = byLower.get(candidate.trim().toLowerCase())
    if (hit) return hit
  }
  return null
}

const VARIANTS = [
  { bold: false, italic: false, weight: 400, style: 'normal' },
  { bold: true, italic: false, weight: 700, style: 'normal' },
  { bold: false, italic: true, weight: 400, style: 'italic' },
  { bold: true, italic: true, weight: 700, style: 'italic' }
]
const PACKAGED_FAMILIES = new Set(FONT_FAMILY_CHOICES.map((f) => f.trim().toLowerCase()))
const PERSIAN_FALLBACK_CANDIDATES = [
  'Vazirmatn', 'Vazirmatn UI', 'Noto Sans Arabic', 'Noto Naskh Arabic',
  'B Nazanin', 'IRANSans', 'DejaVu Sans', 'FreeSans'
]

async function loadFamilyFaces(family) {
  const out = []
  for (const v of VARIANTS) {
    const bytes = await fontFaceBytes(family, v.weight, v.style)
    if (bytes) out.push({ family, bold: v.bold, italic: v.italic, bytes, origin: 'system' })
  }
  return out
}

export async function loadWorkbookFonts(bytes) {
  const out = []
  const seen = new Set()
  const add = (source) => {
    const key = `${source.family.trim().toLowerCase()}|${source.bold}|${source.italic}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(source)
  }
  const names = workbookFontNames(bytes)
  const missing = []
  for (const family of names) {
    const loaded = await loadFamilyFaces(family)
    if (loaded.length > 0) loaded.forEach(add)
    else if (!PACKAGED_FAMILIES.has(family.trim().toLowerCase())) missing.push(family)
  }
  const installed = await systemFontFamilies()
  const fallback = pickFallbackFamily(installed, PERSIAN_FALLBACK_CANDIDATES)
  if (fallback) {
    const faces = await loadFamilyFaces(fallback)
    faces.forEach(add)
    for (const m of missing) {
      for (const source of faces) add({ ...source, family: m, origin: 'host-substitute' })
    }
  }
  const substitutes = await loadSubstituteFonts().then((r) => r.sources).catch(() => [])
  substitutes.forEach(add)
  return out
}
