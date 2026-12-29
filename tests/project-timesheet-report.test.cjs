const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
function load(file,mocks={}){const module={exports:{}},filename=path.join(__dirname,'..',file),source=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;vm.runInThisContext(`(function(require,module,exports){${source}\n})`,{filename})(name=>name==='@/components/projects/AdminPrograms'?load('src/components/projects/AdminPrograms.tsx'):Object.hasOwn(mocks,name)?mocks[name]:require(name),module,module.exports);return module.exports}
const base=load('src/lib/resource-report.ts'),lib=load('src/lib/project-timesheet-report.ts',{'./resource-report':base});
const resources=[{id:'a',label:'Ana López'},{id:'b',label:'Bea'},{id:'c',label:'Assigned, no hours'}];
const entries=[['e1','2026-09-30',3,'a','Prior month'],['e2','2026-10-01',8,'a','Earlier work'],['e3','2026-10-26',6,'a','Reviewed dependencies.'],['e4','2026-10-27',4,'a','Reviewed dependencies.'],['e5','2026-10-29',5,'b',null]].map(([id,date,hours,person,notes])=>({id,date,hours,team_member_id:person,team_member_name:resources.find(r=>r.id===person).label,project_id:'p',project_name:'Remington',client_name:'Point One',notes,bill_rate:98765,cost_rate:54321}));
const options={entries,projectId:'p',project:'Remington',client:'Point One',resources,selectedResources:['a','b','c'],excluded:[],from:'2026-10-01',through:'2026-10-31',detailScope:'period',title:'Project timesheet report',sections:{hours:true,summary:true,originals:true}};
test('weekly matrix keeps partial weeks, zero-hour assignments, current-week-only summaries and full duplicate originals',()=>{const r=lib.buildProjectTimesheetReport(options);assert.equal(r.weeks.length,5);assert.equal(r.weeks[0].start,'2026-10-01');assert.equal(r.weeks[4].end,'2026-10-31');assert.deepEqual(r.hours.map(x=>x.total),[18,5,0]);assert.equal(r.summaries[0].hours,10);assert.equal(r.summaries[0].notes.length,1);assert.equal(r.originals.length,4);assert.equal(r.originals.filter(e=>e.description==='Reviewed dependencies.').length,2);assert.equal(r.detailStart,'2026-10-01');assert.ok(!JSON.stringify(r).includes('bill_rate'));assert.ok(!JSON.stringify(r).includes('98765'))});
test('entry exclusions update hours, current summary revision and raw detail together',()=>{const a=lib.buildProjectTimesheetReport(options),b=lib.buildProjectTimesheetReport({...options,excluded:['e3']});assert.equal(b.hours[0].total,12);assert.equal(b.summaries[0].hours,4);assert.notEqual(a.summaries[0].key,b.summaries[0].key);assert.ok(b.summaries[0].key.length<250);assert.equal(b.originals.length,3);assert.equal(b.excludedCount,1);assert.equal(lib.buildProjectTimesheetReport({...options,detailScope:'week'}).originals.length,3)});
test('Budget is absent until opted in and can never enter a report with a subset of project contractors',()=>{const budget={percent:35,from:'2026-10-01',through:'2026-10-31',cadence:'monthly'};assert.equal(lib.buildProjectTimesheetReport(options).budget,undefined);assert.equal(lib.buildProjectTimesheetReport({...options,budget}).budget.percent,35);assert.equal(lib.buildProjectTimesheetReport({...options,budget,selectedResources:['a','b']}).budget,undefined);assert.equal(lib.buildProjectTimesheetReport({...options,budget,selectedResources:[]}).budget,undefined)});
test('Budget uses all project billable work within its phase and cadence, flags missing rates, permits overrun',()=>{const refs=[{projectId:'p',start:'2026-09-01',end:null,amount:1000,cadence:'monthly'}],sources=[{projectId:'p',date:'2026-09-30',billable:true,hours:10,rate:100},{projectId:'p',date:'2026-10-20',billable:true,hours:12,rate:100},{projectId:'q',date:'2026-10-20',billable:true,hours:10,rate:100}];assert.equal(lib.projectBudgetUsed(sources,refs,'p','2026-10-31').percent,120);assert.ok(Math.abs(lib.projectBudgetUsed(sources,[{...refs[0],cadence:'overall'}],'p','2026-10-31').percent-220)<1e-9);assert.equal(lib.projectBudgetUsed([...sources,{...sources[1],rate:0}],refs,'p','2026-10-31').percent,null);assert.equal(lib.projectBudgetUsed(sources,[],'p','2026-10-31'),undefined)});
test('period validation rejects invalid dates and overlong history',()=>{assert.equal(lib.reportPeriod('week','2026-02-30'),null);assert.equal(lib.reportPeriod('month','2026-13'),null);assert.equal(lib.reportPeriod('month','2028-02').end,'2028-02-29');assert.throws(()=>lib.buildProjectTimesheetReport({...options,from:'2026-02-30'}));assert.throws(()=>lib.buildProjectTimesheetReport({...options,from:'2024-01-01'}))});
test('deselecting a contractor hides and clears Budget; selecting everyone again requires opting in',async()=>{const React=require('react'),{create,act}=require('react-test-renderer');const builder=load('src/components/time-tracking/ProjectTimesheetReportBuilder.tsx',{'@/lib/resource-report':base,'@/lib/project-timesheet-report':lib,'@/lib/supabase':{supabase:{}},'lucide-react':{Download:()=>null,RefreshCw:()=>null,X:()=>null}}).default;let tree;await act(async()=>{tree=create(React.createElement(builder,{entries,projects:[{id:'p',label:'Remington'}],resources,initialProjects:['p'],initialResources:['a','b','c'],projectResources:resources.map(r=>({project_id:'p',team_member_id:r.id})),budgetReferences:[{projectId:'p',start:'2020-01-01',end:null,amount:1000,cadence:'monthly'}],budgetSources:[],logo:'<svg></svg>',onClose(){},onAdvanced(){}}),{createNodeMock:()=>({showModal(){}})})});await act(async()=>tree.root.findByProps({'aria-label':'Report week'}).props.onChange({target:{value:'2026-10-28'}}));assert.equal(tree.root.findAllByProps({'aria-label':'Include contractor Assigned, no hours'}).length,0);const budget=()=>tree.root.findAllByProps({'aria-label':'Include Budget used (%)'});assert.equal(budget().length,1);await act(async()=>budget()[0].props.onChange({target:{checked:true}}));assert.equal(tree.root.findAllByProps({'aria-label':'Budget used (%)'}).length,1);await act(async()=>tree.root.findByProps({'aria-label':'Include contractor Bea'}).props.onChange({target:{checked:false}}));assert.equal(budget().length,0);assert.equal(tree.root.findAllByProps({'aria-label':'Budget used (%)'}).length,0);await act(async()=>tree.root.findByProps({'aria-label':'Include contractor Bea'}).props.onChange({target:{checked:true}}));assert.equal(budget()[0].props.checked,false);await act(async()=>tree.unmount())});
test('Unicode raw descriptions paginate and the branded hours-only PDF is generated',async()=>{const exporter=load('src/lib/project-timesheet-pdf.ts',{'./resource-report':base});const long='Coordinación — revisión técnica, café, naïve, façade. '+ 'Reviewed the exact original deliverables and dependencies. '.repeat(180);const r=lib.buildProjectTimesheetReport({...options,entries:[...entries,{...entries[2],id:'long',notes:long}],budget:{percent:35,from:'2026-10-01',through:'2026-10-31',cadence:'monthly'}});const bytes=await exporter.createProjectTimesheetPDF(r,Object.fromEntries(r.summaries.map(x=>[x.key,'Coordinated project dependencies and reviewed current-week deliverables.'])),{regular:fs.readFileSync(path.join(__dirname,'../public/fonts/DejaVuSans.ttf')),bold:fs.readFileSync(path.join(__dirname,'../public/fonts/DejaVuSans-Bold.ttf'))});const pdf=await require('pdf-lib').PDFDocument.load(bytes);assert.ok(pdf.getPageCount()>=4);assert.equal(pdf.getAuthor(),'Mano CG LLC');if(process.env.REPORT_PREVIEW){fs.mkdirSync(path.dirname(process.env.REPORT_PREVIEW),{recursive:true});fs.writeFileSync(process.env.REPORT_PREVIEW,bytes)}});

test('client selection scopes projects and contractors; all, subset and empty selection update every project preview',async()=>{
 const React=require('react'),{create,act}=require('react-test-renderer');
 const builder=load('src/components/time-tracking/ProjectTimesheetReportBuilder.tsx',{'@/lib/resource-report':base,'@/lib/project-timesheet-report':lib,'@/lib/supabase':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'token'}}})}}},'lucide-react':{Download:()=>null,RefreshCw:()=>null,X:()=>null}}).default;
 const projects=[{id:'p',label:'Remington'},{id:'q',label:'Raleigh'},{id:'empty',label:'Assigned site, no hours'},{id:'other',label:'Infrapartners'}];
 const budgetProjects=projects.map(p=>({id:p.id,name:p.label,clientId:p.id==='other'?'amb':'p1',client:p.id==='other'?'AMB':'Point One'}));
 const data=[...entries,{...entries[0],id:'old',project_id:'empty',team_member_id:'c'},{...entries[2],id:'zero',project_id:'empty',hours:0},{...entries[2],id:'q1',project_id:'q',project_name:'Raleigh',team_member_id:'b',team_member_name:'Bea',hours:7,notes:'Raleigh current-week work.'},{...entries[2],id:'amb1',project_id:'other',project_name:'Infrapartners',team_member_id:'d',team_member_name:'Dan',hours:9,notes:'AMB work stays separate.'}];
 const original=global.fetch,requests=[];global.fetch=async(_,opts)=>{const body=JSON.parse(opts.body);requests.push(body);return {ok:true,json:async()=>({summaries:Object.fromEntries(body.lines.map(l=>[l.key,'Reviewed current-week deliverables.']))})}};
 let tree;try{
 await act(async()=>{tree=create(React.createElement(builder,{entries:data,projects,budgetProjects,resources:[...resources,{id:'d',label:'Dan'}],initialProjects:['p','other'],initialResources:['a','b','c','d'],projectResources:[{project_id:'p',team_member_id:'c'},{project_id:'empty',team_member_id:'c'}],budgetReferences:[{projectId:'p',start:'2020-01-01',end:null,amount:1000,cadence:'monthly'},{projectId:'q',start:'2020-01-01',end:null,amount:1000,cadence:'monthly'}],budgetSources:data.map(e=>({entryId:e.id,projectId:e.project_id,date:e.date,hours:e.id==='e3'?3:e.hours,rate:e.project_id==='q'?150:100,billable:e.id!=='e4'})),logo:'<svg></svg>',onClose(){},onAdvanced(){}}),{createNodeMock:()=>({showModal(){}})})});
 const byLabel=label=>tree.root.findByProps({'aria-label':label}),button=label=>tree.root.findAllByType('button').find(b=>b.children.includes(label));
 assert.equal(byLabel('Report client').props.value,'p1');assert.equal(tree.root.findAllByProps({'aria-label':'Include project Infrapartners'}).length,0);assert.equal(tree.root.findAllByProps({'aria-label':'Include contractor Dan'}).length,0);
 await act(async()=>byLabel('Report week').props.onChange({target:{value:'2026-10-28'}}));
 await act(async()=>button('Select all projects').props.onClick());
 assert.equal(tree.root.findAllByProps({'aria-label':'Include project Assigned site, no hours'}).length,0);
 assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,2);
 const pdfBilling=()=>tree.root.findAllByType('label').find(l=>l.children.includes('Include client billing totals in PDF')).findByType('input')
 assert.equal(pdfBilling().props.checked,true)
 const hours=label=>byLabel(label).children.join('')
 assert.equal(hours('Hours for Ana López'),'10 hrs')
 assert.equal(hours('Hours for Bea'),'12 hrs')
 const weeklyRows=()=>byLabel('Billing by contractor').findByType('tbody').findAllByType('tr').map(row=>row.findAllByType('td').map(cell=>cell.children.join('')))
 assert.deepEqual(weeklyRows()[1],['Bea','12','12','$1,550.00'])
 assert.equal(hours('Billing for Ana López'),'$300.00')
 assert.equal(hours('Billing for Bea'),'$1,550.00')
 assert.equal(hours('Total client billing'),'$1,850.00')
 assert.ok(byLabel('Billing by project'))
 assert.equal(hours('Selected hours'),'22 hrs')
 await act(async()=>button('Review 4 entries').props.onClick())
 const entry=()=>tree.root.findAllByType('input').find(i=>i.props['aria-label']?.startsWith('Include entry Bea 2026-10-26'))
 await act(async()=>entry().props.onChange({target:{checked:false}}))
 assert.equal(hours('Hours for Bea'),'5 hrs')
 assert.deepEqual(weeklyRows()[1],['Bea','5','5','$500.00'])
 assert.equal(hours('Total client billing'),'$800.00')
 assert.equal(hours('Selected hours'),'15 hrs')
 await act(async()=>entry().props.onChange({target:{checked:true}}))
 assert.equal(hours('Selected hours'),'22 hrs')
 const areas=tree.root.findAllByType('textarea');assert.deepEqual(areas.map(a=>a.props['data-project']).sort(),['Raleigh','Remington']);
 await act(async()=>button('Draft current-week summaries').props.onClick());assert.equal(requests.flatMap(r=>r.lines).length,2);assert.ok(!JSON.stringify(requests).includes('AMB work'));assert.ok(!JSON.stringify(requests).includes('Earlier work'));
 await act(async()=>byLabel('Include Budget used (%) for Remington').props.onChange({target:{checked:true}}));await act(async()=>byLabel('Include Budget used (%) for Raleigh').props.onChange({target:{checked:true}}));assert.equal(tree.root.findAllByProps({'aria-label':'Budget used (%)'}).length,2);
 await act(async()=>byLabel('Include contractor Ana López').props.onChange({target:{checked:false}}));assert.equal(tree.root.findAllByProps({'aria-label':'Include Budget used (%) for Remington'}).length,0);assert.equal(byLabel('Include Budget used (%) for Raleigh').props.checked,true);assert.equal(tree.root.findAllByProps({'aria-label':'Budget used (%)'}).length,1);
 assert.equal(hours('Selected hours'),'12 hrs')
 assert.equal(tree.root.findAllByProps({'aria-label':'Hours for Ana López'}).length,0)
 await act(async()=>byLabel('Include project Raleigh').props.onChange({target:{checked:false}}));assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,1);assert.ok(!tree.root.findAllByType('textarea').some(t=>t.props['data-project']==='Raleigh'));
 assert.equal(hours('Total client billing'),'$500.00')
 assert.equal(hours('Selected hours'),'5 hrs')
 await act(async()=>pdfBilling().props.onChange({target:{checked:false}}))
 assert.equal(pdfBilling().props.checked,false)
 assert.equal(hours('Total client billing'),'$500.00')
 await act(async()=>byLabel('Report client').props.onChange({target:{value:'amb'}}));assert.equal(tree.root.findAllByProps({'aria-label':'Include project Remington'}).length,0);assert.equal(byLabel('Include project Infrapartners').props.checked,true);assert.equal(byLabel('Include contractor Dan').props.checked,true);assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,1);
 assert.equal(pdfBilling().props.checked,true)
 assert.equal(hours('Billing for Dan'),'$900.00')
 assert.equal(hours('Total client billing'),'$900.00')
 assert.equal(tree.root.findAllByProps({'aria-label':'Billing for Bea'}).length,0)
 await act(async()=>button('Clear projects').props.onClick());assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,0);assert.equal(button('Download PDF').props.disabled,true);
 assert.equal(hours('Selected hours'),'0 hrs')
 await act(async()=>tree.unmount());
 }finally{global.fetch=original;if(tree)tree.unmount()}
});

test('one client PDF keeps project pages distinct and rejects a mixed-client report',async()=>{
 const exporter=load('src/lib/project-timesheet-pdf.ts',{'./resource-report':base}),assets={regular:fs.readFileSync(path.join(__dirname,'../public/fonts/DejaVuSans.ttf')),bold:fs.readFileSync(path.join(__dirname,'../public/fonts/DejaVuSans-Bold.ttf'))};
 const a=lib.buildProjectTimesheetReport(options),b=lib.buildProjectTimesheetReport({...options,projectId:'q',project:'Raleigh',entries:[{...entries[2],id:'q1',project_id:'q',project_name:'Raleigh',notes:'Raleigh original entry — complete and separate.'}]});
 const summaries=Object.fromEntries([...a.summaries,...b.summaries].map(r=>[r.key,`Current-week work for ${r.project}.`]));
 const bytes=await exporter.createClientTimesheetPDF([a,b],summaries,assets),pdf=await require('pdf-lib').PDFDocument.load(bytes);assert.equal(pdf.getPageCount(),4);assert.equal(pdf.getTitle(),'Point One - Project timesheet report');
 await assert.rejects(()=>exporter.createClientTimesheetPDF([a,{...b,client:'AMB'}],summaries,assets),/one client/);await assert.rejects(()=>exporter.createClientTimesheetPDF([],{},assets),/at least one project/);
 if(process.env.CLIENT_REPORT_PREVIEW){fs.mkdirSync(path.dirname(process.env.CLIENT_REPORT_PREVIEW),{recursive:true});fs.writeFileSync(process.env.CLIENT_REPORT_PREVIEW,bytes)}
});

test('date windows use exact inclusive bounds, independent month presets, and explicit validation',()=>{
 const values={week:'2026-10-28',month:'2026-09',from:'2026-09-10',to:'2026-09-20'},today='2026-11-10';
 assert.deepEqual(lib.timesheetWindow('range',values,today),{start:'2026-09-10',end:'2026-09-20'});
 assert.deepEqual(lib.timesheetWindow('month',values,today),{start:'2026-09-01',end:'2026-09-30'});
 assert.deepEqual(lib.timesheetWindow('week',values,today),{start:'2026-10-26',end:'2026-11-01'});
 assert.deepEqual(lib.timesheetWindow('month',{...values,month:'2026-11'},today),{start:'2026-11-01',end:today});
 for(const bad of [{from:'2026-09-20',to:'2026-09-10'},{from:'',to:'2026-09-20'},{from:'2026-02-30',to:'2026-09-20'},{from:'2026-09-01',to:'2026-11-11'},{from:'2024-01-01',to:'2026-09-20'}])assert.equal(lib.timesheetWindow('range',{...values,...bad},today),null);
 assert.equal(lib.timesheetWindow('month',{...values,month:'2026-12'},today),null);
 const window=lib.timesheetWindow('range',{...values,from:'2026-09-30',to:'2026-10-01'},today),r=lib.buildProjectTimesheetReport({...options,from:window.start,through:window.end});
 assert.equal(r.hours[0].total,11);assert.deepEqual(r.originals.map(e=>e.date),['2026-09-30','2026-10-01']);assert.equal(r.weeks.length,1);assert.equal(r.weeks[0].start,window.start);assert.equal(r.weeks[0].end,window.end);
});

test('date-range controls expose both boundaries; Month resets to that month and invalid windows block export',async()=>{
 const React=require('react'),{create,act}=require('react-test-renderer');
 const builder=load('src/components/time-tracking/ProjectTimesheetReportBuilder.tsx',{'@/lib/resource-report':base,'@/lib/project-timesheet-report':lib,'@/lib/supabase':{supabase:{}},'lucide-react':{Download:()=>null,RefreshCw:()=>null,X:()=>null}}).default;
 let tree;await act(async()=>{tree=create(React.createElement(builder,{entries,projects:[{id:'p',label:'Remington'}],resources,initialProjects:['p'],initialResources:['a','b','c'],logo:'<svg></svg>',onClose(){},onAdvanced(){}}),{createNodeMock:()=>({showModal(){}})})});
 try{
 const byLabel=label=>tree.root.findByProps({'aria-label':label}),text=node=>node.children.map(c=>typeof c==='string'?c:text(c)).join(''),download=()=>tree.root.findAllByType('button').find(b=>b.children.includes('Download PDF'));
 assert.equal(tree.root.findAllByProps({'aria-label':'Hours from'}).length,0);
 await act(async()=>byLabel('Report period').props.onChange({target:{value:'range'}}));
 await act(async()=>byLabel('Report from').props.onChange({target:{value:'2026-09-01'}}));await act(async()=>byLabel('Report to').props.onChange({target:{value:'2026-09-30'}}));
 assert.match(text(byLabel('Report date coverage')),/Sep 1, 2026 – Sep 30, 2026/);assert.match(text(tree.root.findByProps({'aria-live':'polite'})),/3 hours in period/);
 await act(async()=>byLabel('Original entries').props.onChange({target:{value:'period'}}));assert.equal(tree.root.findAllByType('textarea').length,1);
 await act(async()=>byLabel('Report period').props.onChange({target:{value:'month'}}));await act(async()=>byLabel('Report month').props.onChange({target:{value:'2026-10'}}));
 assert.match(text(byLabel('Report date coverage')),/Oct 1, 2026 – Oct 31, 2026/);assert.match(text(tree.root.findByProps({'aria-live':'polite'})),/23 hours in period/);
 const footer=()=>byLabel('Billing by contractor').findByType('tfoot').findAllByType('td').map(cell=>text(cell))
 assert.deepEqual(footer().slice(1,-1),['8','0','0','0','15','23'])
 const toggle=tree.root.findAllByType('label').find(l=>l.children.includes('Show weekly hours by contractor in Amount to bill')).findByType('input')
 await act(async()=>toggle.props.onChange({target:{checked:false}}))
 assert.deepEqual(footer().slice(1,-1),['23'])
 await act(async()=>byLabel('Report period').props.onChange({target:{value:'range'}}));assert.equal(byLabel('Report from').props.value,'2026-10-01');assert.equal(byLabel('Report to').props.value,'2026-10-31');
 await act(async()=>byLabel('Report to').props.onChange({target:{value:'2026-10-01'}}));assert.match(text(tree.root.findByProps({'aria-live':'polite'})),/8 hours in period/);
 await act(async()=>byLabel('Report from').props.onChange({target:{value:'2026-10-02'}}));assert.equal(download().props.disabled,true);assert.equal(tree.root.findAllByProps({'aria-label':'Report date coverage'}).length,0);assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,0);
 await act(async()=>byLabel('Report to').props.onChange({target:{value:'2999-01-01'}}));assert.equal(download().props.disabled,true);
 }finally{await act(async()=>tree.unmount())}
});

test('Blackbird admin aliases are scoped, reversible for CSV and cover all four programs',()=>{
 const {adminProject,blackbirdId}=load('src/components/projects/AdminPrograms.tsx')
 for(const [raw,group,vertical] of [
  ['Anthropic - Cost','Project North','BOLT - Cost'],
  ['BOLT - Procurement','Project North','BOLT - Procurement'],
  ['CAN-1 - Procurement (Historical)','Project Atmosphere'],
  ['P9 - Panthalessa - Schedule & Construction','Project Panthalessa'],
  ['Nebious Nuevo Leon MX - SSD','Nebius'],['Nebius - SSD','Nebius'],
  ['BBD 1.5GW Site Estimate',''],['CAN-10 - Cost','']
 ]){
  const display=adminProject(blackbirdId,raw)
  assert.equal(display.program,group)
  assert.equal(display.vertical,vertical||raw)
  assert.deepEqual(adminProject(blackbirdId,display.label),display)
  assert.equal(adminProject('another-client',raw).label,raw)
 }
})
test('Blackbird report groups only hours in range and supports program and vertical selection',async()=>{
 const React=require('react'),{create,act}=require('react-test-renderer')
 const {adminProject,blackbirdId}=load('src/components/projects/AdminPrograms.tsx')
 const Builder=load('src/components/time-tracking/ProjectTimesheetReportBuilder.tsx',{'@/lib/resource-report':base,'@/lib/project-timesheet-report':lib,'@/lib/supabase':{supabase:{}},'lucide-react':{Download:()=>null,RefreshCw:()=>null,X:()=>null}}).default
 const projects=['Anthropic - Cost','Anthropic - Procurement','CAN-1 - Cost','Nebious Nuevo Leon MX - SSD','BBD 1.5GW Site Estimate'].map((name,i)=>({id:String(i),label:adminProject(blackbirdId,name).label}))
 const budgetProjects=projects.map(p=>({id:p.id,name:p.label,client:'BLACKBIRD',clientId:blackbirdId}))
 const data=projects.map((p,i)=>({...entries[i===3?0:2],id:p.id,project_id:p.id,project_name:p.label,client_name:'BLACKBIRD',hours:i+1}))
 let tree,advanced
 await act(async()=>{tree=create(React.createElement(Builder,{entries:data,projects,budgetProjects,resources,budgetSources:data.map(e=>({entryId:e.id,projectId:e.project_id,date:e.date,hours:e.hours,rate:100,billable:true})),initialProjects:projects.map(p=>p.id),initialResources:['a','b'],logo:'<svg/>',onClose(){},onAdvanced:(ids,people)=>{advanced=[ids,people]}}),{createNodeMock:()=>({showModal(){}})})})
 const find=label=>tree.root.findByProps({'aria-label':label})
 const click=label=>act(async()=>find(label).props.onClick())
 try{
  await act(async()=>find('Report week').props.onChange({target:{value:'2026-10-28'}}))
  assert.equal(tree.root.findAllByProps({'aria-label':'Nebius'}).length,0)
  assert.ok(find('Other projects'))
  const programRows=()=>find('Billing by program').findByType('tbody').findAllByType('tr').map(row=>row.findAllByType('td').map(td=>td.children.join('')))
  assert.deepEqual(programRows(),[['Project North','3','$300.00'],['Project Atmosphere','3','$300.00'],['BBD 1.5GW Site Estimate','5','$500.00']])
  assert.equal(find('Total client billing').children.join(''),'$1,100.00')
  const billingToggle=tree.root.findAllByType('label').find(l=>l.children.includes('Include client billing totals in PDF')).findByType('input')
  assert.equal(billingToggle.props.checked,true)
  await act(async()=>billingToggle.props.onChange({target:{checked:false}}))
  assert.equal(billingToggle.props.checked,false)
  await click('Only Project North')
  assert.deepEqual(programRows(),[['Project North','3','$300.00']])
  assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,2)
  assert.equal(find('Include project CAN-1 - Cost').props.checked,false)
  await click('Select Project Atmosphere')
  await act(async()=>find('Include project BOLT - Procurement').props.onChange({target:{checked:false}}))
  assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,2)
  await act(async()=>tree.root.findAllByType('button').find(b=>b.children.includes('Program / role report')).props.onClick())
  assert.deepEqual(advanced,[['0','2'],['a']])
  assert.deepEqual(programRows(),[['Project North','1','$100.00'],['Project Atmosphere','3','$300.00']])
  assert.equal(find('Total client billing').children.join(''),'$400.00')
  for(const section of ['Weekly hours table','Current-week summary','Original descriptions']){
    const toggle=tree.root.findAllByType('label').find(l=>l.children.includes(section)).findByType('input')
    await act(async()=>toggle.props.onChange({target:{checked:false}}))
  }
  const download=()=>tree.root.findAllByType('button').find(b=>b.children.includes('Download PDF'))
  assert.equal(download().props.disabled,true)
  await act(async()=>billingToggle.props.onChange({target:{checked:true}}))
  assert.equal(download().props.disabled,false)
  const weekly=tree.root.findAllByType('label').find(l=>l.children.includes('Weekly hours table')).findByType('input')
  await act(async()=>weekly.props.onChange({target:{checked:true}}))
  await click('Clear Project Atmosphere')
  assert.equal(tree.root.findAllByProps({'aria-label':'Weekly hours'}).length,1)
  assert.doesNotMatch(JSON.stringify(tree.toJSON()),/Anthropic/)
 }finally{await act(async()=>tree.unmount())}
})

test('client billing skips fixed fees and flags missing rates',()=>{
 const pricing=new Map(entries.map(e=>[e.id,{projectId:'p',date:e.date,hours:e.hours,rate:0,billable:true,fixedFee:e.team_member_id==='a'}]))
 const report=lib.buildProjectTimesheetReport({...options,pricing})
 assert.equal(report.hours[0].billingCents,0)
 assert.equal(report.hours[1].billingCents,null)
})
test('client billing summary adds one optional PDF page and rejects incomplete totals',async()=>{
 const exporter=load('src/lib/project-timesheet-pdf.ts',{'./resource-report':base})
 const assets={regular:fs.readFileSync('public/fonts/DejaVuSans.ttf'),bold:fs.readFileSync('public/fonts/DejaVuSans-Bold.ttf')}
 const report=lib.buildProjectTimesheetReport({...options,sections:{hours:true,summary:false,originals:false}})
 const billingSummary={rows:[{name:'Ana',cents:12345}],totalCents:12345}
 const bytes=await exporter.createClientTimesheetPDF([{...report,billingSummary}],{},assets)
 assert.equal((await require('pdf-lib').PDFDocument.load(bytes)).getPageCount(),2)
 await assert.rejects(()=>exporter.createClientTimesheetPDF([{...report,billingSummary:{...billingSummary,totalCents:0}}],{},assets),/billing totals/)
})

test('billing only produces a single consolidated page and verifies both views', async()=>{
 const exporter=load('src/lib/project-timesheet-pdf.ts',{'./resource-report':base})
 const assets={regular:fs.readFileSync('public/fonts/DejaVuSans.ttf'),bold:fs.readFileSync('public/fonts/DejaVuSans-Bold.ttf')}
 const report=lib.buildProjectTimesheetReport({...options,sections:{hours:false,summary:false,originals:false}})
 const billingSummary={rows:[{name:'Ana',hours:3,cents:45000}],breakdown:{label:'Program',rows:[{name:'Project North',hours:1,cents:10000},{name:'Project Atmosphere',hours:2,cents:35000}]},totalCents:45000}
 const make=()=>exporter.createClientTimesheetPDF([{...report,billingSummary},{...report,project:'Second'}],{},assets)
 const bytes=await make()
 assert.equal((await require('pdf-lib').PDFDocument.load(bytes)).getPageCount(),1)
 billingSummary.breakdown.rows[0].cents++
 await assert.rejects(make,/billing totals/)
})

test('weekly billing PDF splits long periods without duplicating amounts and checks hours',async()=>{
 const exporter=load('src/lib/project-timesheet-pdf.ts',{'./resource-report':base})
 const assets={regular:fs.readFileSync('public/fonts/DejaVuSans.ttf'),bold:fs.readFileSync('public/fonts/DejaVuSans-Bold.ttf')}
 const report=lib.buildProjectTimesheetReport({...options,through:'2026-11-30',sections:{hours:false,summary:false,originals:false}})
 const weekly=report.weeks.map((_,i)=>i===0?1.25:i===6?4.5:0)
 report.billingSummary={rows:[{name:'Contractor with a long name',weekly,hours:5.75,cents:123456}],totalCents:123456}
 const make=()=>exporter.createClientTimesheetPDF([report],{},assets)
 const bytes=await make()
 assert.ok(bytes.length>1000)
 weekly[0]=0
 await assert.rejects(make,/weekly totals/)
})
