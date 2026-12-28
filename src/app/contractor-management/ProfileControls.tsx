'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

export type Summary = {
  missing: string[]
  request: string | null
  hasAccount: boolean
  payment_method?: string
  pending?: boolean
  documents: {label: string; path: string}[]
  notificationFailed?: boolean
}
export type AdminData = {
  unprotected?:number
  legacyCount?: number
  profiles: Record<string, Summary>
  pending: { id: string; contractor_id: string; kind: string; payload: Record<string, string> }[]
}

export async function onboardingRequest(endpoint: 'reveal' | 'doc-url' | 'admin' | 'review' | 'document' | 'invite', body?: Record<string, unknown> | FormData) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Sign in again to continue.')
  const headers = new Headers({ Authorization: 'Bearer ' + data.session.access_token })
  const multipart = body instanceof FormData
  if (body && !multipart) headers.set('Content-Type', 'application/json')
  const response = await fetch('/api/onboarding/' + endpoint, {
    method: body ? 'POST' : 'GET', cache: 'no-store', headers,
    body: multipart ? body : JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok || result.error) throw new Error(result.error || 'Please try again.')
  return result
}

const labels: Record<string, string> = {
  tax_id: 'Tax ID', routing_number: 'Routing number', account_number: 'Account number',
  swift_code: 'SWIFT', clabe: 'CLABE', iban: 'IBAN', bank_id: 'Bank ID', recipient_account: 'Recipient account / IBAN',
}

export function Sensitive({ contractorId, changeId, field, label }: {
  contractorId?: string; changeId?: string; field: string; label?: string
}) {
  const [value, setValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (value === null) return
    const clear = () => setValue(null)
    const timer = window.setTimeout(clear, 30000)
    document.addEventListener('visibilitychange', clear)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', clear)
    }
  }, [value])
  useEffect(() => { setValue(null); setFailed(false) }, [field, contractorId, changeId])
  const toggle = async () => {
    if (value !== null) { setValue(null); return }
    setBusy(true)
    setFailed(false)
    try {
      const result = await onboardingRequest('reveal', { contractorId, changeId, field })
      if (!document.hidden) setValue(result.value || 'Not provided')
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <div className="min-w-0 text-sm">
    <p className="text-xs text-gray-500">{label || labels[field]}</p>
    <p className="break-all">{failed ? 'Unable to load' : value ?? '••••••'}
      <button type="button" disabled={busy} onClick={toggle} className="ml-2 text-xs text-blue-700">
        {busy ? 'Loading…' : value === null ? 'Show' : 'Hide'}
      </button>
    </p>
  </div>
}

export function FollowUp({ contractorId, summary, refresh }: {
  contractorId: string; summary?: Summary; refresh: () => void
}) {
  const [request, setRequest] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const send = async (retry: boolean, resolve = false) => {
    setBusy(true)
    setMessage('')
    try {
      const result = await onboardingRequest('admin', retry ? { contractorId, retry } : { contractorId, request: resolve ? '' : request.trim() })
      setEditing(false)
      setRequest('')
      setMessage(!resolve && result.emailSent === false ? 'Email delivery failed. Check the request before retrying.' : retry ? 'Retry submitted.' : resolve ? 'Resolved.' : 'Request recorded.')
      refresh()
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Please retry.') }
    finally { setBusy(false) }
  }
  return <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
    {!!summary?.missing.length && <p className="text-amber-800">Missing · {summary.missing.join(', ')}</p>}
    {summary?.request && <p className="break-words">Requested · {summary.request} <button type="button" disabled={busy} className="text-blue-700 underline" onClick={() => send(false, true)}>Resolve</button></p>}
    {summary?.notificationFailed && <p className="text-rose-700">Notification failed. <button type="button" disabled={busy} onClick={() => send(true)} className="font-semibold underline">Retry notification</button></p>}
    {editing ? <>
      <label className="block">What should the contractor provide? Keep account and tax numbers out of this message.
        <textarea rows={3} autoFocus maxLength={1500} className="mt-1 w-full rounded border p-2" value={request} onChange={e => setRequest(e.target.value)} />
      </label>
      <div className="flex gap-4">
        <button type="button" disabled={busy || !request.trim()} onClick={() => send(false)} className="font-semibold text-blue-700 disabled:opacity-40">Send request</button>
        <button type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </> : <button type="button" className="font-semibold text-blue-700" onClick={() => setEditing(true)}>Request details</button>}
    <p role="status">{message}</p>
  </div>
}
