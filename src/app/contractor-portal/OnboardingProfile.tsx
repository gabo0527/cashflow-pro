'use client'

import React, { useState } from 'react'

export type OnboardingStatus = {
  details?: Record<string, string>
  missing: string[]
  request: string | null
  pending: boolean
  payment_method: string | null
  bank_name: string | null
  bank_id_type: string | null
  hasAccount: boolean
  documents: { label: string; path: string }[]
}

export default function OnboardingProfile({ status, refresh, edit, view }: {
  status: OnboardingStatus | null
  refresh: () => void
  edit: () => void
  view: (url: string) => void
}) {
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  async function upload(file: File) {
    if (!field || busy) return
    if (!/\.pdf$/i.test(file.name)) { setNotice('Choose a PDF file.'); return }
    setBusy(true); setNotice('')
    try {
      const body = new FormData()
      body.set('field', field)
      body.set('file', file)
      const response = await fetch('/api/onboarding/document', { method: 'POST', body })
      if (!response.ok) throw new Error()
      setNotice('PDF submitted.'); setField(''); refresh()
    } catch { setNotice('Could not upload this PDF. Please try again.') }
    finally { setBusy(false) }
  }
  async function open(path: string) {
    setBusy(true); setNotice('')
    try {
      const response = await fetch('/api/onboarding/doc-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) })
      const data = await response.json()
      if (!response.ok || !data.url) throw new Error()
      view(data.url)
    } catch { setNotice('Could not open this document. Please sign in again or contact your administrator.') }
    finally { setBusy(false) }
  }
  return <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">Payment and onboarding</h2>
      <button className="font-semibold text-blue-700" onClick={edit} disabled={busy}>Update details</button>
    </div>
    {status && <>
      <p className="mt-3">{[status.bank_name, status.payment_method, status.payment_method === 'Wire' && status.bank_id_type].filter(Boolean).join(' · ') || 'Payment details not provided'}</p>
      <p className="text-xs text-slate-500">{status.hasAccount ? 'Account on file · details hidden' : 'Account still needed'}</p>
      <h3 className="mt-5 font-bold">Documents</h3>
      {!status.documents.length && <p className="mt-2 text-slate-500">No documents on file yet.</p>}
      {status.documents.map(({label, path}) => <div key={path} className="mt-2 flex justify-between gap-3 rounded-lg bg-slate-50 p-3">
        <span className="break-words">{label}</span>
        <button disabled={busy} onClick={() => open(path)} className="shrink-0 font-semibold text-blue-700">View PDF</button>
      </div>)}
    </>}
    <div className="mt-5 flex flex-wrap items-center gap-2">
      <select aria-label="Document type" value={field} disabled={busy} onChange={e => setField(e.target.value)} className="rounded-lg border border-slate-200 p-2">
        <option value="">Choose document type</option>
        <option value="w9_url">W-9</option><option value="w8ben_url">W-8BEN</option><option value="w8bene_url">W-8BEN-E</option>
        <option value="nda_url">NDA</option><option value="mspa_url">MSPA</option><option value="psa_schedule_url">PSA schedule</option>
        <option value="other">Other requested document</option>
      </select>
      <label className="rounded-lg bg-blue-700 px-3 py-2 text-white cursor-pointer focus-within:ring-2 has-[:disabled]:opacity-50">
        Upload PDF
        <input type="file" className="sr-only" disabled={!field || busy} accept=".pdf,application/pdf" onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void upload(file)
        }} />
      </label>
    </div>
    <p role="status" className="mt-2 text-xs">{busy ? 'Working…' : notice}</p>
  </section>
}
