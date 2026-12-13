import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { db } from '../lib/db'
import { notifyChange, useApp, useTable } from '../lib/store'
import { DOC_KIND } from '../lib/labels'
import { addDays, dateFr, money, round2, today } from '../lib/format'
import {
  addPayment, computeTotals, createDeposit, createFinalInvoice, docFileName, issueDocument, newDocument, paidAmount, removePayment,
} from '../lib/documents'
import type { Doc, DocStatus } from '../lib/types'
import { Badge, Field, Modal, confirmDelete, errorMessage, useToast } from '../components/ui'
import { Icon } from '../components/Icon'
import { LinesEditor } from '../components/LinesEditor'
import { downloadBlob, makePdf, usePdfAssets, usePdfPreview } from '../pdf/usePdf'
import { ClientModal, EMPTY_CLIENT } from './Clients'
import { docStatus } from './Documents'

export function DocumentEditor() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { settings, activities } = useApp()
  const { rows: docs, loading } = useTable('documents')
  const { rows: clients } = useTable('clients', { order: 'name' })
  const { rows: projects } = useTable('projects')
  const { rows: payments } = useTable('payments', { eq: { document_id: id ?? '' }, order: 'paid_on' })
  const original = docs.find((d) => d.id === id)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [dirty, setDirty] = useState(false)
  const [pane, setPane] = useState<'form' | 'preview'>('form')
  const [newClient, setNewClient] = useState(false)
  const [depositOpen, setDepositOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const assets = usePdfAssets()

  useEffect(() => {
    if (original && !dirty) setDoc(original)
  }, [original, dirty])

  const client = clients.find((c) => c.id === doc?.client_id)
  const parent = docs.find((d) => d.id === doc?.parent_id)
  const children = docs.filter((d) => d.parent_id === doc?.id)
  const editable = !!doc && doc.source === 'app' && !doc.number
  const isIndy = doc?.source === 'indy'

  // Aperçu : PDF généré (documents de l'app) ou PDF stocké (documents Indy)
  const previewInput = doc && settings && !isIndy
    ? { doc, settings, client, parentNumber: parent?.number ?? null, logoUrl: assets.logoUrl, fonts: assets.fonts }
    : null
  const preview = usePdfPreview(previewInput, [JSON.stringify(doc), client, settings, assets])
  const [indyUrl, setIndyUrl] = useState<string | null>(null)
  useEffect(() => {
    if (isIndy && doc?.file_path) db.fileUrl(doc.file_path).then(setIndyUrl, () => setIndyUrl(null))
  }, [isIndy, doc?.file_path])

  const totals = useMemo(() => (doc ? computeTotals(doc.lines, doc.tva_rate, doc.deposits_deducted) : null), [doc])

  if (!loading && !original) return <div className="card"><p>Ce document n'existe plus. <Link to="/documents">Retour</Link></p></div>
  if (!doc || !settings || !totals) return null

  const set = <K extends keyof Doc>(k: K, v: Doc[K]) => {
    setDoc((d) => {
      if (!d) return d
      const next = { ...d, [k]: v }
      if (k === 'lines' || k === 'deposits_deducted' || k === 'tva_rate') {
        const t = computeTotals(next.lines, next.tva_rate, next.deposits_deducted)
        next.total_ht = t.total_ht
        next.total_tva = t.total_tva
        next.total_ttc = t.total_ttc
      }
      return next
    })
    setDirty(true)
  }

  const persist = async (d: Doc = doc) => {
    const { id: did, created_at: _c, ...rest } = d
    void _c
    const saved = await db.update('documents', did, rest)
    setDirty(false)
    notifyChange('documents')
    return saved
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const save = () => run(async () => {
    await persist()
    toast('Enregistré')
  })

  const issue = () => run(async () => {
    const label = DOC_KIND[doc.kind].toLowerCase()
    if (!window.confirm(`Émettre ce ${label} ? Il recevra son numéro définitif et ne pourra plus être modifié.`)) return
    const saved = await persist()
    const issued = await issueDocument(saved, settings, client)
    setDoc(issued)
    if (doc.project_id && doc.kind === 'devis') {
      const p = projects.find((x) => x.id === doc.project_id)
      if (p?.status === 'prospect') {
        await db.update('projects', p.id, { status: 'devis' })
        notifyChange('projects')
      }
    }
    toast(`${DOC_KIND[doc.kind]} ${issued.number} émis`)
  })

  const download = () => run(async () => {
    if (isIndy) {
      if (!indyUrl) throw new Error('Aucun PDF joint à ce document.')
      const blob = await (await fetch(indyUrl)).blob()
      downloadBlob(blob, docFileName(doc, client?.name))
      return
    }
    const blob = await makePdf({ doc, settings, client, parentNumber: parent?.number ?? null, logoUrl: assets.logoUrl, fonts: assets.fonts })
    downloadBlob(blob, docFileName(doc, doc.client_snapshot?.name ?? client?.name))
  })

  const removeDraft = () => run(async () => {
    if (doc.number && doc.source === 'app') return
    if (!confirmDelete(doc.number ? `le document ${doc.number}` : 'ce brouillon')) return
    if (doc.file_path) await db.removeFile(doc.file_path).catch(() => {})
    await db.remove('documents', doc.id)
    notifyChange('documents')
    navigate('/documents')
  })

  const duplicate = () => run(async () => {
    const copy = await db.insert('documents', newDocument(doc.kind === 'acompte' ? 'facture' : doc.kind, settings, {
      client_id: doc.client_id, project_id: doc.project_id, activity_id: doc.activity_id, title: doc.title,
      lines: doc.lines.map((l) => ({ ...l })), notes: doc.notes, tva_rate: doc.tva_rate,
      total_ht: computeTotals(doc.lines, doc.tva_rate).total_ht, total_tva: computeTotals(doc.lines, doc.tva_rate).total_tva, total_ttc: computeTotals(doc.lines, doc.tva_rate).total_ttc,
    }))
    notifyChange('documents')
    setDirty(false)
    navigate(`/documents/${copy.id}`)
  })

  const setQuoteStatus = (status: DocStatus) => run(async () => {
    const saved = await db.update('documents', doc.id, { status })
    setDoc(saved)
    notifyChange('documents')
    if (status === 'accepte' && doc.project_id) {
      const p = projects.find((x) => x.id === doc.project_id)
      if (p && ['prospect', 'devis'].includes(p.status)) {
        await db.update('projects', p.id, { status: 'en_cours' })
        notifyChange('projects')
      }
    }
  })

  const cancelInvoice = () => run(async () => {
    if (!window.confirm('Marquer cette facture comme annulée ? Si elle a déjà été envoyée au client, la loi impose d’émettre un avoir (vous pouvez le faire dans Indy). Le numéro reste utilisé.')) return
    setDoc(await db.update('documents', doc.id, { status: 'annule' }))
    notifyChange('documents')
  })

  const finalInvoice = () => run(async () => {
    const created = await createFinalInvoice(doc, settings, docs)
    navigate(`/documents/${created.id}`)
  })

  const pickProject = (pid: string) => {
    set('project_id', pid || null)
    const p = projects.find((x) => x.id === pid)
    if (p) {
      if (!doc.client_id && p.client_id) set('client_id', p.client_id)
      if (p.activity_id) set('activity_id', p.activity_id)
      if (!doc.title) set('title', p.title)
    }
  }

  const paid = paidAmount(doc.id, payments)
  const st = docStatus(doc, paid)
  const kindLabel = DOC_KIND[doc.kind]

  return (
    <>
      <div className="page-head">
        <div>
          <Link to={doc.kind === 'devis' ? '/documents?onglet=devis' : '/documents'} className="small">← Devis & factures</Link>
          <h1 style={{ marginTop: 4 }}>{kindLabel} {doc.number ?? <span className="muted">(brouillon)</span>}</h1>
          <div className="row small muted" style={{ marginTop: 6 }}>
            <Badge tone={st.tone}>{st.label}</Badge>
            {isIndy && <Badge>Importé d'Indy</Badge>}
            {parent && <span>Issu du devis <Link to={`/documents/${parent.id}`}>{parent.number ?? 'brouillon'}</Link></span>}
          </div>
        </div>
        <div className="row">
          {(editable || isIndy) && <button className="btn danger ghost" onClick={removeDraft} disabled={busy}><Icon name="trash" /> Supprimer</button>}
          {!isIndy && !editable && <button className="btn" onClick={duplicate} disabled={busy}>Dupliquer</button>}
          {(!editable) && <button className="btn" onClick={download} disabled={busy}>Télécharger le PDF</button>}
          {(editable || isIndy) && <button className="btn" onClick={save} disabled={busy || !dirty}>{dirty ? 'Enregistrer' : 'Enregistré'}</button>}
          {editable && <button className="btn primary" onClick={issue} disabled={busy}>Émettre le {doc.kind === 'devis' ? 'devis' : 'document'}</button>}
        </div>
      </div>

      <div className="segmented editor-switch">
        <button className={pane === 'form' ? 'active' : ''} onClick={() => setPane('form')}>{editable ? 'Modifier' : 'Détails'}</button>
        <button className={pane === 'preview' ? 'active' : ''} onClick={() => setPane('preview')}>Aperçu</button>
      </div>

      <div className="editor-grid" data-pane={pane}>
        <div className="form-pane stack" style={{ gap: 16 }}>
          {editable ? (
            <>
              <div className="card">
                <div className="grid grid-2">
                  <Field label="Client">
                    <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                      <select className="input" value={doc.client_id ?? ''} onChange={(e) => set('client_id', e.target.value || null)}>
                        <option value="">— Choisir —</option>
                        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <button type="button" className="btn" onClick={() => setNewClient(true)} aria-label="Nouveau client"><Icon name="plus" /></button>
                    </div>
                  </Field>
                  <Field label="Projet">
                    <select className="input" value={doc.project_id ?? ''} onChange={(e) => pickProject(e.target.value)}>
                      <option value="">— Aucun —</option>
                      {projects.filter((p) => p.status !== 'archive' || p.id === doc.project_id).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                  </Field>
                  <Field label="Objet"><input className="input" value={doc.title} onChange={(e) => set('title', e.target.value)} placeholder="Ex. Identité visuelle" /></Field>
                  <Field label="Activité">
                    <select className="input" value={doc.activity_id ?? ''} onChange={(e) => set('activity_id', e.target.value || null)}>
                      <option value="">—</option>
                      {activities.filter((a) => !a.archived || a.id === doc.activity_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Date d'émission" hint="La numérotation suit l'ordre chronologique.">
                    <input className="input" type="date" value={doc.issue_date} onChange={(e) => {
                      const v = e.target.value || today()
                      set('issue_date', v)
                      set('due_date', addDays(v, doc.kind === 'devis' ? settings.quote_validity_days : settings.payment_terms_days))
                    }} />
                  </Field>
                  <Field label={doc.kind === 'devis' ? 'Valable jusqu’au' : 'Échéance de paiement'}>
                    <input className="input" type="date" value={doc.due_date ?? ''} onChange={(e) => set('due_date', e.target.value || null)} />
                  </Field>
                </div>
                {client?.type === 'particulier' && doc.kind !== 'devis' && (
                  <p className="small muted" style={{ marginTop: 10 }}>Client particulier : l'indemnité forfaitaire de 40 € n'apparaîtra pas sur la facture.</p>
                )}
              </div>

              <div className="card">
                <div className="card-head"><h2>Lignes</h2></div>
                <LinesEditor lines={doc.lines} onChange={(l) => set('lines', l)} tva={doc.tva_rate > 0} />
                <TotalsBox doc={doc} totals={totals} onRemoveDeduction={(docId) => set('deposits_deducted', doc.deposits_deducted.filter((d) => d.document_id !== docId))} />
              </div>

              <div className="card">
                <Field label="Notes (affichées sur le document)">
                  <textarea className="input" rows={3} value={doc.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Ex. Cession des droits d'exploitation pour le web et l'imprimé, durée 5 ans, France." />
                </Field>
              </div>
            </>
          ) : isIndy ? (
            <IndyDetails doc={doc} set={set} projects={projects} />
          ) : (
            <div className="card">
              <dl className="kv">
                <dt>Client</dt><dd>{doc.client_snapshot?.name ?? client?.name ?? '—'}</dd>
                <dt>Projet</dt><dd>{doc.project_id ? <Link to={`/projets/${doc.project_id}`}>{projects.find((p) => p.id === doc.project_id)?.title ?? '—'}</Link> : '—'}</dd>
                <dt>Objet</dt><dd>{doc.title || '—'}</dd>
                <dt>Émis le</dt><dd>{dateFr(doc.issue_date)}</dd>
                <dt>{doc.kind === 'devis' ? 'Valable jusqu’au' : 'Échéance'}</dt><dd>{dateFr(doc.due_date)}</dd>
              </dl>
              <TotalsBox doc={doc} totals={totals} />
            </div>
          )}

          {doc.kind === 'devis' && doc.number && (
            <div className="card">
              <div className="card-head"><h2>Suite du devis</h2></div>
              <div className="row" style={{ marginBottom: 12 }}>
                <span className="small muted">Statut :</span>
                {(['envoye', 'accepte', 'refuse'] as DocStatus[]).map((s) => (
                  <button key={s} className={`btn sm${doc.status === s ? ' primary' : ''}`} onClick={() => setQuoteStatus(s)} disabled={busy}>
                    {s === 'envoye' ? 'Envoyé' : s === 'accepte' ? 'Accepté' : 'Refusé'}
                  </button>
                ))}
              </div>
              {doc.status !== 'refuse' && (
                <div className="row">
                  <button className="btn" onClick={() => setDepositOpen(true)} disabled={busy}>Facture d'acompte</button>
                  <button className="btn primary" onClick={finalInvoice} disabled={busy}>Facture {children.some((c) => c.kind === 'acompte') ? 'de solde' : 'finale'}</button>
                </div>
              )}
              {children.length > 0 && (
                <div className="stack" style={{ gap: 4, marginTop: 14 }}>
                  {children.map((c) => (
                    <Link key={c.id} to={`/documents/${c.id}`} className="row" style={{ justifyContent: 'space-between' }}>
                      <span>{DOC_KIND[c.kind]} {c.number ?? '(brouillon)'}</span>
                      <span className="num">{money(c.total_ttc)}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {doc.kind !== 'devis' && doc.number && (
            <Payments doc={doc} payments={payments} paid={paid} onCancel={doc.status !== 'annule' && !isIndy ? cancelInvoice : undefined} />
          )}
        </div>

        <div className="preview-pane">
          {isIndy ? (
            indyUrl ? <iframe className="preview-frame" src={indyUrl} title="PDF Indy" /> : <div className="card muted">Aucun PDF joint à ce document.</div>
          ) : preview.error ? (
            <div className="error-box">Impossible de générer l'aperçu : {preview.error}</div>
          ) : preview.url ? (
            <>
              <iframe className="preview-frame" src={preview.url} title="Aperçu du PDF" />
              <a className="btn sm" href={preview.url} target="_blank" rel="noreferrer" style={{ marginTop: 8 }}>Ouvrir l'aperçu en plein écran</a>
            </>
          ) : (
            <div className="card muted">Préparation de l'aperçu…</div>
          )}
        </div>
      </div>

      {newClient && <ClientModal client={{ ...EMPTY_CLIENT }} onClose={() => setNewClient(false)} onSaved={(c) => set('client_id', c.id)} />}
      {depositOpen && (
        <DepositModal
          total={doc.total_ht}
          onClose={() => setDepositOpen(false)}
          onCreate={(pct) => run(async () => {
            const d = await createDeposit(doc, pct, settings)
            setDepositOpen(false)
            navigate(`/documents/${d.id}`)
          })}
        />
      )}
    </>
  )
}

function TotalsBox({ doc, totals, onRemoveDeduction }: { doc: Doc; totals: ReturnType<typeof computeTotals>; onRemoveDeduction?: (id: string) => void }) {
  const tva = doc.tva_rate > 0
  return (
    <div className="totals-box" style={{ marginTop: 16 }}>
      {tva ? (
        <>
          <div className="row"><span className="muted">Total HT</span><span className="num">{money(totals.gross_ht)}</span></div>
          <div className="row"><span className="muted">TVA {doc.tva_rate} %</span><span className="num">{money(totals.gross_tva)}</span></div>
          <div className="row"><span>Total TTC</span><span className="num">{money(totals.gross_ttc)}</span></div>
        </>
      ) : doc.deposits_deducted.length > 0 ? (
        <div className="row"><span className="muted">Total</span><span className="num">{money(totals.gross_ht)}</span></div>
      ) : null}
      {doc.deposits_deducted.map((d) => (
        <div key={d.document_id} className="row">
          <span className="muted">Acompte {d.number}{onRemoveDeduction && <button className="btn sm ghost" onClick={() => onRemoveDeduction(d.document_id)} aria-label="Ne pas déduire">✕</button>}</span>
          <span className="num">− {money(tva ? d.amount_ttc : d.amount_ht)}</span>
        </div>
      ))}
      <div className="row grand"><span>{doc.kind === 'devis' ? 'Total' : 'Net à payer'}</span><span className="num">{money(totals.total_ttc)}</span></div>
      {!tva && <p className="small muted" style={{ textAlign: 'right' }}>TVA non applicable, art. 293 B du CGI</p>}
    </div>
  )
}

function DepositModal({ total, onClose, onCreate }: { total: number; onClose: () => void; onCreate: (pct: number) => void }) {
  const [pct, setPct] = useState(30)
  return (
    <Modal title="Facture d'acompte" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={() => onCreate(pct)} disabled={pct <= 0 || pct > 100}>Créer le brouillon</button></>}>
      <div className="stack">
        <div className="row">
          {[30, 40, 50].map((p) => <button key={p} className={`btn sm${pct === p ? ' primary' : ''}`} onClick={() => setPct(p)}>{p} %</button>)}
        </div>
        <Field label="Pourcentage du devis">
          <input className="input" type="number" min={1} max={100} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
        </Field>
        <p>Montant de l'acompte : <strong>{money(round2((total * pct) / 100))}</strong> {total ? '' : '(devis à 0 €)'}</p>
      </div>
    </Modal>
  )
}

function Payments({ doc, payments, paid, onCancel }: { doc: Doc; payments: { id: string; amount: number; paid_on: string; method: string; activity_id: string | null; document_id: string | null; transaction_id: string | null; notes: string }[]; paid: number; onCancel?: () => void }) {
  const toast = useToast()
  const remaining = round2(doc.total_ttc - paid)
  const [amount, setAmount] = useState(String(Math.max(0, remaining)))
  const [date, setDate] = useState(today())
  const [method, setMethod] = useState('virement')
  useEffect(() => setAmount(String(Math.max(0, remaining))), [remaining])

  const add = async () => {
    const n = Number(amount.replace(',', '.'))
    if (!n || Number.isNaN(n)) return toast('Montant invalide')
    try {
      await addPayment(doc, n, date, method)
      toast('Paiement enregistré')
    } catch (e) {
      toast('Erreur : ' + errorMessage(e))
    }
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>Paiements</h2>
        <span className="small muted">{money(paid)} reçu sur {money(doc.total_ttc)}</span>
      </div>
      <div className="meter" style={{ marginTop: 0, marginBottom: 14 }}><div style={{ width: `${Math.min(100, (paid / (doc.total_ttc || 1)) * 100)}%`, background: 'var(--ok)' }} /></div>
      {payments.map((p) => (
        <div key={p.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0', flexWrap: 'nowrap' }}>
          <span>{dateFr(p.paid_on)} · <span className="muted">{p.method}{p.transaction_id ? ' (banque)' : ''}</span></span>
          <span className="row" style={{ flexWrap: 'nowrap' }}>
            <span className="num">{money(p.amount)}</span>
            <button className="btn sm ghost" onClick={() => confirmDelete('ce paiement') && removePayment(p as never, doc)} aria-label="Supprimer le paiement"><Icon name="trash" /></button>
          </span>
        </div>
      ))}
      {doc.status !== 'annule' && remaining > 0.005 && (
        <div className="grid grid-3" style={{ marginTop: 12, alignItems: 'end' }}>
          <Field label="Montant reçu (€)"><input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Mode">
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="virement">Virement</option><option value="chèque">Chèque</option><option value="espèces">Espèces</option><option value="carte">Carte</option><option value="autre">Autre</option>
            </select>
          </Field>
          <button className="btn primary" onClick={add} style={{ gridColumn: '1 / -1', justifySelf: 'start' }}>Enregistrer le paiement</button>
        </div>
      )}
      <p className="small muted" style={{ marginTop: 10 }}>Chaque paiement compte dans le CA à déclarer du mois où il est reçu.</p>
      {onCancel && doc.status !== 'paye' && <button className="btn sm danger ghost" onClick={onCancel} style={{ marginTop: 8 }}>Annuler la facture</button>}
    </div>
  )
}

function IndyDetails({ doc, set, projects }: { doc: Doc; set: <K extends keyof Doc>(k: K, v: Doc[K]) => void; projects: { id: string; title: string }[] }) {
  const toast = useToast()
  const replaceFile = async (f: File) => {
    try {
      const path = await db.uploadFile(`indy/${Date.now()}-${f.name.normalize('NFD').replace(/[^\w.-]+/g, '_')}`, f)
      if (doc.file_path) await db.removeFile(doc.file_path).catch(() => {})
      set('file_path', path)
    } catch (e) {
      toast('Erreur : ' + errorMessage(e))
    }
  }
  const amount = (v: string) => {
    const n = round2(Number(v.replace(',', '.')) || 0)
    set('lines', [{ ...doc.lines[0], unit_price: n, description: doc.lines[0]?.description ?? 'Document Indy', qty: 1, unit: 'forfait' }])
  }
  return (
    <div className="card stack">
      <p className="small muted">Document archivé depuis Indy : vous pouvez corriger ses informations ici.</p>
      <div className="grid grid-2">
        <Field label="Numéro Indy"><input className="input" value={doc.number ?? ''} onChange={(e) => set('number', e.target.value)} /></Field>
        <Field label="Objet"><input className="input" value={doc.title} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label="Date"><input className="input" type="date" value={doc.issue_date} onChange={(e) => set('issue_date', e.target.value)} /></Field>
        <Field label="Échéance"><input className="input" type="date" value={doc.due_date ?? ''} onChange={(e) => set('due_date', e.target.value || null)} /></Field>
        <Field label="Montant HT (€)"><input className="input" inputMode="decimal" defaultValue={doc.total_ht} onBlur={(e) => amount(e.target.value)} /></Field>
        <Field label="Projet">
          <select className="input" value={doc.project_id ?? ''} onChange={(e) => set('project_id', e.target.value || null)}>
            <option value="">— Aucun —</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </Field>
      </div>
      {doc.kind === 'devis' && (
        <Field label="Statut">
          <select className="input" value={doc.status} onChange={(e) => set('status', e.target.value as DocStatus)}>
            <option value="envoye">Envoyé</option><option value="accepte">Accepté</option><option value="refuse">Refusé</option>
          </select>
        </Field>
      )}
      <label className="btn" style={{ alignSelf: 'flex-start' }}>
        <Icon name="upload" /> {doc.file_path ? 'Remplacer le PDF' : 'Joindre le PDF'}
        <input type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && replaceFile(e.target.files[0])} />
      </label>
    </div>
  )
}
