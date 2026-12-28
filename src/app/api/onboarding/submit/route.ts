import { createHmac, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { encryptField } from '@/lib/field-crypto'
import { fillIrsForm, IrsFormType } from '@/lib/irs-forms'
import { notifySubmission } from '@/lib/onboarding-mail'

import { currentContractor } from '@/lib/onboarding-server'
import { missingFields } from '@/lib/onboarding-fields'

export const runtime = 'nodejs'

const base = ['name','entity_name','entity_type','residency_status','address','city','state','zip','country',
  'ap_contact_name','ap_email','ap_phone','payment_method','tax_id','tax_id_type']
const ach = ['bank_name','account_type','routing_number','account_number']
const wire = ['bank_name','bank_id_type','bank_id','bank_address_1','bank_address_2','bank_address_3',
  'recipient_name','recipient_account','recipient_address_1','recipient_address_2','recipient_address_3']
const sensitive = ['tax_id','routing_number','account_number','bank_id','recipient_account']
const forms = new Map<string, [IrsFormType,string,string]>([
  ['US',['W-9','fw9.pdf','w9_url']],
  ['Foreign-Individual',['W-8BEN','fw8ben.pdf','w8ben_url']],
  ['Foreign-Entity',['W-8BEN-E','fw8bene.pdf','w8bene_url']],
])
const fail = (error:string,status=400) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest) {
  const session = await currentContractor()
  if (!session) return fail('Not authenticated',401)
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Invalid request body')
  const db = getSupabaseAdmin()
  const contractorId = session.contractorId
  const kind = body.__kind === 'edit' ? 'edit' : 'onboarding'
  const method = body.payment_method
  if (method && !['ACH','Wire'].includes(method)) return fail('Select ACH or Wire, or leave it blank.')
  const fields = base.concat(method === 'ACH' ? ach : method === 'Wire' ? wire : [])
  const values: Record<string,string> = {}
  for (const key of fields) {
    if (body[key] == null) continue
    if (typeof body[key] !== 'string' || body[key].length > 512) return fail('Invalid profile field.')
    if (body[key].trim()) values[key] = body[key].trim()
  }
  const form = forms.get(values.residency_status)
  if (values.residency_status && !form) return fail('Unknown tax classification.')
  if (body.tax_form_type && body.tax_form_type !== form?.[0]) return fail('Review the tax classification and selected form.')
  const signed = body.certified === true || body.certified === 'true'
  const signature = typeof body.signature_name === 'string' ? body.signature_name.trim() : ''
  if (signed && (!form || !signature || signature.length > 200)) return fail('Select your tax status and sign, or submit without certification.')
  if (signed && (!values.tax_id || !values.tax_id_type || !/^data:image\/png;base64,/.test(body.signature_image || ''))) {
    return fail('Confirm the tax ID and electronic signature, or submit without certification.')
  }
  const formContext: Record<string,string> = {}
  if (signed) {
    for (const key of ['name','entity_name','entity_type','address','city','state','zip','country']) {
      const value = body.__formContext?.[key]
      if (typeof value === 'string' && value.length <= 512 && value.trim()) formContext[key] = value.trim()
    }
  }
  const payload = { ...values }
  let fingerprint: string
  try {
    for (const key of sensitive) if (values[key]) payload[key] = 'enc:v1:' + encryptField(values[key])
    // Stable across retries even though ciphertext, upload path and signature timestamps vary.
    fingerprint = createHmac('sha256', process.env.FIELD_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY!)
      .update(JSON.stringify(['onboarding-v1',contractorId,kind,values,formContext,signed ? signature : ''])).digest('hex')
  } catch {
    return fail('Secure storage is unavailable. Please retry or skip payment and tax details for now.',503)
  }
  let path = ''
  if (form && signed) {
    const [formType, template, field] = form
    try {
      const { data } = await db.storage.from('irs-templates').download(template)
      if (!data) throw new Error()
      const filled = await fillIrsForm(new Uint8Array(await data.arrayBuffer()),formType,{
        ...formContext, ...values, signature_name: signature, signed_at: new Date().toISOString(),
        signature_image: typeof body.signature_image === 'string' ? body.signature_image : '',
        ip: (req.headers.get('x-forwarded-for') || '').split(',')[0].trim(),
      })
      if (!filled.length) throw new Error()
      path = 'tax-forms/' + contractorId + '/' + randomUUID() + '_' + formType + '.pdf'
      const { error } = await db.storage.from('onboarding-private').upload(path,Buffer.from(filled),{ contentType:'application/pdf',upsert:false })
      if (error) throw error
      payload[field] = path
      payload.tax_form_type = formType
    } catch {
      return fail('Your tax form could not be saved. Retry or submit without certification.',503)
    }
  }
  const { data, error } = await db.rpc('submit_contractor_onboarding',{
    p_contractor_id: contractorId, p_payload: payload, p_fingerprint: fingerprint,
    p_actor: session.email, p_kind: kind,
  })
  // A network error could occur after commit. Only clean up proven duplicate uploads.
  if (path && !error && data?.created === false) {
    try { await db.storage.from('onboarding-private').remove([path]) } catch { /* unlinked duplicate */ }
  }
  if (error || !data?.change_id) return fail('Unable to save your submission. Please refresh and retry.',503)
  if (data.created) {
    try { await notifySubmission(data.change_id, contractorId) }
    catch { console.warn('Onboarding notification failed',data.change_id) }
  }
  return NextResponse.json({ ok:true, changeId:data.change_id, missing:missingFields(data.summary) })
}
