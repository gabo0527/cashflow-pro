import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin,readSessionFromCookie } from '@/lib/contractor-auth'
import { isAdminEmail } from '@/lib/admin-allowlist'
import { missingFields } from '@/lib/onboarding-fields'
export const reply=(body:unknown,status=200)=> NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
export const fail=(error:string,status=400)=>reply({error},status)
export const secrets=['tax_id','routing_number','account_number','swift_code','iban','clabe','bank_id','recipient_account']
export const titles:Record<string,string>={w9_url:'W-9',w8ben_url:'W-8BEN',w8bene_url:'W-8BEN-E',nda_url:'NDA',mspa_url:'MSPA',psa_schedule_url:'PSA / Schedule',other:'Supporting document'}
export const bucket='onboarding-private'
export async function adminUser(req:NextRequest) {
  const auth=req.headers.get('authorization')
  if(!auth?.startsWith('Bearer ')) return null
  const {data,error}=await getSupabaseAdmin().auth.getUser(auth.slice(7))
  const email=data.user?.email
  return !error && email && isAdminEmail(email)?email:null
}
export async function currentContractor(){
  const session=await readSessionFromCookie()
  if(!session) return null
  const {data}=await getSupabaseAdmin().from('team_members').select('email,status').eq('id',session.contractorId).single()
  return data?.status==='active' && data.email.toLowerCase()===session.email.toLowerCase()?session:null
}
export function redacted(row:any){
  const payload={...row.payload}
  for(const key of Object.keys(payload)){
    if(secrets.includes(key)) payload[key]=payload[key]?'••••':''
    if(key.startsWith('signature') || typeof payload[key]!=='string') delete payload[key]
  }
  return {...row,payload}
}
export async function profiles(id?:string) {
  const db=getSupabaseAdmin()
  function select(table:string,key:string,fields:string) {
    const q=db.from(table).select(fields)
    return id?q.eq(key,id):q
  }
  const [members,changes,requests,docs]=await Promise.all([
    select('team_members','id','*'),
    select('contractor_profile_changes','contractor_id','id,contractor_id,kind,status,submitted_at,payload,notification_failed,notification_sent_at').eq('status','pending').order('submitted_at',{ascending:false}),
    select('onboarding_requests','contractor_id','contractor_id,request'),
    select('onboarding_documents','contractor_id','contractor_id,path,label').order('created_at',{ascending:false})
  ])
  if(members.error||changes.error||requests.error||docs.error) throw Error('Unable to load profiles')
  const profiles:Record<string,any>={}
  for(const member of (members.data||[]) as any[]){
    const pending=(changes.data as any[]).find(c=>c.contractor_id===member.id)
    const r={...member,...pending?.payload}
    const documents=(docs.data as any[]).filter(d=>d.contractor_id===member.id).map(({path,label})=>({path,label}))
    if(id) for(const [field,label] of Object.entries(titles)){
      if(field!=='other' && r[field] && !documents.some(d=>d.path===r[field]))documents.push({label,path:r[field]})
    }
    const details=id?Object.fromEntries(['name','entity_name','entity_type','address','city','state','zip','country','ap_contact_name','ap_email','ap_phone'].map(k=>[k,r[k]||''])):undefined
    profiles[member.id]={details,missing:missingFields(r),request:(requests.data as any[]).find(x=>x.contractor_id===member.id)?.request||null,
      pending:!!pending, payment_method:r.payment_method, bank_name:r.bank_name, bank_id_type:r.bank_id_type,
      hasAccount:!!(r.payment_method==='Wire'?r.recipient_account||r.iban:r.account_number),documents,
      notificationFailed:!!pending && !pending.notification_sent_at && (pending.notification_failed || Date.now()-Date.parse(pending.submitted_at)>120000)}
  }
  return {profiles,pending:(changes.data||[]).map(redacted)}
}
