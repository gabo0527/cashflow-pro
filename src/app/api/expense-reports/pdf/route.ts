import { NextRequest, NextResponse } from 'next/server'
import { adminContext } from '@/lib/admin-context'
import { getSupabaseAdmin, readSessionFromCookie } from '@/lib/contractor-auth'
import { downloadExpenseReportDocument, expenseReportDownload } from '@/lib/expense-report-document'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const admin = request.headers.has('authorization') ? await adminContext(request) : null
  const contractor = admin ? null : await readSessionFromCookie()
  if (!admin && !contractor) return NextResponse.json({ error: 'Not authorized.' }, { status: 401 })

  const reportId = request.nextUrl.searchParams.get('report_id')
  if (!reportId) return NextResponse.json({ error: 'Missing report ID.' }, { status: 400 })

  const db = admin?.db || getSupabaseAdmin()
  let query = db.from('expense_reports')
    .select('id, company_id, team_member_id, client_id, title, status, trip_start, trip_end, submitted_at')
    .eq('id', reportId).neq('status', 'draft')
  query = admin ? query.eq('company_id', admin.companyId) : query.eq('team_member_id', contractor!.contractorId)
  const { data: report } = await query.maybeSingle()
  if (!report) return NextResponse.json({ error: 'Report not found.' }, { status: 404 })

  try {
    const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
    if (request.nextUrl.searchParams.get('format') === 'json') {
      const downloadUrl = await expenseReportDownload(db, report)
      return NextResponse.json({ downloadUrl }, { headers })
    }

    const { body, filename } = await downloadExpenseReportDocument(db, report)
    return new Response(body, { headers: {
      ...headers,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="' + filename + '"',
      'X-Content-Type-Options': 'nosniff',
    } })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'PDF export failed.' }, { status: 422 })
  }
}
