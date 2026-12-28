'use client'
import { expenseReportExportUrl, saveExpenseReportPdf } from '@/lib/expense-report-export'
import { isLumpSumCostType } from '@/lib/pooled-invoices'
import { paymentWindow, paymentTiming, inPaymentWindow, validPaymentWindow, PaymentWindowPreset } from '@/lib/payment-planning'
import { useBillingPolicies } from '@/hooks/useBillingPolicies'
import { contractorPaymentLabel, invoiceDueDate, billingPolicy, lastClosedBillingPeriod, invoiceBillingMonth, billingMonthLabel } from '@/lib/billing-periods'
import { createInvoiceStore } from '@/lib/invoice-client'
import { EXPENSE_REIMBURSEMENT } from '@/lib/trip-reimbursement'

import InvoiceFollowups from '@/components/InvoiceFollowups'
import { isOutstanding, payableBucket, statusTimestamp } from '@/lib/payables'
import PageHeader from '@/components/workspace/PageHeader'
import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  FileText, Receipt, Search, ChevronDown, ChevronUp, ChevronLeft, ChevronRight,
  CheckCircle, XCircle, Clock, DollarSign, Download, Eye, Building2,
  Loader2, X, Calendar, TrendingUp, Check,
  ExternalLink, Tag, Ban, Layers, MessageSquare, Send, Edit2, Trash2,
  User, Phone, MapPin, CreditCard, FileUp, Shield, Save, Upload, AlertCircle, Plus } from 'lucide-react'
import { createClient } from '@supabase/supabase-js'
import OnboardingReview from './OnboardingReview'

const supabase = createClient(
  'https://jmahfgpbtjeomuepfozf.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImptYWhmZ3BidGplb211ZXBmb3pmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU0OTAxNzcsImV4cCI6MjA4MTA2NjE3N30.3SVDvWCGIYYHV57BpKjpDJVCZLKzuRv8B_VietQDxUQ'
)

async function onboardingRequest(endpoint: 'reveal' | 'doc-url', body: Record<string, string>) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Sign in required')
  const response = await fetch('/api/onboarding/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error('Request failed')
  return response.json()
}

function WireValue({ contractorId, field, label }: {
  contractorId: string; field: 'bank_id' | 'recipient_account'; label: string
}) {
  const [value, setValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (value === null) return
    const timer = setTimeout(() => setValue(null), 30000)
    return () => clearTimeout(timer)
  }, [value])
  const toggle = async () => {
    if (value !== null) { setValue(null); return }
    setBusy(true)
    setFailed(false)
    try {
      const result = await onboardingRequest('reveal', { contractorId, field })
      setValue(result.value || 'Not provided')
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <div className="min-w-0">
    <dt className="text-xs text-gray-500">{label}</dt>
    <dd className="break-all">{failed ? 'Unable to load' : value ?? '••••••'}
      <button type="button" disabled={busy} onClick={toggle} className="ml-2 text-xs text-blue-700">
        {busy ? 'Loading…' : value === null ? 'Show' : 'Hide'}
      </button>
    </dd>
  </div>
}

const THEME = {
  card: 'bg-white border-gray-200',
  cardHover: 'hover:bg-gray-50',
  border: 'border-gray-200',
  textPrimary: 'text-gray-900',
  textSecondary: 'text-gray-600',
  textMuted: 'text-gray-500',
  textDim: 'text-gray-400',
}

// ============ TYPES ============
const invoiceStore = createInvoiceStore(supabase, false)

interface ContractorInvoice {
  id: string; team_member_id: string; invoice_number: string; invoice_date: string
  invoice_purpose?: string; trip_report_id?: string | null; payment_group?: string; payment_basis?: string; client_payment_received_on?: string | null; client_payment_note?: string | null; due_date: string; period_start: string; period_end: string; total_amount: number
  client_invoice_date?: string | null; client_net_days?: number | null; billing_snapshot?: any; status: string; payment_terms: string; receipt_url: string | null; notes: string | null
  submitted_at: string; reviewed_at: string | null; paid_at: string | null
  client_id?: string | null
  contractor_invoice_lines: InvoiceLine[]
}
interface InvoiceLine {
  id: string; invoice_id: string; client_id: string; project_id: string | null
  description: string; hours: number | null; rate: number | null; amount: number; allocation_pct: number | null
}
interface ContractorExpense {
  id: string; team_member_id: string; project_id: string | null; client_id: string | null
  date: string; category: string; description: string; amount: number; receipt_url: string | null
  status: string; submitted_at: string; reviewed_at: string | null; notes: string | null; is_billable: boolean | null
  report_id?: string | null; currency?: string | null; original_amount?: number | null; fx_rate?: number | null
}
interface TeamMember {
  id: string; name: string; email: string
  status?: string; cost_type?:string
  phone?: string; address?: string; city?: string; state?: string; zip?: string; country?: string
  bank_name?: string; routing_number?: string; account_number?: string; account_type?: string
  swift_code?: string; iban?: string; bank_address?: string; intermediary_bank?: string
  nda_url?: string; mspa_url?: string; psa_schedule_url?: string; w9_url?: string; w8ben_url?: string; w8bene_url?: string
  payment_method?: string; bank_id_type?: string; recipient_name?: string
  bank_address_1?: string; bank_address_2?: string; bank_address_3?: string
  recipient_address_1?: string; recipient_address_2?: string; recipient_address_3?: string
  nda_expires?: string; mspa_expires?: string; psa_expires?: string
}
interface Client { id: string; name: string }
interface Project { id: string; name: string; client_id: string }

// ============ HELPERS ============
const fmt$ = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v)
const fmtExpenseAmount = (value: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(value)
const fmtDate = (d: string) => { if (!d) return '—'; return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) }
const fmtDateS = (d: string) => { if (!d) return '—'; return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }

// ============ 5-STATUS WORKFLOW ============
const ALL_STATUSES = ['pending', 'approved', 'scheduled', 'paid', 'rejected'] as const
const STATUS_CFG: Record<string, { label: string; bg: string; text: string; border: string; selectBg: string; icon: any }> = {
  submitted: { label: 'Pending', bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', selectBg: '#fffbeb', icon: Clock },
  pending: { label: 'Pending', bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', selectBg: '#fffbeb', icon: Clock },
  approved: { label: 'Approved', bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200', selectBg: '#eff6ff', icon: CheckCircle },
  scheduled: { label: 'Scheduled', bg: 'bg-purple-50', text: 'text-purple-700', border: 'border-purple-200', selectBg: '#faf5ff', icon: Calendar },
  paid: { label: 'Paid', bg: 'bg-emerald-50', text: 'text-emerald-600', border: 'border-emerald-200', selectBg: '#ecfdf5', icon: DollarSign },
  rejected: { label: 'Rejected', bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', selectBg: '#fef2f2', icon: XCircle },
}

const EXPENSE_CATEGORIES: Record<string, string> = {
  travel: 'Travel', hotel: 'Hotel', meal: 'Meal', transportation: 'Transportation',
  software_equipment: 'Software / Equipment', materials: 'Materials', software: 'Software',
  meals: 'Meals', equipment: 'Equipment', other: 'Other',
}

const OVERHEAD_NAMES = ['mano cg', 'mano cg llc', 'manogc', 'mano']
const isOverhead = (name?: string) => name ? OVERHEAD_NAMES.some(n => name.toLowerCase().includes(n)) : false

// ============ COMPONENTS ============

function StatusDropdown({ status, onChange, disabled }: { status: string; onChange: (s: string) => void; disabled?: boolean }) {
  const cfg = STATUS_CFG[status] || STATUS_CFG.pending
  return (
    <select
      value={status === 'submitted' ? 'pending' : status}
      onChange={e => onChange(e.target.value)}
      disabled={disabled}
      className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors disabled:opacity-50 ${cfg.bg} ${cfg.text} ${cfg.border}`}
      style={{ backgroundColor: cfg.selectBg }}
    >
      {ALL_STATUSES.map(s => (
        <option key={s} value={s}>{STATUS_CFG[s].label}</option>
      ))}
    </select>
  )
}

function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CFG[status] || STATUS_CFG.pending
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.bg} ${cfg.text} ${cfg.border}`}>
      <cfg.icon size={10} />{cfg.label}
    </span>
  )
}

function BillableBadge({ isBillable, isOH }: { isBillable: boolean; isOH: boolean }) {
  if (isOH && !isBillable) return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-500 border border-gray-200 uppercase tracking-wide">
      <Building2 size={9} /> Overhead
    </span>
  )
  if (isBillable) return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#fbe8d3] text-[#c2660c] border border-[#f0c39a] uppercase tracking-wide">
      <Tag size={9} /> Billable
    </span>
  )
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-50 text-gray-400 border border-gray-200 uppercase tracking-wide">
      <Ban size={9} /> Non-billable
    </span>
  )
}

function MetricCard({ label, value, sub, icon: Icon, accentColor = '#2563eb', highlight = false }: {
  label: string; value: string; sub?: string; icon: any; accentColor?: string; highlight?: boolean
}) {
  return (
    <div className={`relative p-4 rounded-2xl border overflow-hidden shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-[0_16px_34px_-22px_rgba(15,23,42,0.4)] ${highlight ? 'bg-amber-50/40 border-amber-200' : 'bg-white border-[#e2e8f0]'}`}>
      <div className="absolute top-0 left-0 right-0 h-[2px] z-10" style={{ background: `linear-gradient(90deg,${accentColor},transparent)` }} />
      <div className="absolute inset-0 pointer-events-none" style={{ background: 'repeating-linear-gradient(135deg, rgba(15,23,42,0.022) 0 1px, transparent 1px 12px)' }} />
      <div className="absolute inset-0 pointer-events-none" style={{ background: `radial-gradient(120% 100% at 100% 0%, ${accentColor}14, transparent 58%)` }} />
      <div className="relative">
        <div className="flex items-center justify-between mb-1.5">
          <span className={`text-[10px] font-bold uppercase tracking-[0.07em] ${highlight ? 'text-amber-600' : 'text-slate-400'}`}>{label}</span>
          <Icon size={15} style={{ color: accentColor }} />
        </div>
        <p className="text-[24px] font-extrabold vN text-slate-900 leading-none" style={{ fontFamily: "'Archivo', system-ui, sans-serif" }}>{value}</p>
        {sub && <p className={`text-xs mt-1.5 ${highlight ? 'text-amber-600' : 'text-slate-400'}`}>{sub}</p>}
      </div>
    </div>
  )
}

const selClass = (active: boolean) =>
  `px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 transition-colors cursor-pointer ${
    active ? 'bg-blue-50 border-blue-300 text-blue-800' : 'bg-white border-gray-200 text-gray-700'
  }`

function getRowBorder(status: string): string {
  if (status === 'submitted' || status === 'pending') return 'border-l-2 border-l-amber-400'
  if (status === 'approved') return 'border-l-2 border-l-blue-400'
  if (status === 'scheduled') return 'border-l-2 border-l-purple-400'
  if (status === 'paid') return 'border-l-2 border-l-emerald-400'
  if (status === 'rejected') return 'border-l-2 border-l-red-300'
  return 'border-l-2 border-l-transparent'
}

// ============ GROUPING ENGINE ============
type GroupDimension = 'none' | 'client' | 'status' | 'contractor'

interface GroupNode {
  key: string
  label: string
  sublabel?: string
  isOverhead?: boolean
  total: number
  count: number
  pendingCount: number
  children: GroupNode[]
  items: any[]
}

function buildGroups(
  items: any[],
  dimensions: GroupDimension[],
  resolvers: {
    client: (item: any) => { id: string; name: string }
    contractor: (item: any) => { id: string; name: string }
    status: (item: any) => string
    amount: (item: any) => number
  }
): GroupNode[] {
  const filtered: GroupDimension[] = dimensions.filter(d => d !== 'none')
  if (filtered.length === 0) {
    return [{ key: '_all', label: '', total: items.reduce((s, i) => s + resolvers.amount(i), 0), count: items.length, pendingCount: items.filter(i => ['pending', 'submitted'].includes(resolvers.status(i))).length, children: [], items }]
  }
  const [dim, ...rest] = filtered

  const groups: Record<string, { label: string; isOverhead?: boolean; items: any[] }> = {}
  items.forEach(item => {
    let key: string, label: string, oh = false
    if (dim === 'client') {
      const c = resolvers.client(item); key = c.id || '_unassigned'; label = c.name || 'Unassigned'; oh = isOverhead(label)
    } else if (dim === 'contractor') {
      const c = resolvers.contractor(item); key = c.id || '_unknown'; label = c.name || 'Unknown'
    } else {
      const s = resolvers.status(item); key = s === 'submitted' ? 'pending' : s; label = STATUS_CFG[key]?.label || key
    }
    if (!groups[key]) groups[key] = { label, isOverhead: oh, items: [] }
    groups[key].items.push(item)
  })

  return Object.entries(groups)
    .map(([key, g]) => {
      const total = g.items.reduce((s, i) => s + resolvers.amount(i), 0)
      const pendingCount = g.items.filter(i => ['pending', 'submitted'].includes(resolvers.status(i))).length
      const children = rest.length > 0 ? buildGroups(g.items, rest, resolvers) : []
      return { key, label: g.label, isOverhead: g.isOverhead, total, count: g.items.length, pendingCount, children, items: rest.length > 0 ? [] : g.items }
    })
    .sort((a, b) => {
      if (a.isOverhead && !b.isOverhead) return 1
      if (!a.isOverhead && b.isOverhead) return -1
      if (dim === 'status') {
        const order = ['pending', 'approved', 'scheduled', 'paid', 'rejected']
        return order.indexOf(a.key) - order.indexOf(b.key)
      }
      return b.total - a.total
    })
}

// ============ GROUP ACCORDION ============
function GroupAccordion({ node, depth, collapsed, onToggle, renderItems }: {
  node: GroupNode; depth: number; collapsed: Set<string>; onToggle: (k: string) => void; renderItems: (items: any[]) => React.ReactNode
}) {
  const isOpen = !collapsed.has(node.key)
  const indent = depth > 0
  const cfg = STATUS_CFG[node.key]
  const statusColor = cfg ? { bg: cfg.bg, text: cfg.text, border: cfg.border } : null

  return (
    <div className={`bg-white border border-gray-200 rounded-xl overflow-x-auto shadow-sm ${indent ? 'ml-4 mt-2' : ''}`}>
      <button onClick={() => onToggle(node.key)} className="w-full flex items-center justify-between px-5 py-3 hover:bg-gray-50 transition-colors">
        <div className="flex items-center gap-3">
          {isOpen ? <ChevronDown size={15} className="text-gray-400" /> : <ChevronRight size={15} className="text-gray-400" />}
          {statusColor ? (
            <span className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${statusColor.bg} ${statusColor.text} ${statusColor.border}`}>
              {node.label}
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold ${node.isOverhead ? 'bg-gray-100 text-gray-500' : 'bg-blue-50 text-blue-700'}`}>
                {node.label.charAt(0).toUpperCase()}
              </div>
              <span className="text-gray-900 text-sm font-semibold">{node.label}</span>
              {node.isOverhead && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 uppercase">Overhead</span>}
            </div>
          )}
          <span className="text-gray-400 text-xs">{node.count} item{node.count !== 1 ? 's' : ''}</span>
          {node.pendingCount > 0 && (
            <span className="text-amber-700 text-[10px] font-semibold bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
              {node.pendingCount} pending
            </span>
          )}
        </div>
        <span className="text-gray-900 text-sm font-semibold vN">{fmt$(node.total)}</span>
      </button>
      {isOpen && (
        <>
          {node.children.length > 0 ? (
            <div className="px-2 pb-2">
              {node.children.map(child => (
                <GroupAccordion key={child.key} node={child} depth={depth + 1} collapsed={collapsed} onToggle={onToggle} renderItems={renderItems} />
              ))}
            </div>
          ) : (
            renderItems(node.items)
          )}
        </>
      )}
    </div>
  )
}

// ============ GROUP-BY SELECTOR ============
function GroupBySelector({ dimensions, onChange }: { dimensions: GroupDimension[]; onChange: (d: GroupDimension[]) => void }) {
  const options: { id: GroupDimension; label: string }[] = [
    { id: 'client', label: 'Client' },
    { id: 'status', label: 'Status' },
    { id: 'contractor', label: 'Contractor' },
  ]
  const activeDims: GroupDimension[] = dimensions.filter(d => d !== 'none')

  const addDim = (dim: GroupDimension) => {
    if (activeDims.includes(dim)) return
    onChange([...activeDims, dim])
  }
  const removeDim = (idx: number) => {
    const next = [...activeDims]
    next.splice(idx, 1)
    onChange(next.length > 0 ? next : ['none'])
  }
  const clearAll = () => onChange(['none'])

  return (
    <div className="flex items-center gap-1.5">
      <Layers size={13} className="text-gray-400" />
      <span className="text-[10px] text-gray-400 uppercase tracking-wider font-medium">Group:</span>
      {activeDims.length === 0 ? (
        <span className="text-xs text-gray-400 italic">None</span>
      ) : (
        activeDims.map((dim, i) => (
          <span key={dim} className="inline-flex items-center gap-1">
            {i > 0 && <span className="text-gray-300 text-xs">›</span>}
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200">
              {options.find(o => o.id === dim)?.label}
              <button onClick={() => removeDim(i)} className="hover:text-red-500 ml-0.5"><X size={10} /></button>
            </span>
          </span>
        ))
      )}
      {activeDims.length < 3 && (
        <div className="flex items-center gap-0.5 ml-1">
          {options.filter(o => !activeDims.includes(o.id)).map(o => (
            <button key={o.id} onClick={() => addDim(o.id)}
              className="px-2 py-0.5 rounded-md text-[10px] font-medium text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors border border-transparent hover:border-gray-200">
              + {o.label}
            </button>
          ))}
        </div>
      )}
      {activeDims.length > 0 && (
        <button onClick={clearAll} className="text-[10px] text-gray-400 hover:text-gray-600 ml-1">Clear</button>
      )}
    </div>
  )
}

// ============ MAIN COMPONENT ============
export default function ContractorManagement() {
  const [activeTab, setActiveTab] = useState<'invoices' | 'expenses' | 'contractors'>('invoices')
  const [loading, setLoading] = useState(true)
  const [invoices, setInvoices] = useState<ContractorInvoice[]>([])
  const [expenses, setExpenses] = useState<ContractorExpense[]>([])
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])

  // Filters
  const [searchQuery, setSearchQuery] = useState('')
  const [invoiceView, setInvoiceView] = useState<'window' | 'pooled' | 'review' | 'outstanding' | 'overdue' | 'history'>('history')
  const [pooledAllPeriods,setPooledAllPeriods]=useState(false)
  const [paymentPreset,setPaymentPreset]=useState<PaymentWindowPreset>('month')
  const [paymentDates,setPaymentDates]=useState(()=>paymentWindow('month'))
  const paymentWindowValid=validPaymentWindow(paymentDates.start,paymentDates.end)
  const [statusEvents, setStatusEvents] = useState<any[]>([])
  const [invoiceError, setInvoiceError] = useState('')
  const readStatusEvents = async () => {
    const all: any[] = []
    for (let offset=0;offset<20000;offset+=500) {
      const result = await supabase.from('contractor_invoice_status_events').select('*').order('changed_at', { ascending: true }).order('id').range(offset,offset+499)
      if (result.error) return {data:null,error:result.error}
      all.push(...(result.data || []))
      if (!result.data || result.data.length<500) return {data:all,error:null}
    }
    return {data:null,error:{message:'Status history is too large to load.'}}
  }
  const [paymentStage,setPaymentStage]=useState('all')
  const [filterStatus, setFilterStatus] = useState('all')
  const [filterMember, setFilterMember] = useState('all')
  const [filterClient, setFilterClient] = useState('all')

  // Date range
  const [dateRange, setDateRange] = useState<'month' | 'quarter' | 'year' | 'all'>('month')
  const [refDate, setRefDate] = useState(new Date())
  const [invoiceRefDate, setInvoiceRefDate] = useState(() => new Date(lastClosedBillingPeriod(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Puerto_Rico' })).end + 'T12:00:00'))

  // Grouping
  const [invGroupDims, setInvGroupDims] = useState<GroupDimension[]>(['none'])
  const [expGroupDims, setExpGroupDims] = useState<GroupDimension[]>(['client'])

  // Accordion collapse state
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const toggleCollapse = (key: string) => setCollapsed(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })

  // Invoice detail expansion
  const [expandedInvoice, setExpandedInvoice] = useState<string | null>(null)

  // Attachment preview
  const [previewFiles, setPreviewFiles] = useState<string[]>([])
  const [previewIndex, setPreviewIndex] = useState(0)
  const previewUrl = previewFiles.length > 0 ? previewFiles[previewIndex] : null

  // Processing
  const [processing, setProcessing] = useState<string | null>(null)

  // Rejection modal
  const [rejectModal, setRejectModal] = useState<{ id: string; type: 'invoice' | 'expense'; label: string } | null>(null)
  const [rejectNotes, setRejectNotes] = useState('')

  // Edit modal
  const [editInvoice, setEditInvoice] = useState<ContractorInvoice | null>(null)
  const [editExpense, setEditExpense] = useState<ContractorExpense | null>(null)
  const [editForm, setEditForm] = useState<Record<string, any>>({})
  const [saving, setSaving] = useState(false)

  // Profile drawer
  const [profileMember, setProfileMember] = useState<TeamMember | null>(null)
  const [profileForm, setProfileForm] = useState<Partial<TeamMember>>({})
  const [showBank, setShowBank] = useState(false)
  const [docViewUrl, setDocViewUrl] = useState<string | null>(null)

  // ============ EXPENSE REPORT REVIEW (5a) ============
  const [expenseReports, setExpenseReports] = useState<any[]>([])
  const [reportBusy, setReportBusy] = useState<string | null>(null)
  const [reportBillable, setReportBillable] = useState<Record<string, boolean>>({})
  const [reportRejectId, setReportRejectId] = useState<string | null>(null)
  const [reportRejectNote, setReportRejectNote] = useState('')
  const [reportError, setReportError] = useState<string | null>(null)
  const [pdfBusy, setPdfBusy] = useState<string | null>(null)
  const [showDecidedReports, setShowDecidedReports] = useState(true)
  const [contractorFilter, setContractorFilter] = useState<'all' | 'needs_tax' | 'needs_profile' | 'complete'>('all')
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileUploading, setProfileUploading] = useState<string | null>(null)

  // Delete confirmation
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; type: 'invoice' | 'expense'; label: string } | null>(null)

  // ============ ADMIN ADD-ON-BEHALF (emailed invoices/expenses) ============
  // Records land in the SAME tables the portal reads, status 'submitted' (same
  // as a contractor entry), tagged entered_by='admin', and fire the same
  // submission email the contractor would get from their own portal entry.
  const emptyAdd = { pooled_lump_sum:false, team_member_id: '', client_id: '', project_id: '', invoice_number: '', period_start: '', period_end: '', date: new Date().toLocaleDateString('en-CA'), category: 'mixed', description: '', amount: '', payment_terms: 'Net 30', notes: '', is_billable: true, file: null as File | null }
  const [addModal, setAddModal] = useState<'invoice' | 'expense' | null>(null)
  const {policies:billingPolicies,loading:billingLoading,error:billingError}=useBillingPolicies()
  const [addForm, setAddForm] = useState(emptyAdd)
  const addInvoicePolicy=billingPolicy(billingPolicies,addForm.client_id,addForm.project_id)
  const [addSaving, setAddSaving] = useState(false)
  const openAdd = (kind: 'invoice' | 'expense') => { setAddForm(emptyAdd); setAddModal(kind) }

  const resolvedCompanyId = () =>
    (invoices[0] as any)?.company_id || (expenses[0] as any)?.company_id || 'a1b2c3d4-0000-4000-a000-000000000001'

  const uploadAddFile = async (kind: string): Promise<string | null> => {
    if (!addForm.file) return null
    const ext = addForm.file.name.split('.').pop() || 'pdf'
    const path = `admin-uploads/${addForm.team_member_id}/${kind}_${Date.now()}.${ext}`
    const { data, error } = await supabase.storage.from('contractor-uploads').upload(path, addForm.file, { contentType: addForm.file.type, upsert: true })
    if (error) throw new Error(`File upload failed: ${error.message}`)
    return data.path
  }

  const saveAddInvoice = async () => {
    if (!addForm.team_member_id || !addForm.invoice_number || !addForm.period_start || !addForm.period_end || !parseFloat(addForm.amount)) {
      alert('Contractor, invoice #, period, and amount are required.'); return
    }
    setAddSaving(true)
    try {
      if(billingLoading || billingError) throw new Error(billingError || 'Wait for billing settings to load.')
      const receiptUrl = await uploadAddFile('inv')
      const dueIso = invoiceDueDate(addForm.date, parseInt(addForm.payment_terms.match(/\d+/)?.[0] || '30',10))
      const amount = Math.round(parseFloat(addForm.amount) * 100) / 100
      const { data: inv, error } = await invoiceStore.from('contractor_invoices').insert({
        team_member_id: addForm.team_member_id, invoice_number: addForm.invoice_number,
        payment_group:addForm.pooled_lump_sum?'pooled_lump_sum':'client',invoice_date: addForm.date, due_date: dueIso, billing_project_id: addForm.project_id || null,
        period_start: addForm.period_start, period_end: addForm.period_end,
        total_amount: amount, payment_terms: addForm.payment_terms,
        receipt_url: receiptUrl, notes: addForm.notes || null, status: 'submitted',
        company_id: resolvedCompanyId(),
        client_id: addForm.client_id || null,
        entered_by: 'admin',
      }).select('*, contractor_invoice_lines(*)').single()
      if (error || !inv) throw error || new Error('Insert failed')
      if (addForm.client_id && !addForm.pooled_lump_sum) {
        await invoiceStore.from('contractor_invoice_lines').insert({
          invoice_id: inv.id, client_id: addForm.client_id, project_id: addForm.project_id || null,
          description: 'Invoice (entered by admin)', hours: 0, rate: 0, amount, allocation_pct: 100,
        })
      }
      sendNotification('invoice', inv.id, 'submitted')
      setInvoices(prev => [inv, ...prev])
      setAddModal(null)
    } catch (err: any) { alert(`Error: ${err.message}`) } finally { setAddSaving(false) }
  }

  const saveAddExpense = async () => {
    if (!addForm.team_member_id || !addForm.description || !parseFloat(addForm.amount)) {
      alert('Contractor, description, and amount are required.'); return
    }
    setAddSaving(true)
    try {
      const receiptUrl = await uploadAddFile('exp')
      const { data: exp, error } = await supabase.from('contractor_expenses').insert({
        team_member_id: addForm.team_member_id, date: addForm.date, category: addForm.category,
        description: addForm.description, amount: Math.round(parseFloat(addForm.amount) * 100) / 100,
        project_id: addForm.project_id || null, client_id: addForm.client_id || null,
        receipt_url: receiptUrl, is_billable: addForm.is_billable, status: 'submitted',
        company_id: resolvedCompanyId(),
        entered_by: 'admin',
      }).select().single()
      if (error || !exp) throw error || new Error('Insert failed')
      sendNotification('expense', exp.id, 'submitted')
      setExpenses(prev => [{ ...exp, is_billable: exp.is_billable ?? addForm.is_billable }, ...prev])
      setAddModal(null)
    } catch (err: any) { alert(`Error: ${err.message}`) } finally { setAddSaving(false) }
  }

  // Fire-and-forget notification
  const sendNotification = async (type: 'invoice' | 'expense', id: string, status: string, notes?: string, paidDate?: string, paymentMethod?: string) => {
    const { data: authData } = await supabase.auth.getSession()
    fetch('/api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authData.session?.access_token || ''}` },
      body: JSON.stringify({ type, id, status, notes, paidDate, paymentMethod }),
    }).catch(err => console.warn('Notification failed (non-blocking):', err))
  }

  const ADMIN_CHIP = (
    <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-600 shrink-0" title="Entered by admin on the contractor's behalf">ADMIN</span>
  )

  const memberMap = useMemo(() => { const m: Record<string, string> = {}; teamMembers.forEach(t => { m[t.id] = t.name }); return m }, [teamMembers])
  const clientMap = useMemo(() => { const m: Record<string, string> = {}; clients.forEach(c => { m[c.id] = c.name }); return m }, [clients])

  // Date range
  const dateFilter = useMemo(() => {
    const d = activeTab === 'invoices' ? invoiceRefDate : refDate
    if (dateRange === 'month') {
      const s = new Date(d.getFullYear(), d.getMonth(), 1); const e = new Date(d.getFullYear(), d.getMonth() + 1, 0)
      return { start: s.toISOString().split('T')[0], end: e.toISOString().split('T')[0], label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) }
    }
    if (dateRange === 'quarter') {
      const q = Math.floor(d.getMonth() / 3); const s = new Date(d.getFullYear(), q * 3, 1); const e = new Date(d.getFullYear(), q * 3 + 3, 0)
      return { start: s.toISOString().split('T')[0], end: e.toISOString().split('T')[0], label: `Q${q + 1} ${d.getFullYear()}` }
    }
    if (dateRange === 'year') return { start: `${d.getFullYear()}-01-01`, end: `${d.getFullYear()}-12-31`, label: `${d.getFullYear()}` }
    return { start: '2020-01-01', end: '2099-12-31', label: 'All Time' }
  }, [dateRange, refDate, invoiceRefDate, activeTab])

  const navigateDate = (dir: -1 | 1) => {
    const d = new Date(activeTab === 'invoices' ? invoiceRefDate : refDate)
    if (dateRange === 'month') d.setMonth(d.getMonth() + dir, 1)
    else if (dateRange === 'quarter') d.setMonth(d.getMonth() + dir * 3, 1)
    else if (dateRange === 'year') d.setFullYear(d.getFullYear() + dir)
    if (activeTab === 'invoices') setInvoiceRefDate(d)
    else setRefDate(d)
  }

  const hasActiveFilters = paymentStage!=='all' || filterStatus !== 'all' || filterMember !== 'all' || filterClient !== 'all' || searchQuery !== ''
  const clearFilters = () => { setPaymentStage('all');setSearchQuery(''); setFilterStatus('all'); setFilterMember('all'); setFilterClient('all') }

  const changeInvoiceStatusFilter = (status: string) => {
    setFilterStatus(status)
    if (status === 'paid' || status === 'rejected') {
      // Closed invoices live in history, never in an outstanding payment queue.
      // On entry, discard the hidden history period and open-payment stage.
      if (invoiceView !== 'history') setDateRange('all')
      setInvoiceView('history')
      setPaymentStage('all')
    }
  }

  const openPaymentWindow = () => {
    setInvoiceView('window')
    if (filterStatus === 'paid' || filterStatus === 'rejected') setFilterStatus('all')
  }

  // ============ LOAD DATA ============
  useEffect(() => {
    const load = async () => {
      setLoading(true)
      const [invRes, expRes, teamRes, clientRes, projRes] = await Promise.all([
        invoiceStore.from('contractor_invoices').select('*, contractor_invoice_lines(*)').order('submitted_at', { ascending: false }),
        supabase.from('contractor_expenses').select('*').order('date', { ascending: false }),
        supabase.from('team_members').select('id, name, email, status, phone, address, city, state, zip, country, bank_name, routing_number, account_number, account_type, swift_code, iban, bank_address, intermediary_bank, nda_url, mspa_url, psa_schedule_url, w9_url, w8ben_url, w8bene_url, payment_method, bank_id_type, recipient_name, bank_address_1, bank_address_2, bank_address_3, recipient_address_1, recipient_address_2, recipient_address_3, nda_expires, mspa_expires, psa_expires, onboarding_status').order('name'),
        supabase.from('clients').select('id, name'),
        supabase.from('projects').select('id, name, client_id'),
      ])
      if (invRes.error) setInvoiceError(invRes.error.message)
      setInvoices(invRes.data || [])
      const { data: events, error: eventError } = await readStatusEvents()
      if (eventError) setInvoiceError('Status history could not be loaded. Refresh before changing invoices.')
      setStatusEvents(events || [])
      const rawExp = expRes.data || []; const cl = clientRes.data || []
      setExpenses(rawExp.map((e: any) => ({
        ...e,
        is_billable: e.is_billable !== null && e.is_billable !== undefined
          ? e.is_billable
          : (e.client_id ? !isOverhead(cl.find((c: any) => c.id === e.client_id)?.name) : false)
      })))
      setTeamMembers(teamRes.data || [])
      setClients(cl)
      setProjects(projRes.data || [])
      setLoading(false)
    }
    load()
  }, [])

  // ============ FILTERED DATA ============
  const serviceInvoices = useMemo(() => invoices.filter(inv => inv.invoice_purpose !== EXPENSE_REIMBURSEMENT), [invoices])
  const invoiceById = useMemo(() => new Map(invoices.map(invoice => [invoice.id, invoice])), [invoices])
  const filteredInvoices = useMemo(() => {
    let r = [...serviceInvoices]
    if (invoiceView === 'history' && dateRange !== 'all') r = r.filter(inv => invoiceBillingMonth(inv) >= dateFilter.start.slice(0,7) && invoiceBillingMonth(inv) <= dateFilter.end.slice(0,7))
    if (invoiceView !== 'history') r = r.filter(isOutstanding)
    if (invoiceView === 'window' || invoiceView==='overdue' || invoiceView==='review') r=r.filter(inv=>inv.payment_group!=='pooled_lump_sum')
    if (invoiceView === 'pooled') r=r.filter(inv=>inv.payment_group==='pooled_lump_sum' && (pooledAllPeriods || inPaymentWindow(inv,billingPolicies,paymentDates.start,paymentDates.end)))
    if (invoiceView === 'window') r = r.filter(inv=>inPaymentWindow(inv,billingPolicies,paymentDates.start,paymentDates.end))
    if (invoiceView === 'review') r = r.filter(inv=>paymentTiming(inv,billingPolicies).needsReview)
    if (invoiceView === 'overdue') r = r.filter(inv => {const timing=paymentTiming(inv,billingPolicies);return !!timing.latest && timing.latest<paymentDates.start && !timing.unscheduledFunds})
    if (paymentStage === 'awaiting_client_payment') r = r.filter(inv=>{const t=paymentTiming(inv,billingPolicies);return isOutstanding(inv) && t.conditional && !inv.client_payment_received_on && !t.mixed})
    if (paymentStage === 'ready_to_schedule') r = r.filter(inv=>{const t=paymentTiming(inv,billingPolicies);return isOutstanding(inv) && t.ready && !t.mixed && !!t.clientId})
    if (searchQuery) { const q = searchQuery.toLowerCase(); r = r.filter(inv => inv.invoice_number.toLowerCase().includes(q) || (memberMap[inv.team_member_id] || '').toLowerCase().includes(q)) }
    if (filterStatus !== 'all') r = r.filter(inv => filterStatus === 'pending' ? ['submitted', 'pending'].includes(inv.status) : inv.status === filterStatus)
    if (filterMember !== 'all') r = r.filter(inv => inv.team_member_id === filterMember)
    if (filterClient !== 'all') r = r.filter(inv => inv.client_id === filterClient || inv.contractor_invoice_lines?.some((l: any) => l.client_id === filterClient))
    return invoiceView === 'history'
      ? r.sort((a,b) => invoiceBillingMonth(b).localeCompare(invoiceBillingMonth(a)) || (b.submitted_at || '').localeCompare(a.submitted_at || ''))
      : r.sort((a,b) => (paymentTiming(a,billingPolicies).date || '9999').localeCompare(paymentTiming(b,billingPolicies).date || '9999'))
  }, [invoiceView, serviceInvoices, dateFilter, dateRange, billingPolicies, paymentDates.start, paymentDates.end, pooledAllPeriods, paymentStage, searchQuery, filterStatus, filterMember, filterClient, memberMap])

  const filteredExpenses = useMemo(() => {
    // Drafts are private to contractors until they submit a report —
    // they must never appear in any admin view, regardless of filters.
    let r = expenses.filter(e => e.status !== 'draft' && !e.report_id)
    if (dateRange !== 'all') r = r.filter(e => {
      // The review queue never hides: anything awaiting a decision
      // stays visible in every period view. Only reviewed items
      // (approved / paid / rejected) respect the date filter.
      if (e.status === 'submitted' || e.status === 'pending') return true
      const d = (e.date || '').split('T')[0]
      return d >= dateFilter.start && d <= dateFilter.end
    })
    if (searchQuery) { const q = searchQuery.toLowerCase(); r = r.filter(e => e.description.toLowerCase().includes(q) || (memberMap[e.team_member_id] || '').toLowerCase().includes(q)) }
    if (filterStatus === 'all') r = r.filter(e => e.status !== 'rejected')
    else r = r.filter(e => e.status === filterStatus)
    if (filterMember !== 'all') r = r.filter(e => e.team_member_id === filterMember)
    if (filterClient !== 'all') r = r.filter(e => e.client_id === filterClient)
    return r
  }, [expenses, dateFilter, dateRange, searchQuery, filterStatus, filterMember, filterClient, memberMap])

  const reportsView = useMemo(() => expenseReports.filter(report => report.status !== 'draft').map(report => {
    const lines = expenses.filter(expense => expense.report_id === report.id)
    const invoice = invoiceById.get(report.invoice_id)
    const payable = invoice?.invoice_purpose === EXPENSE_REIMBURSEMENT ? invoice : undefined
    const needsReconciliation = report.status === 'approved' && !invoice && lines.some(line => line.status === 'paid')
    const status = needsReconciliation ? 'reconciliation' : payable?.status || report.status
    const total = lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100
    return { ...report, lines, invoice, payable, needsReconciliation, displayStatus: status, total }
  }).filter(report => {
    if (filterMember !== 'all' && report.team_member_id !== filterMember) return false
    if (filterClient !== 'all' && report.client_id !== filterClient) return false
    const search = searchQuery.trim().toLowerCase()
    if (search && ![report.title, memberMap[report.team_member_id], clientMap[report.client_id], report.invoice?.invoice_number]
      .some(value => value?.toLowerCase().includes(search))) return false
    const status = ['pending', 'submitted'].includes(report.displayStatus) ? 'pending' : report.displayStatus
    if (filterStatus !== 'all' && filterStatus !== status) return false
    const date = report.trip_start || report.submitted_at?.slice(0, 10)
    return dateRange === 'all' || status === 'pending' || (date >= dateFilter.start && date <= dateFilter.end)
  }), [expenseReports, expenses, invoiceById, filterMember, filterClient, searchQuery, filterStatus, memberMap, clientMap, dateRange, dateFilter])

  // ============ GROUPED DATA ============
  const invResolvers = useMemo(() => ({
    client: (inv: ContractorInvoice) => {
      if(inv.payment_group==='pooled_lump_sum') return {id:'pooled_lump_sum',name:'Lump sum · multiple clients'}
      // Check invoice-level client_id first (set on creation or via edit)
      if (inv.client_id && clientMap[inv.client_id]) return { id: inv.client_id, name: clientMap[inv.client_id] }
      // Fall back to lines
      const lines = inv.contractor_invoice_lines || []
      if (lines.length === 0) return { id: '', name: 'Unassigned' }
      const ct: Record<string, number> = {}; lines.forEach(l => { ct[l.client_id] = (ct[l.client_id] || 0) + l.amount })
      const top = Object.entries(ct).sort((a, b) => b[1] - a[1])[0]
      return { id: top?.[0] || '', name: clientMap[top?.[0] || ''] || 'Unknown' }
    },
    contractor: (inv: ContractorInvoice) => ({ id: inv.team_member_id, name: memberMap[inv.team_member_id] || 'Unknown' }),
    status: (inv: ContractorInvoice) => inv.status === 'submitted' ? 'pending' : inv.status,
    amount: (inv: ContractorInvoice) => inv.total_amount,
  }), [clientMap, memberMap])

  const expResolvers = useMemo(() => ({
    client: (exp: ContractorExpense) => ({ id: exp.client_id || '', name: exp.client_id ? (clientMap[exp.client_id] || 'Unknown') : 'Unassigned' }),
    contractor: (exp: ContractorExpense) => ({ id: exp.team_member_id, name: memberMap[exp.team_member_id] || 'Unknown' }),
    status: (exp: ContractorExpense) => exp.status,
    amount: (exp: ContractorExpense) => exp.amount,
  }), [clientMap, memberMap])

  const invGroups = useMemo(() => buildGroups(filteredInvoices, invGroupDims, invResolvers), [filteredInvoices, invGroupDims, invResolvers])
  const expGroups = useMemo(() => buildGroups(filteredExpenses, expGroupDims, expResolvers), [filteredExpenses, expGroupDims, expResolvers])

  // ============ METRICS ============
  const invMetrics = useMemo(() => {
    const p = filteredInvoices.filter(i => ['submitted', 'pending'].includes(i.status))
    const a = filteredInvoices.filter(i => i.status === 'approved')
    const s = filteredInvoices.filter(i => i.status === 'scheduled')
    const d = filteredInvoices.filter(i => i.status === 'paid')
    const waiting=filteredInvoices.filter(i=>{const t=paymentTiming(i,billingPolicies);return t.conditional && !i.client_payment_received_on})
    const ready=filteredInvoices.filter(i=>paymentTiming(i,billingPolicies).ready)
    return {
      awaitingFundsCount:waiting.length,awaitingFundsAmt:waiting.reduce((sum,i)=>sum+i.total_amount,0),
      readyCount:ready.length,readyAmt:ready.reduce((sum,i)=>sum+i.total_amount,0),
      total: filteredInvoices.reduce((s, i) => s + i.total_amount, 0),
      pendingCount: p.length, pendingAmt: p.reduce((s, i) => s + i.total_amount, 0),
      approvedAmt: a.reduce((s, i) => s + i.total_amount, 0), approvedCount: a.length,
      scheduledAmt: s.reduce((s2, i) => s2 + i.total_amount, 0), scheduledCount: s.length,
      paidAmt: d.reduce((s, i) => s + i.total_amount, 0),
    }
  }, [filteredInvoices,billingPolicies])

  const expMetrics = useMemo(() => {
    const entries = [
      ...filteredExpenses.map(expense => ({ status: expense.status, amount: Number(expense.amount), billable: expense.is_billable })),
      ...reportsView.filter(report => report.displayStatus !== 'rejected').map(report => ({
        status: report.displayStatus, amount: report.total, billable: report.billable,
      })),
    ]
    const sum = (items: typeof entries) => items.reduce((total, entry) => total + entry.amount, 0)
    const pending = entries.filter(entry => ['submitted', 'pending'].includes(entry.status))
    const approved = entries.filter(entry => entry.status === 'approved')
    const paid = entries.filter(entry => entry.status === 'paid')
    const billable = entries.filter(entry => entry.billable)
    return {
      total: sum(entries), count: entries.length,
      pendingAmt: sum(pending), pendingCount: pending.length,
      approvedAmt: sum(approved), approvedCount: approved.length,
      paidAmt: sum(paid), paidCount: paid.length,
      billableAmt: sum(billable), billableCount: billable.length,
    }
  }, [filteredExpenses, reportsView])

  // ============ ACTIONS ============
  const changeInvStatus = async (id: string, status: string, notes?: string, bulk = false) => {
    if (!bulk) setProcessing(id)
    setInvoiceError('')
    const current = invoices.find(i => i.id === id)
    const updates: any = { status }
    if (notes) updates.notes = notes
    const { data, error } = await invoiceStore.from('contractor_invoices').update(updates).eq('id', id).eq('status', current?.status || '').select().single()
    if (error) setInvoiceError(error.message)
    else {
      setInvoices(prev => prev.map(inv => inv.id === id ? { ...inv, ...data } : inv))
      const history = await readStatusEvents()
      if (history.error) setInvoiceError('Status saved, but its history could not be refreshed.')
      else setStatusEvents(history.data || [])
      if (current?.invoice_purpose !== EXPENSE_REIMBURSEMENT) sendNotification('invoice', id, status, notes, data.paid_at || undefined)
    }
    if (!bulk) setProcessing(null)
    return !error
  }

  const changeExpStatus = async (id: string, status: string, notes?: string) => {
    setProcessing(id)
    const updates: any = { status, reviewed_at: new Date().toISOString() }
    if (notes) updates.notes = notes
    const { error } = await supabase.from('contractor_expenses').update(updates).eq('id', id)
    if (!error) {
      setExpenses(prev => prev.map(e => e.id === id ? { ...e, ...updates } : e))
      sendNotification('expense', id, status, notes)
    }
    setProcessing(null)
  }

  const toggleBillable = async (id: string, current: boolean) => {
    const { error } = await supabase.from('contractor_expenses').update({ is_billable: !current }).eq('id', id)
    if (!error) setExpenses(prev => prev.map(e => e.id === id ? { ...e, is_billable: !current } : e))
  }

  const bulkApproveInv = async () => {
    const pending = filteredInvoices.filter(i => ['submitted', 'pending'].includes(i.status))
    setProcessing('bulk')
    for (const inv of pending) { if (!await changeInvStatus(inv.id, 'approved', undefined, true)) break }
    setProcessing(null)
  }

  const bulkApproveExp = async () => {
    const pend = filteredExpenses.filter(e => e.status === 'pending'); setProcessing('bulk')
    for (const exp of pend) {
      const u = { status: 'approved', reviewed_at: new Date().toISOString() }
      const { error } = await supabase.from('contractor_expenses').update(u).eq('id', exp.id)
      if (!error) {
        setExpenses(prev => prev.map(e => e.id === exp.id ? { ...e, ...u } : e))
        sendNotification('expense', exp.id, 'approved')
      }
    }
    setProcessing(null)
  }

  // ---- expense report review helpers ----
  const authedFetch = async (url: string, init?: RequestInit) => {
    const { data: sess } = await supabase.auth.getSession()
    const token = sess.session?.access_token
    return fetch(url, {
      ...init,
      headers: { ...(init?.headers || {}), 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
    })
  }

  const loadExpenseReports = async () => {
    try {
      const res = await authedFetch('/api/expense-reports/review')
      if (!res.ok) throw new Error('Trip reports could not be loaded.')
      const j = await res.json()
      const reports = j.reports || []
      setExpenseReports(reports)
      // Seed billable toggles: existing flag, else default to true when a client is attached
      setReportBillable(prev => {
        const next = { ...prev }
        reports.forEach((r: any) => { if (!(r.id in next)) next[r.id] = typeof r.billable === 'boolean' ? r.billable : !!r.client_id })
        return next
      })
    } catch { setReportError('Trip reports could not be loaded. Refresh to try again.') }
  }
  useEffect(() => { loadExpenseReports() }, [])

  const refreshExpensesOnly = async () => {
    const { data } = await supabase.from('contractor_expenses').select('*').order('date', { ascending: false })
    if (data) setExpenses(data)
  }

  const reviewReport = async (reportId: string, action: 'approve' | 'reject') => {
    if (reportBusy) return
    setReportBusy(reportId); setReportError(null)
    try {
      const body: any = { report_id: reportId, action }
      if (action === 'approve') body.billable = !!reportBillable[reportId]
      if (action === 'reject') body.note = reportRejectNote.trim()
      const res = await authedFetch('/api/expense-reports/review', { method: 'POST', body: JSON.stringify(body) })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Review failed')
      setReportRejectId(null); setReportRejectNote('')
      await Promise.all([loadExpenseReports(), refreshExpensesOnly()])
    } catch (err: any) {
      setReportError(err.message || 'Review failed')
    } finally { setReportBusy(null) }
  }

  const exportReportPdf = async (report: any) => {
    if (pdfBusy) return
    setPdfBusy(report.id); setReportError(null)
    try {
      await saveExpenseReportPdf(await authedFetch(expenseReportExportUrl(report.id), { cache: 'no-store' }))
    } catch (err: any) {
      setReportError(err.message || 'PDF export failed')
    } finally { setPdfBusy(null) }
  }

  const toggleReportBillable = async (reportId: string, current: boolean) => {
    setReportBillable(p => ({ ...p, [reportId]: !current }))
    const report = expenseReports.find(r => r.id === reportId)
    // Persist immediately for already-decided reports; for submitted ones
    // the flag rides the approve action itself.
    if (report && report.status !== 'submitted') {
      const res = await authedFetch('/api/expense-reports/review', {
        method: 'POST', body: JSON.stringify({ report_id: reportId, action: 'set_billable', billable: !current }),
      })
      if (!res.ok) setReportBillable(p => ({ ...p, [reportId]: current }))
    }
  }

  const openPreview = async (path: string) => {
    const paths = path.split(',').map(p => p.trim()).filter(Boolean); const urls: string[] = []
    for (const fp of paths) {
      let url: string | null = null
      const { data } = await supabase.storage.from('contractor-uploads').createSignedUrl(fp, 3600)
      if (data?.signedUrl) url = data.signedUrl
      if (!url) { const { data: d2 } = await supabase.storage.from('public').createSignedUrl(fp, 3600); if (d2?.signedUrl) url = d2.signedUrl }
      if (!url) { const { data: d3 } = await supabase.storage.from('Receipts').createSignedUrl(fp, 3600); if (d3?.signedUrl) url = d3.signedUrl }
      if (!url) { const { data: d4 } = supabase.storage.from('contractor-uploads').getPublicUrl(fp); if (d4?.publicUrl) url = d4.publicUrl }
      if (url) urls.push(url)
    }
    if (urls.length > 0) { setPreviewFiles(urls); setPreviewIndex(0) }
  }
  const closePreview = () => { setPreviewFiles([]); setPreviewIndex(0) }

  // ============ EDIT HANDLERS ============
  const openEditInvoice = (inv: ContractorInvoice) => {
    setEditInvoice(inv)
    setEditForm({
      invoice_number: inv.invoice_number,
      total_amount: inv.total_amount,
      period_start: inv.period_start,
      period_end: inv.period_end,
      notes: inv.notes || '',
      invoice_date: inv.invoice_date || '',
      client_invoice_date: inv.client_invoice_date || '',
      client_net_days: inv.client_net_days ?? inv.billing_snapshot?.net_days ?? billingPolicy(billingPolicies,inv.client_id || inv.contractor_invoice_lines?.[0]?.client_id || '').net_days,
      client_payment_received_on: inv.client_payment_received_on || '',
      client_payment_note: inv.client_payment_note || '',
      due_date: inv.due_date || '',
      payment_terms: inv.payment_terms || '',
      client_id: inv.client_id || '',
    })
  }

  const openEditExpense = (exp: ContractorExpense) => {
    setEditExpense(exp)
    setEditForm({
      description: exp.description,
      amount: exp.amount,
      date: exp.date,
      category: exp.category,
      client_id: exp.client_id || '',
      project_id: exp.project_id || '',
      notes: exp.notes || '',
      is_billable: exp.is_billable ?? false,
    })
  }

  const saveEditInvoice = async () => {
    if (!editInvoice) return
    setSaving(true)
    const updates = {
      invoice_number: editForm.invoice_number,
      invoice_date: editForm.invoice_date,
      ...(editInvoice.payment_basis==='client_payment' ? {client_payment_received_on:editForm.client_payment_received_on || null,client_payment_note:editForm.client_payment_note || null,client_invoice_date:editForm.client_invoice_date || null,client_net_days:editForm.client_net_days}:{}),
      total_amount: Number(editForm.total_amount),
      period_start: editForm.period_start,
      period_end: editForm.period_end,
      notes: editForm.notes || null,
      due_date: editForm.due_date || null,
      payment_terms: editForm.payment_terms || '',
      client_id: editForm.client_id || null,
    }
    const { error } = await invoiceStore.from('contractor_invoices').update(updates).eq('id', editInvoice.id)
    if (!error) {
      setInvoices(prev => prev.map(inv => inv.id === editInvoice.id ? { ...inv, ...updates } : inv))
      setEditInvoice(null)
    } else setInvoiceError(error.message)
    setSaving(false)
  }

  const saveEditExpense = async () => {
    if (!editExpense) return
    setSaving(true)
    const updates = {
      description: editForm.description,
      amount: Number(editForm.amount),
      date: editForm.date,
      category: editForm.category,
      client_id: editForm.client_id || null,
      project_id: editForm.project_id || null,
      notes: editForm.notes || null,
      is_billable: editForm.is_billable,
    }
    const { error } = await supabase.from('contractor_expenses').update(updates).eq('id', editExpense.id)
    if (!error) {
      setExpenses(prev => prev.map(e => e.id === editExpense.id ? { ...e, ...updates } : e))
      setEditExpense(null)
    }
    setSaving(false)
  }

  const deleteItem = async () => {
    if (!deleteConfirm) return
    setProcessing(deleteConfirm.id)
    const table = deleteConfirm.type === 'invoice' ? 'contractor_invoices' : 'contractor_expenses'
    const { error } = await (deleteConfirm.type === 'invoice' ? invoiceStore : supabase).from(table).delete().eq('id', deleteConfirm.id)
    if (!error) {
      if (deleteConfirm.type === 'invoice') setInvoices(prev => prev.filter(i => i.id !== deleteConfirm.id))
      else setExpenses(prev => prev.filter(e => e.id !== deleteConfirm.id))
    }
    setDeleteConfirm(null)
    setProcessing(null)
  }

  // ============ PROFILE HANDLERS ============
  const openProfile = (member: TeamMember) => {
    setShowBank(false)
    setProfileMember(member)
    setProfileForm({ ...member })
  }

  // ============ DELETE / DEACTIVATE HANDLERS ============
  const [deleteTarget, setDeleteTarget] = useState<TeamMember | null>(null)
  const [deleteCounts, setDeleteCounts] = useState<{ bill_rates: number; assignments: number; expenses: number; invoices: number; time_entries: number } | null>(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleteMode, setDeleteMode] = useState<'deactivate' | 'hard'>('deactivate')
  const [deleteWorking, setDeleteWorking] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const openDeleteDialog = async (member: TeamMember) => {
    setDeleteTarget(member)
    setDeleteConfirmText('')
    setDeleteError(null)
    setDeleteMode('deactivate')
    setDeleteCounts(null)
    // Fetch child counts to know if hard delete is even possible
    const [br, tpa, exp, inv, te] = await Promise.all([
      supabase.from('bill_rates').select('id', { count: 'exact', head: true }).eq('team_member_id', member.id),
      supabase.from('team_project_assignments').select('id', { count: 'exact', head: true }).eq('team_member_id', member.id),
      supabase.from('contractor_expenses').select('id', { count: 'exact', head: true }).eq('team_member_id', member.id),
      invoiceStore.from('contractor_invoices').select('id', { count: 'exact', head: true }).eq('team_member_id', member.id),
      supabase.from('time_entries').select('id', { count: 'exact', head: true }).eq('team_member_id', member.id),
    ])
    setDeleteCounts({
      bill_rates: br.count || 0,
      assignments: tpa.count || 0,
      expenses: exp.count || 0,
      invoices: inv.count || 0,
      time_entries: te.count || 0,
    })
  }

  const closeDeleteDialog = () => {
    setDeleteTarget(null); setDeleteCounts(null); setDeleteConfirmText('')
    setDeleteMode('deactivate'); setDeleteError(null); setDeleteWorking(false)
  }

  const executeDeactivate = async () => {
    if (!deleteTarget) return
    setDeleteWorking(true); setDeleteError(null)
    const newStatus = deleteTarget.status === 'active' ? 'inactive' : 'active'
    const { error } = await supabase.from('team_members').update({ status: newStatus }).eq('id', deleteTarget.id)
    if (error) { setDeleteError(error.message); setDeleteWorking(false); return }
    setTeamMembers(prev => prev.map(m => m.id === deleteTarget.id ? { ...m, status: newStatus } : m))
    closeDeleteDialog()
  }

  const executeHardDelete = async () => {
    if (!deleteTarget || !deleteCounts) return
    if (deleteConfirmText !== deleteTarget.name) {
      setDeleteError('Name does not match. Type the contractor\'s exact name to confirm.')
      return
    }
    const totalChildren = deleteCounts.bill_rates + deleteCounts.assignments + deleteCounts.expenses + deleteCounts.invoices + deleteCounts.time_entries
    if (totalChildren > 0) {
      setDeleteError('Cannot hard delete — contractor has linked records. Deactivate instead.')
      return
    }
    setDeleteWorking(true); setDeleteError(null)
    const { error } = await supabase.from('team_members').delete().eq('id', deleteTarget.id)
    if (error) { setDeleteError(error.message); setDeleteWorking(false); return }
    setTeamMembers(prev => prev.filter(m => m.id !== deleteTarget.id))
    closeDeleteDialog()
  }

  const saveProfile = async () => {
    if (!profileMember) return
    setProfileSaving(true)
    const updates: Partial<TeamMember> = {
      phone: profileForm.phone || null,
      address: profileForm.address || null,
      city: profileForm.city || null,
      state: profileForm.state || null,
      zip: profileForm.zip || null,
      country: profileForm.country || null,
      ...(profileMember.payment_method === 'Wire' && (profileMember.bank_id_type || profileMember.recipient_name) ? {} : {
        bank_name: profileForm.bank_name || null,
        routing_number: profileForm.routing_number || null,
        account_number: profileForm.account_number || null,
        account_type: profileForm.account_type || null,
        swift_code: profileForm.swift_code || null,
        iban: profileForm.iban || null,
        bank_address: profileForm.bank_address || null,
        intermediary_bank: profileForm.intermediary_bank || null,
      }),
      nda_expires: profileForm.nda_expires || null,
      mspa_expires: profileForm.mspa_expires || null,
      psa_expires: profileForm.psa_expires || null,
    } as any
    const { error } = await supabase.from('team_members').update(updates).eq('id', profileMember.id)
    if (!error) {
      setTeamMembers(prev => prev.map(m => m.id === profileMember.id ? { ...m, ...updates } : m))
      setProfileMember(prev => prev ? { ...prev, ...updates } : prev)
    }
    setProfileSaving(false)
  }

  const uploadProfileDoc = async (file: File, field: 'nda_url' | 'mspa_url' | 'psa_schedule_url' | 'w9_url') => {
    if (!profileMember) return
    setProfileUploading(field)
    const ext = file.name.split('.').pop() || 'pdf'
    const path = `contracts/${profileMember.id}/${field}_${Date.now()}.${ext}`
    const { data, error } = await supabase.storage.from('contractor-uploads').upload(path, file, { contentType: file.type, upsert: true })
    if (!error && data) {
      const { error: dbErr } = await supabase.from('team_members').update({ [field]: data.path }).eq('id', profileMember.id)
      if (!dbErr) {
        setTeamMembers(prev => prev.map(m => m.id === profileMember.id ? { ...m, [field]: data.path } : m))
        setProfileMember(prev => prev ? { ...prev, [field]: data.path } : prev)
        setProfileForm(prev => ({ ...prev, [field]: data.path }))
      }
    }
    setProfileUploading(null)
  }

  const openProfileDoc = async (path: string) => {
    try {
      const { url } = await onboardingRequest('doc-url', { path })
      if (!url) throw new Error()
      setDocViewUrl(url)
    } catch { alert('Could not open this document. Check your admin session and try again.') }
  }

  // ============ INVOICE ROW GRID ============
  const invGrid = 'grid-cols-[minmax(180px,1fr)_130px_160px_100px_130px_100px]'

  const renderInvoiceRows = (items: ContractorInvoice[]) => (
    <>
      <div className={`grid ${invGrid} min-w-[850px] gap-2 px-5 py-2 border-b border-gray-200 bg-gray-50`}>
        {['Invoice', 'Contractor', invoiceView === 'history' ? 'Billing month / Work dates' : 'Payment / Work period', 'Amount', 'Status', 'Actions'].map(h => (
          <span key={h} className={`vLbl text-[10px] ${THEME.textDim} font-bold uppercase ${h === 'Amount' ? 'text-right' : ''}`}>{h}</span>
        ))}
      </div>
      {items.map(inv => {
        const lines = inv.contractor_invoice_lines || []
        const events = statusEvents.filter(e => e.invoice_id === inv.id)
        const historyText = events.length ? events.map(e => `${e.from_status ? `${STATUS_CFG[e.from_status]?.label || e.from_status} → ` : ''}${STATUS_CFG[e.to_status]?.label || e.to_status} · ${statusTimestamp(e.changed_at)} · ${e.actor_label}`).join('\n') : 'Status tracking begins with this update. Earlier transitions were not recorded.'
        const bucket = payableBucket(inv)
        const timing=paymentTiming(inv,billingPolicies)
        const isExp = expandedInvoice === inv.id
        const canReject = !['paid', 'rejected'].includes(inv.status)
        const isRejected = inv.status === 'rejected'
        return (
          <div key={inv.id} className="min-w-[850px] border-b border-gray-100 last:border-0">
            <div className={`grid ${invGrid} gap-2 px-5 py-3 items-center ${THEME.cardHover} transition-colors ${getRowBorder(inv.status)}`}>
              <div className="flex items-center gap-2 min-w-0">
                <button onClick={() => setExpandedInvoice(isExp ? null : inv.id)} className="text-gray-400 hover:text-gray-700 vBtn shrink-0">
                  {isExp ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0"><p className="text-gray-900 text-sm font-medium truncate">{inv.invoice_number}</p>{(inv as any).entered_by === 'admin' && ADMIN_CHIP}</div>
                  <p className="text-gray-400 text-[11px]">Submitted {fmtDate(inv.submitted_at?.split('T')[0] || inv.invoice_date)}</p>
                </div>
              </div>
              <span className="text-gray-600 text-sm truncate">{memberMap[inv.team_member_id] || '—'}</span>
              {invoiceView === 'history' ? <div className="text-xs vN"><span className="block font-semibold text-slate-700">{billingMonthLabel(invoiceBillingMonth(inv))}</span><span className="block text-gray-500 mt-1">Work: {fmtDateS(inv.period_start)}–{fmtDateS(inv.period_end)}</span>{inv.payment_group === 'pooled_lump_sum' && <span className="block text-gray-500 mt-1">Combined lump sum · Net 60</span>}</div> : (
              <div className="text-xs vN" title={timing.source==='estimate'?`Planning range ${timing.earliest} – ${timing.latest}. Client invoice assumed at billing month-end; actual date can be entered in Edit.`:undefined}><span className="block font-semibold text-slate-700">{timing.date?fmtDate(timing.date):'Schedule review'}</span><span className="block text-[10px] text-slate-500">{timing.source==='estimate'?`Estimated client receipt · Net ${timing.netDays} · ±5 days`:timing.source==='client_invoice'?`Expected client receipt · Net ${timing.netDays}`:timing.source==='pooled_net60'?'Combined lump sum · Net 60':timing.source==='payout'?'Scheduled payout':timing.source==='receipt'?'Client funds received':timing.source==='review'?'Client allocation needed':'Contractor due date'}</span>{timing.conditional && <span className="block text-[10px] text-slate-500">{inv.client_payment_received_on?(inv.due_date?'Client paid · payout scheduled':inv.status==='approved'?'Client paid · ready to schedule':'Client paid · review approval'):'Awaiting client payment'}</span>}<span className="block text-[10px] text-gray-400">Work: {fmtDateS(inv.period_start)}–{fmtDateS(inv.period_end)}</span>{timing.needsReview && <button aria-label={`Review payment schedule for ${inv.invoice_number}`} onClick={()=>openEditInvoice(inv)} title={timing.reason || `Planning range ${timing.earliest} – ${timing.latest}. Assumes client invoice at billing month-end; confirm the actual date when available.`} className="text-[10px] text-amber-700 underline">{timing.source==='estimate'?'Confirm client invoice date':'Review schedule'}</button>}</div>)}

              <span className="text-gray-900 text-sm font-medium text-right vN">{fmt$(inv.total_amount)}</span>
              <div title={historyText}><StatusDropdown status={inv.status} onChange={s => {
                if (s === 'rejected') { setRejectModal({ id: inv.id, type: 'invoice', label: inv.invoice_number }); setRejectNotes('') }
                else changeInvStatus(inv.id, s)
              }} disabled={processing !== null} /><button onClick={() => setExpandedInvoice(isExp ? null : inv.id)} className="block mt-1 text-[10px] text-blue-700" aria-label={`View status history for ${inv.invoice_number}`}>Status history</button></div>
              <div className="flex items-center gap-1.5">
                <button onClick={() => openEditInvoice(inv)} className="p-1 rounded text-gray-400 hover:text-blue-600 hover:bg-blue-50 vBtn" title="Edit">
                  <Edit2 size={13} />
                </button>
                {inv.receipt_url && (
                  <button onClick={() => openPreview(inv.receipt_url!)} className="p-1 rounded text-blue-600 hover:text-blue-500 hover:bg-blue-50 vBtn" title="View receipt">
                    <Eye size={14} />
                  </button>
                )}
                {canReject && (
                  <button onClick={() => { setRejectModal({ id: inv.id, type: 'invoice', label: inv.invoice_number }); setRejectNotes('') }} disabled={processing === inv.id}
                    className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 vBtn disabled:opacity-50" title="Reject">
                    <XCircle size={14} />
                  </button>
                )}
                {isRejected && (
                  <button onClick={() => setDeleteConfirm({ id: inv.id, type: 'invoice', label: inv.invoice_number })} disabled={processing === inv.id}
                    className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 vBtn disabled:opacity-50" title="Delete">
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
            {isExp && <div className="border-t border-gray-200 bg-slate-50 px-6 py-3">
              <p className="text-xs font-semibold text-slate-700 mb-2">Status history · Puerto Rico time</p>
              <p className="text-xs text-slate-500">Original submission: {statusTimestamp(inv.submitted_at)}</p>
              {inv.billing_snapshot?.schedule_correction && <p className="text-xs text-slate-500 mt-1">Payment schedule reviewed {statusTimestamp(inv.billing_snapshot.schedule_correction.changed_at)}. Previous terms: {inv.billing_snapshot.schedule_correction.previous_terms || 'Not recorded'}; previous due date: {inv.billing_snapshot.schedule_correction.previous_due_date || 'None'}. Now follows client funds and manual payout scheduling; scheduled commitments were retained.</p>}
              {!events.length && <p className="text-xs text-slate-500 mt-1">Earlier status transitions were not recorded. New changes will appear here.</p>}
              {events.map(e => <p key={e.id} className="text-xs text-slate-600 mt-1">{e.from_status ? `${STATUS_CFG[e.from_status]?.label || e.from_status} → ` : ''}{STATUS_CFG[e.to_status]?.label || e.to_status} · {statusTimestamp(e.changed_at)} · {e.actor_label}{e.note ? ` · ${e.note}` : ''}</p>)}
            </div>}
            {isExp && lines.length > 0 && (
              <div className="ui-ledger bg-gray-50 px-6 py-3 border-t border-gray-200">
                <p className={`vLbl text-[10px] ${THEME.textDim} font-bold uppercase mb-2`}>Line Items</p>
                <table className="w-full text-sm">
                  <thead><tr className="text-gray-400 text-xs">
                    <th className="text-left pb-1.5 font-medium">Client</th><th className="text-left pb-1.5 font-medium">Description</th>
                    <th className="text-right pb-1.5 font-medium">Hours</th><th className="text-right pb-1.5 font-medium">Rate</th>
                    <th className="text-right pb-1.5 font-medium">%</th><th className="text-right pb-1.5 font-medium">Amount</th>
                  </tr></thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i} className="border-t border-gray-200">
                        <td className="py-1.5 text-gray-700">{clientMap[l.client_id] || '—'}</td>
                        <td className="py-1.5 text-gray-500">{l.description}</td>
                        <td className="py-1.5 text-right text-gray-700 vN">{l.hours?.toFixed(1) || '—'}</td>
                        <td className="py-1.5 text-right text-gray-500 vN">{l.rate ? fmt$(l.rate) : '—'}</td>
                        <td className="py-1.5 text-right text-gray-500 vN">{l.allocation_pct ? `${l.allocation_pct}%` : '—'}</td>
                        <td className="py-1.5 text-right text-gray-900 font-medium vN">{fmt$(l.amount)}</td>
                      </tr>
                    ))}
                    <tr className="border-t-2 border-gray-300">
                      <td colSpan={5} className="py-1.5 text-right text-gray-500 text-xs font-medium pr-4">Total</td>
                      <td className="py-1.5 text-right text-gray-900 font-semibold vN">{fmt$(lines.reduce((s, l) => s + l.amount, 0))}</td>
                    </tr>
                  </tbody>
                </table>
                {inv.notes && <p className="mt-2 text-xs text-gray-400 italic">Note: {inv.notes}</p>}
              </div>
            )}
          </div>
        )
      })}
    </>
  )

  // ============ EXPENSE ROW GRID ============
  const expGrid = 'grid-cols-[1fr_110px_110px_70px_70px_80px_85px_120px_100px]'

  const renderExpenseRows = (items: ContractorExpense[]) => (
    <>
      <div className={`grid ${expGrid} gap-2 px-5 py-2 border-b border-gray-200 bg-gray-50`}>
        {['Description', 'Contractor', 'Client', 'Date', 'Category', 'Amount', 'Billable', 'Status', 'Actions'].map(h => (
          <span key={h} className={`vLbl text-[10px] ${THEME.textDim} font-bold uppercase ${h === 'Amount' ? 'text-right' : ''}`}>{h}</span>
        ))}
      </div>
      {items.map(exp => {
        const cn = exp.client_id ? (clientMap[exp.client_id] || '—') : '—'
        const oh = isOverhead(cn); const bill = exp.is_billable ?? false
        const canReject = !['paid', 'rejected'].includes(exp.status)
        const isRejected = exp.status === 'rejected'
        return (
          <div key={exp.id} className={`grid ${expGrid} gap-2 px-5 py-3 items-center border-b border-gray-100 last:border-0 ${THEME.cardHover} transition-colors ${getRowBorder(exp.status)}`}>
            <div className="flex items-center gap-1.5 min-w-0"><p className="text-gray-900 text-sm truncate">{exp.description}</p>{(exp as any).entered_by === 'admin' && ADMIN_CHIP}</div>
            <span className="text-gray-600 text-sm truncate">{memberMap[exp.team_member_id] || '—'}</span>
            <div className="flex items-center gap-1.5 min-w-0">
              <div className={`w-5 h-5 rounded flex items-center justify-center text-[9px] font-bold shrink-0 ${oh ? 'bg-gray-100 text-gray-500' : 'bg-blue-50 text-blue-700'}`}>
                {cn !== '—' ? cn.charAt(0).toUpperCase() : '?'}
              </div>
              <span className={`text-xs truncate ${oh ? 'text-gray-500' : 'text-gray-700 font-medium'}`}>{cn}</span>
            </div>
            <span className="text-gray-400 text-xs vN">{fmtDateS(exp.date)}</span>
            <span className="text-xs text-gray-500">{EXPENSE_CATEGORIES[exp.category] || 'Other'}</span>
            <span className="text-gray-900 text-sm font-medium text-right vN">{fmt$(exp.amount)}</span>
            <button onClick={() => toggleBillable(exp.id, bill)} title={bill ? 'Click to mark non-billable' : 'Click to mark billable'}>
              <BillableBadge isBillable={bill} isOH={oh && !bill} />
            </button>
            <StatusDropdown status={exp.status} onChange={s => {
                if (s === 'rejected') { setRejectModal({ id: exp.id, type: 'expense', label: exp.description }); setRejectNotes('') }
                else changeExpStatus(exp.id, s)
              }} disabled={processing === exp.id} />
            <div className="flex items-center gap-1.5">
              <button onClick={() => openEditExpense(exp)} className="p-1 rounded text-gray-400 hover:text-blue-600 hover:bg-blue-50 vBtn" title="Edit">
                <Edit2 size={13} />
              </button>
              {exp.receipt_url && (
                <button onClick={() => openPreview(exp.receipt_url!)} className="p-1 rounded text-blue-600 hover:text-blue-500 hover:bg-blue-50 vBtn" title="View receipt">
                  <Eye size={14} />
                </button>
              )}
              {canReject && (
                <button onClick={() => { setRejectModal({ id: exp.id, type: 'expense', label: exp.description }); setRejectNotes('') }} disabled={processing === exp.id}
                  className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 vBtn disabled:opacity-50" title="Reject">
                  <XCircle size={14} />
                </button>
              )}
              {isRejected && (
                <button onClick={() => setDeleteConfirm({ id: exp.id, type: 'expense', label: exp.description })} disabled={processing === exp.id}
                  className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 vBtn disabled:opacity-50" title="Delete">
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>
        )
      })}
    </>
  )

  // ============ RENDER ============
  if (loading) return <div className="flex items-center justify-center h-64"><Loader2 size={22} className="text-blue-500 animate-spin" /></div>

  const isNoGroup = (dims: GroupDimension[]) => dims.length === 0 || dims[0] === 'none'

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Operations" title="Contractors" description="Review invoices, manage expenses, and keep your contractor records connected." actions={<a href="/contractor-portal" target="_blank" rel="noopener noreferrer" className="ui-button ui-button-secondary"><ExternalLink size={14}/>Contractor Portal</a>} />

              {/* Tabs */}
      <div className="ui-tabs">
        {[
          { id: 'invoices' as const, label: 'AP Invoices', icon: FileText, count: invMetrics.pendingCount },
          { id: 'expenses' as const, label: 'Expenses', icon: Receipt, count: expMetrics.pendingCount },
          { id: 'contractors' as const, label: 'Contractors', icon: User, count: 0 },
        ].map(tab => (
          <button key={tab.id} onClick={() => { setActiveTab(tab.id); clearFilters() }}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium vBtn border-b-2 -mb-px transition-all duration-300 ${
              activeTab === tab.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-400 hover:text-gray-600 hover:border-gray-300'
            }`}>
            <tab.icon size={15} />
            {tab.label}
            {tab.count > 0 && <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">{tab.count}</span>}
          </button>
        ))}
      </div>

      {/* ===================== AP INVOICES ===================== */}
      {activeTab === 'invoices' && (
        <div className="space-y-4">
          {invoiceError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{invoiceError}</p>}

          <div className="flex flex-wrap gap-2" aria-label="Invoice workspace">
            <button aria-pressed={invoiceView === 'history'} onClick={() => {setInvoiceView('history');setPaymentStage('all');setFilterStatus('all')}} className={`rounded-lg border px-4 py-2 text-sm font-medium ${invoiceView === 'history' ? 'bg-slate-900 text-white' : 'bg-white text-gray-600'}`}>Invoices</button>
            <button aria-pressed={invoiceView !== 'history'} onClick={openPaymentWindow} className={`rounded-lg border px-4 py-2 text-sm font-medium ${invoiceView !== 'history' ? 'bg-slate-900 text-white' : 'bg-white text-gray-600'}`}>Payment planning</button>
          </div>
          {invoiceView !== 'history' && <>
          <section aria-label="Payment window" className="rounded-xl border border-blue-200 bg-blue-50/40 p-4">
            <div className="flex flex-wrap items-end gap-3"><div className="flex-1 min-w-[180px]"><h2 className="text-sm font-semibold text-slate-900">Payment planning</h2><p className="mt-1 text-xs text-slate-500">Expected client receipts and contractor payouts · estimates are labeled below.</p></div>
            <label className="text-xs text-slate-500">Payment window<select aria-label="Payment window preset" value={paymentPreset} onChange={e=>{const preset=e.target.value as PaymentWindowPreset;setPaymentPreset(preset);if(preset!=='custom')setPaymentDates(paymentWindow(preset));openPaymentWindow()}} className="block rounded-lg border border-gray-200 bg-white p-2 mt-1 text-sm"><option value="month">This month</option><option value="week">This week</option><option value="month_end">Month-end / opening week</option><option value="next_30">Next 30 days</option><option value="custom">Custom dates</option></select></label>
            <label className="text-xs text-slate-500">From<input aria-label="Payment window start" type="date" value={paymentDates.start} onChange={e=>{setPaymentPreset('custom');setPaymentDates(d=>({...d,start:e.target.value}));openPaymentWindow()}} className="block rounded-lg border border-gray-200 bg-white p-2 mt-1 text-sm" /></label>
            <label className="text-xs text-slate-500">Through<input aria-label="Payment window end" type="date" value={paymentDates.end} onChange={e=>{setPaymentPreset('custom');setPaymentDates(d=>({...d,end:e.target.value}));openPaymentWindow()}} className="block rounded-lg border border-gray-200 bg-white p-2 mt-1 text-sm" /></label></div>
            {!paymentWindowValid && <p role="alert" className="text-sm text-red-700 mt-2">Choose valid dates with the end on or after the start.</p>}
            <p className="text-xs text-slate-500 mt-3">Expected dates use the client invoice date plus its terms. Until confirmed, the client invoice is assumed sent at billing month-end, with a ±5-day planning range. Client funds received but not yet scheduled stay visible.</p>
          </section>
          <div className="flex flex-wrap gap-2" aria-label="Invoice queue">
            {([{id:'window',label:'This payment window'},{id:'overdue',label:'Before this window'},{id:'pooled',label:'Lump sum · multiple clients'},{id:'review',label:'Schedule review'},{id:'outstanding',label:'All outstanding'}] as const).map(view => <button key={view.id} onClick={() => {setInvoiceView(view.id);setFilterStatus('all');setPaymentStage('all')}} aria-pressed={invoiceView===view.id} className={`rounded-lg border px-4 py-2 text-sm font-medium ${invoiceView===view.id ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-gray-200 text-gray-600'}`}>{view.label}{view.id==='pooled' && <span className="ml-2 text-xs">({serviceInvoices.filter(i=>i.payment_group==='pooled_lump_sum' && inPaymentWindow(i,billingPolicies,paymentDates.start,paymentDates.end)).length})</span>}</button>)}
          </div>
          </>}
          <p className="text-xs text-slate-500">{invoiceView==='window' ? `${paymentDates.start} – ${paymentDates.end} · totals below cover this payment window and available client funds; future invoices stay in All outstanding. Combined lump sums have their own bucket.` : invoiceView==='pooled' ? 'Combined lump-sum invoices · Net 60 from the contractor invoice date · separate from individual client payment schedules.' : invoiceView==='overdue' ? `Expected or scheduled before ${paymentDates.start}. Confirm receipt and payment records before acting on older balances.` : invoiceView==='review' ? 'Confirm missing client invoice dates and review invoices with multiple clients. Estimates do not confirm client payment.' : invoiceView === 'history' ? `Invoices · ${dateFilter.label} · all statuses available, including paid and rejected. Billing month follows the work period’s closing month.` : 'All billing months · unpaid invoices stay visible until paid or rejected · earliest payment dates first'}</p>
          {invoiceView==='pooled' && <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={pooledAllPeriods} onChange={e=>setPooledAllPeriods(e.target.checked)}/>Show all unpaid lump-sum periods (otherwise this payment window)</label>}
              <div className={`${invoiceView !== 'history' ? 'hidden' : 'flex'} flex-wrap items-center gap-2 min-w-0`}>
                <span className="text-xs text-slate-500">Billing month</span>
                <div className="flex items-center gap-0.5 p-0.5 bg-gray-100 rounded-lg border border-gray-200">
                  {(['month', 'quarter', 'year', 'all'] as const).map(r => (
                    <button key={r} onClick={() => setDateRange(r)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${dateRange === r ? 'bg-white shadow-sm text-gray-900' : 'text-gray-400 hover:text-gray-600'}`}>
                      {r === 'all' ? 'All months' : r.charAt(0).toUpperCase() + r.slice(1)}
                    </button>
                  ))}
                </div>
                {dateRange === 'month' && <input aria-label="Review billing month" type="month" value={`${invoiceRefDate.getFullYear()}-${String(invoiceRefDate.getMonth()+1).padStart(2,'0')}`} onChange={e => {if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setInvoiceRefDate(new Date(e.target.value + '-01T12:00:00'))}} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm" />}
                {dateRange !== 'all' && (
                  <div className="flex items-center gap-1">
                    <button aria-label="Previous billing period" onClick={() => navigateDate(-1)} className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-gray-500"><ChevronLeft size={14} /></button>
                    <span className="text-gray-900 text-sm font-medium px-3 py-1.5 bg-white border border-gray-200 rounded-lg min-w-[120px] text-center vN">{dateFilter.label}</span>
                    <button aria-label="Next billing period" onClick={() => navigateDate(1)} className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-gray-500"><ChevronRight size={14} /></button>
                  </div>
                )}
              </div>
          {invoiceView === 'history' && <div className="flex flex-wrap items-center gap-2" aria-label="Invoice review shortcuts">
            <span className="text-xs text-slate-500">Across all billing months and contractors:</span>
            <button onClick={() => {clearFilters();setDateRange('all');setFilterStatus('pending')}} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">Needs approval ({serviceInvoices.filter(i => ['submitted','pending'].includes(i.status)).length})</button>
            <button onClick={() => {clearFilters();setDateRange('all');setPaymentStage('ready_to_schedule')}} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">Ready to schedule ({serviceInvoices.filter(i => isOutstanding(i) && paymentTiming(i,billingPolicies).ready && !paymentTiming(i,billingPolicies).mixed && !!paymentTiming(i,billingPolicies).clientId).length})</button>
          </div>}
          <div className="flex justify-end">
            <button onClick={() => openAdd('invoice')} className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 vBtn">
              <Plus size={13} /> Add Invoice <span className="font-normal opacity-75">· on behalf of contractor</span>
            </button>
          </div>
          <div className="ui-metrics grid grid-cols-2 xl:grid-cols-4 gap-3">
            <MetricCard label={invoiceView==='window'?'This payment window':'Selected invoices'} value={fmt$(invMetrics.total)} icon={DollarSign} accentColor="#2563eb" sub={`${filteredInvoices.length} invoices`} />
            <MetricCard label={invoiceView==='window'?'Needs approval':'Pending'} value={fmt$(invMetrics.pendingAmt)} icon={Clock} accentColor="#d97706" sub={`${invMetrics.pendingCount} awaiting`} highlight={invMetrics.pendingCount > 0} />
            <MetricCard label={invoiceView==='window'?'Awaiting client funds':'Approved'} value={fmt$(invoiceView==='window'?invMetrics.awaitingFundsAmt:invMetrics.approvedAmt)} icon={CheckCircle} accentColor="#3b82f6" sub={invoiceView==='window'?`${invMetrics.awaitingFundsCount} awaiting receipt`:`${invMetrics.approvedCount} approved`} />
            <MetricCard label={invoiceView==='window'?'Ready to schedule':'Scheduled'} value={fmt$(invoiceView==='window'?invMetrics.readyAmt:invMetrics.scheduledAmt)} icon={Calendar} accentColor="#8b5cf6" sub={invoiceView==='window'?`${invMetrics.readyCount} approved; client paid`:`${invMetrics.scheduledCount} queued`} />
          </div>

          {invMetrics.pendingCount > 0 && (
            <div className="flex items-center justify-between px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="flex items-center gap-2">
                <Clock size={14} className="text-amber-600" />
                <span className="text-sm text-amber-800 font-medium">{invMetrics.pendingCount} invoice{invMetrics.pendingCount !== 1 ? 's' : ''} pending — {fmt$(invMetrics.pendingAmt)}</span>
              </div>
              <button onClick={bulkApproveInv} disabled={processing === 'bulk'}
                className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 vBtn flex items-center gap-1.5">
                {processing === 'bulk' ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />} Approve All
              </button>
            </div>
          )}

          {/* Filters + Date + Group By */}
          <div className="space-y-2">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 basis-48 min-w-[160px] max-w-xs">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input type="text" placeholder="Search invoices..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-gray-900 text-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                </div>
                <select aria-label="Payment stage" value={paymentStage} onChange={e=>setPaymentStage(e.target.value)} className={selClass(paymentStage!=='all')}><option value="all">All payment stages</option><option value="awaiting_client_payment">Awaiting client funds</option><option value="ready_to_schedule">Ready to schedule</option></select>
                <select aria-label="Invoice status" value={filterStatus} onChange={e => changeInvoiceStatusFilter(e.target.value)} className={selClass(filterStatus !== 'all')}>
                  <option value="all">All Statuses</option>
                  <option value="pending">Pending</option><option value="approved">Approved</option>
                  <option value="scheduled">Scheduled</option><option value="paid">Paid</option><option value="rejected">Rejected</option>
                </select>
                <select aria-label="Invoice contractor" value={filterMember} onChange={e => setFilterMember(e.target.value)} className={selClass(filterMember !== 'all')}>
                  <option value="all">All Contractors</option>
                  {teamMembers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <select aria-label="Invoice client" value={filterClient} onChange={e => setFilterClient(e.target.value)} className={selClass(filterClient !== 'all')}>
                  <option value="all">All Clients</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {hasActiveFilters && <button onClick={clearFilters} className="px-2.5 py-2 rounded-lg text-xs font-medium text-gray-500 hover:text-gray-700 hover:bg-gray-100 vBtn flex items-center gap-1"><X size={12} /> Clear</button>}
              </div>

            </div>
            <GroupBySelector dimensions={invGroupDims} onChange={d => { setInvGroupDims(d); setCollapsed(new Set()) }} />
          </div>

          {/* Invoice List */}
          {filteredInvoices.length > 0 ? (
            <div className="space-y-3">
              {isNoGroup(invGroupDims) ? (
                <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto shadow-sm">
                  {renderInvoiceRows(filteredInvoices)}
                </div>
              ) : (
                invGroups.map(g => (
                  <GroupAccordion key={g.key} node={g} depth={0} collapsed={collapsed} onToggle={toggleCollapse} renderItems={(items) => renderInvoiceRows(items as ContractorInvoice[])} />
                ))
              )}
            </div>
          ) : (
            <div className="bg-white border border-gray-200 rounded-xl text-center py-12">
              <FileText size={32} className="mx-auto mb-3 text-gray-300" />
              <p className="text-sm text-gray-500 font-medium">No invoices {invoiceView === 'history' ? `for ${dateFilter.label}` : 'in this queue'}</p>
              <p className="text-xs text-gray-400 mt-1">Try clearing filters or choosing another period or invoice view.</p>
            </div>
          )}
          <details className="rounded-xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer text-sm font-medium text-slate-600">Missing invoices & submission follow-ups · separate from payment planning</summary><div className="mt-3"><InvoiceFollowups request={authedFetch} /></div></details>
        </div>
      )}

      {/* ===================== EXPENSES ===================== */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          {reportError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{reportError}</p>}

          <div className="flex justify-end">
            <button onClick={() => openAdd('expense')} className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 vBtn">
              <Plus size={13} /> Add Expense <span className="font-normal opacity-75">· on behalf of contractor</span>
            </button>
          </div>
          {/* ============ REPORT REVIEW QUEUE (5a) ============ */}
          {reportsView.filter(r => r.status === 'submitted').length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">Review queue — expense reports</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-amber-600">{reportsView.filter(r => r.status === 'submitted').length} awaiting</span>
              </div>
              {reportError && (
                <div className="flex items-center gap-2 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  <AlertCircle size={13} /> {reportError}
                  <button className="ml-auto" onClick={() => setReportError(null)}><X size={12} /></button>
                </div>
              )}
              {reportsView.filter(r => r.status === 'submitted').map(report => {
                const lines = expenses.filter(e => e.report_id === report.id)
                const total = Math.round(lines.reduce((sum, l) => sum + (l.amount || 0), 0) * 100) / 100
                const billable = !!reportBillable[report.id]
                return (
                  <div key={report.id} className="bg-white border border-slate-200/70 rounded-xl shadow-sm overflow-hidden">
                    <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-100 flex-wrap" style={{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(15,23,42,0.022) 0 1px, transparent 1px 12px)' }}>
                      <div className="min-w-0">
                        <div className="font-bold text-[14px] text-slate-900 truncate" style={{ fontFamily: 'Archivo, sans-serif' }}>{report.title}</div>
                        <div className="text-[10.5px] text-slate-400">
                          {memberMap[report.team_member_id] || 'Unknown'} · {report.client_id ? (clientMap[report.client_id] || 'Client') : 'Internal / no client'}
                          {report.trip_start ? ` · ${fmtDate(report.trip_start)} – ${fmtDate(report.trip_end)}` : ''}
                          {report.description ? ` · "${report.description}"` : ''}
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.09em] px-2 py-1 rounded border text-sky-700 bg-sky-50 border-sky-200" style={{ fontFamily: 'Archivo, sans-serif' }}>
                        <span className="w-[5px] h-[5px] rounded-[1.5px] bg-current" />Submitted
                      </span>
                    </div>
                    <div className="px-5 py-3 space-y-1">
                      <button disabled={pdfBusy === report.id} onClick={() => exportReportPdf(report)}
                        className="mb-1 rounded border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700">
                        {pdfBusy === report.id ? 'Preparing PDF…' : 'Download expense report'}
                      </button>
                      {lines.map(ln => (
                        <div key={ln.id} className="flex items-center justify-between gap-3 py-1.5 border-t first:border-t-0 border-slate-100 text-[12px] text-slate-600">
                          <div className="flex items-center gap-2 min-w-0">
                            {ln.receipt_url ? (
                              <button onClick={() => openPreview(ln.receipt_url!)} title="View receipt" className="w-[26px] h-[32px] rounded border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:border-blue-300 flex-shrink-0">
                                <Eye size={12} />
                              </button>
                            ) : <span className="w-[26px] text-center text-slate-300">—</span>}
                            <span className="truncate">{ln.description}{ln.date ? ` · ${fmtDate(ln.date)}` : ''}{ln.category ? ` · ${ln.category}` : ''}</span>
                            {ln.currency && ln.currency !== 'USD' && ln.original_amount ? (
                              <span className="text-[9.5px] text-blue-800 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 whitespace-nowrap">{ln.currency} {Number(ln.original_amount).toFixed(2)}{ln.fx_rate ? ` @ ${Number(ln.fx_rate).toFixed(4)}` : ''}</span>
                            ) : null}
                          </div>
                          <span className="font-bold text-slate-900 tabular-nums whitespace-nowrap" style={{ fontFamily: 'Archivo, sans-serif' }}>{fmtExpenseAmount(ln.amount)}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-2 mt-1">
                        <span className="text-[12px] font-semibold text-slate-700">Report total — {lines.length} line{lines.length === 1 ? '' : 's'}</span>
                        <span className="font-bold text-[15px] text-blue-600 tabular-nums" style={{ fontFamily: 'Archivo, sans-serif' }}>{fmtExpenseAmount(total)}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg px-3 py-2 mt-1" style={{ background: 'rgba(234,138,47,0.03)', border: '1px dashed #f6d3b3' }}>
                        <button onClick={() => toggleReportBillable(report.id, billable)} className="flex items-center gap-2">
                          <span className={`w-[34px] h-[19px] rounded-full relative transition-colors ${billable ? 'bg-emerald-700' : 'bg-slate-300'}`}>
                            <span className={`absolute top-[2px] w-[15px] h-[15px] rounded-full bg-white transition-all ${billable ? 'right-[2px]' : 'left-[2px]'}`} />
                          </span>
                          <span className="text-[12px] font-semibold text-slate-700">Billable to client</span>
                        </button>
                        <span className="text-[9px] font-bold uppercase tracking-[0.08em] px-2 py-0.5 rounded border" style={{ color: '#c2660c', background: 'rgba(234,138,47,0.06)', borderColor: '#f6d3b3' }}>Admin only</span>
                      </div>
                      {reportRejectId === report.id ? (
                        <div className="space-y-2 pt-1">
                          <input autoFocus value={reportRejectNote} onChange={e => setReportRejectNote(e.target.value)} placeholder="Why is this rejected? The contractor sees this note." className="w-full px-3 py-2 border border-red-200 rounded-lg text-[12px] focus:outline-none focus:border-red-400" />
                          <div className="flex gap-2">
                            <button disabled={reportBusy === report.id || !reportRejectNote.trim()} onClick={() => reviewReport(report.id, 'reject')} className="flex-1 py-2 bg-red-600 text-white rounded-lg text-[12.5px] font-semibold disabled:opacity-50">
                              {reportBusy === report.id ? 'Rejecting…' : 'Confirm reject'}
                            </button>
                            <button onClick={() => { setReportRejectId(null); setReportRejectNote('') }} className="flex-1 py-2 bg-white border border-slate-200 rounded-lg text-[12.5px] font-semibold text-slate-600">Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex gap-2 pt-1">
                          <button disabled={reportBusy === report.id} onClick={() => reviewReport(report.id, 'approve')} className="flex-1 py-2.5 rounded-lg text-[12.5px] font-semibold text-white disabled:opacity-50" style={{ background: '#047857' }}>
                            {reportBusy === report.id ? 'Approving…' : 'Approve report'}
                          </button>
                          <button disabled={reportBusy === report.id} onClick={() => { setReportRejectId(report.id); setReportRejectNote('') }} className="flex-1 py-2.5 bg-white border border-red-200 text-red-700 rounded-lg text-[12.5px] font-semibold">
                            Reject…
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* ============ DECIDED REPORTS — PDF EXPORT (5b) ============ */}
          {reportsView.filter(r => r.status !== 'submitted').length > 0 && (
            <div className="bg-white border border-slate-200/70 rounded-xl shadow-sm overflow-hidden">
              <button onClick={() => setShowDecidedReports(v => !v)} className="w-full flex items-center justify-between px-5 py-3" style={{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(15,23,42,0.022) 0 1px, transparent 1px 12px)' }}>
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">Expense reports — reviewed</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 flex items-center gap-1.5">
                  {reportsView.filter(r => r.status !== 'submitted').length} report{reportsView.filter(r => r.status !== 'submitted').length === 1 ? '' : 's'}
                  <ChevronDown size={12} className={`transition-transform ${showDecidedReports ? 'rotate-180' : ''}`} />
                </span>
              </button>
              {showDecidedReports && (
                <div className="border-t border-slate-100">
                  {reportsView.filter(r => r.status !== 'submitted').map(report => {
                    const { lines, total } = report
                    const billable = !!reportBillable[report.id]
                    const label = report.needsReconciliation ? 'Needs reconciliation'
                      : report.payable ? 'Reimbursement · ' + (STATUS_CFG[report.payable.status]?.label || report.payable.status)
                      : report.status === 'invoiced' ? 'Invoiced'
                      : STATUS_CFG[report.status]?.label || report.status
                    return (
                      <div key={report.id} className="border-t first:border-t-0 border-slate-100">
                        <div className="flex items-center justify-between gap-3 px-5 py-2.5 flex-wrap">
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold text-slate-900 truncate">{report.title}</div>
                          <div className="text-[10.5px] text-slate-400">{memberMap[report.team_member_id] || 'Unknown'} · {report.client_id ? (clientMap[report.client_id] || 'Client') : 'Internal'} · {lines.length} receipt{lines.length === 1 ? '' : 's'}{report.trip_start ? ' · ' + fmtDate(report.trip_start) : ''}{report.invoice && !report.payable ? ' · AP ' + report.invoice.invoice_number : ''}</div>
                        </div>
                        <div className="flex items-center gap-2.5 flex-shrink-0 flex-wrap">
                          <span className="font-bold text-[13px] text-slate-900 tabular-nums" style={{ fontFamily: 'Archivo, sans-serif' }}>{fmtExpenseAmount(total)}</span>
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.09em] px-2 py-1 rounded border border-slate-200 text-slate-700 bg-slate-50" style={{ fontFamily: 'Archivo, sans-serif' }}>
                            <span className="w-[5px] h-[5px] rounded-[1.5px] bg-current" />{label}
                          </span>
                          {report.status !== 'rejected' && (
                            <button onClick={() => toggleReportBillable(report.id, billable)} title="Billable to client — admin only" className="flex items-center gap-1.5">
                              <span className={`w-[30px] h-[17px] rounded-full relative transition-colors ${billable ? 'bg-emerald-700' : 'bg-slate-300'}`}>
                                <span className={`absolute top-[2px] w-[13px] h-[13px] rounded-full bg-white transition-all ${billable ? 'right-[2px]' : 'left-[2px]'}`} />
                              </span>
                              <span className="text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: '#c2660c' }}>Billable</span>
                            </button>
                          )}
                          <button disabled={pdfBusy === report.id} onClick={() => exportReportPdf(report)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white disabled:opacity-60" style={{ background: '#161C1F' }}>
                            <FileText size={11} /> {pdfBusy === report.id ? 'Generating…' : 'Export PDF'}
                          </button>
                          {report.payable && ['submitted', 'pending', 'approved', 'scheduled', 'rejected'].includes(report.payable.status) && (
                            <button className="rounded border border-blue-200 px-2 py-1.5 text-xs font-semibold text-blue-700 disabled:opacity-50"
                              disabled={processing !== null}
                              onClick={async () => {
                                const next = ['submitted', 'pending'].includes(report.payable.status) ? 'approved'
                                  : report.payable.status === 'rejected' ? 'submitted' : 'paid'
                                if (next === 'paid' && !confirm('Confirm that payment has already been made for this trip.')) return
                                if (!await changeInvStatus(report.payable.id, next)) setReportError('The reimbursement status could not be saved.')
                                else { setReportError(null); await Promise.all([loadExpenseReports(), refreshExpensesOnly()]) }
                              }}>
                              {['submitted', 'pending'].includes(report.payable.status) ? 'Approve reimbursement'
                                : report.payable.status === 'rejected' ? 'Restore for review' : 'Mark paid'}
                            </button>
                          )}
                          {report.payable && ['submitted', 'pending', 'approved', 'scheduled'].includes(report.payable.status) && (
                            <button className="rounded border border-red-200 px-2 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                              disabled={processing !== null}
                              onClick={async () => {
                                const reason = window.prompt('Why are you rejecting this reimbursement?')?.trim()
                                if (reason && !await changeInvStatus(report.payable.id, 'rejected', reason)) setReportError('The reimbursement could not be rejected.')
                              }}>Reject reimbursement</button>
                          )}
                        </div>
                        </div>
                        <details className="px-5 pb-2 text-xs text-slate-600">
                          <summary className="cursor-pointer">View receipt details</summary>
                          {lines.map((line: ContractorExpense) => (
                            <div key={line.id} className="flex items-center justify-between gap-3 border-t border-slate-100 py-2">
                              <span>{line.description} · {fmtDate(line.date)} · {line.status}</span>
                              <span className="tabular-nums">{fmtExpenseAmount(Number(line.amount))}</span>
                            </div>
                          ))}
                        </details>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-5 gap-3">
            <MetricCard label="Total Expenses" value={fmt$(expMetrics.total)} icon={Receipt} accentColor="#2563eb" sub={`${expMetrics.count} trips and standalone expenses`} />
            <MetricCard label="Pending" value={fmt$(expMetrics.pendingAmt)} icon={Clock} accentColor="#d97706" sub={`${expMetrics.pendingCount} awaiting`} highlight={expMetrics.pendingCount > 0} />
            <MetricCard label="Approved" value={fmt$(expMetrics.approvedAmt)} icon={CheckCircle} accentColor="#3b82f6" sub={`${expMetrics.approvedCount} approved`} />
            <MetricCard label="Paid" value={fmt$(expMetrics.paidAmt)} icon={DollarSign} accentColor="#059669" sub={`${expMetrics.paidCount} paid`} />
            <MetricCard label="Billable" value={fmt$(expMetrics.billableAmt)} icon={Tag} accentColor="#c2660c" sub={`${expMetrics.billableCount} tagged`} />
          </div>

          {expMetrics.pendingCount > 0 && (
            <div className="flex items-center justify-between px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="flex items-center gap-2">
                <Clock size={14} className="text-amber-600" />
                <span className="text-sm text-amber-800 font-medium">{expMetrics.pendingCount} expense{expMetrics.pendingCount !== 1 ? 's' : ''} pending — {fmt$(expMetrics.pendingAmt)}</span>
              </div>
              <button onClick={bulkApproveExp} disabled={processing === 'bulk'}
                className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 vBtn flex items-center gap-1.5">
                {processing === 'bulk' ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />} Approve All
              </button>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 basis-48 min-w-[160px] max-w-xs">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input type="text" placeholder="Search expenses..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-gray-900 text-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                </div>
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className={selClass(filterStatus !== 'all')}>
                  <option value="all">All Statuses</option>
                  <option value="pending">Pending</option><option value="approved">Approved</option>
                  <option value="scheduled">Scheduled</option><option value="paid">Paid</option><option value="rejected">Rejected</option>
                </select>
                <select value={filterMember} onChange={e => setFilterMember(e.target.value)} className={selClass(filterMember !== 'all')}>
                  <option value="all">All Contractors</option>
                  {teamMembers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <select value={filterClient} onChange={e => setFilterClient(e.target.value)} className={selClass(filterClient !== 'all')}>
                  <option value="all">All Clients</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {hasActiveFilters && <button onClick={clearFilters} className="px-2.5 py-2 rounded-lg text-xs font-medium text-gray-500 hover:text-gray-700 hover:bg-gray-100 vBtn flex items-center gap-1"><X size={12} /> Clear</button>}
              </div>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <div className="flex items-center gap-0.5 p-0.5 bg-gray-100 rounded-lg border border-gray-200">
                  {(['month', 'quarter', 'year', 'all'] as const).map(r => (
                    <button key={r} onClick={() => setDateRange(r)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${dateRange === r ? 'bg-white shadow-sm text-gray-900' : 'text-gray-400 hover:text-gray-600'}`}>
                      {r === 'all' ? 'All' : r.charAt(0).toUpperCase() + r.slice(1)}
                    </button>
                  ))}
                </div>
                {dateRange !== 'all' && (
                  <div className="flex items-center gap-1">
                    <button onClick={() => navigateDate(-1)} className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-gray-500"><ChevronLeft size={14} /></button>
                    <span className="text-gray-900 text-sm font-medium px-3 py-1.5 bg-white border border-gray-200 rounded-lg min-w-[120px] text-center vN">{dateFilter.label}</span>
                    <button onClick={() => navigateDate(1)} className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-gray-500"><ChevronRight size={14} /></button>
                  </div>
                )}
              </div>
            </div>
            <GroupBySelector dimensions={expGroupDims} onChange={d => { setExpGroupDims(d); setCollapsed(new Set()) }} />
          </div>

          {filteredExpenses.length > 0 ? (
            <div className="space-y-3">
              {isNoGroup(expGroupDims) ? (
                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                  {renderExpenseRows(filteredExpenses)}
                </div>
              ) : (
                expGroups.map(g => (
                  <GroupAccordion key={g.key} node={g} depth={0} collapsed={collapsed} onToggle={toggleCollapse} renderItems={(items) => renderExpenseRows(items as ContractorExpense[])} />
                ))
              )}
            </div>
          ) : (
            <div className="bg-white border border-gray-200 rounded-xl text-center py-12">
              <Receipt size={32} className="mx-auto mb-3 text-gray-300" />
              <p className="text-sm text-gray-500 font-medium">No expenses for {dateFilter.label}</p>
            </div>
          )}
        </div>
      )}

      {/* ===================== EDIT INVOICE MODAL ===================== */}
      {editInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm vFade" onClick={() => setEditInvoice(null)}>
          <div className="bg-white rounded-xl shadow-2xl border border-gray-200 w-full max-w-md mx-4 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200 bg-blue-50">
              <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center"><Edit2 size={15} className="text-blue-600" /></div>
              <div>
                <p className="text-sm font-semibold text-gray-900">Edit Invoice</p>
                <p className="text-xs text-gray-500">{editInvoice.invoice_number} — {memberMap[editInvoice.team_member_id]}</p>
              </div>
            </div>
            <div className="px-5 py-4 space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Invoice Number</label>
                <input type="text" value={editForm.invoice_number || ''} onChange={e => setEditForm(f => ({ ...f, invoice_number: e.target.value }))}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Amount</label>
                <input type="number" step="0.01" value={editForm.total_amount ?? ''} onChange={e => setEditForm(f => ({ ...f, total_amount: e.target.value }))}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Client</label>
                <select value={editForm.client_id || ''} onChange={e => setEditForm(f => ({ ...f, client_id: e.target.value }))}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300">
                  <option value="">Unassigned</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2 grid grid-cols-2 gap-4">
                  <label className="text-xs text-gray-500">Invoice date<input type="date" value={editForm.invoice_date || ''} onChange={e=>setEditForm(f=>({...f,invoice_date:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label>
                  {editInvoice.payment_basis==='client_payment' && <><label className="text-xs text-gray-500">Client invoice date (confirm actual date)<input type="date" value={editForm.client_invoice_date || ''} onChange={e=>setEditForm(f=>({...f,client_invoice_date:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label><label className="text-xs text-gray-500">Client payment terms · net days<input type="number" min={0} max={365} value={editForm.client_net_days ?? ''} onChange={e=>setEditForm(f=>({...f,client_net_days:Number(e.target.value)}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label><label className="text-xs text-gray-500">Client payment received on<input type="date" value={editForm.client_payment_received_on || ''} onChange={e=>setEditForm(f=>({...f,client_payment_received_on:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label><label className="text-xs text-gray-500">Client payment reference<input value={editForm.client_payment_note || ''} onChange={e=>setEditForm(f=>({...f,client_payment_note:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label></>}
                  <label className="text-xs text-gray-500">Payment due date<input type="date" disabled={editInvoice.payment_group==='pooled_lump_sum'} value={editForm.due_date || ''} onChange={e=>setEditForm(f=>({...f,due_date:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label>
                  <label className="text-xs text-gray-500">Payment terms<input disabled={editInvoice.payment_group==='pooled_lump_sum'} value={editForm.payment_terms || ''} onChange={e=>setEditForm(f=>({...f,payment_terms:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Period Start</label>
                  <input type="date" value={editForm.period_start || ''} onChange={e => setEditForm(f => ({ ...f, period_start: e.target.value }))}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Period End</label>
                  <input type="date" value={editForm.period_end || ''} onChange={e => setEditForm(f => ({ ...f, period_end: e.target.value }))}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Notes</label>
                <textarea value={editForm.notes || ''} onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))} rows={2}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300 resize-none" placeholder="Internal notes..." />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 bg-gray-50">
              <button onClick={() => setEditInvoice(null)} className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg">Cancel</button>
              <button onClick={saveEditInvoice} disabled={saving}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== EDIT EXPENSE MODAL ===================== */}
      {editExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm vFade" onClick={() => setEditExpense(null)}>
          <div className="bg-white rounded-xl shadow-2xl border border-gray-200 w-full max-w-md mx-4 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200 bg-blue-50">
              <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center"><Edit2 size={15} className="text-blue-600" /></div>
              <div>
                <p className="text-sm font-semibold text-gray-900">Edit Expense</p>
                <p className="text-xs text-gray-500">{editExpense.description} — {memberMap[editExpense.team_member_id]}</p>
              </div>
            </div>
            <div className="px-5 py-4 space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Description</label>
                <input type="text" value={editForm.description || ''} onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Amount</label>
                  <input type="number" step="0.01" value={editForm.amount ?? ''} onChange={e => setEditForm(f => ({ ...f, amount: e.target.value }))}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Date</label>
                  <input type="date" value={editForm.date || ''} onChange={e => setEditForm(f => ({ ...f, date: e.target.value }))}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Category</label>
                  <select value={editForm.category || 'other'} onChange={e => setEditForm(f => ({ ...f, category: e.target.value }))}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300">
                    {Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Client</label>
                  <select value={editForm.client_id || ''} onChange={e => setEditForm(f => ({ ...f, client_id: e.target.value }))}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300">
                    <option value="">No Client</option>
                    {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Project</label>
                <select value={editForm.project_id || ''} onChange={e => setEditForm(f => ({ ...f, project_id: e.target.value }))}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300">
                  <option value="">No Project</option>
                  {projects.filter(p => !editForm.client_id || p.client_id === editForm.client_id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-3">
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide">Billable</label>
                <button onClick={() => setEditForm(f => ({ ...f, is_billable: !f.is_billable }))}
                  className={`relative w-9 h-5 rounded-full transition-colors ${editForm.is_billable ? 'bg-blue-600' : 'bg-gray-300'}`}>
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${editForm.is_billable ? 'translate-x-4' : 'translate-x-0.5'}`} />
                </button>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Notes</label>
                <textarea value={editForm.notes || ''} onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))} rows={2}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300 resize-none" placeholder="Internal notes..." />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 bg-gray-50">
              <button onClick={() => setEditExpense(null)} className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg">Cancel</button>
              <button onClick={saveEditExpense} disabled={saving}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== DELETE CONFIRMATION ===================== */}
      {/* ===================== CONTRACTORS ===================== */}
      {activeTab === 'contractors' && (
        <div className="space-y-4">
          <OnboardingReview teamMembers={teamMembers} onChanged={() => window.location.reload()} />
          <div className="flex items-center gap-2 flex-wrap">
            {([['all', 'All'], ['needs_tax', 'Needs tax form'], ['needs_profile', 'Needs profile'], ['complete', 'Complete']] as const).map(([key, label]) => {
              const count = teamMembers.filter(m => {
                const hp = !!(m.phone || m.address || m.bank_name || m.nda_url)
                const ht = !!(m.w9_url || (m as any).w8ben_url || (m as any).w8bene_url)
                if (key === 'needs_tax') return !ht
                if (key === 'needs_profile') return !hp
                if (key === 'complete') return hp && ht
                return true
              }).length
              const on = contractorFilter === key
              return (
                <button key={key} onClick={() => setContractorFilter(key)}
                  className={`text-[12px] font-semibold rounded-lg px-3 py-1.5 border transition-colors ${on ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'}`}>
                  {label} <span className={on ? 'text-blue-100' : 'text-gray-400'}>{count}</span>
                </button>
              )
            })}
          </div>
          <div className="grid grid-cols-1 gap-3">
            {[...teamMembers].filter(m => {
              const hp = !!(m.phone || m.address || m.bank_name || m.nda_url)
              const ht = !!(m.w9_url || (m as any).w8ben_url || (m as any).w8bene_url)
              if (contractorFilter === 'needs_tax') return !ht
              if (contractorFilter === 'needs_profile') return !hp
              if (contractorFilter === 'complete') return hp && ht
              return true
            }).sort((a, b) => {
              const aActive = (a.status || 'active') === 'active' ? 0 : 1
              const bActive = (b.status || 'active') === 'active' ? 0 : 1
              if (aActive !== bActive) return aActive - bActive
              return a.name.localeCompare(b.name)
            }).map(m => {
              const hasProfile = !!(m.phone || m.address || m.bank_name || m.nda_url)
              const hasTaxForm = !!(m.w9_url || (m as any).w8ben_url || (m as any).w8bene_url)
              const docsExpiring = [
                m.nda_expires && new Date(m.nda_expires) < new Date(Date.now() + 30 * 86400000) ? 'NDA' : null,
                m.mspa_expires && new Date(m.mspa_expires) < new Date(Date.now() + 30 * 86400000) ? 'MSPA' : null,
                m.psa_expires && new Date(m.psa_expires) < new Date(Date.now() + 30 * 86400000) ? 'PSA' : null,
              ].filter(Boolean)
              return (
                <div key={m.id} className={`flex items-center justify-between px-5 py-4 bg-white border border-gray-200 rounded-xl shadow-sm hover:bg-gray-50 transition-colors ${m.status === 'inactive' ? 'opacity-60' : ''}`}>
                  <div className="flex items-center gap-4">
                    <div className="w-9 h-9 rounded-lg bg-blue-50 flex items-center justify-center text-sm font-bold text-blue-700">
                      {m.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <p className="text-gray-900 text-sm font-semibold">{m.name}</p>
                      <p className="text-gray-400 text-xs">{m.email}</p>
                    </div>
                    {docsExpiring.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                        {docsExpiring.join(', ')} expiring soon
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${hasTaxForm ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                      {hasTaxForm ? 'Tax form on file' : 'Needs tax form'}
                    </span>
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${m.status === 'inactive' ? 'bg-gray-100 text-gray-500 border-gray-300' : (hasProfile ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-gray-50 text-gray-400 border-gray-200')}`}>
                      {m.status === 'inactive' ? 'Inactive' : (hasProfile ? 'Profile complete' : 'Profile incomplete')}
                    </span>
                    <button onClick={() => openProfile(m)}
                      className="px-3 py-1.5 bg-gray-900 text-white text-xs font-medium rounded-lg hover:bg-gray-800 transition-colors flex items-center gap-1.5">
                      <User size={12} /> View Profile
                    </button>
                    <button onClick={() => openDeleteDialog(m)}
                      title={m.status === 'inactive' ? 'Reactivate or delete' : 'Deactivate or delete'}
                      className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ===================== DELETE / DEACTIVATE MODAL ===================== */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={closeDeleteDialog}>
          <div className="bg-white w-full max-w-md rounded-xl shadow-2xl border border-gray-200" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center"><Trash2 size={15} className="text-red-600" /></div>
                <h3 className="text-base font-semibold text-gray-900">Manage {deleteTarget.name}</h3>
              </div>
              <button onClick={closeDeleteDialog} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"><X size={16} /></button>
            </div>

            <div className="px-5 py-4 space-y-4">
              {!deleteCounts ? (
                <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={14} className="animate-spin" /> Loading record activity...</div>
              ) : (
                <>
                  <div className="bg-gray-50 border border-gray-200 rounded-lg px-4 py-3 text-xs text-gray-700 space-y-1">
                    <div className="font-semibold text-gray-900 mb-1">Linked records</div>
                    <div className="flex justify-between"><span>Bill rates</span><span className="font-mono">{deleteCounts.bill_rates}</span></div>
                    <div className="flex justify-between"><span>Project assignments</span><span className="font-mono">{deleteCounts.assignments}</span></div>
                    <div className="flex justify-between"><span>Expenses</span><span className="font-mono">{deleteCounts.expenses}</span></div>
                    <div className="flex justify-between"><span>Invoices</span><span className="font-mono">{deleteCounts.invoices}</span></div>
                    <div className="flex justify-between"><span>Time entries</span><span className="font-mono">{deleteCounts.time_entries}</span></div>
                  </div>

                  <div className="flex gap-2 p-1 bg-gray-100 rounded-lg">
                    <button onClick={() => setDeleteMode('deactivate')}
                      className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${deleteMode === 'deactivate' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                      {deleteTarget.status === 'active' ? 'Deactivate' : 'Reactivate'}
                    </button>
                    <button onClick={() => setDeleteMode('hard')}
                      className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${deleteMode === 'hard' ? 'bg-white text-red-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                      Delete permanently
                    </button>
                  </div>

                  {deleteMode === 'deactivate' ? (
                    <div className="text-xs text-gray-600 leading-relaxed">
                      {deleteTarget.status === 'active' ? (
                        <>Sets status to <span className="font-mono font-semibold">inactive</span>. Contractor can no longer log into the portal. All historical records (invoices, time entries, expenses) are preserved. <span className="font-semibold text-gray-900">Reversible.</span></>
                      ) : (
                        <>Sets status back to <span className="font-mono font-semibold">active</span>. Contractor can log into the portal again.</>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {(deleteCounts.bill_rates + deleteCounts.assignments + deleteCounts.expenses + deleteCounts.invoices + deleteCounts.time_entries) > 0 ? (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 text-xs text-amber-800">
                          <span className="font-semibold">Hard delete blocked.</span> Contractor has linked records. Deactivate instead to preserve history.
                        </div>
                      ) : (
                        <>
                          <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 text-xs text-red-800">
                            <span className="font-semibold">Permanent.</span> Removes the contractor row entirely. Cannot be undone.
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wide mb-1.5">Type the contractor's name to confirm</label>
                            <input type="text" value={deleteConfirmText} onChange={e => setDeleteConfirmText(e.target.value)}
                              placeholder={deleteTarget.name}
                              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-400" />
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {deleteError && (
                    <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{deleteError}</div>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 bg-gray-50">
              <button onClick={closeDeleteDialog} className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg">Cancel</button>
              {deleteMode === 'deactivate' ? (
                <button onClick={executeDeactivate} disabled={deleteWorking || !deleteCounts}
                  className="px-4 py-2 bg-gray-900 text-white text-sm font-semibold rounded-lg hover:bg-gray-800 disabled:opacity-50 flex items-center gap-1.5">
                  {deleteWorking ? <><Loader2 size={13} className="animate-spin" /> Saving...</> : (deleteTarget.status === 'active' ? 'Deactivate' : 'Reactivate')}
                </button>
              ) : (
                <button onClick={executeHardDelete}
                  disabled={deleteWorking || !deleteCounts || deleteConfirmText !== deleteTarget.name || (deleteCounts.bill_rates + deleteCounts.assignments + deleteCounts.expenses + deleteCounts.invoices + deleteCounts.time_entries) > 0}
                  className="px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5">
                  {deleteWorking ? <><Loader2 size={13} className="animate-spin" /> Deleting...</> : 'Delete permanently'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================== PROFILE DRAWER ===================== */}
      {profileMember && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-sm" onClick={() => setProfileMember(null)}>
          <div className="relative bg-white w-full max-w-2xl h-full overflow-y-auto shadow-2xl border-l border-gray-200 flex flex-col" onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-white sticky top-0 z-10">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-50 flex items-center justify-center text-sm font-bold text-blue-700">
                  {profileMember.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <p className="text-gray-900 text-sm font-semibold">{profileMember.name}</p>
                  <p className="text-gray-400 text-xs">{profileMember.email}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={saveProfile} disabled={profileSaving}
                  className="px-4 py-2 bg-gray-900 text-white text-xs font-semibold rounded-lg hover:bg-gray-800 disabled:opacity-50 flex items-center gap-1.5">
                  {profileSaving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save
                </button>
                <button onClick={() => setProfileMember(null)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"><X size={16} /></button>
              </div>
            </div>

            <div className="flex-1 p-6 space-y-6">
              {/* Personal Info */}
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <User size={13} className="text-gray-400" />
                  <h3 className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Personal Information</h3>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Phone</label>
                    <input value={profileForm.phone || ''} onChange={e => setProfileForm(p => ({ ...p, phone: e.target.value }))}
                      placeholder="+1 (787) 000-0000"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Country</label>
                    <input value={profileForm.country || ''} onChange={e => setProfileForm(p => ({ ...p, country: e.target.value }))}
                      placeholder="United States"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Street Address</label>
                    <input value={profileForm.address || ''} onChange={e => setProfileForm(p => ({ ...p, address: e.target.value }))}
                      placeholder="123 Main St"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">City</label>
                    <input value={profileForm.city || ''} onChange={e => setProfileForm(p => ({ ...p, city: e.target.value }))}
                      placeholder="San Juan"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">State</label>
                      <input value={profileForm.state || ''} onChange={e => setProfileForm(p => ({ ...p, state: e.target.value }))}
                        placeholder="PR"
                        className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">ZIP</label>
                      <input value={profileForm.zip || ''} onChange={e => setProfileForm(p => ({ ...p, zip: e.target.value }))}
                        placeholder="00901"
                        className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                    </div>
                  </div>
                </div>
              </section>

              {profileMember.payment_method === 'Wire' && (profileMember.bank_id_type || profileMember.recipient_name) ? (
                <section key={profileMember.id}>
                  <h3 className="mb-4 text-xs font-bold uppercase tracking-wide text-gray-500">Banking — Wire / International</h3>
                  <dl className="grid grid-cols-2 gap-4 text-sm text-gray-900">
                    <div><dt className="text-xs text-gray-500">Bank</dt><dd>{profileMember.bank_name || '—'}</dd></div>
                    <div><dt className="text-xs text-gray-500">Recipient</dt><dd>{profileMember.recipient_name || '—'}</dd></div>
                    <WireValue contractorId={profileMember.id} field="bank_id" label={'Bank ID · ' + (profileMember.bank_id_type || 'Wire')} />
                    <WireValue contractorId={profileMember.id} field="recipient_account" label="Recipient account / IBAN" />
                    <div><dt className="text-xs text-gray-500">Bank address</dt>
                      <dd>{[profileMember.bank_address_1, profileMember.bank_address_2, profileMember.bank_address_3].filter(Boolean).join(', ') || '—'}</dd></div>
                    <div><dt className="text-xs text-gray-500">Recipient address</dt>
                      <dd>{[profileMember.recipient_address_1, profileMember.recipient_address_2, profileMember.recipient_address_3].filter(Boolean).join(', ') || '—'}</dd></div>
                  </dl>
                  <p className="mt-3 text-xs text-gray-500">Read-only onboarding details. Reveals are logged and hidden after 30 seconds.</p>
                </section>
              ) : <>
              {/* Banking — ACH */}
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <CreditCard size={13} className="text-gray-400" />
                  <h3 className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Banking — ACH (Domestic)</h3>
                  <button type="button" onClick={() => setShowBank(v => !v)} className="ml-auto text-[11px] font-medium text-blue-600 hover:underline">{showBank ? 'Hide' : 'Show'}</button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Bank Name</label>
                    <input value={profileForm.bank_name || ''} onChange={e => setProfileForm(p => ({ ...p, bank_name: e.target.value }))}
                      placeholder="Chase Bank"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Routing Number</label>
                    <input type={showBank ? 'text' : 'password'} value={profileForm.routing_number || ''} onChange={e => setProfileForm(p => ({ ...p, routing_number: e.target.value }))}
                      placeholder="021000021"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Account Number</label>
                    <input type={showBank ? 'text' : 'password'} value={profileForm.account_number || ''} onChange={e => setProfileForm(p => ({ ...p, account_number: e.target.value }))}
                      placeholder="000123456789"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Account Type</label>
                    <select value={profileForm.account_type || ''} onChange={e => setProfileForm(p => ({ ...p, account_type: e.target.value }))}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400">
                      <option value="">Select type</option>
                      <option value="checking">Checking</option>
                      <option value="savings">Savings</option>
                    </select>
                  </div>
                </div>
              </section>

              {/* Banking — Wire / International */}
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <CreditCard size={13} className="text-blue-400" />
                  <h3 className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Banking — Wire / International</h3>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">SWIFT / BIC Code</label>
                    <input type={showBank ? 'text' : 'password'} value={profileForm.swift_code || ''} onChange={e => setProfileForm(p => ({ ...p, swift_code: e.target.value }))}
                      placeholder="CHASUS33"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">IBAN</label>
                    <input type={showBank ? 'text' : 'password'} value={profileForm.iban || ''} onChange={e => setProfileForm(p => ({ ...p, iban: e.target.value }))}
                      placeholder="GB29 NWBK 6016 1331 9268 19"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Bank Address</label>
                    <input value={profileForm.bank_address || ''} onChange={e => setProfileForm(p => ({ ...p, bank_address: e.target.value }))}
                      placeholder="270 Park Ave, New York, NY 10017"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Intermediary Bank (if applicable)</label>
                    <input value={profileForm.intermediary_bank || ''} onChange={e => setProfileForm(p => ({ ...p, intermediary_bank: e.target.value }))}
                      placeholder="Bank of America, SWIFT: BOFAUS3N"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
                  </div>
                </div>
              </section>

              </>}
              {/* Legal Documents */}
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <Shield size={13} className="text-gray-400" />
                  <h3 className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Legal Documents</h3>
                </div>
                <div className="space-y-4">
                  {([['W-8BEN', profileMember.w8ben_url], ['W-8BEN-E', profileMember.w8bene_url]] as const).map(([label, path]) =>
                    path && <div key={label} className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 p-4">
                      <span className="text-sm font-medium text-gray-900">{label}</span>
                      <button type="button" onClick={() => openProfileDoc(path)} className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700">
                        <Eye size={12} /> View
                      </button>
                    </div>
                  )}
                  {([
                    { field: 'nda_url' as const, label: 'NDA', expiresField: 'nda_expires' as const },
                    { field: 'mspa_url' as const, label: 'MSPA', expiresField: 'mspa_expires' as const },
                    { field: 'psa_schedule_url' as const, label: 'PSA / Schedule', expiresField: 'psa_expires' as const },
                    { field: 'w9_url' as const, label: 'W-9', expiresField: null },
                  ] as const).map(({ field, label, expiresField }) => {
                    const url = profileMember[field]
                    const isUploading = profileUploading === field
                    return (
                      <div key={field} className="flex items-center justify-between p-4 bg-gray-50 border border-gray-200 rounded-lg">
                        <div className="flex items-center gap-3">
                          <div className={`w-8 h-8 rounded flex items-center justify-center ${url ? 'bg-blue-50' : 'bg-gray-100'}`}>
                            <FileText size={14} className={url ? 'text-blue-600' : 'text-gray-400'} />
                          </div>
                          <div>
                            <p className="text-sm font-medium text-gray-900">{label}</p>
                            {expiresField && (
                              <div className="flex items-center gap-1.5 mt-1">
                                <span className="text-[10px] text-gray-400 uppercase tracking-wide">Expires</span>
                                <input type="date" value={profileForm[expiresField] || ''}
                                  onChange={e => setProfileForm(p => ({ ...p, [expiresField]: e.target.value }))}
                                  className="text-[11px] text-gray-600 bg-transparent border border-gray-200 rounded px-1.5 py-0.5 focus:outline-none focus:border-blue-400" />
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {url && (
                            <button onClick={() => openProfileDoc(url)}
                              className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 flex items-center gap-1.5">
                              <Eye size={12} /> View
                            </button>
                          )}
                          <label className="px-3 py-1.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer flex items-center gap-1.5">
                            {isUploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                            {url ? 'Replace' : 'Upload'}
                            <input type="file" accept=".pdf,image/*" className="hidden" disabled={isUploading}
                              onChange={e => { if (e.target.files?.[0]) uploadProfileDoc(e.target.files[0], field) }} />
                          </label>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm vFade" onClick={() => setDeleteConfirm(null)}>
          <div className="bg-white rounded-xl shadow-2xl border border-gray-200 w-full max-w-sm mx-4 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200 bg-red-50">
              <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center"><Trash2 size={15} className="text-red-600" /></div>
              <div>
                <p className="text-sm font-semibold text-gray-900">Delete {deleteConfirm.type === 'invoice' ? 'Invoice' : 'Expense'}</p>
                <p className="text-xs text-gray-500">{deleteConfirm.label}</p>
              </div>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm text-gray-700">This will permanently remove this {deleteConfirm.type}. This action cannot be undone.</p>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 bg-gray-50">
              <button onClick={() => setDeleteConfirm(null)} className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg">Cancel</button>
              <button onClick={deleteItem} disabled={processing !== null}
                className="px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-1.5">
                {processing ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== REJECTION NOTES MODAL ===================== */}
      {addModal && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50" onClick={() => !addSaving && setAddModal(null)}>
          <div className="bg-white rounded-xl w-full max-w-lg mx-4 shadow-2xl max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <div>
                <h2 className="text-base font-bold text-gray-900">{addModal === 'invoice' ? 'Add Invoice' : 'Add Expense'} — on behalf of contractor</h2>
                <p className="text-[11px] text-gray-400 mt-0.5">Lands as Submitted, tagged ADMIN, visible in their portal, and emails them — exactly as if they entered it.</p>
              </div>
              <button onClick={() => setAddModal(null)} className="p-1 hover:bg-gray-100 rounded"><X size={17} className="text-gray-400" /></button>
            </div>
            <div className="p-6 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Contractor *</label>
                <select value={addForm.team_member_id} onChange={e => setAddForm(f => ({ ...f, team_member_id: e.target.value }))} className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                  <option value="">Select contractor…</option>
                  {teamMembers.filter(m => (m.status || 'active') === 'active').map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
              {addModal === 'invoice' ? (
                <>
                  {isLumpSumCostType(teamMembers.find(m=>m.id===addForm.team_member_id)?.cost_type) && <label className="flex gap-2 text-sm text-slate-600"><input type="checkbox" checked={addForm.pooled_lump_sum} onChange={e=>setAddForm(f=>({...f,pooled_lump_sum:e.target.checked,client_id:'',project_id:'',payment_terms:e.target.checked?'Net 60':'Net 30'}))}/>Combined lump sum · multiple clients · Net 60</label>}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Invoice # *</label>
                      <input value={addForm.invoice_number} onChange={e => setAddForm(f => ({ ...f, invoice_number: e.target.value }))} placeholder="INV-2026-03" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Amount ($) *</label>
                      <input type="number" value={addForm.amount} onChange={e => setAddForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Period Start *</label>
                      <input type="date" value={addForm.period_start} onChange={e => setAddForm(f => ({ ...f, period_start: e.target.value }))} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Period End *</label>
                      <input type="date" value={addForm.period_end} onChange={e => setAddForm(f => ({ ...f, period_end: e.target.value }))} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Client (optional)</label>
                      <select disabled={addForm.pooled_lump_sum} value={addForm.client_id} onChange={e => { const clientId=e.target.value;const period=lastClosedBillingPeriod(new Date().toLocaleDateString('en-CA'),billingPolicy(billingPolicies,clientId).cycle_start_day);setAddForm(f => ({ ...f, client_id: clientId, project_id: '',period_start:period.start,period_end:period.end })) }} className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                        <option value="">—</option>
                        {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Contractor Payment Terms</label>
                      <label className="block text-xs text-gray-500 mb-2">Invoice date<input type="date" value={addForm.date} onChange={e=>setAddForm(f=>({...f,date:e.target.value}))} className="block w-full rounded border border-gray-200 p-2 mt-1" /></label>{addInvoicePolicy.contractor_payment_basis==='client_payment' && <p className="text-xs text-amber-700 mb-2">After client payment; schedule manually. Client terms are separately Net {addInvoicePolicy.net_days}.</p>}<select disabled={addForm.pooled_lump_sum || addInvoicePolicy.contractor_payment_basis==='client_payment'} value={addForm.payment_terms} onChange={e => setAddForm(f => ({ ...f, payment_terms: e.target.value }))} className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                        <option>Net 15</option><option>Net 30</option><option>Net 45</option><option>Net 60</option>
                      </select>
                    </div>
                  </div>
                  <div><label className="block text-xs font-medium text-gray-500 mb-1">Project (optional)</label><select value={addForm.project_id} onChange={e=>{const projectId=e.target.value;const period=lastClosedBillingPeriod(new Date().toLocaleDateString('en-CA'),billingPolicy(billingPolicies,addForm.client_id,projectId).cycle_start_day);setAddForm(f=>({...f,project_id:projectId,period_start:period.start,period_end:period.end}))}} className="w-full border border-gray-200 rounded-lg p-2 text-sm"><option value="">All client projects</option>{projects.filter(p=>p.client_id===addForm.client_id).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><p className="text-xs text-gray-500 mt-1">Default cycle: {addInvoicePolicy.cycle_start_day===26?'26th–25th':'Calendar month'}. For an existing invoice, transcribe its original dates above.</p>{billingError && <p role="alert" className="text-red-700 text-xs">{billingError}</p>}</div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Notes</label>
                    <input value={addForm.notes} onChange={e => setAddForm(f => ({ ...f, notes: e.target.value }))} placeholder="e.g. received via email Jul 26" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Date *</label>
                      <input type="date" value={addForm.date} onChange={e => setAddForm(f => ({ ...f, date: e.target.value }))} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Amount ($) *</label>
                      <input type="number" value={addForm.amount} onChange={e => setAddForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Description *</label>
                    <input value={addForm.description} onChange={e => setAddForm(f => ({ ...f, description: e.target.value }))} placeholder="e.g. Site visit mileage" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Category</label>
                      <select value={addForm.category} onChange={e => setAddForm(f => ({ ...f, category: e.target.value }))} className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                        {Object.entries(EXPENSE_CATEGORIES).map(([id, label]) => <option key={id} value={id}>{String(label)}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Client (optional)</label>
                      <select value={addForm.client_id} onChange={e => setAddForm(f => ({ ...f, client_id: e.target.value }))} className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                        <option value="">—</option>
                        {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={addForm.is_billable} onChange={e => setAddForm(f => ({ ...f, is_billable: e.target.checked }))} className="accent-blue-600" />
                    Billable to client
                  </label>
                </>
              )}
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">{addModal === 'invoice' ? 'Invoice PDF (from their email)' : 'Receipt'}</label>
                <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e => setAddForm(f => ({ ...f, file: e.target.files?.[0] || null }))} className="w-full text-xs text-gray-500 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 file:text-xs file:font-semibold hover:file:bg-blue-100" />
                <p className="text-[10.5px] text-gray-400 mt-1">Stored with the record — you and the contractor can open it anytime from the eye icon.</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-200">
              <button onClick={() => setAddModal(null)} disabled={addSaving} className="px-4 py-2 text-sm font-medium text-gray-500 hover:text-gray-700">Cancel</button>
              <button onClick={addModal === 'invoice' ? saveAddInvoice : saveAddExpense} disabled={addSaving}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
                {addSaving && <Loader2 size={14} className="animate-spin" />}
                {addSaving ? 'Saving…' : addModal === 'invoice' ? 'Add Invoice' : 'Add Expense'}
              </button>
            </div>
          </div>
        </div>
      )}

      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm vFade" onClick={() => setRejectModal(null)}>
          <div className="bg-white rounded-xl shadow-2xl border border-gray-200 w-full max-w-md mx-4 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200 bg-red-50">
              <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center">
                <XCircle size={16} className="text-red-600" />
              </div>
              <div>
                <p className="text-sm font-semibold text-gray-900">Reject {rejectModal.type === 'invoice' ? 'Invoice' : 'Expense'}</p>
                <p className="text-xs text-gray-500">{rejectModal.label}</p>
              </div>
            </div>
            <div className="px-5 py-4">
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                <MessageSquare size={11} className="inline mr-1" />
                Reason for rejection (sent to contractor)
              </label>
              <textarea
                value={rejectNotes}
                onChange={e => setRejectNotes(e.target.value)}
                placeholder="e.g. Hours don't match approved timesheets, missing receipt, incorrect amount..."
                rows={3}
                autoFocus
                className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-300 resize-none"
              />
              <p className="text-[11px] text-gray-400 mt-1.5">This note will appear in the notification email to the contractor.</p>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 bg-gray-50">
              <button onClick={() => setRejectModal(null)}
                className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg transition-colors">
                Cancel
              </button>
              <button
                onClick={() => {
                  if (rejectModal.type === 'invoice') changeInvStatus(rejectModal.id, 'rejected', rejectNotes || undefined)
                  else changeExpStatus(rejectModal.id, 'rejected', rejectNotes || undefined)
                  setRejectModal(null)
                  setRejectNotes('')
                }}
                disabled={processing !== null}
                className="px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-1.5 transition-colors">
                {processing ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                Reject & Notify
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== ATTACHMENT PREVIEW ===================== */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-md vFade" onClick={closePreview}>
          <div className="relative bg-white border border-gray-200 rounded-xl overflow-hidden shadow-2xl flex flex-col" style={{ width: '80vw', height: '85vh', maxWidth: '1200px' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
              <div className="flex items-center gap-3">
                <span className="text-gray-900 text-sm font-medium">Attachment Preview</span>
                {previewFiles.length > 1 && <span className="text-gray-400 text-xs vN">{previewIndex + 1} of {previewFiles.length}</span>}
              </div>
              <div className="flex items-center gap-2">
                {previewFiles.length > 1 && (
                  <div className="flex items-center gap-1 mr-2">
                    <button onClick={() => setPreviewIndex(i => Math.max(0, i - 1))} disabled={previewIndex === 0} className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-gray-500 disabled:opacity-30"><ChevronLeft size={14} /></button>
                    <button onClick={() => setPreviewIndex(i => Math.min(previewFiles.length - 1, i + 1))} disabled={previewIndex === previewFiles.length - 1} className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-gray-500 disabled:opacity-30"><ChevronRight size={14} /></button>
                  </div>
                )}
                <a href={previewUrl} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-lg text-gray-600 text-xs flex items-center gap-1.5"><ExternalLink size={12} /> Open</a>
                <a href={previewUrl} download className="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-lg text-gray-600 text-xs flex items-center gap-1.5"><Download size={12} /> Download</a>
                <button onClick={closePreview} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 vBtn"><X size={16} /></button>
              </div>
            </div>
            <div className="flex-1 bg-gray-100 overflow-hidden relative">
              {/\.(jpg|jpeg|png|gif|webp|heic)(\?|$)/i.test(previewUrl) || previewUrl.includes('image') ? (
                <div className="h-full flex items-center justify-center p-4"><img src={previewUrl} alt="Attachment" className="max-h-full max-w-full object-contain rounded-lg shadow-lg" /></div>
              ) : (<iframe src={previewUrl} className="w-full h-full" title="Document preview" />)}
              {previewFiles.length > 1 && previewIndex > 0 && (
                <button onClick={() => setPreviewIndex(i => i - 1)} className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/80 hover:bg-white shadow-lg text-gray-600 vBtn"><ChevronLeft size={20} /></button>
              )}
              {previewFiles.length > 1 && previewIndex < previewFiles.length - 1 && (
                <button onClick={() => setPreviewIndex(i => i + 1)} className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/80 hover:bg-white shadow-lg text-gray-600 vBtn"><ChevronRight size={20} /></button>
              )}
            </div>
            {previewFiles.length > 1 && (
              <div className="flex items-center gap-2 px-5 py-2.5 border-t border-gray-200 bg-gray-50 overflow-x-auto">
                {previewFiles.map((f, i) => (
                  <button key={i} onClick={() => setPreviewIndex(i)}
                    className={`flex-shrink-0 w-10 h-10 rounded-lg border-2 flex items-center justify-center text-xs font-medium transition-colors ${
                      i === previewIndex ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
                    }`}>
                    {(f.match(/\.(jpg|jpeg|png|gif|webp|heic)/i) || f.includes('image')) ? <Eye size={14} /> : <FileText size={14} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {docViewUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={() => setDocViewUrl(null)}>
          <div className="bg-white rounded-2xl w-full max-w-4xl h-[86vh] flex flex-col overflow-hidden shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
              <span className="text-[13px] font-semibold">Document</span>
              <div className="flex gap-2">
                <a href={docViewUrl} target="_blank" rel="noreferrer" className="text-[12px] font-semibold text-blue-600 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-blue-50">Download</a>
                <button onClick={() => setDocViewUrl(null)} className="text-[12px] font-semibold text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50">Close</button>
              </div>
            </div>
            <iframe src={docViewUrl} className="flex-1 w-full" title="Document" />
          </div>
        </div>
      )}
    </div>
  )
}
