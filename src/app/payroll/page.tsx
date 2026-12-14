'use client'

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { addMoney, dollars, emptyMoney, openingFields, paymentMethods, regularHourly, regularSalary, taxFields } from '@/lib/payroll'
import type { PayrollArchiveItem, PayrollEmployee, PayrollPayment, PayrollRun } from '@/lib/payroll'
import styles from './payroll.module.css'
import { PayrollArchive, RunsHistory } from './history'
import { WithholdingView } from './withholding'
import { EmployeePayTerms, EmployeePaymentMethod, EmployeeSetup } from './employee-setup'
import type { ReportOptions } from '@/lib/payroll-report'

type Tab = 'Runs' | 'Employees' | 'YTD withholding' | 'Archive'
type Dates = Pick<PayrollRun, 'pay_date' | 'period_start' | 'period_end'>
type Entry = { employeeId: string; regular: string; overtime: string; otherEarnings: string; pr: string; other: string; regularHours: string }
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
  const [recorded, setRecorded] = useState<PayrollPayment[]>([])
  const [paid, setPaid] = useState<PayrollPayment[]>([])
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [employeeForm, setEmployeeForm] = useState<PayrollEmployee | 'new' | null>(null)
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
        setRecorded(result.recorded ?? [])
        setPaid(result.paid ?? [])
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
  function addEmployee() {
    setTab('Employees')
    setEmployeeForm('new')
    setError('')
    setNotice('')
  }
  function toggleEmployee(employee: PayrollEmployee, include: boolean) {
    setPreview(null)
    const regular = regularSalary(employee)
    setEntries(current => include
      ? [...current, { employeeId: employee.id, regular: regular === null ? '' : (regular / 100).toFixed(2),
        overtime: '0', otherEarnings: '0', pr: '', other: '0', regularHours: '' }]
      : current.filter(entry => entry.employeeId !== employee.id))
  }

  async function saveEmployee(values: unknown) {
    setBusy(true)
    setError('')
    try {
      await request('', { ...(values as object), action: 'employee' })
      setEmployeeForm(null)
      setNotice('Employee saved.')
      setReload(value => value + 1)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function recordPayment(values: { runId: string; employeeId: string; paidOn: string; method: string; reference: string }) {
    try {
      await request('', { ...values, action: 'record-payment' })
      setNotice('External payment recorded.')
      setReload(value => value + 1)
      return true
    } catch (failure) {
      setError((failure as Error).message)
      return false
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
        {available && tab === 'Runs' && !runId && <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={addEmployee}><Plus size={16} /> Add employee</button>
          <button type="button" onClick={startRun} disabled={!employees.some(employee => employee.active)}><Plus size={17} /> New payroll run</button>
        </div>}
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
          <div className={styles.sectionHeading}><div><h2>{employeeForm === 'new' ? 'Set up a new employee' : employeeForm ? `Edit ${employeeForm.name}` : 'Employee payroll setup'}</h2>
            <p>Manage compensation, pay frequency, payment method, and Puerto Rico withholding details.</p></div>
            {!employeeForm && <button type="button" className={styles.primary} onClick={addEmployee}><Plus size={16} /> Add employee</button>}
          </div>
          {employeeForm && <EmployeeSetup key={employeeForm === 'new' ? 'new' : employeeForm.id}
            employee={employeeForm === 'new' ? null : employeeForm} busy={busy} save={saveEmployee} close={() => setEmployeeForm(null)} />}
          {!employeeForm && (employees.length === 0 ? <p>Add your first Puerto Rico employee to start a payroll run.</p> :
            <div className={styles.scroll}><table className={styles.historyTable}>
              <thead><tr><th>Employee</th><th>Compensation</th><th>Pay frequency</th><th>Payment method</th><th>Status</th><th>Setup</th></tr></thead>
              <tbody>{employees.map(employee => <tr key={employee.id}>
                <th scope="row">{employee.name}<small>{employee.employee_code}</small></th>
                <td><EmployeePayTerms employee={employee} /></td><td>{employee.frequency}</td><td><EmployeePaymentMethod employee={employee} /></td>
                <td>{employee.active ? 'Active' : 'Inactive'}</td>
                <td><button type="button" aria-label={`Edit payroll setup for ${employee.name}`} onClick={() => setEmployeeForm(employee)}>Edit setup</button></td>
              </tr>)}</tbody>
            </table></div>)}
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
                  <label className={styles.check}><input type="checkbox" checked={Boolean(entry)} onChange={event => toggleEmployee(employee, event.target.checked)} />
                    {employee.name} <span>{employee.frequency}{employee.setup?.payment_method ? ` · ${paymentMethods[employee.setup.payment_method]}` : ' · Payment method to confirm'}</span></label>
                  {entry && <div className={styles.fields}>
                    {employee.setup?.pay_type === 'Hourly' && employee.setup.hourly_rate && <label>Approved regular hours
                      <input inputMode="decimal" placeholder="Optional" value={entry.regularHours} onChange={event => {
                        const hours = event.target.value
                        const estimate = /^[0-9]{1,3}(\.[0-9]{1,2})?$/.test(hours) ? regularHourly(employee, Math.round(Number(hours) * 100)) : null
                        setPreview(null)
                        setEntries(current => current.map(item => item.employeeId === employee.id ?
                          { ...item, regularHours: hours, regular: estimate === null ? '' : (estimate / 100).toFixed(2) } : item))
                      }} />
                    </label>}
                    {entryFields.map(([key, label]) => <label key={key}>{label}
                    <input required inputMode="decimal" pattern="[0-9]{1,7}(\.[0-9]{1,2})?" value={entry[key]}
                      onChange={event => {
                        setPreview(null)
                        setEntries(current => current.map(item => item.employeeId === employee.id ? { ...item, [key]: event.target.value, ...(key === 'regular' ? { regularHours: '' } : {}) } : item))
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
          <p>See each employee’s pay by month and confirm payments made outside Vantage.</p>
          {!finalizedRuns.length && !employees.some(employee => employee.active) &&
            <button type="button" onClick={() => setTab('Employees')}>Set up an employee</button>}
          <RunsHistory key={`${year}/${selected}`} runs={finalizedRuns} employees={employees} selected={selected} recorded={recorded} paid={paid} recordPayment={recordPayment}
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
