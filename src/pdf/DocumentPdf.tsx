/**
 * Modèle PDF des devis et factures (chargé à la demande : la bibliothèque est lourde).
 * L'apparence suit Paramètres > Modèle de document (couleur, police, en-tête, logo).
 */
import { Document, Font, Image, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { computeTotals, lineTotal } from '../lib/documents'
import type { Client, Doc, DocStyle, Settings } from '../lib/types'

Font.registerHyphenationCallback((word) => [word])

let customFontKey = ''
function fontFamily(style: DocStyle, fonts: { regular?: string; bold?: string }) {
  if (style.font !== 'custom' || !fonts.regular) return style.font === 'custom' ? 'Helvetica' : style.font
  const key = `${fonts.regular}|${fonts.bold ?? ''}`
  if (key !== customFontKey) {
    Font.register({
      family: 'Perso',
      fonts: [{ src: fonts.regular }, { src: fonts.bold ?? fonts.regular, fontWeight: 'bold' }],
    })
    customFontKey = key
  }
  return 'Perso'
}

// Les polices PDF standard n'ont pas les espaces fines utilisées par le format français
const clean = (s: string) => s.replace(/[  ]/g, ' ')
const eur = (n: number) => clean(new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n || 0))
const num = (n: number) => clean(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n || 0))
const dfr = (iso: string | null) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR') : '—')

export interface PdfInput {
  doc: Doc
  settings: Settings
  client?: Partial<Client> | null
  parentNumber?: string | null
  logoUrl?: string | null
  fonts?: { regular?: string; bold?: string }
}

const TITLES = { devis: 'Devis', facture: 'Facture', acompte: "Facture d'acompte" } as const

export function DocumentPdf({ doc, settings: liveSettings, client: liveClient, parentNumber, logoUrl, fonts = {} }: PdfInput) {
  // Un document émis utilise les informations figées au moment de l'émission
  const s = { ...liveSettings, ...(doc.issuer_snapshot ?? {}) } as Settings
  const st = liveSettings.doc_style
  const c = (doc.client_snapshot ?? liveClient ?? {}) as Partial<Client>
  const isQuote = doc.kind === 'devis'
  const isPro = c.type !== 'particulier'
  const tva = doc.tva_rate > 0
  const t = computeTotals(doc.lines, doc.tva_rate, doc.deposits_deducted)
  const family = fontFamily(st, fonts)
  const accent = st.accent || '#0203e9'
  const intro = isQuote ? st.quote_intro : st.invoice_intro

  const S = StyleSheet.create({
    page: { fontFamily: family, fontSize: 9.5, color: '#1a1a2e', paddingTop: 40, paddingBottom: 64, paddingHorizontal: 44, lineHeight: 1.4 },
    band: { position: 'absolute', top: 0, left: 0, right: 0, height: 8, backgroundColor: accent },
    head: { flexDirection: st.logo_position === 'droite' ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28 },
    logo: { height: st.logo_height, maxWidth: 200, objectFit: 'contain' },
    brandName: { fontSize: 16, fontWeight: 'bold', color: accent },
    titleBox: { alignItems: st.logo_position === 'droite' ? 'flex-start' : 'flex-end' },
    title: { fontSize: 22, lineHeight: 1.15, marginBottom: 4, fontWeight: 'bold', color: st.header === 'bande' ? accent : '#1a1a2e', textTransform: 'uppercase', letterSpacing: 1 },
    underline: { width: 40, height: 3, backgroundColor: accent, marginTop: 4, marginBottom: 6 },
    meta: { fontSize: 9, color: '#55556a' },
    metaStrong: { fontSize: 10, fontWeight: 'bold', color: '#1a1a2e' },
    parties: { flexDirection: 'row', gap: 16, marginBottom: 22 },
    party: { flex: 1 },
    clientBox: { flex: 1, padding: 12, borderRadius: 4, backgroundColor: '#f3f3fa' },
    label: { fontSize: 7.5, textTransform: 'uppercase', letterSpacing: 0.4, color: '#8a8aa0', marginBottom: 4, fontWeight: 'bold' },
    strong: { fontWeight: 'bold', fontSize: 10.5 },
    objet: { marginBottom: 10, fontSize: 10.5 },
    th: { flexDirection: 'row', backgroundColor: accent, color: '#ffffff', fontWeight: 'bold', fontSize: 8.5, paddingVertical: 6, paddingHorizontal: 8, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
    tr: { flexDirection: 'row', paddingVertical: 7, paddingHorizontal: 8, borderBottomWidth: 0.5, borderBottomColor: '#e3e3ec' },
    cDesc: { flex: 1, paddingRight: 8 },
    cQty: { width: 40, textAlign: 'right' },
    cUnit: { width: 56, textAlign: 'right' },
    cPu: { width: 70, textAlign: 'right' },
    cTot: { width: 76, textAlign: 'right' },
    totals: { marginTop: 12, marginLeft: 'auto', width: 230 },
    totRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
    grand: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: accent, color: '#ffffff', fontWeight: 'bold', fontSize: 11, borderRadius: 3 },
    mention: { fontSize: 8.5, color: '#55556a', marginTop: 6, textAlign: 'right' },
    section: { marginTop: 18 },
    small: { fontSize: 8.5, color: '#55556a' },
    sign: { marginTop: 22, marginLeft: 'auto', width: 230, height: 90, borderWidth: 0.8, borderColor: '#c9c9d6', borderRadius: 4, padding: 10 },
    draft: { position: 'absolute', top: 330, left: 90, fontSize: 80, color: '#000', opacity: 0.05, transform: 'rotate(-30deg)', fontWeight: 'bold' },
    footer: { position: 'absolute', bottom: 24, left: 44, right: 44, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: '#8a8aa0', borderTopWidth: 0.5, borderTopColor: '#e3e3ec', paddingTop: 6 },
  })

  const issuerName = `${s.full_name || 'Votre nom'} EI`

  return (
    <Document title={`${TITLES[doc.kind]} ${doc.number ?? 'brouillon'}`} author={s.full_name} language="fr">
      <Page size="A4" style={S.page}>
        {st.header === 'bande' && <View style={S.band} fixed />}
        {!doc.number && <Text style={S.draft} fixed>BROUILLON</Text>}

        <View style={S.head}>
          <View>
            {logoUrl ? <Image src={logoUrl} style={S.logo} /> : <Text style={S.brandName}>{s.trade_name || s.full_name || ' '}</Text>}
          </View>
          <View style={S.titleBox}>
            <Text style={S.title}>{TITLES[doc.kind]}</Text>
            {st.header === 'sobre' && <View style={S.underline} />}
            <Text style={S.metaStrong}>N° {doc.number ?? '— (brouillon)'}</Text>
            <Text style={S.meta}>Date : {dfr(doc.issue_date)}</Text>
            {doc.due_date && <Text style={S.meta}>{isQuote ? 'Valable jusqu’au' : 'Échéance'} : {dfr(doc.due_date)}</Text>}
            {parentNumber && <Text style={S.meta}>Réf. devis : {parentNumber}</Text>}
          </View>
        </View>

        <View style={S.parties}>
          <View style={S.party}>
            <Text style={S.label}>Émetteur</Text>
            <Text style={S.strong}>{issuerName}</Text>
            {s.trade_name ? <Text>{s.trade_name}</Text> : null}
            {s.address ? <Text>{s.address}</Text> : null}
            {s.siret ? <Text>SIRET : {s.siret}</Text> : null}
            {tva && s.tva_number ? <Text>TVA : {s.tva_number}</Text> : null}
            {s.email ? <Text>{s.email}</Text> : null}
            {s.phone ? <Text>{s.phone}</Text> : null}
          </View>
          <View style={S.clientBox}>
            <Text style={S.label}>{isQuote ? 'Destinataire' : 'Facturé à'}</Text>
            <Text style={S.strong}>{c.name || 'Client'}</Text>
            {c.contact_name ? <Text>À l'attention de {c.contact_name}</Text> : null}
            {c.address ? <Text>{c.address}</Text> : null}
            {isPro && c.siret ? <Text>SIRET : {c.siret}</Text> : null}
            {isPro && c.tva_number ? <Text>TVA : {c.tva_number}</Text> : null}
          </View>
        </View>

        {doc.title ? <Text style={S.objet}><Text style={{ fontWeight: 'bold' }}>Objet : </Text>{doc.title}</Text> : null}
        {intro ? <Text style={{ marginBottom: 12 }}>{intro}</Text> : null}

        <View style={S.th} fixed>
          <Text style={S.cDesc}>Désignation</Text>
          <Text style={S.cQty}>Qté</Text>
          <Text style={S.cUnit}>Unité</Text>
          <Text style={S.cPu}>PU {tva ? 'HT' : ''}</Text>
          <Text style={S.cTot}>Total {tva ? 'HT' : ''}</Text>
        </View>
        {doc.lines.filter((l) => l.description.trim() || l.unit_price).map((l, i) => (
          <View key={i} style={[S.tr, i % 2 ? { backgroundColor: '#fafafd' } : {}]} wrap={false}>
            <Text style={S.cDesc}>{l.description}</Text>
            <Text style={S.cQty}>{num(l.qty)}</Text>
            <Text style={S.cUnit}>{l.unit}</Text>
            <Text style={S.cPu}>{eur(l.unit_price)}</Text>
            <Text style={S.cTot}>{eur(lineTotal(l))}</Text>
          </View>
        ))}

        <View style={S.totals} wrap={false}>
          {tva ? (
            <>
              <View style={S.totRow}><Text>Total HT</Text><Text>{eur(t.gross_ht)}</Text></View>
              <View style={S.totRow}><Text>TVA {num(doc.tva_rate)} %</Text><Text>{eur(t.gross_tva)}</Text></View>
              <View style={S.totRow}><Text style={{ fontWeight: 'bold' }}>Total TTC</Text><Text style={{ fontWeight: 'bold' }}>{eur(t.gross_ttc)}</Text></View>
            </>
          ) : doc.deposits_deducted.length > 0 ? (
            <View style={S.totRow}><Text style={{ fontWeight: 'bold' }}>Total</Text><Text style={{ fontWeight: 'bold' }}>{eur(t.gross_ht)}</Text></View>
          ) : null}
          {doc.deposits_deducted.map((d) => (
            <View key={d.document_id} style={S.totRow}>
              <Text>Acompte versé ({d.number})</Text>
              <Text>- {eur(tva ? d.amount_ttc : d.amount_ht)}</Text>
            </View>
          ))}
          <View style={S.grand}>
            <Text>{isQuote ? (tva ? 'Total TTC' : 'Total') : 'Net à payer'}</Text>
            <Text>{eur(t.total_ttc)}</Text>
          </View>
          {!tva && <Text style={S.mention}>TVA non applicable, art. 293 B du CGI</Text>}
        </View>

        {doc.notes ? (
          <View style={S.section} wrap={false}>
            <Text style={S.label}>Notes</Text>
            <Text>{doc.notes}</Text>
          </View>
        ) : null}

        <View style={S.section} wrap={false}>
          <Text style={S.label}>Conditions</Text>
          {isQuote ? (
            <>
              <Text style={S.small}>Devis valable jusqu'au {dfr(doc.due_date)}.</Text>
              {s.payment_terms ? <Text style={S.small}>{s.payment_terms}</Text> : null}
            </>
          ) : (
            <>
              <Text style={S.small}>Date d'échéance : {dfr(doc.due_date)}. {s.payment_terms}</Text>
              {isPro ? (
                <>
                  <Text style={S.small}>{s.late_penalty_text}</Text>
                  <Text style={S.small}>Pas d'escompte pour paiement anticipé.</Text>
                </>
              ) : (
                <Text style={S.small}>En cas de retard de paiement, des pénalités au taux d'intérêt légal pourront être appliquées.</Text>
              )}
            </>
          )}
          {!isQuote && st.show_bank && s.iban ? (
            <Text style={[S.small, { marginTop: 6 }]}>
              Règlement par virement — IBAN : {s.iban}{s.bic ? `  ·  BIC : ${s.bic}` : ''}
            </Text>
          ) : null}
        </View>

        {isQuote && st.signature_block && (
          <View style={S.sign} wrap={false}>
            <Text style={S.small}>Bon pour accord</Text>
            <Text style={[S.small, { fontSize: 7.5 }]}>Date, signature et mention manuscrite « Bon pour accord »</Text>
          </View>
        )}

        <View style={S.footer} fixed>
          <Text>{[issuerName, s.siret && `SIRET ${s.siret}`, s.footer_note].filter(Boolean).join('  ·  ')}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}

export async function renderPdfBlob(input: PdfInput): Promise<Blob> {
  return pdf(<DocumentPdf {...input} />).toBlob()
}
