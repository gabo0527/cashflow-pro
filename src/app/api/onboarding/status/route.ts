import { currentContractor, fail, profiles, reply } from '@/lib/onboarding-server'
export async function GET(){
  const s=await currentContractor()
  if(!s) return fail('Sign in to the contractor portal.',401)
  try {return reply((await profiles(s.contractorId)).profiles[s.contractorId])}
  catch{return fail('Cannot load your onboarding checklist.',503)}
}
