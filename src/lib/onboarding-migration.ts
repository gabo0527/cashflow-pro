import { getSupabaseAdmin } from '@/lib/contractor-auth'
import { decryptField,encryptField } from '@/lib/field-crypto'
import { secrets } from '@/lib/onboarding-server'

// Encrypt historical onboarding fields on the server. Never return or log source values.
// Compare before writing so a concurrent submission or manual correction wins.
export async function secureExisting(actor:string){
  const db=getSupabaseAdmin()
  const {data:changes,error}=await db.rpc('onboarding_encryption_candidates')
  if(error)throw Error('Could not check historical submissions')
  const ids=changes as any[]
  if(!ids.length)return 0

  function patch(row:Record<string,unknown>){
    const result:Record<string,string>={}
    for(const field of secrets){
      const v=row[field]
      if(typeof v!=='string'||!v||v.startsWith('enc:v1:'))continue
      if(v.length>=44&&/^[a-zA-Z0-9+/]+={0,2}$/.test(v)){
        // Only tag legacy ciphertext that the configured key can actually read.
        decryptField(v)
        result[field]='enc:v1:'+v
      }else{
        const wrapped=encryptField(v)
        if(decryptField(wrapped)!==v)throw Error('Encryption verification failed')
        result[field]='enc:v1:'+wrapped
      }
    }
    return result
  }
  const rows=ids.map(row=>({...row,fields:patch(row.fields)}))
  const updates=rows.filter(r=>Object.keys(r.fields).length)
  for(const r of updates){
    const {error}=await db.rpc('secure_onboarding_row',{p_id:r.id,p_source:r.source,p_actor:actor,p_fields:r.fields,p_version:r.row_version})
    if(error)throw Error('Review profile before retrying')
  }
  return updates.length
}
