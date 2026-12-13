import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../lib/db'
import { notifyChange, useApp, useTable } from '../lib/store'
import { round2, today } from '../lib/format'
import { addPayment } from '../lib/documents'
import type { Doc, DocKind, DocStatus } from '../lib/types'
import { Field, Modal, errorMessage, useToast } from '../components/ui'
import { ClientModal, EMPTY_CLIENT } from './Clients'

/** Archive un devis ou une facture fait sur Indy (PDF + informations clés). */
export function IndyImportModal({ onClose, projectId }: { onClose: () => void; projectId?: string }) {
  const { activities, settings } = useApp()
  const toast = useToast()
  const navigate = useNavigate()
  const { rows: clients } = useTable('clients', { order: 'name' })
  const { rows: projects } = useTable('projects')
  const project = projects.find((p) => p.id === projectId)

  const [file, setFile] = useState<File | null>(null)
  const [kind, setKind] = useState<DocKind>('facture')
  const [number, setNumber] = useState('')
  const [clientId, setClientId] = useState(project?.client_id ?? '')
  const [projId, setProjId] = useState(projectId ?? '')
  const [activityId, setActivityId] = useState(project?.activity_id ?? activities[0]?.id ?? '')
  const [issueDate, setIssueDate] = useState(today())
  const [dueDate, setDueDate] = useState('')
  const [ht, setHt] = useState('')
  const [ttc, setTtc] = useState('')
  const [title, setTitle] = useState('')
  const [paid, setPaid] = useState(false)
  const [paidOn, setPaidOn] = useState(today())
  const [quoteStatus, setQuoteStatus] = useState<DocStatus>('envoye')
  const [busy, setBusy] = useState(false)
  const [newClient, setNewClient] = useState(false)

  const tvaOn = !!settings?.tva_enabled

  const save = async () => {
    const numberClean = number.trim()
    const amountHt = Number(ht.replace(',', '.'))
    const amountTtc = tvaOn ? Number(ttc.replace(',', '.')) : amountHt
    if (!numberClean) return toast('Indiquez le numéro du document Indy')
    if (!clientId) return toast('Choisissez un client')
    if (!amountHt || Number.isNaN(amountHt)) return toast('Indiquez le montant')
    if (tvaOn && (!amountTtc || Number.isNaN(amountTtc))) return toast('Indiquez le montant TTC')
    setBusy(true)
    try {
      const existing = await db.list('documents')
      const dup = existing.find((d) => d.number?.toLowerCase() === numberClean.toLowerCase())
      if (dup) throw new Error(`Le numéro ${numberClean} existe déjà dans l'app.`)

      let filePath: string | null = null
      if (file) {
        const safe = file.name.normalize('NFD').replace(/[^\w.-]+/g, '_')
        filePath = await db.uploadFile(`indy/${Date.now()}-${safe}`, file)
      }
      const client = clients.find((c) => c.id === clientId)
      const doc = await db.insert('documents', {
        kind,
        source: 'indy',
        number: numberClean,
        status: kind === 'devis' ? quoteStatus : 'envoye',
        project_id: projId || null,
        client_id: clientId,
        activity_id: activityId || null,
        parent_id: null,
        issue_date: issueDate,
        due_date: dueDate || null,
        title,
        lines: [{ description: title || 'Document importé depuis Indy', qty: 1, unit: 'forfait', unit_price: round2(amountHt) }],
        deposit_percent: null,
        deposits_deducted: [],
        tva_rate: amountTtc > amountHt ? round2(((amountTtc - amountHt) / amountHt) * 100) : 0,
        total_ht: round2(amountHt),
        total_tva: round2(amountTtc - amountHt),
        total_ttc: round2(amountTtc),
        notes: '',
        client_snapshot: client ?? null,
        issuer_snapshot: null,
        file_path: filePath,
      } satisfies Omit<Doc, 'id'>)
      notifyChange('documents')
      if (kind !== 'devis' && paid) await addPayment(doc, amountTtc, paidOn, 'virement')
      toast('Document importé')
      onClose()
      navigate(`/documents/${doc.id}`)
    } catch (e) {
      toast('Erreur : ' + errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Modal
        title="Importer un document Indy"
        onClose={onClose}
        footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Import…' : 'Importer'}</button></>}
      >
        <div className="stack">
          <Field label="PDF Indy" hint="Facultatif, mais conseillé pour tout retrouver au même endroit.">
            <input className="input" type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} style={{ paddingTop: 8 }} />
          </Field>
          <div className="grid grid-2">
            <Field label="Type">
              <select className="input" value={kind} onChange={(e) => setKind(e.target.value as DocKind)}>
                <option value="facture">Facture</option>
                <option value="acompte">Facture d'acompte</option>
                <option value="devis">Devis</option>
              </select>
            </Field>
            <Field label="Numéro Indy"><input className="input" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Ex. F-2026-014" /></Field>
            <Field label="Client">
              <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                <select className="input" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                  <option value="">— Choisir —</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" className="btn" onClick={() => setNewClient(true)} aria-label="Nouveau client">+</button>
              </div>
            </Field>
            <Field label="Projet">
              <select className="input" value={projId} onChange={(e) => {
                setProjId(e.target.value)
                const p = projects.find((x) => x.id === e.target.value)
                if (p?.client_id && !clientId) setClientId(p.client_id)
                if (p?.activity_id) setActivityId(p.activity_id)
              }}>
                <option value="">— Aucun —</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </Field>
            <Field label="Activité">
              <select className="input" value={activityId} onChange={(e) => setActivityId(e.target.value)}>
                {activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            <Field label="Objet"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field label="Date du document"><input className="input" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></Field>
            <Field label={kind === 'devis' ? 'Valable jusqu’au' : 'Échéance'}><input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
            <Field label={tvaOn ? 'Montant HT (€)' : 'Montant (€)'}><input className="input" inputMode="decimal" value={ht} onChange={(e) => setHt(e.target.value)} /></Field>
            {tvaOn && <Field label="Montant TTC (€)"><input className="input" inputMode="decimal" value={ttc} onChange={(e) => setTtc(e.target.value)} /></Field>}
          </div>
          {kind === 'devis' ? (
            <Field label="Statut du devis">
              <select className="input" value={quoteStatus} onChange={(e) => setQuoteStatus(e.target.value as DocStatus)}>
                <option value="envoye">Envoyé</option>
                <option value="accepte">Accepté</option>
                <option value="refuse">Refusé</option>
              </select>
            </Field>
          ) : (
            <div className="row">
              <label className="check"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> Déjà payée</label>
              {paid && <input className="input" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} style={{ width: 170 }} aria-label="Date du paiement" />}
            </div>
          )}
          {kind !== 'devis' && <p className="small muted">Le paiement compte dans le CA à déclarer du mois où il est encaissé.</p>}
        </div>
      </Modal>
      {newClient && <ClientModal client={{ ...EMPTY_CLIENT }} onClose={() => setNewClient(false)} onSaved={(c) => setClientId(c.id)} />}
    </>
  )
}
