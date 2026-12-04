import type { SupabaseClient } from '@supabase/supabase-js'
import { expensePdfFilename, renderExpenseReport } from './expense-report-pdf'

interface DocumentReport {
  id: string
  company_id: string
  team_member_id: string
  client_id: string | null
  title: string
  trip_start: string | null
  trip_end: string | null
  submitted_at: string | null
}

async function documentNames(db: SupabaseClient, report: DocumentReport) {
  const [{ data: client, error: clientError }, { data: member, error: memberError }] = await Promise.all([
    report.client_id ? db.from('clients').select('name').eq('id', report.client_id).eq('company_id', report.company_id).single() : { data: null, error: null },
    db.from('team_members').select('name').eq('id', report.team_member_id).eq('company_id', report.company_id).single(),
  ])
  if (clientError || memberError || !member) throw new Error('Could not verify the trip’s contractor or client.')
  return { clientName: client?.name || 'Mano CG - Internal', contractorName: member.name }
}

export async function validateExpenseReportDocument(db: SupabaseClient, report: DocumentReport) {
  const names = await documentNames(db, report)
  await buildExpenseReport(db, report, names.clientName, names.contractorName)
}

function reportStorage(db: SupabaseClient, report: DocumentReport) {
  const path = [report.company_id, report.team_member_id, report.id, 'report-v2.pdf'].join('/')
  return { bucket: db.storage.from('contractor-trip-reports'), path }
}

async function saveExpenseReport(db: SupabaseClient, report: DocumentReport, names: Awaited<ReturnType<typeof documentNames>>) {
  const { bucket, path } = reportStorage(db, report)
  const bytes = await buildExpenseReport(db, report, names.clientName, names.contractorName)
  const uploaded = await bucket.upload(path, Buffer.from(bytes), { contentType: 'application/pdf', upsert: false, cacheControl: '0' })
  if (uploaded.error) {
    // Another request may have published the same immutable PDF.
    const existing = await bucket.exists(path)
    if (!existing.data) {
      console.error('Trip document storage failed:', uploaded.error.message)
      throw new Error('Could not save the PDF. Try again.')
    }
  }
}

export async function ensureExpenseReportDocument(db: SupabaseClient, report: DocumentReport) {
  const { bucket, path } = reportStorage(db, report)
  const existing = await bucket.exists(path)
  if (!existing.data) await saveExpenseReport(db, report, await documentNames(db, report))
}

export async function downloadExpenseReportDocument(db: SupabaseClient, report: DocumentReport) {
  const names = await documentNames(db, report)
  const { bucket, path } = reportStorage(db, report)
  const download = () => bucket.download(path, {}, { cache: 'no-store' }).asStream()
  let result = await download()
  if (!result.data) {
    await saveExpenseReport(db, report, names)
    result = await download()
  }
  if (!result.data) throw new Error('Could not download the PDF. Try again.')
  return { body: result.data, filename: expensePdfFilename(names.clientName, report.title) }
}

export async function expenseReportDownload(db: SupabaseClient, report: DocumentReport) {
  const { clientName } = await documentNames(db, report)
  const { bucket, path } = reportStorage(db, report)
  await ensureExpenseReportDocument(db, report)
  const signed = await bucket.createSignedUrl(path, 120, { download: expensePdfFilename(clientName, report.title) })
  if (!signed.data) throw new Error('Could not download the PDF. Try again.')
  return signed.data.signedUrl
}

async function buildExpenseReport(db: SupabaseClient, report: DocumentReport, clientName: string, contractorName: string) {
  const { data: lines, error } = await db.from('contractor_expenses')
    .select('date, merchant, description, category, amount, currency, original_amount, fx_rate, receipt_url')
    .eq('report_id', report.id).eq('team_member_id', report.team_member_id).eq('company_id', report.company_id)
    .order('date', { ascending: true }).order('id', { ascending: true })
  if (error || !lines?.length) throw new Error('Could not load the expenses for this trip.')

  const period = Array.from(new Set([report.trip_start, report.trip_end].filter(Boolean))).join(' to ')
    || report.submitted_at?.slice(0, 10) || 'Dates unavailable'
  return renderExpenseReport({
    title: report.title, client: clientName, contractor: contractorName, period, lines,
  }, async receipt => {
    if (!receipt.startsWith('expenses/' + report.team_member_id + '/') || receipt.includes('..')) throw new Error('Receipt is outside this contractor’s folder.')
    const result = await db.storage.from('contractor-uploads').download(receipt)
    if (result.error || !result.data) throw new Error('Receipt unavailable.')
    return new Uint8Array(await result.data.arrayBuffer())
  })
}
