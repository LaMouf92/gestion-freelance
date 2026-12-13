import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { db } from '../lib/db'
import { notifyChange, useApp, useTable } from '../lib/store'
import { DOC_STATUS } from '../lib/labels'
import { dateFr, money, today } from '../lib/format'
import { newDocument, paidAmount } from '../lib/documents'
import type { Doc, DocKind, Settings } from '../lib/types'
import { Badge, Empty, PageHead, errorMessage, useToast } from '../components/ui'
import { Icon } from '../components/Icon'
import { IndyImportModal } from './IndyImport'

type Tab = 'devis' | 'factures'

/** Crée un brouillon et renvoie son id */
export async function createDraft(kind: DocKind, settings: Settings, opts: Partial<Doc> = {}) {
  const d = await db.insert('documents', newDocument(kind, settings, opts))
  notifyChange('documents')
  return d.id
}

export function docStatus(d: Doc, paid: number) {
  if (d.kind !== 'devis' && d.number && d.status === 'envoye') {
    if (d.due_date && d.due_date < today()) return { label: 'En retard', tone: 'danger' }
    if (paid > 0) return { label: 'Payé en partie', tone: 'warn' }
    return { label: 'À encaisser', tone: 'brand' }
  }
  return DOC_STATUS[d.status]
}

export function Documents() {
  const { settings } = useApp()
  const toast = useToast()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('onglet') === 'devis' ? 'devis' : 'factures'
  const { rows: docs, loading } = useTable('documents')
  const { rows: clients } = useTable('clients')
  const { rows: projects } = useTable('projects')
  const { rows: payments } = useTable('payments')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [q, setQ] = useState('')
  const [importing, setImporting] = useState(false)

  const years = useMemo(() => {
    const ys = new Set(docs.map((d) => d.issue_date.slice(0, 4)))
    ys.add(String(new Date().getFullYear()))
    return [...ys].sort().reverse()
  }, [docs])

  const clientName = (d: Doc) => d.client_snapshot?.name ?? clients.find((c) => c.id === d.client_id)?.name ?? '—'
  const projectName = (d: Doc) => projects.find((p) => p.id === d.project_id)?.title

  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return docs
      .filter((d) => (tab === 'devis' ? d.kind === 'devis' : d.kind !== 'devis'))
      .filter((d) => !year || d.issue_date.startsWith(year))
      .filter((d) => !s || [d.number, clientName(d), d.title, projectName(d)].some((v) => v?.toLowerCase().includes(s)))
      .sort((a, b) => (b.issue_date + (b.number ?? '~')).localeCompare(a.issue_date + (a.number ?? '~')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, tab, year, q, clients, projects])

  const invoiceStats = useMemo(() => {
    const issued = list.filter((d) => d.kind !== 'devis' && d.number && d.status !== 'annule')
    const billed = issued.reduce((s, d) => s + d.total_ttc, 0)
    const due = issued.reduce((s, d) => s + Math.max(0, d.total_ttc - paidAmount(d.id, payments)), 0)
    return { billed, due }
  }, [list, payments])

  const create = async (kind: DocKind) => {
    if (!settings) return
    try {
      navigate(`/documents/${await createDraft(kind, settings)}`)
    } catch (e) {
      toast('Erreur : ' + errorMessage(e))
    }
  }

  return (
    <>
      <PageHead title="Devis & factures" sub="Créés dans l'app ou importés depuis Indy.">
        <button className="btn" onClick={() => setImporting(true)}><Icon name="upload" /> Importer d'Indy</button>
        <button className="btn" onClick={() => create('devis')}><Icon name="plus" /> Devis</button>
        <button className="btn primary" onClick={() => create('facture')}><Icon name="plus" /> Facture</button>
      </PageHead>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'factures'} className={tab === 'factures' ? 'active' : ''} onClick={() => setParams({})}>Factures</button>
        <button role="tab" aria-selected={tab === 'devis'} className={tab === 'devis' ? 'active' : ''} onClick={() => setParams({ onglet: 'devis' })}>Devis</button>
      </div>

      <div className="toolbar">
        <input className="input" placeholder="Rechercher un numéro, un client…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Année">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
          <option value="">Toutes les années</option>
        </select>
      </div>

      {tab === 'factures' && (
        <div className="grid grid-2" style={{ marginBottom: 16 }}>
          <div className="card stat"><div className="label">Facturé {year || ''}</div><div className="value">{money(invoiceStats.billed)}</div></div>
          <div className="card stat"><div className="label">Reste à encaisser</div><div className="value">{money(invoiceStats.due)}</div></div>
        </div>
      )}

      <div className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {!loading && list.length === 0 && (
          <Empty icon="file" title={tab === 'devis' ? 'Aucun devis' : 'Aucune facture'}>
            Créez-en un ou importez vos documents Indy.
          </Empty>
        )}
        {list.map((d) => {
          const st = docStatus(d, paidAmount(d.id, payments))
          return (
            <div key={d.id} className="list-item" onClick={() => navigate(`/documents/${d.id}`)}>
              <div className="grow">
                <div className="title">
                  {d.number ?? 'Brouillon'}
                  {d.kind === 'acompte' && <span className="muted small"> · acompte</span>}
                  {d.source === 'indy' && <Badge>Indy</Badge>}
                </div>
                <div className="meta">{clientName(d)}{d.title ? ` · ${d.title}` : projectName(d) ? ` · ${projectName(d)}` : ''}</div>
              </div>
              <div className="small muted" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{dateFr(d.issue_date, { day: 'numeric', month: 'short' })}</div>
              <div className="num" style={{ minWidth: 96, fontWeight: 600 }}>{money(d.total_ttc)}</div>
              <Badge tone={st.tone}>{st.label}</Badge>
            </div>
          )
        })}
      </div>
      {importing && <IndyImportModal onClose={() => setImporting(false)} />}
    </>
  )
}

