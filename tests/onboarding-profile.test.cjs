const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

function load(file, imports) {
  const js = ts.transpileModule(fs.readFileSync(file,'utf8'), {
    compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020 }
  }).outputText
  const exports = {}
  new Function('require','exports',js)(imports,exports)
  return exports
}
const fields = load('src/lib/onboarding-fields.ts',require)
process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32,1).toString('base64')

// Route contract tests with synthetic inputs. The database tests live in onboarding-workflow.sql.
function fixture() {
  const state = { notices:[], rpc:[], deleted:[] }
  const db = {
    storage:{from:bucket=>({
      download:async()=>({data:new Blob(['template'])}),
      upload:async path=>{state.bucket=bucket;state.path=path;return {error:state.uploadError}},
      remove:async paths=>{state.deleted.push(...paths)},
    })},
    async rpc(name,args) {
      state.rpc.push({name,...args})
      if(state.rpcError) return {error:{code:'P0002'}}
      if(name==='review_contractor_onboarding') return {data:args.p_action==='approve'?'approved':'rejected'}
      const created=state.last!==args.p_fingerprint
      state.last=args.p_fingerprint
      return {data:{change_id:'change',created,summary:args.p_payload}}
    },
  }
  const mocks = {
    ...fields,
    NextResponse:{json:(data,opts)=>({data,status:opts?.status||200})},
    getSupabaseAdmin:()=>db,currentContractor:()=>state.denied?null:{contractorId:'member',email:'member@example.test'},
    adminUser:()=>state.denied?null:'admin@example.test',encryptField:()=> 'opaque',
    fillIrsForm:(_bytes,_form,details)=>{state.form=details;return new Uint8Array([1])},
    notifySubmission:async(...args)=>{state.notices.push(args);if(state.mailError)throw new Error()},
  }
  async function call(route,body){
    const handler=load('src/app/api/onboarding/'+route+'/route.ts',id=>id==='node:crypto'?require(id):mocks)
    return handler.POST({json:async()=>body,headers:{get:()=>''}})
  }
  return {call,state}
}
const signed={tax_id:'synthetic',tax_id_type:'EIN',signature_name:'Example',certified:true,signature_image:'data:image/png;base64,AA=='}
for(const [status,key] of [['US','w9_url'],['Foreign-Individual','w8ben_url'],['Foreign-Entity','w8bene_url']]){
  for(const method of ['ACH','Wire']) test(status+' '+method+' routes only relevant encrypted inputs',async()=>{
    const {call,state}=fixture()
    const input={...signed,residency_status:status,payment_method:method,iban:'obsolete',bank_id:'demo',
      recipient_account:'wire',routing_number:'route',account_number:'ach',w9_url:'untrusted',__formContext:{city:'Demo City'}}
    const result=await call('submit',input)
    assert.equal(result.status,200)
    assert.equal(state.bucket,'onboarding-private')
    const payload=state.rpc[0].p_payload
    assert.equal(state.form.city,'Demo City')
    assert.equal(payload.city,undefined)
    assert.equal(payload[key],state.path)
    assert.equal(payload.iban,undefined)
    assert.equal(payload.tax_id,'enc:v1:opaque')
    assert.equal(payload.recipient_account,method==='Wire'?'enc:v1:opaque':undefined)
    assert.equal(payload.account_number,method==='ACH'?'enc:v1:opaque':undefined)
    assert.deepEqual(state.notices,[['change','member']])
    assert.ok(!JSON.stringify(result).includes('opaque'))
  })
}
test('skip has no invented tax or banking values, partial edits preserve partial status',async()=>{
  const {call,state}=fixture()
  const result=await call('submit',{})
  assert.deepEqual(state.rpc[0].p_payload,{})
  assert.ok(result.data.missing.includes('Payment method'))
  await call('submit',{name:'A',__kind:'admin',w9_url:'fake'})
  assert.equal(state.rpc[1].p_kind,'onboarding')
  assert.deepEqual(state.rpc[1].p_payload,{name:'A'})
})
test('failed upload, invalid classification and unauthorized requests never submit',async()=>{
  const {call,state}=fixture()
  state.uploadError=true
  assert.equal((await call('submit',{...signed,residency_status:'US'})).status,503)
  assert.equal((await call('submit',{...signed,residency_status:'US',tax_form_type:'W-8BEN'})).status,400)
  state.denied=true
  assert.equal((await call('submit',{})).status,401)
  assert.equal((await call('review',{changeId:'change',action:'approve'})).status,401)
  assert.equal(state.rpc.length,0)
})
test('duplicate retries clean up unused PDF and notify only once',async()=>{
  const {call,state}=fixture()
  await call('submit',{...signed,residency_status:'US'})
  const first=state.path
  await call('submit',{...signed,residency_status:'US'})
  assert.equal(state.notices.length,1)
  assert.notEqual(state.path,first)
  assert.deepEqual(state.deleted,[state.path])
})
test('review sends authenticated actor to atomic RPC and surfaces stale changes',async()=>{
  const {call,state}=fixture()
  assert.equal((await call('review',{changeId:'change',action:'approve'})).data.status,'approved')
  assert.equal(state.rpc[0].p_actor,'admin@example.test')
  state.rpcError=true
  assert.equal((await call('review',{changeId:'change',action:'reject'})).status,409)
  assert.equal((await call('submit',{})).status,503)
  assert.equal(state.notices.length,0)
})
