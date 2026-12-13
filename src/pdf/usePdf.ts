import { useEffect, useRef, useState } from 'react'
import { db } from '../lib/db'
import { useApp } from '../lib/store'
import type { PdfInput } from './DocumentPdf'

/** Logo et polices personnalisées, prêts pour le PDF */
export function usePdfAssets() {
  const { settings } = useApp()
  const [assets, setAssets] = useState<{ logoUrl: string | null; fonts: { regular?: string; bold?: string } }>({ logoUrl: null, fonts: {} })
  const logo = settings?.logo_path
  const reg = settings?.doc_style.font_regular_path
  const bold = settings?.doc_style.font_bold_path
  useEffect(() => {
    let alive = true
    const url = (p: string | null | undefined) => (p ? db.fileUrl(p).catch(() => undefined) : Promise.resolve(undefined))
    Promise.all([logo && !/\.svg$/i.test(logo) ? url(logo) : Promise.resolve(undefined), url(reg), url(bold)]).then(([l, r, b]) => {
      if (alive) setAssets({ logoUrl: l ?? null, fonts: { regular: r, bold: b } })
    })
    return () => {
      alive = false
    }
  }, [logo, reg, bold])
  return assets
}

export async function makePdf(input: PdfInput) {
  const { renderPdfBlob } = await import('./DocumentPdf')
  return renderPdfBlob(input)
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** Aperçu PDF régénéré (avec un léger délai) quand les données changent */
export function usePdfPreview(input: PdfInput | null, deps: unknown[]) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (!input) return
    let alive = true
    setBusy(true)
    const t = setTimeout(async () => {
      try {
        const blob = await makePdf(input)
        if (!alive) return
        const u = URL.createObjectURL(blob)
        if (last.current) URL.revokeObjectURL(last.current)
        last.current = u
        setUrl(u)
        setError(null)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setBusy(false)
      }
    }, 500)
    return () => {
      alive = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => () => {
    if (last.current) URL.revokeObjectURL(last.current)
  }, [])
  return { url, error, busy }
}
