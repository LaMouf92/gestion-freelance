import { lineTotal } from '../lib/documents'
import { money } from '../lib/format'
import type { DocLine } from '../lib/types'
import { Icon } from './Icon'

const UNITS = ['forfait', 'heure', 'jour', 'unité', 'page', 'm²']

/** Édition des lignes d'un devis ou d'une facture */
export function LinesEditor({ lines, onChange, tva }: { lines: DocLine[]; onChange: (l: DocLine[]) => void; tva: boolean }) {
  const set = (i: number, patch: Partial<DocLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= lines.length) return
    const next = [...lines]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const numIn = (v: string) => {
    const n = Number(v.replace(',', '.'))
    return Number.isNaN(n) ? 0 : n
  }

  return (
    <div className="lines">
      <div className="lines-head">
        <span>Désignation</span><span>Qté</span><span>Unité</span><span>PU {tva ? 'HT' : ''}</span><span className="num">Total</span><span />
      </div>
      {lines.map((l, i) => (
        <div key={i} className="line-row">
          <textarea
            className="input line-desc"
            rows={2}
            placeholder="Ex. Création du logo — 3 pistes, 2 allers-retours"
            value={l.description}
            onChange={(e) => set(i, { description: e.target.value })}
            aria-label={`Désignation ligne ${i + 1}`}
          />
          <input className="input" inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: numIn(e.target.value) })} aria-label="Quantité" />
          <select className="input" value={UNITS.includes(l.unit) ? l.unit : '__autre'} onChange={(e) => set(i, { unit: e.target.value === '__autre' ? '' : e.target.value })} aria-label="Unité">
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            <option value="__autre">{UNITS.includes(l.unit) ? 'autre…' : l.unit || 'autre…'}</option>
          </select>
          <input className="input" inputMode="decimal" value={l.unit_price} onChange={(e) => set(i, { unit_price: numIn(e.target.value) })} aria-label="Prix unitaire" />
          <div className="num line-total">{money(lineTotal(l))}</div>
          <div className="line-actions">
            <button type="button" className="btn sm ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Monter">↑</button>
            <button type="button" className="btn sm ghost" onClick={() => move(i, 1)} disabled={i === lines.length - 1} aria-label="Descendre">↓</button>
            <button type="button" className="btn sm ghost" onClick={() => onChange(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label="Supprimer la ligne"><Icon name="trash" /></button>
          </div>
        </div>
      ))}
      <button type="button" className="btn sm" onClick={() => onChange([...lines, { description: '', qty: 1, unit: 'forfait', unit_price: 0 }])} style={{ marginTop: 10 }}>
        <Icon name="plus" /> Ajouter une ligne
      </button>
    </div>
  )
}
