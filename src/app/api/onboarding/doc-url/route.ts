import { NextRequest } from 'next/server'
import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { adminUser,currentContractor,reply,fail,bucket } from '@/lib/onboarding-server'

export async function POST(req: NextRequest){
  const admin=await adminUser(req)
  const session=admin?null:await currentContractor()
  if(!admin&&!session)return fail('Sign in again.',401)
  const path=(await req.json().catch(()=>null))?.path
  if(typeof path!=='string'||! /^(tax-forms|contracts|documents)\/[0-9a-f-]{36}\/[^/\\%?#]+$/i.test(path)||path.includes('..'))return fail('Invalid path.')
  if(!admin && path.split('/')[1]!==session?.contractorId)return fail('Access denied.',403)
  const db=getSupabaseAdmin()
  for(const name of [bucket,'contractor-uploads']){
    const {data}=await db.storage.from(name).createSignedUrl(path,300)
    if(data?.signedUrl)return reply({url:data.signedUrl})
  }
  return fail('Document unavailable.',404)
}
