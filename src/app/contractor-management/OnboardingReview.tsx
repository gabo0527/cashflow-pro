'use client'

import { useState } from 'react'
import { Loader2, Check, Mail, FileText } from 'lucide-react'
import { AdminData, FollowUp, Sensitive, onboardingRequest } from './ProfileControls'

type Props = {
  teamMembers: {id:string; name:string; email:string; onboarding_status?:string; status?:string}[]
  queue: AdminData | null
  refresh: () => void
  onChanged: () => void
}

export default function OnboardingReview({ teamMembers, queue, refresh, onChanged }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [docUrl, setDocUrl] = useState<string | null>(null)
  const [migrationNotice, setMigrationNotice] = useState('')
  const secureLegacy = async () => {
    setBusy('secureLegacy')
    setMigrationNotice('')
    try {
      const { moved, remaining } = await onboardingRequest('admin', { secureLegacy: true })
      setMigrationNotice('Moved ' + moved + ' PDFs to private storage. Remaining: ' + remaining + '.')
      refresh()
    } catch (e) { setMigrationNotice(e instanceof Error ? e.message : 'Unable to move documents.') }
    finally { setBusy(null) }
  }
  const pending = queue?.pending || []
  const memberById = Object.fromEntries(teamMembers.map(m => [m.id, m]))

  const invite = async (id: string) => {
    setBusy(id)
    try {
      const result = await onboardingRequest('invite', { contractorId: id })
      if (result.emailSent === false) alert('Invitation recorded but email delivery failed. Use Resend.')
      onChanged()
    } catch (e) { alert(e instanceof Error ? e.message : 'Invite failed') } finally { setBusy(null) }
  }

  const viewDoc = async (path: string) => {
    try {
      const d = await onboardingRequest('doc-url', { path })
      setDocUrl(d.url)
    } catch { alert('Could not open document') }
  }

  const review = async (changeId: string) => {
    setBusy(changeId)
    try {
      await onboardingRequest('review', { changeId, action: 'approve' })
      onChanged()
    } catch (e) { alert(e instanceof Error ? e.message : 'Action failed') } finally { setBusy(null) }
  }

  const Fld = ({ label, value }: { label: string; value: any }) => (
    <div>
      <div className="text-[10px] uppercase tracking-[0.04em] text-gray-400">{label}</div>
      <div className="text-[13px] font-medium mt-0.5 text-slate-800">{value || '—'}</div>
    </div>
  )
  const activeMembers = teamMembers.filter(m => m.status !== 'inactive' && (!m.onboarding_status || m.onboarding_status === 'active') && !pending.some(change => change.contractor_id === m.id))
  const invitedMembers = teamMembers.filter(m => m.status !== 'inactive' && (m.onboarding_status === 'invited' || m.onboarding_status === 'onboarding') && !pending.some(ch => ch.contractor_id === m.id))

  return (
    <div className="space-y-4">
      {!!queue?.unprotected && <button className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white" disabled={!!busy} onClick={async()=>{
        setBusy('encrypt')
        try {
          const result=await onboardingRequest('admin',{encryptLegacy:true})
          setMigrationNotice('Protected '+result.protectedRows+' existing records.')
          refresh()
        } catch {setMigrationNotice('Review existing data and retry protection.')} finally {setBusy(null)}
      }}>Encrypt existing onboarding records ({queue.unprotected})</button>}
      {!!queue?.legacyCount && queue.legacyCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <span>{queue.legacyCount} onboarding PDFs remain in legacy storage.</span>
          <button type="button" disabled={!!busy} onClick={secureLegacy} className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
            {busy === 'secureLegacy' ? 'Moving PDFs…' : 'Move existing onboarding PDFs to private storage'}
          </button>
        </div>
      )}
      {migrationNotice && <p role="status" className="text-sm">{migrationNotice}</p>}
      {/* Pending review */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden" style={{ boxShadow: '0 12px 30px -22px rgba(15,23,42,.3)' }}>
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-gray-400" style={{ fontFamily: "'JetBrains Mono', monospace" }}>Submitted onboarding and changes</span>
          <span className="text-[11px] text-gray-400">{queue ? pending.length + ' ready to finish' : 'Loading…'}</span>
        </div>
        {!queue ? (
          <div className="p-6 flex justify-center"><Loader2 className="animate-spin text-gray-400" size={20} /></div>
        ) : pending.length === 0 ? (
          <div className="p-6 text-center text-[13px] text-gray-400">No submissions waiting.</div>
        ) : pending.map(ch => {
          const m = memberById[ch.contractor_id] || {}
          const p = ch.payload || {}
          const wire = (p.payment_method || queue.profiles[ch.contractor_id]?.payment_method) === 'Wire'
          return (
            <div key={ch.id} className="border-t border-gray-100">
              <div className="flex items-center gap-3 px-5 py-3">
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-extrabold text-[13px]" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>{(m.name || '?').slice(0, 2).toUpperCase()}</div>
                <div>
                  <div className="text-[13.5px] font-semibold">{m.name || p.name || 'Contractor'}</div>
                  <div className="text-[11px] text-gray-400">{p.entity_name || '—'} · {ch.kind}</div>
                </div>
                <span className="ml-auto text-[9px] font-semibold uppercase tracking-[0.04em] rounded-md px-2 py-1 text-amber-700" style={{ background: 'rgba(217,119,6,.16)', border: '1px solid rgba(217,119,6,.32)', fontFamily: "'JetBrains Mono', monospace" }}>Submitted</span>
              </div>
              <div className="px-5 pb-4 space-y-4" style={{ background: '#fafbff' }}>
                <div>
                  <div className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-gray-400 mb-2 pt-3" style={{ fontFamily: "'JetBrains Mono', monospace" }}>Identity</div>
                  <div className="grid grid-cols-2 gap-x-5 gap-y-2.5">
                    <Fld label="Legal Entity" value={p.entity_name} />
                    <Fld label="Entity Type" value={p.entity_type} />
                    <Fld label="Residency" value={p.residency_status} />
                    <Fld label="AP Email" value={p.ap_email} />
                    <Fld label="Address" value={[p.address,p.city,p.state,p.zip,p.country].filter(Boolean).join(', ')} />
                    <Fld label="Tax ID Type" value={p.tax_id_type} />
                    {p.tax_id && <Sensitive changeId={ch.id} field="tax_id" />}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-gray-400 mb-2" style={{ fontFamily: "'JetBrains Mono', monospace" }}>Payment · {p.payment_method || queue.profiles[ch.contractor_id]?.payment_method || 'Not provided'}</div>
                  <div className="grid grid-cols-2 gap-x-5 gap-y-2.5">
                    <Fld label="Bank" value={p.bank_name} />
                    {!wire && <Fld label="Account Type" value={p.account_type} />}
                    {!wire && p.routing_number && <Sensitive changeId={ch.id} field="routing_number" />}
                    {!wire && p.account_number && <Sensitive changeId={ch.id} field="account_number" />}
                    {wire && <Fld label="Bank ID Type" value={p.bank_id_type} />}
                    {wire && p.bank_id && <Sensitive changeId={ch.id} field="bank_id" />}
                    {wire && <Fld label="Recipient Name" value={p.recipient_name} />}
                    {wire && <Fld label="Bank address" value={[p.bank_address_1,p.bank_address_2,p.bank_address_3].filter(Boolean).join(', ')} />}
                    {wire && <Fld label="Recipient address" value={[p.recipient_address_1,p.recipient_address_2,p.recipient_address_3].filter(Boolean).join(', ')} />}
                    {wire && p.recipient_account && <Sensitive changeId={ch.id} field="recipient_account" />}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-gray-400 mb-2" style={{ fontFamily: "'JetBrains Mono', monospace" }}>Tax form</div>
                  <div className="flex items-center gap-3 p-2.5 rounded-lg bg-white border border-gray-200">
                    <div className="w-8 h-8 rounded-md bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100"><FileText size={15} /></div>
                    <div>
                      <div className="text-[12.5px] font-semibold">Form {p.tax_form_type || '—'}</div>
                      <div className="text-[11px] text-gray-400">{p.signed_at ? 'Signed ' + new Date(p.signed_at).toLocaleDateString() : 'No signature date supplied'}</div>
                    </div>
                    {(p.w9_url || p.w8ben_url || p.w8bene_url) && <button onClick={() => viewDoc(p.w9_url || p.w8ben_url || p.w8bene_url)} className="ml-auto text-[11.5px] font-semibold text-blue-600 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-blue-50">View PDF</button>}
                  </div>
                </div>
                <FollowUp contractorId={ch.contractor_id} summary={queue.profiles[ch.contractor_id]} refresh={refresh} />
                <div className="flex justify-end gap-2.5 pt-1">
                  <button onClick={() => review(ch.id)} disabled={!!busy} className="flex items-center gap-1.5 px-5 py-2 rounded-lg text-[13px] font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40">
                    {busy === ch.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {ch.kind === 'edit' ? 'Accept changes' : 'Finish setup'}
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Invite */}
      <details className="bg-white border border-gray-200 rounded-2xl overflow-hidden" style={{ boxShadow: '0 12px 30px -22px rgba(15,23,42,.3)' }}>
        <summary className="cursor-pointer px-5 py-3 border-b border-gray-100">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-gray-400" style={{ fontFamily: "'JetBrains Mono', monospace" }}>Invitations · {invitedMembers.length} pending</span>
        </summary>
        {invitedMembers.map(m => (
          <div key={m.id} className="flex items-center gap-3 px-5 py-2.5 border-t border-gray-100">
            <div className="text-[13px] font-medium">{m.name}</div>
            <div className="text-[11px] text-gray-400">{m.email}</div>
            <span className="ml-auto text-[9px] font-semibold uppercase tracking-[0.04em] rounded-md px-2 py-1 text-blue-600" style={{ background: 'rgba(37,99,235,.14)', border: '1px solid rgba(37,99,235,.3)', fontFamily: "'JetBrains Mono', monospace" }}>Invited</span>
            <button onClick={() => invite(m.id)} disabled={!!busy || !queue} className="flex items-center gap-1.5 text-[12px] font-semibold text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50 disabled:opacity-40"><Mail size={13} /> Resend</button>
          </div>
        ))}
        {activeMembers.map(m => (
          <div key={m.id} className="flex items-center gap-3 px-5 py-2.5 border-t border-gray-100">
            <div className="text-[13px] font-medium">{m.name}</div>
            <div className="text-[11px] text-gray-400">{m.email}</div>
            <button onClick={() => invite(m.id)} disabled={!!busy || !queue} className="ml-auto flex items-center gap-1.5 text-[12px] font-semibold text-white bg-blue-600 rounded-lg px-3 py-1.5 hover:bg-blue-700 disabled:opacity-40">
              {busy === m.id ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Invite to onboard
            </button>
          </div>
        ))}
        {!activeMembers.length && !invitedMembers.length && <div className="p-5 text-[13px] text-gray-400">No invitations waiting.</div>}
      </details>

      {docUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setDocUrl(null)}>
          <div className="bg-white rounded-2xl w-full max-w-4xl h-[86vh] flex flex-col overflow-hidden shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
              <span className="text-[13px] font-semibold">Signed tax form</span>
              <div className="flex gap-2">
                <a href={docUrl} target="_blank" rel="noreferrer" className="text-[12px] font-semibold text-blue-600 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-blue-50">Download</a>
                <button onClick={() => setDocUrl(null)} className="text-[12px] font-semibold text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50">Close</button>
              </div>
            </div>
            <iframe src={docUrl} className="flex-1 w-full" title="Signed tax form" />
          </div>
        </div>
      )}
    </div>
  )
}
