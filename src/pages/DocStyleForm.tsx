import { useEffect, useMemo, useState } from 'react'
import { db } from '../lib/db'
import { useApp } from '../lib/store'
import { addDays, today } from '../lib/format'
import { computeTotals, newDocument } from '../lib/documents'
import type { Doc, DocStyle } from '../lib/types'
import { Field, errorMessage, useToast } from '../components/ui'
import { Icon } from '../components/Icon'
import { usePdfAssets, usePdfPreview } from '../pdf/usePdf'

const FONTS: { value: DocStyle['font']; label: string }[] = [
  { value: 'Helvetica', label: 'Helvetica (sans empattement)' },
  { value: 'Times-Roman', label: 'Times (avec empattement)' },
  { value: 'Courier', label: 'Courier (machine à écrire)' },
  { value: 'custom', label: 'Ma police (fichiers TTF)' },
]

/** Réglage de l'apparence des devis et factures, avec aperçu en direct */
export function DocStyleForm() {
  const { settings, refreshSettings } = useApp()
  const toast = useToast()
  const [style, setStyle] = useState<DocStyle | null>(settings?.doc_style ?? null)
  const [kind, setKind] = useState<'devis' | 'facture'>('facture')
  const [saving, setSaving] = useState(false)
  useEffect(() => setStyle(settings?.doc_style ?? null), [settings])
  const assets = usePdfAssets()

  const sample: Doc | null = useMemo(() => {
    if (!settings) return null
    const lines = [
      { description: 'Création du logo — 3 pistes graphiques, 2 allers-retours', qty: 1, unit: 'forfait', unit_price: 1200 },
      { description: 'Déclinaisons : cartes de visite et papier à en-tête', qty: 2, unit: 'unité', unit_price: 180 },
      { description: 'Accompagnement et fichiers sources', qty: 3, unit: 'heure', unit_price: 55 },
    ]
    const tva = settings.tva_enabled ? settings.tva_rate : 0
    const t = computeTotals(lines, tva)
    return {
      id: 'exemple',
      ...newDocument(kind, settings, {
        number: `${kind === 'devis' ? settings.quote_prefix : settings.invoice_prefix}-${today().slice(0, 4)}-001`,
        status: 'envoye',
        title: 'Identité visuelle',
        lines,
        due_date: addDays(today(), 30),
        tva_rate: tva,
        total_ht: t.total_ht,
        total_tva: t.total_tva,
        total_ttc: t.total_ttc,
      }),
    }
  }, [settings, kind])

  const input = settings && style && sample
    ? {
        doc: sample,
        settings: { ...settings, doc_style: style },
        client: { name: 'Boulangerie Martin', type: 'pro' as const, address: '12 rue des Lilas\n69003 Lyon', contact_name: 'Julie Martin', siret: '' },
        logoUrl: assets.logoUrl,
        fonts: assets.fonts,
      }
    : null
  const preview = usePdfPreview(input, [JSON.stringify(style), sample, assets, settings])

  if (!style) return null
  const set = <K extends keyof DocStyle>(k: K, v: DocStyle[K]) => setStyle((s) => (s ? { ...s, [k]: v } : s))

  const save = async () => {
    setSaving(true)
    try {
      await db.saveSettings({ doc_style: style })
      await refreshSettings()
      toast('Modèle enregistré')
    } catch (e) {
      toast('Erreur : ' + errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const uploadFont = async (which: 'font_regular_path' | 'font_bold_path', f: File) => {
    if (!/\.(ttf|otf)$/i.test(f.name)) return toast('Choisissez un fichier .ttf ou .otf')
    try {
      const path = await db.uploadFile(`polices/${which}-${Date.now()}.${f.name.split('.').pop()}`, f)
      const next = { ...style, [which]: path, font: 'custom' as const }
      setStyle(next)
      await db.saveSettings({ doc_style: next })
      await refreshSettings()
      toast('Police enregistrée')
    } catch (e) {
      toast('Erreur : ' + errorMessage(e))
    }
  }

  return (
    <div className="editor-grid">
      <div className="stack" style={{ gap: 16 }}>
        <div className="card stack">
          <h2>Couleur et typographie</h2>
          <div className="grid grid-2">
            <Field label="Couleur d'accent">
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input className="input" type="color" value={style.accent} onChange={(e) => set('accent', e.target.value)} style={{ width: 56, padding: 4 }} />
                <input className="input" value={style.accent} onChange={(e) => set('accent', e.target.value)} />
              </div>
            </Field>
            <Field label="Police">
              <select className="input" value={style.font} onChange={(e) => set('font', e.target.value as DocStyle['font'])}>
                {FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </Field>
          </div>
          {style.font === 'custom' && (
            <div className="stack" style={{ gap: 8 }}>
              <p className="small muted">Ajoutez votre police au format TTF ou OTF, en version normale et grasse.</p>
              <div className="row">
                {(['font_regular_path', 'font_bold_path'] as const).map((k) => (
                  <label key={k} className="btn sm">
                    <Icon name={style[k] ? 'check' : 'upload'} /> {k === 'font_regular_path' ? 'Normale' : 'Grasse'}
                    <input type="file" accept=".ttf,.otf" hidden onChange={(e) => e.target.files?.[0] && uploadFont(k, e.target.files[0])} />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="card stack">
          <h2>Mise en page</h2>
          <div className="grid grid-2">
            <Field label="En-tête">
              <select className="input" value={style.header} onChange={(e) => set('header', e.target.value as DocStyle['header'])}>
                <option value="bande">Bande de couleur</option>
                <option value="sobre">Sobre</option>
              </select>
            </Field>
            <Field label="Position du logo">
              <select className="input" value={style.logo_position} onChange={(e) => set('logo_position', e.target.value as DocStyle['logo_position'])}>
                <option value="gauche">À gauche</option>
                <option value="droite">À droite</option>
              </select>
            </Field>
          </div>
          <Field label={`Hauteur du logo : ${style.logo_height} pt`} hint={settings?.logo_path && /\.svg$/i.test(settings.logo_path) ? 'Votre logo est en SVG : utilisez un PNG ou un JPG pour qu’il apparaisse sur les PDF.' : undefined}>
            <input type="range" min={20} max={90} value={style.logo_height} onChange={(e) => set('logo_height', Number(e.target.value))} />
          </Field>
          <label className="check"><input type="checkbox" checked={style.show_bank} onChange={(e) => set('show_bank', e.target.checked)} /> Afficher l'IBAN sur les factures</label>
          <label className="check"><input type="checkbox" checked={style.signature_block} onChange={(e) => set('signature_block', e.target.checked)} /> Cadre « Bon pour accord » sur les devis</label>
        </div>

        <div className="card stack">
          <h2>Textes d'introduction</h2>
          <Field label="Devis" hint="Affiché au-dessus des lignes. Facultatif.">
            <textarea className="input" rows={2} value={style.quote_intro} onChange={(e) => set('quote_intro', e.target.value)} placeholder="Suite à notre échange, voici ma proposition pour…" />
          </Field>
          <Field label="Factures">
            <textarea className="input" rows={2} value={style.invoice_intro} onChange={(e) => set('invoice_intro', e.target.value)} placeholder="Merci pour votre confiance." />
          </Field>
        </div>
        <div><button className="btn primary" onClick={save} disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer le modèle'}</button></div>
      </div>

      <div className="preview-pane" style={{ display: 'block' }}>
        <div className="segmented" style={{ marginBottom: 10 }}>
          <button className={kind === 'facture' ? 'active' : ''} onClick={() => setKind('facture')}>Facture</button>
          <button className={kind === 'devis' ? 'active' : ''} onClick={() => setKind('devis')}>Devis</button>
        </div>
        {preview.error ? <div className="error-box">{preview.error}</div> : preview.url ? <iframe className="preview-frame" src={preview.url} title="Aperçu du modèle" /> : <div className="card muted">Préparation de l'aperçu…</div>}
      </div>
    </div>
  )
}
