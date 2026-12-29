'use client'
import { adminProject, blackbirdId, ProgramPicker } from '@/components/projects/AdminPrograms'
import React, {useEffect,useMemo,useRef,useState} from 'react'
import {Download,RefreshCw,X} from 'lucide-react'
import {supabase} from '@/lib/supabase'
import {hoursLabel,mondayOf,reportDate,shiftDate} from '@/lib/resource-report'
import {buildProjectTimesheetReport,projectBudgetUsed,BudgetSource,reportEntryKey,timesheetWindow,ProjectTimesheetReport} from '@/lib/project-timesheet-report'
import type {ResourceReportProps} from './ResourceReportBuilder'

const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/Puerto_Rico'})
const field='block w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-900 mt-1'
const short=(date:string)=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
export default function ProjectTimesheetReportBuilder({entries,projects,resources,initialProjects,initialResources,logo,onClose,onAdvanced,budgetProjects=[],budgetReferences=[],budgetSources=[]}:ResourceReportProps & {onAdvanced:(projects:string[],people:string[])=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const projectOptions=useMemo(()=>projects.map(p=>{
    const meta=budgetProjects.find(m=>m.id===p.id),entry=entries.find(e=>e.project_id===p.id)
    const client=meta?.client || entry?.client_name || 'Unassigned client'
    return {...p,clientId:meta?.clientId || `name:${client}`,client}
  }),[projects,budgetProjects,entries])
  const clientOptions=Array.from(new Map(projectOptions.map(p=>[p.clientId,{id:p.clientId,label:p.client}])).values()).sort((a,b)=>a.label.localeCompare(b.label))
  const initialProject=projectOptions.find(p=>initialProjects.includes(p.id)) || projectOptions[0]
  const [clientId,setClientId]=useState(initialProject?.clientId || '')
  const [projectIds,setProjectIds]=useState(()=>{const ids=projectOptions.filter(p=>p.clientId===initialProject?.clientId&&initialProjects.includes(p.id)).map(p=>p.id);return ids.length?ids:initialProject?[initialProject.id]:[]})
  const [selectedResources,setResources]=useState(initialResources)
  const [weeklyBilling,setWeeklyBilling]=useState(true)
  const [includeBilling,setIncludeBilling]=useState(true)
  const [mode,setMode]=useState<'week'|'month'|'range'>('week')
  const [week,setWeek]=useState(shiftDate(mondayOf(today()),-7)),[month,setMonth]=useState(today().slice(0,7))
  const [rangeFrom,setRangeFrom]=useState(shiftDate(mondayOf(today()),-7)),[rangeTo,setRangeTo]=useState(shiftDate(mondayOf(today()),-1))
  const [title,setTitle]=useState('Project timesheet report'),[scope,setScope]=useState<'week'|'period'>('week')
  const [sections,setSections]=useState({hours:true,summary:true,originals:true})
  const [includeBudgets,setIncludeBudgets]=useState<string[]>([]),[review,setReview]=useState(false),[excluded,setExcluded]=useState<string[]>([])
  const [summaries,setSummaries]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),[downloading,setDownloading]=useState(false),[error,setError]=useState('')
  const generation=useRef(0)
  useEffect(()=>{dialog.current?.showModal();return()=>{generation.current++}},[])
  const period=timesheetWindow(mode,{week,month,from:rangeFrom,to:rangeTo},today())
  const historyStart=period?.start || '',through=period?.end || ''
  // Keep original entry indices intact for manual exclusions and PDF generation.
  const periodWorkers = useMemo(() => {
    const workers = new Map<string, Set<string>>()
    if (!historyStart || !through) return workers
    for (const entry of entries) {
      if (!(Number(entry.hours) > 0) || entry.date < historyStart || entry.date > through) continue
      const ids = workers.get(entry.project_id) ?? new Set<string>()
      ids.add(entry.team_member_id)
      workers.set(entry.project_id, ids)
    }
    return workers
  }, [entries, historyStart, through])
  const clientProjects=projectOptions.filter(p=>p.clientId===clientId && periodWorkers.has(p.id))
  const selectedProjects=clientProjects.filter(p=>projectIds.includes(p.id))
  const client=clientOptions.find(c=>c.id===clientId)?.label || ''
  const contexts=useMemo(()=>selectedProjects.map(project=>{
    const ids=periodWorkers.get(project.id)!
    const choices=resources.filter(r=>ids.has(r.id)),chosen=selectedResources.filter(id=>ids.has(id))
    return {project,choices,chosen,all:choices.length>0&&choices.every(r=>chosen.includes(r.id)),budget:through?projectBudgetUsed(budgetSources,budgetReferences,project.id,through):undefined}
  }),[entries,projectIds.join('|'),clientId,projectOptions,periodWorkers,resources,selectedResources,through,budgetSources,budgetReferences])
  const choices=resources.filter(r=>contexts.some(c=>c.choices.some(choice=>choice.id===r.id)))
  const chosen=selectedResources.filter(id=>choices.some(r=>r.id===id))
  const eligible=contexts.filter(c=>c.budget&&c.all),eligibleIds=eligible.map(c=>c.project.id).join('|')
  useEffect(()=>{setIncludeBudgets(prev=>{const next=prev.filter(id=>eligible.some(c=>c.project.id===id));return next.length===prev.length?prev:next})},[eligibleIds])
  const reportContexts=useMemo(()=>contexts.filter(c=>c.chosen.length),[contexts])
  const pricing = useMemo(() => {
    const lines = new Map<string,BudgetSource>()
    for (const source of budgetSources) if (source.entryId) lines.set(source.entryId, source)
    return lines
  }, [budgetSources])
  const reports=useMemo(()=>{
    if(!period||!through)return null
    try{return reportContexts.map(c=>buildProjectTimesheetReport({entries,pricing,projectId:c.project.id,project:c.project.label,client,resources:c.choices,selectedResources:c.chosen,excluded,from:historyStart,through,detailScope:scope,title:title.trim()||'Project timesheet report',sections,...(includeBudgets.includes(c.project.id)&&c.all&&c.budget?{budget:c.budget}:{})}))}catch{return null}
  },[entries,pricing,reportContexts,client,excluded,historyStart,through,scope,title,sections,includeBudgets,!!period])
  // Use the same post-exclusion rows as the preview and PDF, across all verticals.
  const centsByPerson = new Map<string, number>()
  const billingWeeks = weeklyBilling ? reports?.[0]?.weeks ?? [] : []
  const weeklyByPerson = new Map<string,number[]>()
  const weekTotals = billingWeeks.map(()=>0)
  const hoursByPerson = new Map<string, number>()
  const groups = new Map<string, {name:string; hours:number; cents:number}>()
  let grouped = false
  for (let index=0; reports && index<reports.length; index++) {
    const report = reports[index]
    const program = adminProject(clientId, report.project).program
    const key = program ? 'program:' + program : 'project:' + reportContexts[index].project.id
    grouped ||= !!program
    const group = groups.get(key) ?? {name:program || report.project, hours:0, cents:0}
    groups.set(key,group)
    for (const row of report.hours) {
      if (weeklyBilling) {
        const weekly = weeklyByPerson.get(row.id) ?? billingWeeks.map(()=>0)
        row.weeks.forEach((hours,i)=>{ weekly[i]+=hours; weekTotals[i]+=hours })
        weeklyByPerson.set(row.id,weekly)
      }
      group.hours += row.total
      group.cents += row.billingCents ?? NaN
      centsByPerson.set(row.id, (centsByPerson.get(row.id) ?? 0) + (row.billingCents ?? NaN))
      hoursByPerson.set(row.id, (hoursByPerson.get(row.id) ?? 0) + row.total)
    }
  }
  const totalHours = Array.from(hoursByPerson.values()).reduce((sum, hours) => sum + hours, 0)
  const totalCents = Array.from(centsByPerson.values()).reduce((sum, amount) => sum + amount, 0)
  const money = (cents: number) => Number.isFinite(cents)
    ? (cents / 100).toLocaleString('en-US', {style:'currency',currency:'USD'}) : 'Unavailable'
  const breakdown = (reports?.length ?? 0) > 1 ? {
    label: grouped ? 'Program' : 'Project',
    rows: Array.from(groups.values())
  } : undefined
  const billingSummary = {
    breakdown,
    rows: choices.filter(r=>centsByPerson.has(r.id)).map(r=>({name:r.label,weekly:weeklyByPerson.get(r.id),hours:hoursByPerson.get(r.id)!,cents:centsByPerson.get(r.id)!})),
    totalCents
  }
  const currentRows=reports?.flatMap(r=>r.summaries) || []
  const missing=sections.summary?currentRows.filter(r=>r.notes.length&&!summaries[r.key]?.trim()):[]
  const candidates=entries.map((e,i)=>({e,key:reportEntryKey(e,i)})).filter(({e})=>selectedProjects.some(p=>p.id===e.project_id)&&chosen.includes(e.team_member_id)&&e.date>=historyStart&&e.date<=through&&Number(e.hours)>0&&(scope==='period'||e.date>=mondayOf(through)))
  const valid=!!reports?.length&&chosen.length>0&&(includeBilling||Object.values(sections).some(Boolean))
  const budgetBlocked=(reports?.some(r=>r.budget?.percent===null) || false) || (includeBilling && !Number.isFinite(totalCents))
  function chooseProjects(ids:string[],nextClient=clientId){
    if(nextClient!==clientId)setIncludeBilling(true)
    const selected=projectOptions.filter(p=>p.clientId===nextClient&&ids.includes(p.id)).map(p=>p.id)
    generation.current++;setBusy(false);setClientId(nextClient);setProjectIds(selected)
    if (nextClient !== clientId) setResources(resources.map(r=>r.id))
    else setResources(prev=>Array.from(new Set([...prev,...resources.filter(r=>
      !choices.some(c=>c.id===r.id) && selected.some(id=>periodWorkers.get(id)?.has(r.id))
    ).map(r=>r.id)])))
    const retainedEntries=new Set(entries.flatMap((e,i)=>selected.includes(e.project_id)?[reportEntryKey(e,i)]:[]))
    setExcluded(prev=>nextClient===clientId?prev.filter(key=>retainedEntries.has(key)):[])
    setIncludeBudgets(prev=>nextClient===clientId?prev.filter(id=>selected.includes(id)):[]);setError('')
  }
  function choosePeriod(nextMode:'week'|'month'|'range',value?:string){
    generation.current++;setBusy(false);setError('');setMode(nextMode)
    if(nextMode==='week'&&value!==undefined)setWeek(value)
    else if(nextMode==='month'&&value!==undefined)setMonth(value)
    else if(nextMode==='range'&&mode!=='range'){setRangeFrom(period?.start||rangeFrom);setRangeTo(period?.end||rangeTo)}
  }
  function chooseBound(bound:'from'|'to',value:string){
    generation.current++;setBusy(false);setError('')
    if(bound==='from')setRangeFrom(value);else setRangeTo(value)
  }
  async function generate(){
    setBusy(true);setError('');const attempt=++generation.current
    try{
      const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error('Sign in to draft summaries.')
      for(let i=0;i<missing.length;i+=6){
        const batch=missing.slice(i,i+6)
        const response=await fetch('/api/resource-report-summaries',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.access_token}`},body:JSON.stringify({lines:batch.map(r=>({key:r.key,notes:r.notes.slice(0,100).map(n=>({date:n.date,note:n.note.slice(0,4000)}))}))})})
        const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not draft summaries.')
        if(attempt!==generation.current)return
        setSummaries(prev=>({...prev,...Object.fromEntries(batch.filter(r=>!prev[r.key]?.trim()&&typeof result.summaries?.[r.key]==='string').map(r=>[r.key,result.summaries[r.key]]))}))
        if(batch.some(r=>!result.summaries?.[r.key]?.trim()))throw new Error('Some summaries are missing. Retry or write them below.')
      }
    }catch(e){if(attempt===generation.current)setError((e as Error).message)}finally{if(attempt===generation.current)setBusy(false)}
  }
  async function download(){
    if(!valid||!reports?.length||missing.length||budgetBlocked)return
    setDownloading(true);setError('')
    try{
      const image=new Image();image.src=`data:image/svg+xml;charset=utf-8,${encodeURIComponent(logo.replace('<svg ','<svg width="664" ').replace('height="24"','height="131"'))}`;await image.decode()
      const canvas=document.createElement('canvas');canvas.width=664;canvas.height=131;const context=canvas.getContext('2d');if(!context)throw new Error('Could not render the Mano logo.');context.drawImage(image,0,0,664,131)
      const [png,regular,bold]=await Promise.all([fetch(canvas.toDataURL('image/png')).then(r=>r.arrayBuffer()),fetch('/fonts/DejaVuSans.ttf').then(r=>{if(!r.ok)throw new Error('Report font unavailable. Reload and retry.');return r.arrayBuffer()}),fetch('/fonts/DejaVuSans-Bold.ttf').then(r=>{if(!r.ok)throw new Error('Report font unavailable. Reload and retry.');return r.arrayBuffer()})])
      const {createClientTimesheetPDF}=await import('@/lib/project-timesheet-pdf')
      const printable = reports.map((report,index)=>({
        ...report, hours:report.hours.map(({billingCents,...row})=>row),
        ...(includeBilling && index===0 ? {billingSummary} : {})
      }))
      const bytes=await createClientTimesheetPDF(printable,summaries,{logo:new Uint8Array(png),regular:new Uint8Array(regular),bold:new Uint8Array(bold)})
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'})),anchor=document.createElement('a')
      anchor.href=url;anchor.download=`Mano-timesheet-${client.replace(/[^a-zA-Z0-9_-]/g,'-')}-${historyStart}-to-${through}.pdf`;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)
    }catch(e){setError((e as Error).message)}finally{setDownloading(false)}
  }
  const mark=<img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(logo)}`} alt="Mano CG" className="w-36 max-w-[45%]" />
  const head=(report:ProjectTimesheetReport,label:string)=><div className="flex justify-between items-center gap-4 border-b-[3px] border-orange-500 pb-5 mb-6">{mark}<div className="text-right text-xs text-slate-500 uppercase tracking-wide">{client}<strong className="block text-slate-800 mt-1">{report.project}</strong><span className="block mt-1">{label}</span></div></div>
  const footer=(report:ProjectTimesheetReport)=><div className="mt-8 pt-3 border-t border-slate-200 flex justify-between gap-3 text-[11px] text-slate-500"><span>Mano CG LLC · {report.project}</span><span>Through {through&&reportDate(through)}</span></div>
  return <dialog ref={dialog} onCancel={onClose} aria-labelledby="project-timesheet-heading" className="fixed inset-0 m-0 h-[100dvh] max-h-none w-screen max-w-none bg-slate-100 p-0 text-slate-900 backdrop:bg-slate-950/60">
    <div className="h-full flex flex-col"><header className="flex flex-wrap items-center justify-between gap-4 bg-[#182d43] text-white px-6 py-4"><div><p className="text-xs uppercase tracking-widest text-orange-200">Time tracking / Resource report</p><h1 id="project-timesheet-heading" className="text-xl font-semibold mt-1">Client timesheet report</h1></div><div className="flex gap-3 items-center"><button disabled={!valid||missing.length>0||busy||downloading||budgetBlocked} onClick={download} className="flex items-center gap-2 bg-white text-slate-900 px-4 py-2 rounded-lg font-semibold disabled:opacity-40"><Download size={16}/>{downloading?'Preparing PDF…':'Download PDF'}</button><button onClick={onClose} aria-label="Close resource report" className="p-2"><X size={22}/></button></div></header>
    <div className="flex-1 min-h-0 overflow-auto"><section className="bg-white p-5 sm:px-8 border-b border-slate-200"><fieldset disabled={busy||downloading} className="space-y-4 disabled:opacity-60">
      <div className={`grid gap-4 ${mode==='range'?'sm:grid-cols-4':'sm:grid-cols-3'}`}><label className="text-xs text-slate-500">Client<select aria-label="Report client" className={field} value={clientId} onChange={e=>chooseProjects(projectOptions.filter(p=>p.clientId===e.target.value).map(p=>p.id),e.target.value)}>{clientOptions.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label><label className="text-xs text-slate-500">Report period<select aria-label="Report period" className={field} value={mode} onChange={e=>choosePeriod(e.target.value as 'week'|'month'|'range')}><option value="range">Date range</option><option value="week">Week</option><option value="month">Month</option></select></label>{mode==='range'?<><label className="text-xs text-slate-500">From<input type="date" aria-label="Report from" max={today()} value={rangeFrom} onChange={e=>chooseBound('from',e.target.value)} className={field}/></label><label className="text-xs text-slate-500">To<input type="date" aria-label="Report to" min={rangeFrom} max={today()} value={rangeTo} onChange={e=>chooseBound('to',e.target.value)} className={field}/></label></>:mode==='week'?<label className="text-xs text-slate-500">Week containing<input type="date" aria-label="Report week" max={today()} value={week} onChange={e=>choosePeriod('week',e.target.value)} className={field}/></label>:<label className="text-xs text-slate-500">Month<input type="month" aria-label="Report month" max={today().slice(0,7)} value={month} onChange={e=>choosePeriod('month',e.target.value)} className={field}/></label>}</div>
      {period&&<p aria-label="Report date coverage" className="text-xs text-slate-500">Report covers {reportDate(historyStart)} – {reportDate(through)}{mode!=='range'&&through===today()?' · through today':''}. All hours and entries stay within these dates; the activity summary covers only the final report week.</p>}
      {clientId === blackbirdId && clientProjects.length > 0
        ? <ProgramPicker choices={clientProjects} selected={projectIds} onChange={ids=>chooseProjects(ids)}/>
        : <div aria-label="Client projects"><div className="flex justify-between gap-4 text-xs text-slate-500 mb-2"><span>Projects for {client}</span><div className="flex gap-3"><button onClick={()=>chooseProjects(clientProjects.map(p=>p.id))} className="text-blue-700">Select all projects</button><button onClick={()=>chooseProjects([])}>Clear projects</button></div></div><div className="flex gap-2 flex-wrap">{clientProjects.map(p=><label key={p.id} className={`flex items-center gap-2 px-3 py-2 border rounded-md text-sm ${projectIds.includes(p.id)?'border-blue-400 bg-blue-50':'border-slate-200'}`}><input type="checkbox" aria-label={`Include project ${p.label}`} checked={projectIds.includes(p.id)} onChange={e=>chooseProjects(e.target.checked?[...projectIds,p.id]:projectIds.filter(id=>id!==p.id))}/>{p.label}</label>)}</div></div>}
      <div>
        <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500 mb-2">
          <span>Contractors in selected projects · Hourly client billing (USD)</span>
          <div className="flex gap-3">
            <button onClick={()=>setResources(choices.map(r=>r.id))} className="text-blue-700">Select all contractors</button>
            <button onClick={()=>setResources([])}>Clear contractors</button>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {period && <div className="flex items-center gap-3 rounded-md bg-slate-900 text-white px-3 py-2 text-sm">
            Grand total <strong className="tabular-nums" aria-label="Selected hours">{reports ? hoursLabel(totalHours) + ' hrs' : '—'}</strong>
            <strong className="border-l border-slate-500 pl-3 tabular-nums" aria-label="Total client billing">{reports ? money(totalCents) : '—'}</strong>
          </div>}
          {choices.map(r => {
            const included = chosen.includes(r.id)
            return <label key={r.id} className={`flex items-center gap-2 px-3 py-2 border rounded-md text-sm ${included?'border-blue-400 bg-blue-50':'border-slate-200'}`}>
              <input type="checkbox" aria-label={`Include contractor ${r.label}`} checked={included}
                onChange={e=>setResources(e.target.checked?[...selectedResources,r.id]:selectedResources.filter(id=>id!==r.id))}/>
              {r.label}
              {included && reports && <strong aria-label={`Billing for ${r.label}`} className="tabular-nums">{money(centsByPerson.get(r.id) ?? NaN)}</strong>}
              {included && reports && <strong className="tabular-nums text-blue-900 border-l border-blue-200 pl-2"
                aria-label={`Hours for ${r.label}`}>{hoursLabel(hoursByPerson.get(r.id) ?? 0)} hrs</strong>}
            </label>
          })}
          {!choices.length&&<p className="text-sm text-slate-500">No contractors with reported hours in the selected projects.</p>}
        </div>
      </div>
      <div className="flex gap-x-6 gap-y-2 flex-wrap text-sm">{([['hours','Weekly hours table'],['summary','Current-week summary'],['originals','Original descriptions']] as const).map(([key,label])=><label key={key} className="flex items-center gap-2"><input type="checkbox" checked={sections[key]} onChange={e=>setSections({...sections,[key]:e.target.checked})}/>{label}</label>)}{eligible.map(c=><label key={c.project.id} className="flex items-center gap-2"><input aria-label={selectedProjects.length===1?"Include Budget used (%)":`Include Budget used (%) for ${c.project.label}`} type="checkbox" checked={includeBudgets.includes(c.project.id)} onChange={e=>setIncludeBudgets(e.target.checked?[...includeBudgets,c.project.id]:includeBudgets.filter(id=>id!==c.project.id))}/>Budget used (%) {selectedProjects.length>1&&`· ${c.project.label}`}</label>)}</div>
      <div className="grid sm:grid-cols-2 gap-4"><label className="text-xs text-slate-500">Original entries<select aria-label="Original entries" value={scope} onChange={e=>setScope(e.target.value as 'week'|'period')} className={field}><option value="week">Current report week</option><option value="period">Entire hours period</option></select></label><label className="text-xs text-slate-500">Report title<input aria-label="Report title" maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} className={field}/></label></div>
      <div className="flex flex-wrap gap-3 items-center justify-between pt-3 border-t border-slate-200"><p aria-live="polite" className="text-xs text-slate-500">{selectedProjects.length} projects · {chosen.length} contractors · {reports ? hoursLabel(totalHours) : '—'} hours in period{reports&&` · ${reports.reduce((n,r)=>n+r.excludedCount,0)} entries excluded`}</p><div className="flex gap-4 text-xs"><button className="text-blue-700" onClick={()=>setReview(!review)}>{review?'Close entry selection':`Review ${candidates.length} entries`}</button><button className="text-slate-500" onClick={()=>onAdvanced(selectedProjects.map(p=>p.id),chosen)}>Program / role report</button></div></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={weeklyBilling} onChange={e=>setWeeklyBilling(e.target.checked)}/>Show weekly hours by contractor in Amount to bill</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeBilling} onChange={e=>setIncludeBilling(e.target.checked)}/>Include client billing totals in PDF</label>
      {reports && !Number.isFinite(totalCents) && <p role="alert" className="text-sm text-amber-700">Billing total unavailable. Check the client rates for the selected entries.</p>}
      {includeBudgets.length>0&&<p className="text-xs text-slate-500">Budget used (%) is shown separately for each selected project and covers all its contractors. Entry exclusions do not change this whole-project percentage. No amounts are exported.</p>}
      {contexts.some(c=>c.budget&&!c.all)&&<p className="text-xs text-slate-500">Select all contractors associated with a project to make its Budget used (%) available.</p>}
      {reports?.some(r=>r.budget?.percent===null)&&<p role="alert" className="text-sm text-amber-700">Budget used (%) is unavailable because billable entries have missing rates. Update project setup or deselect Budget before exporting.</p>}
      {!reports&&<p role="alert" className="text-sm text-amber-700">Choose valid From and To dates, with From on or before To, ending no later than today and spanning no more than one year.</p>}
      {review&&<div className="border-t border-slate-200 pt-3"><p className="text-xs text-slate-500 mb-3">Selections update the hours table, current-week summary and original entries together.</p><div className="space-y-3">{candidates.map(({e,key})=><label key={key} className={`grid grid-cols-[18px_minmax(0,1fr)] gap-3 rounded-md border p-3 ${excluded.includes(key)?'bg-slate-50 text-slate-500':'border-slate-200'}`}><input aria-label={`Include entry ${e.team_member_name} ${e.date} ${key}`} type="checkbox" checked={!excluded.includes(key)} onChange={ev=>setExcluded(ev.target.checked?excluded.filter(k=>k!==key):[...excluded,key])}/><div><p className="text-xs font-semibold">{e.project_name} · {e.team_member_name} · {reportDate(e.date)} · {hoursLabel(e.hours)} hours</p><p className="text-sm whitespace-pre-wrap break-words mt-1">{e.notes||'No description submitted.'}</p></div></label>)}</div></div>}
    </fieldset>{error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}</section>
    <main className="max-w-5xl mx-auto p-3 sm:p-8 space-y-6" aria-label="Project report preview">
      {reports && reports.length>0 && <section aria-label="Client billing totals" className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex justify-between gap-3"><h2 className="font-semibold">Amount to bill · USD</h2>
          <span className="text-xs text-slate-500">{includeBilling?'Included in PDF':'Admin preview only'}</span></div>
        <p className="mb-3 text-xs text-slate-500">All selected projects · Billable hours at client rates. Fixed fees excluded.</p>
        {[...(breakdown ? [breakdown] : []), {label:'Contractor',rows:billingSummary.rows}].map(view=>
          <div key={view.label} className="overflow-x-auto"><table aria-label={'Billing by '+view.label.toLowerCase()} className="mb-4 w-full text-sm tabular-nums">
            <thead><tr className="bg-slate-100 text-slate-600">
              <th className="min-w-[140px] p-2 text-left">{view.label}</th>
              {view.label==='Contractor' && billingWeeks.map(w=><th key={w.key} className="p-2 text-right text-xs whitespace-nowrap">{short(w.start)}<br/>– {short(w.end)}</th>)}
              <th className="p-2 text-right">Reported hours</th><th className="p-2 text-right">Amount</th>
            </tr></thead>
            <tbody>{view.rows.map((row,i)=><tr key={i} className="border-b border-slate-100">
              <td className="p-2 break-words">{row.name}</td>
              {view.label==='Contractor' && billingSummary.rows[i].weekly?.map((hours,j)=><td key={j} className="p-2 text-right">{hoursLabel(hours)}</td>)}
              <td className="p-2 text-right">{hoursLabel(row.hours)}</td>
              <td className="p-2 text-right">{money(row.cents)}</td>
            </tr>)}</tbody>
            {view.label==='Contractor'&&<tfoot><tr className="font-semibold border-t border-slate-300">
              <td className="p-2">Grand total</td>
              {weekTotals.map((hours,i)=><td key={i} className="p-2 text-right">{hoursLabel(hours)}</td>)}
              <td className="p-2 text-right">{hoursLabel(totalHours)}</td>
              <td className="p-2 text-right">{money(totalCents)}</td>
            </tr></tfoot>}
          </table></div>)}
      </section>}
      {!selectedProjects.length?<p className="text-center text-slate-500 p-12">{clientProjects.length?'Select at least one project for this client.':'No hours reported for this client in the selected period.'}</p>:!chosen.length?<p className="text-center text-slate-500 p-12">Select at least one contractor to preview the report.</p>:reports?.map((report,index)=><React.Fragment key={reportContexts[index].project.id}>
      {(sections.hours||sections.summary||report.budget)&&<article className="bg-white border border-slate-200 shadow-sm p-5 sm:p-10">{head(report,'Project timesheet report')}<h2 className="text-2xl font-semibold tracking-tight text-[#182d43]">{report.title}</h2><div className="grid sm:grid-cols-2 gap-3 py-4 my-5 border-y border-slate-200 text-xs"><div><span className="block text-slate-500 uppercase tracking-wide mb-1">Hours coverage</span>{reportDate(report.from)} – {reportDate(report.through)}</div><div><span className="block text-slate-500 uppercase tracking-wide mb-1">Activity summary covers</span>{reportDate(report.currentWeek.start)} – {reportDate(report.currentWeek.end)}</div></div>
      {sections.hours&&<HoursTable report={report}/>}
      {report.budget&&<section aria-label="Budget used (%)" className="mt-6 py-4 border-y border-slate-200 flex gap-4 justify-between items-center"><div><h3 className="font-semibold">Budget used (%)</h3><p className="text-xs text-slate-500">Whole project · {reportDate(report.budget.from)} – {reportDate(report.budget.through)}</p></div><strong className="text-xl tabular-nums">{report.budget.percent===null?'Unavailable':`${hoursLabel(report.budget.percent)}%`}</strong></section>}
      {sections.summary&&<section className="mt-7" aria-label="Current-week activity"><div className="flex flex-wrap justify-between gap-3 mb-3"><div><h3 className="font-semibold">Current-week activity</h3><p className="text-xs text-slate-500">{reportDate(report.currentWeek.start)} – {reportDate(report.currentWeek.end)} only</p></div><button disabled={busy||downloading||!missing.length} onClick={generate} className="text-xs text-blue-700 disabled:text-slate-400 flex items-center gap-2"><RefreshCw size={13}/>{busy?'Drafting…':'Draft current-week summaries'}</button></div>{report.summaries.map(row=><div key={row.key} className="grid sm:grid-cols-[150px_minmax(0,1fr)] gap-3 py-4 border-b border-slate-200"><div className="text-sm font-semibold">{row.resource}<span className="block font-normal text-xs text-slate-500 mt-1">{hoursLabel(row.hours)} hours this week</span></div>{row.notes.length?<textarea aria-label={`Current-week summary for ${row.resource}`} data-project={report.project} value={summaries[row.key]||''} onChange={e=>setSummaries({...summaries,[row.key]:e.target.value})} rows={3} className="w-full resize-y border border-slate-200 rounded-md p-2 text-sm leading-relaxed" placeholder="Draft or write a reviewed summary for this week…"/>:<p className="text-sm text-slate-500">No description submitted.</p>}</div>)}{!report.summaries.length&&<p className="text-sm text-slate-500 py-4">No selected entries in this report week.</p>}{missing.length>0&&<p className="text-xs text-amber-700 mt-3">Draft or write {missing.length} current-week summaries before exporting, or deselect the summary section.</p>}</section>}{footer(report)}</article>}
      {sections.originals&&<article className="bg-white border border-slate-200 shadow-sm p-5 sm:p-10" aria-label="Original timesheet entries">{head(report,'Original timesheet entries')}<h2 className="text-2xl font-semibold tracking-tight text-[#182d43]">Original descriptions</h2><p className="text-xs text-slate-500 mt-2">{reportDate(scope==='week'?report.currentWeek.start:report.from)} – {reportDate(report.through)} · entries reproduced in full</p>{Array.from(new Set(report.originals.map(e=>e.resourceId))).map(id=><section key={id} className="mt-6"><h3 className="bg-slate-100 border-l-[3px] border-[#294e72] px-3 py-2 text-sm font-semibold">{report.originals.find(e=>e.resourceId===id)?.resource}</h3>{report.originals.filter(e=>e.resourceId===id).map(e=><div key={e.key} className="grid sm:grid-cols-[90px_45px_minmax(0,1fr)] gap-3 py-4 border-b border-slate-200 text-sm"><span className="text-xs text-slate-500">{reportDate(e.date)}</span><span className="font-semibold tabular-nums">{hoursLabel(e.hours)} h</span><p className="whitespace-pre-wrap break-words leading-relaxed">{e.description||'No description submitted.'}</p></div>)}</section>)}{!report.originals.length&&<p className="py-8 text-sm text-slate-500">No selected entries in this detail window.</p>}{footer(report)}</article>}
      </React.Fragment>)}
    </main></div></div>
  </dialog>
}
function HoursTable({report}:{report:ProjectTimesheetReport}) {
  const groups=[];for(let i=0;i<report.weeks.length;i+=5)groups.push({weeks:report.weeks.slice(i,i+5),offset:i})
  return <section aria-label="Weekly hours"><h3 className="font-semibold mb-3">Weekly hours</h3>{groups.map(({weeks,offset})=><div key={offset} className="overflow-x-auto mb-4"><table className="w-full text-xs tabular-nums"><thead className="bg-slate-100 text-slate-500"><tr><th className="text-left p-3 min-w-[120px]">Contractor</th>{weeks.map(w=><th key={w.key} className={`text-right p-2 min-w-[75px] font-normal ${w.end===report.through?'bg-blue-50 text-blue-900':''}`}>{short(w.start)}–{short(w.end)}<span className="block text-[10px] mt-1">{w.end===report.through?'Report week':'Week'}</span></th>)}<th className="text-right p-3">Period total</th></tr></thead><tbody>{report.hours.map(row=><tr key={row.id} className="border-b border-slate-200"><td className="p-3 font-medium">{row.resource}</td>{weeks.map((w,i)=><td key={w.key} className={`text-right p-3 ${w.end===report.through?'bg-blue-50':''}`}>{hoursLabel(row.weeks[offset+i])}</td>)}<td className="text-right p-3 font-semibold bg-slate-50">{hoursLabel(row.total)}</td></tr>)}</tbody><tfoot><tr className="font-semibold border-t border-slate-300"><td className="p-3">Total hours</td>{weeks.map((w,i)=><td key={w.key} className="text-right p-3">{hoursLabel(report.hours.reduce((s,r)=>s+r.weeks[offset+i],0))}</td>)}<td className="text-right p-3">{hoursLabel(report.hours.reduce((s,r)=>s+r.total,0))}</td></tr></tfoot></table></div>)}</section>
}
