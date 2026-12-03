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

export async function expenseReportDownload(db: SupabaseClient, report: DocumentReport) {
  const { clientName, contractorName } = await documentNames(db, report)
  const filename = expensePdfFilename(clientName, report.title)
  const path = [report.company_id, report.team_member_id, report.id, 'report-v1.pdf'].join('/')
  const bucket = db.storage.from('contractor-trip-reports')
  const sign = () => bucket.createSignedUrl(path, 120, { download: filename })
  const existing = await sign()
  if (existing.data) return existing.data.signedUrl

  const bytes = await buildExpenseReport(db, report, clientName, contractorName)
  const uploaded = await bucket.upload(path, Buffer.from(bytes), { contentType: 'application/pdf', upsert: false, cacheControl: '0' })
  const signed = await sign()
  if (!signed.data) {
    console.error('Trip document storage failed:', uploaded.error?.message || signed.error?.message)
    throw new Error('Could not save the PDF. Try again.')
  }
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
