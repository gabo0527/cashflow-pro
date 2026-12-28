import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { adminUser } from '@/lib/onboarding-server'

export async function POST(req: NextRequest) {
  const adminEmail = await adminUser(req)
  if (!adminEmail) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 401 })
  }

  let body: { changeId?: string; action?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const { changeId, action } = body || {}
  if (!changeId || (action !== 'approve' && action !== 'reject')) {
    return NextResponse.json({ error: 'Missing changeId or action' }, { status: 400 })
  }


  const { data, error } = await getSupabaseAdmin().rpc('review_contractor_onboarding', {
    p_change_id: changeId, p_action: action, p_actor: adminEmail,
  })
  if (error || !data) return NextResponse.json({
    error: 'Unable to finish this submission. Refresh and review the latest pending changes.',
  }, { status: error?.code === 'P0002' ? 409 : 500 })
  return NextResponse.json({ ok: true, status: data })
}
