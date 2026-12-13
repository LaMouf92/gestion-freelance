/**
 * Règles métier des devis et factures : totaux, numérotation, émission,
 * acomptes et factures de solde, paiements.
 */
import { db } from './db'
import { notifyChange } from './store'
import { addDays, round2, today } from './format'
import type { Client, Deduction, Doc, DocKind, DocLine, Payment, Project, Settings } from './types'

export const lineTotal = (l: DocLine) => round2((Number(l.qty) || 0) * (Number(l.unit_price) || 0))

/** Totaux d'un document. Les acomptes déduits sont retirés du montant de la facture de solde. */
export function computeTotals(lines: DocLine[], tvaRate: number, deductions: Deduction[] = []) {
  const gross_ht = round2(lines.reduce((s, l) => s + lineTotal(l), 0))
  const gross_tva = round2((gross_ht * tvaRate) / 100)
  const gross_ttc = round2(gross_ht + gross_tva)
  const ded_ht = round2(deductions.reduce((s, d) => s + d.amount_ht, 0))
  const ded_ttc = round2(deductions.reduce((s, d) => s + d.amount_ttc, 0))
  const total_ht = round2(gross_ht - ded_ht)
  const total_ttc = round2(gross_ttc - ded_ttc)
  return { gross_ht, gross_tva, gross_ttc, ded_ht, ded_ttc, total_ht, total_tva: round2(total_ttc - total_ht), total_ttc }
}

export const isIssued = (d: Pick<Doc, 'number'>) => !!d.number
export const isInvoice = (d: Pick<Doc, 'kind'>) => d.kind !== 'devis'

export function newDocument(kind: DocKind, settings: Settings, opts: Partial<Doc> = {}): Omit<Doc, 'id'> {
  const issue = today()
  return {
    kind,
    source: 'app',
    number: null,
    status: 'brouillon',
    project_id: null,
    client_id: null,
    activity_id: null,
    parent_id: null,
    issue_date: issue,
    due_date: addDays(issue, kind === 'devis' ? settings.quote_validity_days : settings.payment_terms_days),
    title: '',
    lines: [{ description: '', qty: 1, unit: 'forfait', unit_price: 0 }],
    deposit_percent: null,
    deposits_deducted: [],
    tva_rate: settings.tva_enabled ? settings.tva_rate : 0,
    total_ht: 0,
    total_tva: 0,
    total_ttc: 0,
    notes: '',
    client_snapshot: null,
    issuer_snapshot: null,
    file_path: null,
    ...opts,
  }
}

/** Préfixe-année, ex. GA-2026 */
export const seriesFor = (kind: DocKind, issueDate: string, s: Settings) =>
  `${kind === 'devis' ? s.quote_prefix || 'DA' : s.invoice_prefix || 'GA'}-${issueDate.slice(0, 4)}`

/**
 * Émet un document : contrôle la chronologie, attribue le numéro suivant de la série,
 * fige les informations client et émetteur. Après émission, le contenu n'est plus modifiable.
 */
export async function issueDocument(doc: Doc, settings: Settings, client: Client | undefined): Promise<Doc> {
  if (doc.number) return doc
  if (!client) throw new Error('Choisissez un client avant d’émettre le document.')
  if (!doc.lines.some((l) => l.description.trim())) throw new Error('Ajoutez au moins une ligne.')
  if (doc.total_ttc < 0) throw new Error('Le total ne peut pas être négatif.')
  if (!settings.full_name || !settings.siret || !settings.address)
    throw new Error('Renseignez votre nom, SIRET et adresse dans Paramètres > Identité avant d’émettre.')

  // Numérotation chronologique : pas de document de la même série émis à une date postérieure
  const series = seriesFor(doc.kind, doc.issue_date, settings)
  const sameSeries = (await db.list('documents')).filter(
    (d) => d.source === 'app' && d.number?.startsWith(series + '-') && (d.kind === 'devis') === (doc.kind === 'devis'),
  )
  const later = sameSeries.find((d) => d.issue_date > doc.issue_date)
  if (later) throw new Error(`Le document ${later.number} est daté du ${later.issue_date} : la date d'émission doit être égale ou postérieure.`)

  const n = await db.nextNumber(series)
  const number = `${series}-${String(n).padStart(3, '0')}`
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { user_id, doc_style, ...issuer } = settings
  const updated = await db.update('documents', doc.id, {
    number,
    status: 'envoye',
    client_snapshot: { ...client },
    issuer_snapshot: issuer,
  })
  notifyChange('documents')
  return updated
}

/** Facture d'acompte à partir d'un devis */
export async function createDeposit(quote: Doc, percent: number, settings: Settings): Promise<Doc> {
  const amount = round2((quote.total_ht * percent) / 100)
  const lines: DocLine[] = [
    {
      description: `Acompte de ${percent} % sur le devis ${quote.number ?? ''}${quote.title ? ` — ${quote.title}` : ''}`,
      qty: 1,
      unit: 'forfait',
      unit_price: amount,
    },
  ]
  const totals = computeTotals(lines, quote.tva_rate)
  const created = await db.insert(
    'documents',
    newDocument('acompte', settings, {
      project_id: quote.project_id,
      client_id: quote.client_id,
      activity_id: quote.activity_id,
      parent_id: quote.id,
      title: quote.title,
      lines,
      deposit_percent: percent,
      tva_rate: quote.tva_rate,
      total_ht: totals.total_ht,
      total_tva: totals.total_tva,
      total_ttc: totals.total_ttc,
    }),
  )
  notifyChange('documents')
  return created
}

/** Facture (de solde) reprenant les lignes du devis, acomptes émis déduits */
export async function createFinalInvoice(quote: Doc, settings: Settings, allDocs: Doc[]): Promise<Doc> {
  const deposits = allDocs.filter((d) => d.parent_id === quote.id && d.kind === 'acompte' && d.number && d.status !== 'annule')
  const deductions: Deduction[] = deposits.map((d) => ({ document_id: d.id, number: d.number!, amount_ht: d.total_ht, amount_ttc: d.total_ttc }))
  const totals = computeTotals(quote.lines, quote.tva_rate, deductions)
  const created = await db.insert(
    'documents',
    newDocument('facture', settings, {
      project_id: quote.project_id,
      client_id: quote.client_id,
      activity_id: quote.activity_id,
      parent_id: quote.id,
      title: quote.title,
      lines: quote.lines.map((l) => ({ ...l })),
      deposits_deducted: deductions,
      tva_rate: quote.tva_rate,
      total_ht: totals.total_ht,
      total_tva: totals.total_tva,
      total_ttc: totals.total_ttc,
      notes: quote.notes,
    }),
  )
  notifyChange('documents')
  return created
}

export const paidAmount = (docId: string, payments: Payment[]) =>
  round2(payments.filter((p) => p.document_id === docId).reduce((s, p) => s + p.amount, 0))

/**
 * Met à jour le statut d'une facture après un paiement (payée / envoyée),
 * et passe le projet en « Payé » quand toutes ses factures sont soldées et qu'une facture finale existe.
 */
export async function refreshPaymentStatus(doc: Doc) {
  const payments = await db.list('payments', { eq: { document_id: doc.id } })
  const paid = paidAmount(doc.id, payments)
  const status = paid >= doc.total_ttc - 0.005 ? 'paye' : 'envoye'
  if (doc.status !== status && doc.status !== 'annule') await db.update('documents', doc.id, { status })
  notifyChange('documents')

  if (status === 'paye' && doc.project_id) {
    const docs = await db.list('documents', { eq: { project_id: doc.project_id } })
    const invoices = docs.filter((d) => d.kind !== 'devis' && d.number && d.status !== 'annule')
    const allPaid = invoices.every((d) => (d.id === doc.id ? true : d.status === 'paye'))
    if (allPaid && invoices.some((d) => d.kind === 'facture')) {
      const project: Project | undefined = (await db.list('projects')).find((p) => p.id === doc.project_id)
      if (project && !['paye', 'archive'].includes(project.status)) {
        await db.update('projects', project.id, { status: 'paye' })
        notifyChange('projects')
      }
    }
  }
}

export async function addPayment(doc: Doc, amount: number, paidOn: string, method: string, transactionId: string | null = null) {
  await db.insert('payments', {
    document_id: doc.id,
    activity_id: doc.activity_id,
    transaction_id: transactionId,
    amount: round2(amount),
    paid_on: paidOn,
    method,
    notes: '',
  })
  notifyChange('payments')
  await refreshPaymentStatus(doc)
}

export async function removePayment(payment: Payment, doc: Doc) {
  await db.remove('payments', payment.id)
  notifyChange('payments')
  await refreshPaymentStatus(doc)
}

export const docFileName = (d: Doc, clientName?: string) =>
  `${d.number ?? 'brouillon'}${clientName ? ' ' + clientName : ''}.pdf`.replace(/[\\/:*?"<>|]/g, '-')
