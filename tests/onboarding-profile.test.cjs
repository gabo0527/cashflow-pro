const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const page = fs.readFileSync('src/app/contractor-management/page.tsx','utf8')

// Execute the real route handlers against synthetic in-memory records.
function fixture() {
  const state = {team_members:{id:'member'}, profile_audit_log:[], contractor_profile_changes:null}
  const db = {
    auth:{getUser: async () => ({data:{user:{email:'admin@example.test'}}})},
    storage:{from:()=>({
      download:async()=>({data:new Blob(['template'])}),
      upload:async path=>{state.path=path;return {error:state.uploadError}},
    })},
    from(table){
      let patch
      return {
        insert(row){if(table==='profile_audit_log')state[table].push(row);else state[table]={id:'change',...row};return {error:state.auditError}},
        update(data){patch=data;return this},
        select(){return this}, eq(){return this},
        single(){if(patch)Object.assign(state[table],patch);return {data:state[table]}},
      }
    },
  }
  const mocks = {
    NextResponse:{json:(data,opts)=>({data,status:opts?.status||200})},
    getSupabaseAdmin:()=>db,readSessionFromCookie:()=>({contractorId:'member'}),
    isAdminEmail:()=>true,maskValue:()=> 'masked',fillIrsForm:()=>new Uint8Array([1]),
    decryptField:()=> 'legacy',
  }
  async function call(route,body,auth=true){
    const file='src/app/api/onboarding/'+route+'/route.ts'
    const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
    const exports={}
    new Function('require','exports',js)(()=>mocks,exports)
    return exports.POST({json:async()=>body,headers:{get:()=>auth?'Bearer fake':''}})
  }
  return {call,state}
}
for(const [form,key] of [['W-9','w9_url'],['W-8BEN','w8ben_url'],['W-8BEN-E','w8bene_url']]){
  for(const method of ['ACH','Wire']) test(form+' '+method+' reaches the approved profile',async()=>{
    const {call,state}=fixture()
    const bank=method==='ACH'?{routing_number:'test',account_number:'dummy'}:
      {bank_id_type:'SWIFT',recipient_name:'Example',recipient_account:'test',bank_id:'demo',bank_address_1:'A',recipient_address_1:'B'}
    const submitted={tax_form_type:form,payment_method:method,...bank}
    assert.equal((await call('submit',{...submitted,w9_url:'untrusted'})).status,200)
    assert.equal(state.team_members[key],undefined)
    assert.ok(state.path.endsWith('_'+form+'.pdf'))
    assert.equal((await call('review',{changeId:'change',action:'approve'})).status,200)
    assert.equal(state.contractor_profile_changes.status,'approved')
    assert.equal(state.team_members[key],state.path)
    assert.ok(page.includes('profileMember.'+key)||page.includes("field: '"+key+"'"))
    for(const [k,v] of Object.entries(submitted))assert.equal(state.team_members[k],v)
    if(method==='Wire'){
      for(const field of ['recipient_account','bank_id']){
        const args={field,contractorId:'member'}
        assert.equal((await call('reveal',args,false)).status,401)
        assert.equal((await call('reveal',args)).data.value,bank[field])
        assert.equal(state.profile_audit_log.at(-1).new_value,'masked')
        assert.ok(page.includes('field="'+field+'"'))
      }
    }
  })
}
test('failed upload cannot create a pending onboarding even with supplied URL',async()=>{
  const {call,state}=fixture()
  state.uploadError=true
  assert.equal((await call('submit',{tax_form_type:'W-9',w9_url:'untrusted'})).status,503)
  assert.equal(state.contractor_profile_changes,null)
})
test('failed audit withholds the wire account',async()=>{
  const {call,state}=fixture()
  state.auditError=true
  state.team_members.recipient_account='synthetic'
  assert.equal((await call('reveal',{contractorId:'member',field:'recipient_account'})).status,500)
})
