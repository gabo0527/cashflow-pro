'use client'

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { addMoney, dollars, emptyMoney, openingFields, payrollFrequencies, taxFields } from '@/lib/payroll'
import type { PayrollArchiveItem, PayrollEmployee, PayrollRun } from '@/lib/payroll'
import styles from './payroll.module.css'
import { PayrollArchive, RunsHistory } from './history'
import { WithholdingView } from './withholding'
import type { ReportOptions } from '@/lib/payroll-report'

type Tab = 'Runs' | 'Employees' | 'YTD withholding' | 'Archive'
type Dates = Pick<PayrollRun, 'pay_date' | 'period_start' | 'period_end'>
type Entry = { employeeId: string; regular: string; overtime: string; otherEarnings: string; pr: string; other: string }
type EmployeeInput = Omit<PayrollEmployee, 'id' | 'sinot_plan'> & { id?: string; sinot_plan: PayrollEmployee['sinot_plan'] | '' }
const newEmployee: EmployeeInput = { name: '', employee_code: '', frequency: 'Biweekly', jurisdiction: 'PR', sinot_plan: '', active: true }
const entryFields = [
  ['regular', 'Regular earnings'], ['overtime', 'Overtime earnings'], ['otherEarnings', 'Other earnings'],
  ['pr', 'PR income tax (CPA-approved)'], ['other', 'Other deductions (post-tax)'],
] as const
const dates: [keyof Dates, string][] = [['period_start', 'Period start'], ['period_end', 'Period end'], ['pay_date', 'Pay date']]
const currentYear = () => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'America/Puerto_Rico' }).format(new Date())
const payrollUrl = '/api/payroll'

async function request(query = '', data?: unknown, signal?: AbortSignal) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Sign in to access payroll.')
  const response = await fetch(payrollUrl + query, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${session.access_token}`, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error((await response.json()).error || 'Payroll is unavailable.')
  return response
}

export default function PayrollPage() {
  const [tab, setTab] = useState<Tab>('Runs')
  const [year, setYear] = useState(currentYear)
  const [recordYear, setRecordYear] = useState('')
  const [employees, setEmployees] = useState<PayrollEmployee[]>([])
  const [runs, setRuns] = useState<PayrollRun[]>([])
  const [archive, setArchive] = useState<PayrollArchiveItem[]>([])
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [employeeForm, setEmployeeForm] = useState<EmployeeInput | null>(null)
  const [runId, setRunId] = useState('')
  const [form, setForm] = useState<Dates>({ pay_date: '', period_start: '', period_end: '' })
  const [entries, setEntries] = useState<Entry[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<{ run: PayrollRun; approval: string } | null>(null)
  const [selected, setSelected] = useState('')
  const [opening, setOpening] = useState<{ id: string; employeeId: string; through: string; reference: string; verified: boolean; money: Record<string, string> } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoadError('')
    void request(`?year=${year}`, undefined, controller.signal).then(response => response.json())
      .then(result => {
        if (controller.signal.aborted) return
        setEmployees(result.employees)
        setRuns(result.runs)
        setArchive(result.archive)
        setRecordYear(year)
      }).catch(failure => {
        if (!controller.signal.aborted) setLoadError(failure.message)
      })
    return () => controller.abort()
  }, [year, reload])

  function startRun() {
    setRunId(crypto.randomUUID())
    setForm({ pay_date: '', period_start: '', period_end: '' })
    setEntries([])
    setPreview(null)
    setConfirmed(false)
    setError('')
    setNotice('')
  }
  function toggleEmployee(id: string, include: boolean) {
    setPreview(null)
    setEntries(current => include
      ? [...current, { employeeId: id, regular: '', overtime: '0', otherEarnings: '0', pr: '', other: '0' }]
      : current.filter(entry => entry.employeeId !== id))
  }

  async function saveEmployee(event: FormEvent) {
    event.preventDefault()
    if (!employeeForm) return
    setBusy(true)
    setError('')
    try {
      await request('', { ...employeeForm, action: 'employee' })
      setEmployeeForm(null)
      setNotice('Employee saved.')
      setReload(value => value + 1)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveOpening(event: FormEvent) {
    event.preventDefault()
    if (!opening) return
    setBusy(true)
    setError('')
    try {
      await request('', { ...opening, action: 'opening' })
      setOpening(null)
      setNotice('Verified opening balance saved.')
      setReload(value => value + 1)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function submitRun(action: 'preview' | 'finalize') {
    setBusy(true)
    setError('')
    try {
      const response = await request('', {
        ...form, action, id: runId, entries, ordinaryWagesConfirmed: confirmed, approval: preview?.approval,
      })
      const result = await response.json()
      if (action === 'preview') {
        setPreview(result)
      } else {
        setSelected(result.id)
        setYear(form.pay_date.slice(0, 4))
        setRunId('')
        setPreview(null)
        setNotice('Payroll finalized. PDFs are saved and withholding totals have been updated.')
        setReload(value => value + 1)
      }
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function downloadFile(query: string, filename: string, data?: unknown) {
    setError('')
    try {
      const response = await request(query, data)
      const url = URL.createObjectURL(await response.blob())
      const anchor = window.document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  function download(run: PayrollRun, document: string, label: string) {
    return downloadFile(`?run=${run.id}&document=${document}`, `Mano-${run.pay_date}-${label.replace(/[^a-z0-9-]/gi, '-')}.pdf`)
  }

  function exportReport(options: ReportOptions, format: 'csv' | 'pdf') {
    return downloadFile('', `Vantage-withholding-${options.from}-to-${options.through}.${format}`, {
      ...options, format, action: 'export-report',
    })
  }

  const finalizedRuns = runs.filter(run => run.kind !== 'opening')
  const available = recordYear === year && !loadError
  const runTotals = (run: PayrollRun) => run.lines.reduce((total, line) => addMoney(total, line.current), emptyMoney)

  return (
    <div className={styles.payroll}>
      <header className={styles.heading}>
        <div><h1>Payroll</h1><p>Puerto Rico employee payroll, paystubs and withholding totals.</p></div>
        {available && tab === 'Runs' && !runId && <button type="button" onClick={startRun} disabled={!employees.some(employee => employee.active)}><Plus size={17} /> New payroll run</button>}
      </header>
      {loadError && <p role="alert" className={styles.error}>{loadError} <button type="button" onClick={() => setReload(value => value + 1)}>Retry</button></p>}
      {!available && !loadError && <p role="status">Loading payroll…</p>}
      {available && <>
        <div className={styles.toolbar}>
          <nav aria-label="Payroll views">
            {(['Runs', 'Employees', 'YTD withholding', 'Archive'] as const).map(view =>
              <button key={view} type="button" aria-pressed={view === tab} onClick={() => { setTab(view); setError(''); setNotice('') }}>{view}</button>)}
          </nav>
          {tab !== 'Employees' && <label className={styles.year}>Tax year
            <select value={year} onChange={event => setYear(event.target.value)}>
              {Array.from(new Set([currentYear(), '2027', '2026'])).sort().reverse().map(option => <option key={option}>{option}</option>)}
            </select>
          </label>}
        </div>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {notice && <p role="status" className={styles.notice}>{notice}</p>}

        {tab === 'Employees' && <section className={styles.panel}>
          <div className={styles.sectionHeading}><h2>Employees</h2>
            {!employeeForm && <button type="button" onClick={() => setEmployeeForm(newEmployee)}><Plus size={16} /> Add employee</button>}
          </div>
          {employeeForm && <form onSubmit={saveEmployee} className={styles.form}>
            <div className={styles.fields}>
              <label>Full name<input required maxLength={120} value={employeeForm.name} onChange={event => setEmployeeForm({ ...employeeForm, name: event.target.value })} /></label>
              <label>Employee ID<input required maxLength={35} value={employeeForm.employee_code} onChange={event => setEmployeeForm({ ...employeeForm, employee_code: event.target.value })} /></label>
              <label>Jurisdiction<input value="Puerto Rico" readOnly /></label>
              <label>Pay frequency<select value={employeeForm.frequency} onChange={event => setEmployeeForm({ ...employeeForm, frequency: event.target.value as PayrollEmployee['frequency'] })}>
                {payrollFrequencies.map(frequency => <option key={frequency}>{frequency}</option>)}
              </select></label>
              <label>SINOT public plan<select required value={employeeForm.sinot_plan} onChange={event => setEmployeeForm({ ...employeeForm, sinot_plan: event.target.value as EmployeeInput['sinot_plan'] })}>
                <option value="">Choose confirmed setup</option><option value="shared">Employee and employer share (0.30% each)</option><option value="employer">Employer pays all (0.60%)</option>
              </select></label>
              <label className={styles.check}><input type="checkbox" checked={employeeForm.active} onChange={event => setEmployeeForm({ ...employeeForm, active: event.target.checked })} /> Active employee</label>
            </div>
            <div className={styles.actions}><button type="submit" disabled={busy}>Save employee</button><button type="button" disabled={busy} onClick={() => setEmployeeForm(null)}>Cancel</button></div>
          </form>}
          {employees.length === 0 ? <p>Add your first Puerto Rico employee to start a payroll run.</p> :
            <div className={styles.scroll}><table><thead><tr><th>Employee</th><th>ID</th><th>Frequency</th><th>SINOT</th><th>Status</th><th>Edit</th></tr></thead>
              <tbody>{employees.map(employee => <tr key={employee.id}>
                <th scope="row">{employee.name}</th><td>{employee.employee_code}</td><td>{employee.frequency}</td>
                <td>{employee.sinot_plan === 'shared' ? 'Shared' : 'Employer pays'}</td><td>{employee.active ? 'Active' : 'Inactive'}</td>
                <td><button type="button" aria-label={`Edit ${employee.name}`} onClick={() => setEmployeeForm(employee)}>Edit</button></td>
              </tr>)}</tbody></table></div>}
        </section>}

        {tab === 'Runs' && runId && <section className={styles.panel}>
          <h2>New payroll run</h2>
          <form className={styles.form} onSubmit={event => { event.preventDefault(); void submitRun('preview') }}>
            <fieldset disabled={busy}>
              <legend>Pay dates</legend>
              <div className={styles.fields}>{dates.map(([key, label]) => <label key={key}>{label}
                <input required type="date" value={form[key]} onChange={event => { setPreview(null); setForm({ ...form, [key]: event.target.value }) }} />
              </label>)}</div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>Employees and earnings</legend>
              <p>Use approved earnings and enter the Puerto Rico income tax withholding verified by your CPA. Gross earnings in this version must be fully subject to FICA and public SINOT.</p>
              {employees.filter(employee => employee.active).map(employee => {
                const entry = entries.find(item => item.employeeId === employee.id)
                return <div className={styles.employee} key={employee.id}>
                  <label className={styles.check}><input type="checkbox" checked={Boolean(entry)} onChange={event => toggleEmployee(employee.id, event.target.checked)} />
                    {employee.name} <span>{employee.frequency}</span></label>
                  {entry && <div className={styles.fields}>{entryFields.map(([key, label]) => <label key={key}>{label}
                    <input required inputMode="decimal" pattern="[0-9]{1,7}(\.[0-9]{1,2})?" value={entry[key]}
                      onChange={event => {
                        setPreview(null)
                        setEntries(current => current.map(item => item.employeeId === employee.id ? { ...item, [key]: event.target.value } : item))
                      }} />
                  </label>)}</div>}
                </div>
              })}
            </fieldset>
            <label className={styles.check}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => { setPreview(null); setConfirmed(event.target.checked) }} />
              I verified the withholding and all earlier wages for these employees this calendar year are already recorded in Vantage, or there are no earlier wages.</label>
            <div className={styles.actions}><button type="submit" disabled={busy || !entries.length || !confirmed}>Calculate payroll</button>
              <button type="button" disabled={busy} onClick={() => { setRunId(''); setPreview(null) }}>Cancel run</button></div>
          </form>
          {preview && <div className={styles.review}>
            <h3>Review payroll</h3>
            <div className={styles.scroll}><table><thead><tr><th>Employee</th><th>Gross</th>{taxFields.map(([key, label]) => <th key={key}>{label}</th>)}<th>Other</th><th>Net pay</th></tr></thead>
              <tbody>{preview.run.lines.map(line => <tr key={line.employee.id}><th scope="row">{line.employee.name}</th><td>{dollars(line.current.gross)}</td>
                {taxFields.map(([key]) => <td key={key}>{dollars(line.current[key])}</td>)}<td>{dollars(line.current.other)}</td><td>{dollars(line.current.net)}</td></tr>)}</tbody>
              <tfoot><tr><th scope="row">Company total</th><td>{dollars(runTotals(preview.run).gross)}</td>
                {taxFields.map(([key]) => <td key={key}>{dollars(runTotals(preview.run)[key])}</td>)}<td>{dollars(runTotals(preview.run).other)}</td><td>{dollars(runTotals(preview.run).net)}</td></tr></tfoot>
            </table></div>
            <p>Finalizing saves the run and its PDFs. Wage payments are handled separately.</p>
            <button type="button" disabled={busy} onClick={() => void submitRun('finalize')}>{busy ? 'Working…' : 'Finalize and save PDFs'}</button>
          </div>}
        </section>}

        {tab === 'Runs' && <section className={styles.panel}>
          <h2>Payroll runs</h2>
          <p>Browse finalized and imported payroll by pay date. Processing times are shown in Puerto Rico time.</p>
          {!finalizedRuns.length && !employees.some(employee => employee.active) &&
            <button type="button" onClick={() => setTab('Employees')}>Set up an employee</button>}
          <RunsHistory key={`${year}/${selected}`} runs={finalizedRuns} employees={employees} selected={selected}
            download={(run, document, label) => void download(run, document, label)} />
        </section>}

        {tab === 'Archive' && <section className={styles.panel}>
          <h2>Payroll archive</h2>
          <p>Find paystubs, payroll registers and records that need reconciliation.</p>
          <PayrollArchive key={year} archive={archive} runs={finalizedRuns} employees={employees}
            downloadArchive={file => void downloadFile(`?archive=${file.id}`, file.filename)}
            downloadRun={(run, document, label) => void download(run, document, label)} />
        </section>}

        {tab === 'YTD withholding' && <section className={styles.panel}>
          <WithholdingView key={year} runs={runs} archive={archive} year={year} exportReport={exportReport}
            openingAction={!opening && employees.length > 0 && <button type="button" onClick={() => setOpening({
              id: crypto.randomUUID(), employeeId: '', through: '', reference: '', verified: false, money: {},
            })}>Add opening balance</button>} />
          {opening && <form className={styles.form} onSubmit={saveOpening}>
            <p>Use a CPA-verified statement for wages paid before the employee’s first Vantage run in this year.</p>
            <fieldset disabled={busy}><legend>Opening totals</legend><div className={styles.fields}>
              <label>Employee<select required value={opening.employeeId} onChange={event => setOpening({ ...opening, employeeId: event.target.value })}>
                <option value="">Choose employee</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
              </select></label>
              <label>Payroll paid through<input required type="date" min={`${year}-01-01`} max={`${year}-12-31`} value={opening.through} onChange={event => setOpening({ ...opening, through: event.target.value })} /></label>
              <label>CPA record reference<input required maxLength={180} value={opening.reference} onChange={event => setOpening({ ...opening, reference: event.target.value })} /></label>
              {openingFields.map(([key, label]) => <label key={key}>{label}<input required inputMode="decimal" pattern="[0-9]{1,7}(\.[0-9]{1,2})?"
                value={opening.money[key] ?? ''} onChange={event => setOpening({ ...opening, money: { ...opening.money, [key]: event.target.value } })} /></label>)}
            </div></fieldset>
            <label className={styles.check}><input type="checkbox" checked={opening.verified} onChange={event => setOpening({ ...opening, verified: event.target.checked })} /> I verified the opening totals against the referenced payroll record.</label>
            <div className={styles.actions}><button type="submit" disabled={!opening.verified || busy}>Save opening balance</button><button type="button" disabled={busy} onClick={() => setOpening(null)}>Cancel</button></div>
          </form>}
        </section>}
      </>}
    </div>
  )
}
