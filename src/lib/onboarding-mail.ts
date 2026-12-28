import { Resend } from 'resend'
import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { ADMIN_EMAILS } from '@/lib/admin-allowlist'
const from=process.env.EMAIL_FROM || 'Vantage <notifications@vantagefp.co>'
export async function sendNotice(to:string,subject:string,text:string,key:string){
  try {
    const result=await new Resend(process.env.RESEND_API_KEY).emails.send({from,to,subject,text},{idempotencyKey:key})
    return !!result.data?.id && !result.error
  }catch{return false}
}
export async function notifySubmission(changeId:string,contractorId:string){
  const db=getSupabaseAdmin()
  const {data}=await db.from('contractor_profile_changes').select('id,notification_sent_at,team_members(name)').eq('id',changeId)
    .eq('contractor_id',contractorId).eq('status','pending').single()
  if(!data)return false
  if(data.notification_sent_at)return true
  const name=(data.team_members as any)?.name || 'A contractor'
  const sent=await sendNotice(process.env.ONBOARDING_ADMIN_EMAIL||ADMIN_EMAILS[0],
    'VantageFP | Contractor submission ready to finish',
    name+' submitted onboarding information. Review the checklist for any outstanding items.\n\nhttps://vantagefp.co/contractor-management#onboarding',
    'onboarding-'+changeId)
  const {error}=await db.from('contractor_profile_changes').update(sent?{notification_failed:false,notification_sent_at:new Date().toISOString()}:{notification_failed:true}).eq('id',changeId).is('notification_sent_at',null)
  return sent && !error
}
