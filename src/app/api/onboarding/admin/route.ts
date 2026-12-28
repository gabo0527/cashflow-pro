import { secureExisting } from '@/lib/onboarding-migration'
import { NextRequest } from 'next/server'
import { adminUser, bucket, fail, profiles, reply, secrets } from '@/lib/onboarding-server'
import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { encryptField } from '@/lib/field-crypto'
import { notifySubmission, sendNotice } from '@/lib/onboarding-mail'
import { randomUUID } from 'node:crypto'

const editable=new Set(('phone address city state zip country nda_expires mspa_expires psa_expires entity_name entity_type residency_status ap_contact_name ap_email ap_phone tax_id_type tax_id payment_method bank_name account_type routing_number account_number bank_id_type bank_id recipient_name recipient_account bank_address_1 bank_address_2 bank_address_3 recipient_address_1 recipient_address_2 recipient_address_3').split(' '))
export async function GET(req:NextRequest){
  if(!await adminUser(req))return fail('Admin sign-in required.',401)
  try{
    const {data,error}=await getSupabaseAdmin().rpc('onboarding_legacy_paths')
    const count=await getSupabaseAdmin().rpc('onboarding_encryption_candidates',{}, {head:true,count:'exact'})
    return reply({...await profiles(),legacyCount:error?null:data.length,unprotected:count.count||0})
  }catch{return fail('Unable to load the onboarding queue.',503)}
}
export async function POST(req:NextRequest){
  const actor=await adminUser(req)
  if(!actor)return fail('Admin sign-in required.',401)
  const body=await req.json().catch(()=>null)
  if(body?.secureLegacy===true){
    const db=getSupabaseAdmin()
    const {data,error}=await db.rpc('onboarding_legacy_paths')
    if(error)return fail('Cannot check file inventory.',503)
    let moved=0
    for(const {path} of data.slice(0,20)){
      const result=await db.storage.from('contractor-uploads').move(path,path,{destinationBucket:bucket})
      if(!result.error){
        moved++
        const owner=path.split('/')[1]
        await db.from('profile_audit_log').insert({contractor_id:owner,changed_by:actor,field:'storage',action:'private_move'})
      }
    }
    const {data:after,error:checkError}=await db.rpc('onboarding_legacy_paths')
    if(checkError)return fail('Check document inventory again.',503)

    return reply({ok:true,moved,remaining:after.length})
  }
  if(body?.encryptLegacy===true){
    try{return reply({ok:true,protectedRows:await secureExisting(actor)})}
    catch{return fail('Could not protect all earlier records. Refresh before retrying.',409)}
  }
  const id=body?.contractorId
  if(typeof id!=='string')return fail('Choose a contractor.')
  const db=getSupabaseAdmin()
  const {data:m}=await db.from('team_members').select('id,email,payment_method').eq('id',id).single()
  if(!m)return fail('Contractor not found.',404)
  if(body.retry===true){
    const {data:c}=await db.from('contractor_profile_changes').select('id').eq('contractor_id',id).eq('status','pending').order('submitted_at',{ascending:false}).limit(1).maybeSingle()
    if(!c)return fail('Submission no longer pending.',409)
    const sent=await notifySubmission(c.id,id)
    return sent?reply({ok:true,emailSent:true}):fail('Email not sent. Please retry.',502)
  }
  if(typeof body.request==='string'){
    const request=body.request.trim()
    if(request.length>1500)return fail('Shorten this request to 1,500 characters.')
    const {error}=await db.from('onboarding_requests').upsert({contractor_id:id,request,requested_by:actor,updated_at:new Date().toISOString()})
    if(error)return fail('Failed to save request.',503)
    const emailSent=!!request && !!m.email && await sendNotice(m.email,'VantageFP | Please update your onboarding details',
      'Mano CG has requested additional information. Sign in to view the request and respond securely. Your timesheet access is unchanged.\n\nhttps://vantagefp.co/contractor-portal','onboarding-request-'+randomUUID())
    return reply({ok:true,emailSent})
  }
  if(!body.fields||typeof body.fields!=='object')return fail('No details supplied.')
  const patch:Record<string,string>={}
  for(const [k,v] of Object.entries(body.fields)){
    if(!editable.has(k)||typeof v!=='string'||v.length>500)return fail('Invalid field.')
    if(!v.trim())continue
    if(secrets.includes(k)&&/[•*]/.test(v))return fail('Enter the complete value or leave blank.')
    patch[k]=secrets.includes(k)?'enc:v1:'+encryptField(v.trim()):v.trim()
  }
  if(!Object.keys(patch).length)return fail('Enter at least one detail.')
  if(patch.payment_method&&!['ACH','Wire'].includes(patch.payment_method))return fail('Choose ACH or Wire.')
  if(patch.residency_status&&!['US','Foreign-Entity','Foreign-Individual'].includes(patch.residency_status))return fail('Check tax status.')
  const {error}=await db.rpc('submit_contractor_onboarding',{p_contractor_id:id,p_payload:patch,p_kind:'admin',p_actor:actor,p_fingerprint:null})
  return error?fail('Cannot save profile. Check fields and retry.',409):reply({ok:true})
}
