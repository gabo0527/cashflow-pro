// ============================================================
// EXPENSE REPORTS API (trips)
// ============================================================
// Path: src/app/api/expense-reports/route.ts
//
// Manages trip-based expense reports for the contractor portal.
// The expense_reports table has RLS enabled with ZERO policies,
// so the browser can never query it directly — all access goes
// through this route with the service role key, and identity
// always comes from the verified contractor_session cookie.
//
// PRIVACY RULE: the `billable` column is admin-only. It is never
// selected, returned, or accepted by any handler in this file.
//
// Lifecycle: draft → submitted → approved → invoiced → paid
//   - Contractors control: create/edit/delete drafts, submit.
//   - Admin controls (elsewhere): approve/reject, billable, paid.
//
// Endpoints:
//   GET    /api/expense-reports
//            → all of this contractor's reports, each with its
//              expense lines and computed totals
//   POST   { action:'create', title, client_id?, description?, trip_start?, trip_end? }
//   POST   { action:'submit', report_id }
//            → flips report + all draft lines to 'submitted',
//              sends ONE admin notification for the whole report
//   POST   { action:'add_line' | 'update_line', ... }
//            → draft-report expense lines; USD amount is computed
//              SERVER-SIDE from original_amount × fx_rate for
//              foreign currency (server-authoritative math)
//   POST   { action:'delete_line', line_id }
//   POST   { action:'attach_to_invoice', report_id, invoice_id }
//            → links an APPROVED report to one of the contractor's
//              own invoices: inserts the generated reimbursement
//              line and flips the report to 'invoiced'
//   PATCH  { report_id, ...fields }   (draft reports only)
//   DELETE ?report_id=...             (draft reports only; removes lines too)
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { readSessionFromCookie, getSupabaseAdmin } from '@/lib/contractor-auth'
import { sendAdminExpenseSubmittedEmail } from '@/lib/email'
import { explicitContractorProjects } from '@/lib/contractor-project-access'
import { receiptPaths } from '@/lib/expense-report-pdf'
import { ensureExpenseReportDocument, validateExpenseReportDocument } from '@/lib/expense-report-document'
import { tripReimbursementEnabled } from '@/lib/trip-reimbursement'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const REPORT_COLUMNS =
  'id, client_id, internal_trip, title, description, status, trip_start, trip_end, invoice_id, invoiced_at, submitted_at, approved_at, review_note, created_at'
const LINE_COLUMNS =
  'id, report_id, date, description, merchant, category, amount, currency, original_amount, fx_rate, fx_date, line_items, receipt_url, status, scan_source'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const cleanText = (v: any, max: number) => (typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, max) : null)
const cleanDate = (value: unknown) => {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return null
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null
}

async function tripClient(db: ReturnType<typeof getSupabaseAdmin>, contractorId: string, clientId: unknown, internal: unknown) {
  const { data: member } = await db.from('team_members').select('company_id').eq('id', contractorId).eq('status', 'active').single()
  if (!member?.company_id) return null
  if (internal === true && clientId == null) return { companyId: member.company_id, clientId: null, internal: true }
  if (typeof clientId !== 'string' || !/^[0-9a-f-]{36}$/i.test(clientId) || internal === true) return null
  const [projects, assignments, client] = await Promise.all([
    db.from('projects').select('id, client_id, status, is_active, company_id').eq('company_id', member.company_id).eq('client_id', clientId),
    db.from('team_project_assignments').select('project_id, is_active, company_id').eq('team_member_id', contractorId).eq('company_id', member.company_id),
    db.from('clients').select('id').eq('id', clientId).eq('company_id', member.company_id).maybeSingle(),
  ])
  if (!client.data || projects.error || assignments.error ||
    !explicitContractorProjects(projects.data || [], assignments.data || [], member.company_id).length) return null
  return { companyId: member.company_id, clientId, internal: false }
}

// ------------------------------------------------------------
// GET — list reports with lines and totals
// ------------------------------------------------------------
export async function GET() {
  const session = await readSessionFromCookie()
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const supabase = getSupabaseAdmin()
  const { data: reports, error } = await supabase
    .from('expense_reports')
    .select(REPORT_COLUMNS)
    .eq('team_member_id', session.contractorId)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('expense-reports GET error:', error)
    return NextResponse.json({ error: 'Failed to load reports' }, { status: 500 })
  }

  const ids = (reports || []).map((r: any) => r.id)
  let linesByReport: Record<string, any[]> = {}
  if (ids.length > 0) {
    const { data: lines, error: le } = await supabase
      .from('contractor_expenses')
      .select(LINE_COLUMNS)
      .eq('team_member_id', session.contractorId)
      .in('report_id', ids)
      .order('date', { ascending: true })
    if (le) {
      console.error('expense-reports GET lines error:', le)
      return NextResponse.json({ error: 'Failed to load report lines' }, { status: 500 })
    }
    ;(lines || []).forEach((ln: any) => {
      if (!linesByReport[ln.report_id]) linesByReport[ln.report_id] = []
      linesByReport[ln.report_id].push(ln)
    })
  }

  const invoiceIds = (reports || []).flatMap(report => report.invoice_id ? [report.invoice_id] : [])
  const { data: reimbursements, error: reimbursementError } = invoiceIds.length
    ? await supabase.from('contractor_invoices').select('id, status, notes').in('id', invoiceIds)
      .eq('team_member_id', session.contractorId).eq('invoice_purpose', 'expense_reimbursement')
    : { data: [], error: null }
  if (reimbursementError) return NextResponse.json({ error: 'Failed to load reimbursement status' }, { status: 500 })
  const reimbursementsById = new Map((reimbursements || []).map(invoice => [invoice.id, invoice]))
  const withTotals = (reports || []).map((r: any) => {
    const lines = linesByReport[r.id] || []
    const total = lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100
    const reimbursement = reimbursementsById.get(r.invoice_id)
    return { ...r, lines, line_count: lines.length, total,
      reimbursement_status: reimbursement?.status,
      reimbursement_note: reimbursement?.status === 'rejected' ? reimbursement.notes : null,
      reimbursement_ready: r.status === 'approved' && !r.invoice_id && lines.length > 0 &&
        lines.every(line => line.status === 'approved') && (!!r.client_id || r.internal_trip === true),
    }
  })

  return NextResponse.json({ reports: withTotals, reimbursementPilot: tripReimbursementEnabled(session.contractorId) })
}

// ------------------------------------------------------------
// POST — create draft report, or submit a report
// ------------------------------------------------------------
export async function POST(request: NextRequest) {
  const session = await readSessionFromCookie()
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const supabase = getSupabaseAdmin()

  // ---------- CREATE ----------
  if (body?.action === 'create') {
    const title = cleanText(body.title, 140)
    if (!title) return NextResponse.json({ error: 'Title is required' }, { status: 400 })

    const client = await tripClient(supabase, session.contractorId, body.client_id, body.internal_trip)
    if (!client) return NextResponse.json({ error: 'Choose an assigned client or Internal travel.' }, { status: 400 })
    const start = cleanDate(body.trip_start)
    const end = cleanDate(body.trip_end)
    if ((body.trip_start && !start) || (body.trip_end && !end)) return NextResponse.json({ error: 'Choose valid trip dates.' }, { status: 400 })
    if (start && end && start > end) return NextResponse.json({ error: 'Trip end must be on or after trip start.' }, { status: 400 })

    const { data, error } = await supabase
      .from('expense_reports')
      .insert({
        team_member_id: session.contractorId,
        company_id: client.companyId,
        client_id: client.clientId,
        internal_trip: client.internal,
        title,
        description: cleanText(body.description, 1000),
        trip_start: start,
        trip_end: end,
        status: 'draft',
      })
      .select(REPORT_COLUMNS)
      .single()

    if (error) {
      console.error('expense-reports create error:', error)
      return NextResponse.json({ error: 'Failed to create report' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, report: { ...data, lines: [], line_count: 0, total: 0 } })
  }

  // ---------- SUBMIT ----------
  if (body?.action === 'submit') {
    const reportId = body.report_id
    if (typeof reportId !== 'string' || reportId.length === 0) {
      return NextResponse.json({ error: 'Missing report_id' }, { status: 400 })
    }

    const { data: report } = await supabase.from('expense_reports')
      .select('id, title, description, status, company_id, team_member_id, client_id, internal_trip, trip_start, trip_end, submitted_at')
      .eq('id', reportId).eq('team_member_id', session.contractorId).maybeSingle()
    if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 })
    if (report.status === 'submitted') return NextResponse.json({ ok: true, status: 'submitted' })
    if (report.status !== 'draft') return NextResponse.json({ error: 'Only draft reports can be submitted.' }, { status: 409 })
    if (!await tripClient(supabase, session.contractorId, report.client_id, report.internal_trip)) {
      return NextResponse.json({ error: 'Choose an assigned client or Internal travel before submitting.' }, { status: 400 })
    }

    try { await validateExpenseReportDocument(supabase, report) }
    catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'The trip PDF could not be created.' }, { status: 422 })
    }
    const { data: result, error } = await supabase.rpc('submit_trip_report', {
      p_report_id: reportId, p_member_id: session.contractorId,
    })
    if (error) return NextResponse.json({ error: error.code === 'P0001' ? error.message : 'The trip could not be submitted.' }, { status: 409 })
    const { total, count, changed } = result
    if (!changed) return NextResponse.json({ ok: true, status: 'submitted', total })

    const now = new Date().toISOString()
    sendAdminExpenseSubmittedEmail({
      contractorName: session.name,
      contractorEmail: session.email,
      expenseDescription: `Expense report: ${report.title} (${count} item${count === 1 ? '' : 's'})`,
      expenseAmount: total,
      expenseDate: now.split('T')[0],
      category: 'Expense report',
      notes: report.description || undefined,
    }).catch(err => console.warn('Report admin notification failed (non-blocking):', err))

    return NextResponse.json({ ok: true, status: 'submitted', total })
  }


  // ---------- LINE OPS (draft reports only) ----------
  if (body?.action === 'add_line' || body?.action === 'update_line') {
    const isUpdate = body.action === 'update_line'
    const reportId = body.report_id
    if (typeof reportId !== 'string' || reportId.length === 0) {
      return NextResponse.json({ error: 'Missing report_id' }, { status: 400 })
    }
    const { data: report } = await supabase
      .from('expense_reports')
      .select('id, status, client_id, company_id')
      .eq('id', reportId)
      .eq('team_member_id', session.contractorId)
      .single()
    if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 })
    if (report.status !== 'draft') {
      return NextResponse.json({ error: 'Lines can only change while the report is a draft' }, { status: 400 })
    }

    const date = cleanDate(body.date)
    if (!date) return NextResponse.json({ error: 'A valid expense date is required' }, { status: 400 })
    const description = cleanText(body.description, 300)
    if (!description) return NextResponse.json({ error: 'Description is required' }, { status: 400 })
    const category = typeof body.category === 'string' && body.category.length > 0 ? body.category.slice(0, 40) : 'other'
    const currency = typeof body.currency === 'string' && /^[A-Za-z]{3}$/.test(body.currency) ? body.currency.toUpperCase() : 'USD'

    // Server-authoritative amounts
    let amountUsd: number
    let originalAmount: number | null = null
    let fxRate: number | null = null
    let fxDate: string | null = null
    if (currency === 'USD') {
      const a = Number(body.amount)
      if (!Number.isFinite(a) || a <= 0) return NextResponse.json({ error: 'Amount must be greater than 0' }, { status: 400 })
      amountUsd = Math.round(a * 100) / 100
    } else {
      const orig = Number(body.original_amount)
      const rate = Number(body.fx_rate)
      if (!Number.isFinite(orig) || orig <= 0) return NextResponse.json({ error: 'Original amount must be greater than 0' }, { status: 400 })
      if (!Number.isFinite(rate) || rate <= 0) return NextResponse.json({ error: 'Missing FX rate — confirm the date to quote the conversion' }, { status: 400 })
      originalAmount = Math.round(orig * 100) / 100
      fxRate = rate
      fxDate = cleanDate(body.fx_date) || date
      amountUsd = Math.round(originalAmount * fxRate * 100) / 100
    }

    const lineItems = Array.isArray(body.line_items)
      ? body.line_items
          .filter((li: any) => li && typeof li.description === 'string' && Number.isFinite(Number(li.amount)))
          .map((li: any) => ({ description: String(li.description).slice(0, 200), amount: Math.round(Number(li.amount) * 100) / 100 }))
          .slice(0, 50)
      : null

    const receipt = cleanText(body.receipt_url, 2000)
    if (receiptPaths(receipt).some(path => !path.startsWith('expenses/' + session.contractorId + '/') || path.includes('..'))) {
      return NextResponse.json({ error: 'Choose a receipt uploaded to your trip.' }, { status: 400 })
    }
    const fields = {
      date,
      description,
      merchant: cleanText(body.merchant, 200),
      category,
      amount: amountUsd,
      currency,
      original_amount: originalAmount,
      fx_rate: fxRate,
      fx_date: fxDate,
      line_items: lineItems,
      receipt_url: receipt,
      scan_source: body.scan_source === 'scan' ? 'scan' : 'manual',
    }

    if (isUpdate) {
      const lineId = body.line_id
      if (typeof lineId !== 'string' || lineId.length === 0) {
        return NextResponse.json({ error: 'Missing line_id' }, { status: 400 })
      }
      const { data, error } = await supabase
        .from('contractor_expenses')
        .update(fields)
        .eq('id', lineId)
        .eq('team_member_id', session.contractorId)
        .eq('report_id', reportId)
        .eq('status', 'draft')
        .select(LINE_COLUMNS)
        .single()
      if (error || !data) {
        console.error('expense-reports update_line error:', error)
        return NextResponse.json({ error: 'Line not found or not editable' }, { status: 400 })
      }
      return NextResponse.json({ ok: true, line: data })
    }

    const { data, error } = await supabase
      .from('contractor_expenses')
      .insert({
        team_member_id: session.contractorId,
        company_id: report.company_id,
        client_id: report.client_id,
        report_id: reportId,
        status: 'draft',
        is_billable: false,
        ...fields,
      })
      .select(LINE_COLUMNS)
      .single()
    if (error) {
      console.error('expense-reports add_line error:', error)
      return NextResponse.json({ error: 'Failed to add the expense line' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, line: data })
  }

  if (body?.action === 'delete_line') {
    const lineId = body.line_id
    if (typeof lineId !== 'string' || lineId.length === 0) {
      return NextResponse.json({ error: 'Missing line_id' }, { status: 400 })
    }
    const { error } = await supabase
      .from('contractor_expenses')
      .delete()
      .eq('id', lineId)
      .eq('team_member_id', session.contractorId)
      .eq('status', 'draft')
      .not('report_id', 'is', null)
    if (error) {
      console.error('expense-reports delete_line error:', error)
      return NextResponse.json({ error: 'Failed to delete the line' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  }


  // ---------- ATTACH TO INVOICE (approved reports only) ----------
  if (body?.action === 'submit_reimbursement') {
    if (!tripReimbursementEnabled(session.contractorId)) {
      return NextResponse.json({ error: 'Trip reimbursement is unavailable for this account.' }, { status: 403 })
    }
    if (typeof body.report_id !== 'string') return NextResponse.json({ error: 'Missing report ID.' }, { status: 400 })
    const { data: trip } = await supabase.from('expense_reports')
      .select('id, title, status, invoice_id, company_id, team_member_id, client_id, trip_start, trip_end, submitted_at')
      .eq('id', body.report_id).eq('team_member_id', session.contractorId).maybeSingle()
    if (!trip) return NextResponse.json({ error: 'Trip not found.' }, { status: 404 })
    if (!trip.invoice_id && trip.status === 'approved') {
      try { await ensureExpenseReportDocument(supabase, trip) }
      catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : 'The trip PDF could not be created.' }, { status: 422 })
      }
    }
    const { data, error } = await supabase.rpc('submit_trip_reimbursement', {
      p_report_id: trip.id, p_member_id: session.contractorId,
    })
    if (error) return NextResponse.json({ error: error.code === 'P0001' ? error.message : 'The reimbursement could not be submitted.' }, { status: 409 })
    return NextResponse.json({ ok: true, payable: data })
  }

  if (body?.action === 'attach_to_invoice') {
    if (tripReimbursementEnabled(session.contractorId)) {
      return NextResponse.json({ error: 'Submit this reimbursement from the trip in Expenses.' }, { status: 403 })
    }
    const reportId = body.report_id
    const invoiceId = body.invoice_id
    if (typeof reportId !== 'string' || reportId.length === 0 || typeof invoiceId !== 'string' || invoiceId.length === 0) {
      return NextResponse.json({ error: 'Missing report_id or invoice_id' }, { status: 400 })
    }

    // The invoice must belong to this contractor
    const { data: invoice } = await supabase
      .from('contractor_invoices')
      .select('id, team_member_id, client_id, company_id, status, payment_group, billing_snapshot, invoice_purpose')
      .eq('id', invoiceId)
      .eq('team_member_id', session.contractorId)
      .single()
    if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })

    // Load the report + compute its total server-side
    const { data: report } = await supabase
      .from('expense_reports')
      .select('id, title, client_id, company_id, status, invoice_id')
      .eq('id', reportId)
      .eq('team_member_id', session.contractorId)
      .single()
    if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 })
    if (report.status !== 'approved' || report.invoice_id) {
      return NextResponse.json({ error: 'Only approved, un-invoiced reports can be added to an invoice' }, { status: 400 })
    }
    if (invoice.company_id !== report.company_id || invoice.invoice_purpose !== 'service' || !['submitted', 'pending'].includes(invoice.status)) {
      return NextResponse.json({ error: 'Choose an open service invoice from the same company.' }, { status: 400 })
    }
    const sameClient = invoice.payment_group === 'pooled_lump_sum'
      ? invoice.billing_snapshot?.pooled_client_ids?.includes(report.client_id)
      : invoice.client_id === report.client_id
    if (!sameClient) return NextResponse.json({ error: 'The invoice and trip must have the same client.' }, { status: 400 })
    const { data: lines, error: lineError } = await supabase
      .from('contractor_expenses')
      .select('amount, status')
      .eq('report_id', reportId)
      .eq('team_member_id', session.contractorId)
    if (lineError || !lines?.length || lines.some(line => line.status !== 'approved')) {
      return NextResponse.json({ error: 'Trip expenses require reconciliation before reimbursement.' }, { status: 409 })
    }
    const total = Math.round((lines || []).reduce((s: number, ln: any) => s + (ln.amount || 0), 0) * 100) / 100
    if (!(total > 0)) return NextResponse.json({ error: 'Report has no amount to invoice' }, { status: 400 })

    const now = new Date().toISOString()

    // Claim the report first with a conditional update — a second
    // concurrent attach finds zero rows and stops cleanly.
    const { data: claimed, error: ce } = await supabase
      .from('expense_reports')
      .update({ invoice_id: invoiceId, invoiced_at: now, status: 'invoiced', updated_at: now })
      .eq('id', reportId)
      .eq('team_member_id', session.contractorId)
      .eq('status', 'approved')
      .is('invoice_id', null)
      .select('id')
    if (ce || !claimed || claimed.length === 0) {
      return NextResponse.json({ error: 'Report was already attached to an invoice' }, { status: 409 })
    }

    // Insert the generated reimbursement line; on failure, release the claim
    const { error: le } = await supabase.from('contractor_invoice_lines').insert({
      invoice_id: invoiceId,
      client_id: report.client_id,
      project_id: null,
      description: `Expense reimbursement — ${report.title}`,
      hours: 0,
      rate: 0,
      amount: total,
      allocation_pct: null,
    })
    if (le) {
      console.error('attach_to_invoice line insert error:', le)
      await supabase
        .from('expense_reports')
        .update({ invoice_id: null, invoiced_at: null, status: 'approved', updated_at: new Date().toISOString() })
        .eq('id', reportId)
      return NextResponse.json({ error: 'Failed to add the reimbursement line — try again' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, amount: total })
  }

  return NextResponse.json({ error: "Invalid action. Use 'create', 'submit', 'add_line', 'update_line', 'delete_line', or 'attach_to_invoice'." }, { status: 400 })
}

// ------------------------------------------------------------
// PATCH — edit a draft report's header fields
// ------------------------------------------------------------
export async function PATCH(request: NextRequest) {
  const session = await readSessionFromCookie()
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const reportId = body?.report_id
  if (typeof reportId !== 'string' || reportId.length === 0) {
    return NextResponse.json({ error: 'Missing report_id' }, { status: 400 })
  }

  const updates: Record<string, any> = { updated_at: new Date().toISOString() }
  if ('title' in body) {
    const t = cleanText(body.title, 140)
    if (!t) return NextResponse.json({ error: 'Title cannot be empty' }, { status: 400 })
    updates.title = t
  }
  if ('description' in body) updates.description = cleanText(body.description, 1000)
  if ('trip_start' in body) updates.trip_start = cleanDate(body.trip_start)
  if ('trip_end' in body) updates.trip_end = cleanDate(body.trip_end)

  const supabase = getSupabaseAdmin()
  if ('client_id' in body || 'internal_trip' in body) {
    const client = await tripClient(supabase, session.contractorId, body.client_id, body.internal_trip)
    if (!client) return NextResponse.json({ error: 'Choose an assigned client or Internal travel.' }, { status: 400 })
    updates.client_id = client.clientId
    updates.internal_trip = client.internal
  }
  const { data, error } = await supabase
    .from('expense_reports')
    .update(updates)
    .eq('id', reportId)
    .eq('team_member_id', session.contractorId)
    .eq('status', 'draft')
    .select(REPORT_COLUMNS)
    .single()

  if (error || !data) {
    console.error('expense-reports PATCH error:', error)
    return NextResponse.json({ error: 'Report not found or not editable' }, { status: 400 })
  }
  return NextResponse.json({ ok: true, report: data })
}

// ------------------------------------------------------------
// DELETE — remove a draft report and its lines
// ------------------------------------------------------------
export async function DELETE(request: NextRequest) {
  const session = await readSessionFromCookie()
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const reportId = request.nextUrl.searchParams.get('report_id')
  if (!reportId) return NextResponse.json({ error: 'Missing report_id' }, { status: 400 })

  const { data: removed, error } = await getSupabaseAdmin().rpc('delete_draft_trip', {
    p_report_id: reportId, p_member_id: session.contractorId,
  })
  if (error) return NextResponse.json({ error: 'Failed to delete the trip.' }, { status: 500 })
  if (!removed) return NextResponse.json({ error: 'Only your draft trips can be deleted.' }, { status: 409 })
  return NextResponse.json({ ok: true })
}
