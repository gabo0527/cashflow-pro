import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { currentContractor,adminUser,fail,reply,bucket,titles } from '@/lib/onboarding-server'
import { notifySubmission } from '@/lib/onboarding-mail'

export async function POST(req:NextRequest){
  const admin=await adminUser(req)
  const session=admin?null:await currentContractor()
  if(!admin&&!session)return fail('Sign in again.',401)
  const body=await req.formData().catch(()=>null)
  const file=body?.get('file'), field=String(body?.get('field')||'')
  const id=admin?String(body?.get('contractorId')||''):session?.contractorId
  if(!id || !Object.hasOwn(titles,field) || !file || typeof file==='string')return fail('Select a PDF and document type.')
  if(file.size>4000000 || file.size<5)return fail('Use a PDF under 4 MB.')
  const bytes=Buffer.from(await file.arrayBuffer())
  if(bytes.subarray(0,5).toString()!=='%PDF-')return fail('Invalid PDF.')
  const db=getSupabaseAdmin()
  const {data:member}=await db.from('team_members').select('id').eq('id',id).single()
  if(!member)return fail('Profile not found.',404)
  const actor=admin||session!.email
  const path='documents/'+id+'/'+randomUUID()+'.pdf'
  const {error}=await db.storage.from(bucket).upload(path,bytes,{contentType:'application/pdf',upsert:false})
  if(error)return fail('Cannot store this file.',503)
  if(field==='other'){
    const {error:docError}=await db.from('onboarding_documents').insert({contractor_id:id,path,label:'Supporting document · '+new Date().toISOString().slice(0,10),uploaded_by:actor})
    if(docError)return fail('Failed to link document.',503)
  }
  if(!admin || field!=='other'){
    const {data,error:saveError}=await db.rpc('submit_contractor_onboarding',{
      p_contractor_id:id,p_actor:actor,p_kind:admin?'admin':'edit',p_fingerprint:randomUUID(),
      p_payload:field==='other'?{}:{[field]:path},
    })
    if(saveError||!data)return fail('Could not attach the document. Please retry.',503)
    if(!admin && data.created)await notifySubmission(data.change_id,id).catch(()=>false)
  }
  return reply({ok:true,path})
}
