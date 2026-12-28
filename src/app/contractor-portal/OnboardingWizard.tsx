'use client'
// src/app/contractor-portal/OnboardingWizard.tsx
// Self-contained onboarding wizard. Rendered by the portal when a
// contractor's onboarding_status is not 'active'. Collects details +
// payment + tax form, captures typed e-signature, and POSTs to
// /api/onboarding/submit (saves as PENDING for admin review).

import { useState, useRef, useEffect } from 'react'
import { Loader2, ArrowRight, ArrowLeft, Check, FileText } from 'lucide-react'

type Props = { member: any; editing?: boolean; onDone: (skippedOffline?: boolean) => void }

const FORMS: Record<string, [string, string]> = {
  'US': ['W-9', 'U.S. person / entity'],
  'Foreign-Individual': ['W-8BEN', 'Foreign individual'],
  'Foreign-Entity': ['W-8BEN-E', 'Foreign entity'],
}
const LABELS = ['Details', 'Payment', 'Tax Form', 'Done']

function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)
  const pos = (e: React.PointerEvent) => {
    const c = canvasRef.current!; const r = c.getBoundingClientRect()
    return { x: (e.clientX - r.left) * (c.width / r.width), y: (e.clientY - r.top) * (c.height / r.height) }
  }
  const down = (e: React.PointerEvent) => { drawing.current = true; last.current = pos(e); (e.target as Element).setPointerCapture(e.pointerId) }
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return
    const c = canvasRef.current!; const ctx = c.getContext('2d')!; const p = pos(e)
    ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(last.current!.x, last.current!.y); ctx.lineTo(p.x, p.y); ctx.stroke()
    last.current = p
  }
  const up = () => { drawing.current = false; const c = canvasRef.current; if (c) onChange(c.toDataURL('image/png')) }
  const clear = () => { const c = canvasRef.current; if (c) { c.getContext('2d')!.clearRect(0, 0, c.width, c.height); onChange('') } }
  return (
    <div>
      <canvas ref={canvasRef} width={520} height={120} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        className="w-full border border-gray-300 rounded-lg bg-white" style={{ height: 120, touchAction: 'none' }} />
      <button type="button" onClick={clear} className="text-[11px] text-gray-400 hover:text-gray-600 mt-1">Clear signature</button>
    </div>
  )
}

function Field({ label, value, onChange, type = 'text', hint, full }: { label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string; full?: boolean }) {
  return (
    <div className={full ? 'sm:col-span-2 flex min-w-0 flex-col' : 'flex min-w-0 flex-col'}>
      <span className="text-[10px] font-semibold uppercase tracking-[0.05em] text-gray-400 mb-1.5">{label}</span>
      <input aria-label={label} type={type} value={value} onChange={e => onChange(e.target.value)}
        className="min-w-0 w-full border border-gray-200 rounded-lg px-3 py-2 text-[13px] bg-gray-50 focus:outline-none focus:border-blue-500 focus:bg-white transition-colors" />
      {hint && <span className="text-[11px] text-gray-400 mt-1">{hint}</span>}
    </div>
  )
}
function Select({ label, value, onChange, options, hint, full }: { label: string; value: string; onChange: (v: string) => void; options: string[][]; hint?: string; full?: boolean }) {
  return (
    <div className={full ? 'sm:col-span-2 flex min-w-0 flex-col' : 'flex min-w-0 flex-col'}>
      <span className="text-[10px] font-semibold uppercase tracking-[0.05em] text-gray-400 mb-1.5">{label}</span>
      <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}
        className="min-w-0 w-full border border-gray-200 rounded-lg px-3 py-2 text-[13px] bg-gray-50 focus:outline-none focus:border-blue-500 focus:bg-white transition-colors cursor-pointer">
        <option value="">Select…</option>
        {options.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
      </select>
      {hint && <span className="text-[11px] text-gray-400 mt-1">{hint}</span>}
    </div>
  )
}

export default function OnboardingWizard({ member, editing = false, onDone }: Props) {
  const [step, setStep] = useState(1)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cert, setCert] = useState(false)
  const [missing, setMissing] = useState<string[]>([])
  const [f, setF] = useState<Record<string, string>>({
    name: member?.name || '', entity_name: member?.entity_name || '', entity_type: member?.entity_type || '', residency_status: '',
    address: member?.address || '', city: member?.city || '', state: member?.state || '', zip: member?.zip || '', country: member?.country || '',
    ap_contact_name: member?.ap_contact_name || '', ap_email: member?.ap_email || '', ap_phone: member?.ap_phone || '', payment_method: '',
    bank_name: '', account_type: '', routing_number: '', account_number: '',
    bank_id_type: '', bank_id: '', bank_address_1: '', bank_address_2: '', bank_address_3: '',
    recipient_name: '', recipient_account: '', recipient_address_1: '', recipient_address_2: '', recipient_address_3: '',
    tax_id: '', tax_id_type: '', signature_name: '',
  })
  const dirty = useRef(new Set<string>())
  const changed = dirty.current.size > 0
  const set = (k: string, v: string) => {
    dirty.current.add(k)
    setCert(false)
    setF(prev => ({ ...prev, [k]: v, ...(k === 'payment_method' ? { bank_name: '' } : {}), ...(k === 'residency_status' ? { tax_id: '', tax_id_type: '', signature_name: '' } : {}) }))
  }
  const form = FORMS[f.residency_status]

  const [sigStyle, setSigStyle] = useState('Dancing Script')
  useEffect(() => {
    const l = document.createElement('link'); l.rel = 'stylesheet'
    l.href = 'https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600&family=Great+Vibes&family=Sacramento&display=swap'
    document.head.appendChild(l)
    return () => { try { document.head.removeChild(l) } catch { /* noop */ } }
  }, [])
  const genSignature = async (nm: string, font: string): Promise<string> => {
    try {
      await (document as any).fonts.load(`56px "${font}"`)
      const c = document.createElement('canvas'); c.width = 520; c.height = 130
      const ctx = c.getContext('2d'); if (!ctx) return ''
      ctx.clearRect(0, 0, 520, 130); ctx.fillStyle = '#12123a'; ctx.font = `56px "${font}"`; ctx.textBaseline = 'middle'
      ctx.fillText(nm || '', 14, 70)
      return c.toDataURL('image/png')
    } catch { return '' }
  }

  const submit = async (mode: 'skip' | 'partial' | 'sign') => {
    if (submitting) return
    setSubmitting(true); setError(null)
    try {
      const payload: Record<string, string | Record<string, string>> = {}
      if (mode !== 'skip') {
        const ach = ['routing_number', 'account_number', 'account_type']
        for (const [key, value] of Object.entries(f)) {
          if (!value.trim() || key === 'signature_name' || (editing && !dirty.current.has(key))) continue
          if (ach.includes(key) && f.payment_method !== 'ACH') continue
          if (/^(recipient_|bank_id|bank_address)/.test(key) && f.payment_method !== 'Wire') continue
          if (key === 'bank_name' && !f.payment_method) continue
          if (key.startsWith('tax_') && mode !== 'sign') continue
          payload[key] = value.trim()
        }
        payload.__kind = editing ? 'edit' : 'onboarding'
        if (mode === 'sign') {
          if (!form || !cert || !f.signature_name.trim()) throw new Error('Confirm your tax status and signature.')
          const context = ['name', 'entity_name', 'entity_type', 'address', 'city', 'state', 'zip', 'country']
          payload.__formContext = Object.fromEntries(context.filter(key => f[key].trim() && !dirty.current.has(key)).map(key => [key, f[key].trim()]))
          const signature_image = await genSignature(f.signature_name.trim(), sigStyle)
          if (!signature_image) throw new Error('Could not create your signature. Please retry.')
          Object.assign(payload, { tax_form_type: form[0], signature_name: f.signature_name.trim(), signature_image, signed_at: new Date().toISOString(), certified: 'true' })
        }
      }
      const res = await fetch('/api/onboarding/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(mode === 'skip' ? 6000 : 45000)
      })
      const data = await res.json()
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save your details.')
      if (mode === 'skip') { onDone(); return }
      setMissing(data.missing || [])
      setStep(4)
    } catch (e: any) {
      if (mode === 'skip') { onDone(true); return }
      setError(e.message || 'Something went wrong')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen" style={{ background: '#eef1f4' }}>
      <header style={{ position: 'relative', overflow: 'hidden', background: 'linear-gradient(135deg,#1b2431,#10151c)' }}>
        <div className="absolute inset-0 pointer-events-none" style={{ background: 'repeating-linear-gradient(135deg, rgba(255,255,255,0.05) 0 1px, transparent 1px 13px)' }} />
        <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(70% 240% at 0% 0%, rgba(59,130,246,0.18), transparent 60%)' }} />
        <div className="max-w-2xl mx-auto px-5 py-4 relative flex items-center gap-3" style={{ zIndex: 1 }}>
          <svg width={22} height={22} viewBox="0 0 48 48" fill="none"><path d="M13 12 L24 35" stroke="#3b82f6" strokeWidth="5.5" strokeLinecap="round" /><path d="M24 35 L35 12" stroke="#ea8a2f" strokeWidth="5.5" strokeLinecap="round" /></svg>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ fontFamily: "'JetBrains Mono', monospace", color: '#93c5fd' }}>Onboarding · Mano CG</div>
            <div className="text-white font-extrabold text-[17px] leading-none" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>Vantage<span style={{ color: '#ea8a2f' }}>FP</span></div>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-5 py-6">
        <div className="flex gap-1.5 mb-5">
          {LABELS.map((l, i) => {
            const active = (i + 1) <= step
            return (
              <div key={l} className="flex-1 text-center">
                <div className="h-1 rounded" style={{ background: active ? '#2563eb' : '#dbe2ea' }} />
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] mt-1.5" style={{ color: active ? '#2563eb' : '#94a3b8' }}>{l}</div>
              </div>
            )
          })}
        </div>

        <div className="bg-white rounded-2xl p-6" style={{ border: '1px solid rgba(226,232,240,.8)', boxShadow: '0 20px 44px -24px rgba(15,23,42,.34), 0 2px 6px -3px rgba(15,23,42,.08)' }}>
          {error && <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-[13px]">{error}</div>}

          {step < 4 && (
            <div className="mb-5 border-b border-gray-100 pb-4 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <button disabled={submitting} className="font-semibold text-blue-700" onClick={() => editing ? onDone() : submit('skip')}>
                  {editing ? 'Cancel and return to portal' : 'Skip for now and open portal'}
                </button>
                {changed && <button disabled={submitting} className="font-semibold text-blue-700" onClick={() => submit('partial')}>Save progress</button>}
              </div>
              <p className="mt-2 text-xs text-gray-500">You can finish later from Profile. {changed ? 'Save progress before leaving. Your tax ID and signature are sent only when you sign.' : 'You can use the portal with details still outstanding.'}</p>
            </div>
          )}
          {step === 1 && (
            <>
              <div className="font-extrabold text-[18px] mb-0.5" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>Your details</div>
              <div className="text-[12.5px] text-gray-500 mb-4">{editing ? 'Enter only the details you want to update. A new tax form requires your tax status and signature.' : 'Tell us who you are. You can provide missing details later.'}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Full Name" value={f.name} onChange={v => set('name', v)} />
                <Field label="Legal Entity" value={f.entity_name} onChange={v => set('entity_name', v)} />
                <Select label="Entity Type" value={f.entity_type} onChange={v => set('entity_type', v)} options={[['LLC', 'LLC'], ['Sole Proprietor', 'Sole Proprietor'], ['Individual', 'Individual'], ['Foreign Entity', 'Foreign Entity']]} />
                <Select label="U.S. tax status" value={f.residency_status} onChange={v => set('residency_status', v)} hint="Choose your status for tax purposes, independently of your bank location." options={[['US', 'U.S. person / entity'], ['Foreign-Individual', 'Foreign — individual'], ['Foreign-Entity', 'Foreign — entity']]} />
                <Field label="Street Address" value={f.address} onChange={v => set('address', v)} full />
                <Field label="City" value={f.city} onChange={v => set('city', v)} />
                <Field label="State" value={f.state} onChange={v => set('state', v)} />
                <Field label="ZIP" value={f.zip} onChange={v => set('zip', v)} />
                <Field label="Country" value={f.country} onChange={v => set('country', v)}  />
                <Field label="AP Contact" value={f.ap_contact_name} onChange={v => set('ap_contact_name', v)} />
                <Field label="AP Email" value={f.ap_email} onChange={v => set('ap_email', v)} />
                <Field label="AP Phone" value={f.ap_phone} onChange={v => set('ap_phone', v)} />
              </div>
              <div className="flex justify-end mt-5">
                <button onClick={() => setStep(2)} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-[14px] font-bold" style={{ background: 'linear-gradient(135deg,#2563eb,#1e3a8a)' }}>Continue <ArrowRight size={15} /></button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="font-extrabold text-[18px] mb-0.5" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>Payment info</div>
              <div className="text-[12.5px] text-gray-500 mb-4">Choose where your receiving bank is located.</div>
              <div className="mb-4">
                <Select label="Receiving bank location" value={f.payment_method} onChange={v => set('payment_method', v)} options={[['ACH', 'U.S. bank including Puerto Rico — ACH'], ['Wire', 'Foreign bank — International wire']]} />
              </div>
              {f.payment_method === 'Wire' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select label="Bank ID Type" value={f.bank_id_type} onChange={v => set('bank_id_type', v)} options={[['SWIFT', 'SWIFT'], ['IBAN', 'IBAN'], ['ABA', 'ABA'], ['CLABE', 'CLABE'], ['Sort Code', 'Sort Code'], ['Other', 'Other']]} />
                  <Field label="Bank ID" value={f.bank_id} onChange={v => set('bank_id', v)} />
                  <Field label="Bank Name" value={f.bank_name} onChange={v => set('bank_name', v)} full />
                  <Field label="Bank Address 1" value={f.bank_address_1} onChange={v => set('bank_address_1', v)} />
                  <Field label="Bank Address 2" value={f.bank_address_2} onChange={v => set('bank_address_2', v)} />
                  <Field label="Bank Address 3" value={f.bank_address_3} onChange={v => set('bank_address_3', v)} full />
                  <Field label="Recipient Account / IBAN" value={f.recipient_account} onChange={v => set('recipient_account', v)} full />
                  <Field label="Recipient Name" value={f.recipient_name} onChange={v => set('recipient_name', v)} />
                  <Field label="Recipient Address 1" value={f.recipient_address_1} onChange={v => set('recipient_address_1', v)} />
                  <Field label="Recipient Address 2" value={f.recipient_address_2} onChange={v => set('recipient_address_2', v)} />
                  <Field label="Recipient Address 3" value={f.recipient_address_3} onChange={v => set('recipient_address_3', v)} />
                </div>
              ) : f.payment_method === 'ACH' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Bank Name" value={f.bank_name} onChange={v => set('bank_name', v)} />
                  <Select label="Account Type" value={f.account_type} onChange={v => set('account_type', v)} options={[['Checking', 'Checking'], ['Savings', 'Savings']]} />
                  <Field label="Routing Number" value={f.routing_number} onChange={v => set('routing_number', v)} />
                  <Field label="Account Number" value={f.account_number} onChange={v => set('account_number', v)} />
                </div>
              )}
              <div className="flex justify-between mt-5">
                <button onClick={() => setStep(1)} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-gray-500 text-[14px] font-bold bg-white border border-gray-200"><ArrowLeft size={15} /> Back</button>
                <button onClick={() => setStep(3)} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-[14px] font-bold" style={{ background: 'linear-gradient(135deg,#2563eb,#1e3a8a)' }}>Continue <ArrowRight size={15} /></button>
              </div>
            </>
          )}

          {step === 3 && !form && (
            <div className="text-sm">
              <p>Choose your tax status in Details before signing a tax form. If unsure, save your progress and contact your administrator.</p>
              <button className="mt-4 font-semibold text-blue-700" onClick={() => setStep(1)}>Return to details</button>
            </div>
          )}
          {step === 3 && form && (
            <>
              <div className="font-extrabold text-[18px] mb-0.5" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>Tax form</div>
              <div className="text-[12.5px] text-gray-500 mb-4">Selected from your tax status. Review your tax ID and sign.</div>
              <div className="flex items-center gap-3 p-3.5 rounded-xl mb-4" style={{ border: '1px solid rgba(37,99,235,.25)', background: '#eff5ff' }}>
                <div className="w-10 h-10 rounded-lg bg-white flex items-center justify-center text-blue-600" style={{ border: '1px solid rgba(37,99,235,.2)' }}><FileText size={18} /></div>
                <div>
                  <div className="font-extrabold text-[15px]" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>Form {form[0]}</div>
                  <div className="text-[11.5px] text-gray-500">{form[1]}</div>
                </div>
                <span className="ml-auto text-[9px] font-semibold uppercase tracking-[0.04em] rounded-md px-2 py-1 text-blue-600" style={{ background: 'rgba(37,99,235,.14)', border: '1px solid rgba(37,99,235,.3)', fontFamily: "'JetBrains Mono', monospace" }}>Official IRS</span>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <Select label="Tax ID Type" value={f.tax_id_type} onChange={v => set('tax_id_type', v)} options={[['EIN', 'EIN'], ['SSN', 'SSN'], ['ITIN', 'ITIN'], ['VAT', 'VAT'], ['Foreign', 'Foreign']]} />
                <Field label="Tax ID" value={f.tax_id} onChange={v => set('tax_id', v)}  />
              </div>
              <label className="flex gap-2.5 p-3 border border-gray-200 rounded-lg mb-3 cursor-pointer focus-within:ring-2"><input type="checkbox" className="sr-only" checked={cert} onChange={e => setCert(e.target.checked)} />
                <span className="w-[18px] h-[18px] rounded flex-shrink-0 mt-0.5 relative" style={{ background: cert ? '#2563eb' : '#fff', border: cert ? '2px solid #2563eb' : '2px solid #cbd5e1' }}>{cert && <Check size={12} color="#fff" style={{ position: 'absolute', top: 1, left: 1 }} />}</span>
                <span className="text-[12px] text-gray-700 leading-relaxed">Under penalties of perjury, I certify the information is true, correct, and complete, and I am the person named above.</span>
              </label>
              <div className="mb-1">
                <span className="text-[10px] font-semibold uppercase tracking-[0.05em] text-gray-400">Adopt your signature</span>
                <input value={f.signature_name} onChange={e => set('signature_name', e.target.value)} placeholder="Type your full name" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-[14px] bg-gray-50 focus:outline-none focus:border-blue-500 focus:bg-white mt-1.5 mb-2" />
                <div className="grid grid-cols-3 gap-2">
                  {['Dancing Script', 'Great Vibes', 'Sacramento'].map(fontName => (
                    <button key={fontName} type="button" onClick={() => setSigStyle(fontName)}
                      className="rounded-lg border px-2 py-3 text-center overflow-hidden" style={{ borderColor: sigStyle === fontName ? '#2563eb' : '#e2e8f0', background: sigStyle === fontName ? '#eff5ff' : '#fff' }}>
                      <span style={{ fontFamily: `'${fontName}', cursive`, fontSize: 22, color: '#12123a', whiteSpace: 'nowrap' }}>{f.signature_name || 'Your Name'}</span>
                    </button>
                  ))}
                </div>
                <div className="text-[10px] text-gray-400 mt-2">Choose a style · signed electronically · {new Date().toLocaleDateString()} · IP recorded for audit</div>
              </div>
              <div className="flex justify-between mt-5">
                <button onClick={() => setStep(2)} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-gray-500 text-[14px] font-bold bg-white border border-gray-200"><ArrowLeft size={15} /> Back</button>
                <button onClick={() => submit('sign')} disabled={!cert || !f.signature_name.trim() || !f.tax_id.trim() || !f.tax_id_type || submitting} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-[14px] font-bold disabled:opacity-40" style={{ background: 'linear-gradient(135deg,#2563eb,#1e3a8a)' }}>
                  {submitting ? <><Loader2 size={15} className="animate-spin" /> Submitting...</> : <>Sign &amp; submit <Check size={15} /></>}
                </button>
              </div>
            </>
          )}

          {step === 4 && (
            <div className="text-center py-8">
              <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4 text-emerald-700" style={{ background: 'rgba(16,185,129,.12)', border: '1px solid rgba(16,185,129,.3)' }}><Check size={30} /></div>
              <div className="font-extrabold text-[20px] mb-2" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>Details saved</div>
              <p className="text-[13.5px] text-gray-500 max-w-md mx-auto leading-relaxed">{missing.length ? 'Still needed: ' + missing.join(', ') + '. You can finish from Profile.' : 'Your details have been submitted to the admin team.'}</p>
              <button onClick={() => onDone()} className="mt-6 px-5 py-2.5 rounded-xl text-white text-[14px] font-bold" style={{ background: 'linear-gradient(135deg,#2563eb,#1e3a8a)' }}>Go to portal</button>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
