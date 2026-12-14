'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { dollars, paymentMethods } from '@/lib/payroll'
import type { PaymentMethod, PayrollArchiveItem, PayrollEmployee, PayrollPayment, PayrollRun, RunLine } from '@/lib/payroll'
import { dateLabel, isHistorical, monthLabel, periodLabel, processedLabel } from '@/lib/payroll-report'
import styles from './payroll.module.css'

type GroupMode = 'Month' | 'Employee' | 'Month, then employee' | 'Employee, then month' | 'No grouping'
const groupModes: GroupMode[] = ['Month', 'Employee', 'Month, then employee', 'Employee, then month', 'No grouping']
type SortDirection = 'asc' | 'desc'
type SortChoice = { value: string; label: string; format: 'date' | 'text' | 'number' }
const dateSort: SortChoice = { value: 'date', label: 'Date', format: 'date' }
const employeeSort: SortChoice = { value: 'employee', label: 'Employee name', format: 'text' }
const employeeIdSort: SortChoice = { value: 'employeeId', label: 'Employee ID', format: 'number' }
const runSortChoices: SortChoice[] = [
  dateSort, employeeSort, employeeIdSort, { value: 'gross', label: 'Gross pay', format: 'number' },
  { value: 'net', label: 'Net pay', format: 'number' },
]
const archiveSortChoices: SortChoice[] = [
  dateSort, employeeSort, employeeIdSort, { value: 'title', label: 'Document type', format: 'text' },
  { value: 'filename', label: 'Filename', format: 'text' },
]
const alphabetic = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' })
const descending = (direction: SortDirection) => direction === 'desc' ? -1 : 1

function useHistorySort(choices: SortChoice[]) {
  const [sort, setSort] = useState({ value: 'date', direction: 'desc' as SortDirection })
  const choice = choices.find(option => option.value === sort.value) ?? dateSort
  const orderLabels = choice.format === 'date' ? ['Oldest first', 'Newest first'] :
    choice.format === 'number' ? ['Low to high', 'High to low'] : ['A to Z', 'Z to A']
  const controls = <>
    <label>Sort by<select value={sort.value} onChange={event => {
      const value = event.target.value
      setSort({ value, direction: value === 'date' ? 'desc' : 'asc' })
    }}>{choices.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    <label>Sort order<select value={sort.direction} onChange={event => setSort({ ...sort, direction: event.target.value as SortDirection })}>
      <option value="asc">{orderLabels[0]}</option><option value="desc">{orderLabels[1]}</option>
    </select></label>
  </>
  return { ...sort, controls }
}
type GroupItem = { id: string; date: string | null; person: string; personKey: string; employeeCode?: string }
const monthOf = (item: GroupItem) => item.date?.slice(0, 7) ?? 'Undated'
const personOf = (item: GroupItem) => item.personKey
const archiveLabels = {
  original: 'Original paystub', reconstructed: 'Reconstructed paystub', register: 'Payroll register',
  source: 'Source workbook', review: 'Needs review', paystub: 'Vantage paystub',
}
type HistoryFile = GroupItem & {
  title: string; filename: string; note: string | null; period: string; kind: keyof typeof archiveLabels;
  download?: () => void
}
type DownloadRun = (run: PayrollRun, document: string, label: string) => void

function makeGroups<T extends GroupItem>(items: T[], mode: GroupMode, sort?: { value: string; direction: SortDirection }) {
  const byMonth = mode.startsWith('Month')
  const groups = new Map<string, { title: string; items: T[] }>()
  for (const item of items) {
    const key = byMonth ? monthOf(item) : personOf(item)
    const title = byMonth ? (item.date ? monthLabel(key) : 'Source files') : item.person
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { title, items: [item] })
  }
  const order = byMonth
    ? sort?.value === 'date' ? descending(sort.direction) : -1
    : sort?.value === 'employee' || sort?.value === 'employeeId' ? descending(sort.direction) : 1
  return Array.from(groups.entries()).sort(([a, x], [b, y]) => {
    const comparison = byMonth || sort?.value === 'employeeId'
      ? alphabetic.compare(byMonth ? a : x.items[0].employeeCode || a, byMonth ? b : y.items[0].employeeCode || b)
      : alphabetic.compare(x.title, y.title)
    return comparison * order
  })
}

function GroupedHistory<T extends GroupItem>({ items, mode, render, unit, focusId, summarize, sort }: {
  items: T[]; mode: GroupMode; render: (rows: T[]) => React.ReactNode; unit: string; focusId?: string; summarize?: (rows: T[]) => string
  sort?: { value: string; direction: SortDirection }
}) {
  if (mode === 'No grouping') return <div className={styles.groupList}>{render(items)}</div>
  const groups = makeGroups(items, mode, sort)
  const secondary = mode === 'Month, then employee' ? 'Employee' : mode === 'Employee, then month' ? 'Month' : null
  const focusVisible = groups.some(([, group]) => group.items.some(item => item.id === focusId))
  return <div className={styles.groupList}>
    {groups.map(([key, group], index) => (
      <details key={key} open={(focusVisible ? group.items.some(item => item.id === focusId) : index === 0) || undefined} className={styles.group}>
        <summary className={styles.groupHeading}><strong>{group.title}</strong><span>{group.items.length} {unit}{group.items.length === 1 ? '' : 's'}{summarize && ` · ${summarize(group.items)}`}</span></summary>
        {secondary ? makeGroups(group.items, secondary, sort).map(([id, child]) => (
          <section className={styles.subgroup} key={id}><h3>{child.title}</h3>{render(child.items)}</section>
        )) : render(group.items)}
      </details>
    ))}
  </div>
}

function HistoryFilters({ mode, setMode, month, setMonth, months, employee, setEmployee, employees, extra }: {
  mode: GroupMode; setMode: (value: GroupMode) => void; month: string; setMonth: (value: string) => void; months: string[];
  employee: string; setEmployee: (value: string) => void; employees: PayrollEmployee[]; extra?: React.ReactNode
}) {
  return <div className={styles.historyFilters}>
    <label>Group by<select value={mode} onChange={event => setMode(event.target.value as GroupMode)}>
      {groupModes.map(option => <option key={option}>{option}</option>)}</select></label>
    <label>Pay month<select value={month} onChange={event => setMonth(event.target.value)}>
      <option value="">All months</option>{months.map(value => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></label>
    <label>Employee<select value={employee} onChange={event => setEmployee(event.target.value)}>
      <option value="">All employees</option>{employees.map(item => <option key={item.id} value={item.employee_code}>{item.name}</option>)}
    </select></label>
    {extra}
  </div>
}

function visibleMonths(items: GroupItem[]) {
  return Array.from(new Set(items.flatMap(entry => entry.date ? [monthOf(entry)] : []))).sort().reverse()
}

type RunRow = GroupItem & { run: PayrollRun; line: RunLine; receipt?: PayrollPayment }
type RecordPayment = (values: { runId: string; employeeId: string; paidOn: string; method: string; reference: string }) => Promise<boolean>
const paymentKey = (runId: string, employeeId: string) => `${runId}/${employeeId}`

function PaymentConfirmation({ run, line, onSave }: { run: PayrollRun; line: RunLine; onSave: RecordPayment }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [method, setMethod] = useState<PaymentMethod | ''>(line.payment_method ?? '')
  const [paidOn, setPaidOn] = useState('')
  const [reference, setReference] = useState('')
  if (!open) return <button type="button" aria-label={`Record payment for ${line.employee.name} on ${dateLabel(run.pay_date)}`}
    onClick={() => setOpen(true)}>Record paid</button>
  return <form className={styles.paymentForm} onSubmit={async event => {
    event.preventDefault()
    setSaving(true)
    try {
      const success = await onSave({ runId: run.id, employeeId: line.employee.id, paidOn, method, reference })
      if (success) setOpen(false)
    } finally { setSaving(false) }
  }}>
    <label>Actual payment date<input type="date" required value={paidOn} onChange={event => setPaidOn(event.target.value)} /></label>
    <label>Actual payment method<select required value={method} onChange={event => setMethod(event.target.value as PaymentMethod)}>
      <option value="">Choose payment method</option>{Object.entries(paymentMethods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label>Confirmation reference<input maxLength={120} value={reference} onChange={event => setReference(event.target.value)} placeholder="Optional check or transfer reference" /></label>
    <div className={styles.actions}><button type="submit" className={styles.primary} disabled={saving}>Save payment</button>
      <button type="button" disabled={saving} onClick={() => setOpen(false)}>Cancel</button></div>
  </form>
}

export function RunsHistory({ runs, recorded, paid, employees, selected, download, recordPayment }: {
  runs: PayrollRun[]; recorded: PayrollPayment[]; paid: PayrollPayment[];
  employees: PayrollEmployee[]; selected: string; download: DownloadRun; recordPayment: RecordPayment
}) {
  const [mode, setMode] = useState<GroupMode>('Month')
  const [basis, setBasis] = useState<'payroll' | 'paid'>('payroll')
  const [month, setMonth] = useState('')
  const [employee, setEmployee] = useState('')
  const sort = useHistorySort(runSortChoices)
  const receipts = new Map(recorded.map(receipt => [paymentKey(receipt.run_id, receipt.employee_id), receipt]))
  const rows: RunRow[] = basis === 'payroll' ? runs.flatMap(run => run.lines.map(line => ({
    id: paymentKey(run.id, line.employee.id), date: run.pay_date, personKey: line.employee.id, person: line.employee.name, employeeCode: line.employee.employee_code,
    run, line, receipt: receipts.get(paymentKey(run.id, line.employee.id)),
  }))) : paid.flatMap(receipt => {
    const run = receipt.run
    const line = run?.lines.find(entry => entry.employee.id === receipt.employee_id)
    return run && line ? [{
      id: paymentKey(run.id, line.employee.id), date: receipt.paid_on, personKey: line.employee.id,
      person: line.employee.name, employeeCode: line.employee.employee_code, run, line, receipt,
    }] : []
  })
  const filtered = rows.filter(row => (!month || monthOf(row) === month) && (!employee || row.line.employee.employee_code === employee))
  filtered.sort((a, b) => {
    const order = sort.value === 'net' ? a.line.current.net - b.line.current.net :
      sort.value === 'gross' ? a.line.current.gross - b.line.current.gross :
        sort.value === 'employeeId' ? alphabetic.compare(a.line.employee.employee_code, b.line.employee.employee_code) :
          sort.value === 'employee' ? alphabetic.compare(a.person, b.person) :
            (a.date || '').localeCompare(b.date || '')
    return order * descending(sort.direction) || (b.date || '').localeCompare(a.date || '') ||
      alphabetic.compare(a.person, b.person) || a.id.localeCompare(b.id)
  })
  const confirmed = filtered.filter(row => row.receipt)
  const netTotal = (items: RunRow[]) => dollars(items.reduce((sum, row) => sum + row.line.current.net, 0))
  return <>
    <HistoryFilters mode={mode} setMode={setMode} month={month} setMonth={setMonth}
      months={visibleMonths(rows)} employee={employee} setEmployee={setEmployee} employees={employees}
      extra={<><label>Date basis<select value={basis} onChange={event => {
        setBasis(event.target.value as typeof basis); setMonth('')
      }}><option value="payroll">Payroll pay date</option><option value="paid">Actual payment date</option></select></label>{sort.controls}</>} />
    {!!filtered.length && <div className={styles.paymentTotals}>
      <div><span>{basis === 'paid' ? 'Recorded paid' : 'Net pay listed'}</span><strong>{netTotal(filtered)}</strong></div>
      {basis === 'payroll' && <div><span>Confirmed paid</span><strong>{netTotal(confirmed)}</strong></div>}
      <div><span>Employee payments</span><strong>{filtered.length}</strong></div>
    </div>}
    {!filtered.length ? <p className={styles.empty}>{basis === 'paid' ? 'No confirmed payments match these dates.' : 'No payroll payments match these filters.'}</p> :
      <GroupedHistory key={`${mode}/${basis}/${month}`} items={filtered} mode={mode} sort={sort}
        unit="payment" summarize={items => `${netTotal(items)} ${basis === 'paid' ? 'paid' : 'net pay'}`}
        focusId={filtered.find(row => row.run.id === selected)?.id}
        render={items => <div className={styles.scroll}><table className={styles.historyTable}>
          <thead><tr><th>Employee</th><th>Pay date / period</th><th className={styles.numeric}>Gross pay</th><th className={styles.numeric}>Net pay</th>
            <th>Payment confirmation</th><th>Run / documents</th></tr></thead>
          <tbody>{items.map(({ id, run, line, receipt }) => {
            const imported = isHistorical(run)
            return <tr key={id}>
              <th scope="row">{line.employee.name}<small>{line.employee.employee_code}</small></th>
              <td><strong>{dateLabel(run.pay_date)}</strong><small>{periodLabel(run.period_start, run.period_end)}</small></td>
              <td className={styles.numeric}>{dollars(line.current.gross)}</td>
              <td className={styles.numeric}><strong>{dollars(line.current.net)}</strong></td>
              <td>{receipt ? <>
                <span className={styles.paidBadge}>Paid {dateLabel(receipt.paid_on)}</span>
                <small>{paymentMethods[receipt.method]}{receipt.reference ? ` · ${receipt.reference}` : ''}</small>
              </> : <>
                <span className={styles.badge}>{imported ? 'Payment unconfirmed' : 'Awaiting confirmation'}</span>
                {line.payment_method && <small>Planned {paymentMethods[line.payment_method].toLowerCase()}</small>}
                <PaymentConfirmation run={run} line={line} onSave={recordPayment} />
              </>}</td>
              <td><span className={styles.badge}>{imported ? 'Imported' : 'Finalized'}</span>
                {run.finalized_at && <small>{processedLabel(run.finalized_at)} AST</small>}
                <details className={styles.rowDetails} open={run.id === selected || undefined}>
                  <summary>View files</summary><div className={styles.fileActions}>
                    <button type="button" onClick={() => download(run, line.employee.id, line.employee.employee_code)}><Download size={14} /> Paystub</button>
                    <button type="button" onClick={() => download(run, 'register', 'payroll-register')}><Download size={14} /> Run register</button>
                  </div></details>
              </td>
            </tr>
          })}</tbody>
        </table></div>} />}
  </>
}

export function PayrollArchive({ archive, runs, employees, downloadArchive, downloadRun }: {
  archive: PayrollArchiveItem[]; runs: PayrollRun[]; employees: PayrollEmployee[];
  downloadArchive: (file: PayrollArchiveItem) => void; downloadRun: DownloadRun
}) {
  const [mode, setMode] = useState<GroupMode>('Month, then employee')
  const [month, setMonth] = useState('')
  const [employee, setEmployee] = useState('')
  const [kind, setKind] = useState('')
  const [search, setSearch] = useState('')
  const sort = useHistorySort(archiveSortChoices)
  const directory = new Map(employees.map(item => [item.employee_code, item.name]))
  const historical = archive.map(file => ({
    id: file.id, date: file.pay_date, personKey: file.employee_code || 'company', employeeCode: file.employee_code || undefined,
    person: file.employee_code ? directory.get(file.employee_code) || file.employee_code : 'Company files',
    kind: file.kind, title: archiveLabels[file.kind], filename: file.filename, note: file.note,
    period: file.period_start && file.period_end ? periodLabel(file.period_start, file.period_end) : '',
    download: file.media_type ? () => downloadArchive(file) : undefined,
  }))
  const generated: HistoryFile[] = runs.filter(run => !isHistorical(run)).flatMap(run => {
    const base = { date: run.pay_date, period: periodLabel(run.period_start, run.period_end), note: null }
    return [{
      ...base, id: `${run.id}/register`, person: 'Company files', personKey: 'company', kind: 'register' as const,
      title: 'Payroll register', filename: `Mano-${run.pay_date}-payroll-register.pdf`,
      download: () => downloadRun(run, 'register', 'payroll-register'),
    }, ...run.lines.map(line => ({
      ...base, id: `${run.id}/${line.employee.id}`, person: line.employee.name, personKey: line.employee.employee_code, employeeCode: line.employee.employee_code,
      kind: 'paystub' as const, title: 'Vantage paystub', filename: `Mano-${run.pay_date}-${line.employee.employee_code}.pdf`,
      download: () => downloadRun(run, line.employee.id, line.employee.employee_code),
    }))]
  })
  const files = [...historical, ...generated].sort((a, b) => {
    const order = sort.value === 'employee' ? alphabetic.compare(a.person, b.person) :
      sort.value === 'employeeId' ? alphabetic.compare(a.employeeCode || '', b.employeeCode || '') :
        sort.value === 'title' ? alphabetic.compare(a.title, b.title) :
          sort.value === 'filename' ? alphabetic.compare(a.filename, b.filename) :
            (a.date || '').localeCompare(b.date || '')
    return order * descending(sort.direction) || (b.date || '').localeCompare(a.date || '') ||
      alphabetic.compare(a.title, b.title) || a.id.localeCompare(b.id)
  })
  const matches = (file: HistoryFile) =>
    (!month || monthOf(file) === month) && (!employee || file.personKey === employee) && (!kind || file.kind === kind) &&
    `${file.person} ${file.personKey} ${file.filename} ${file.date} ${file.title}`.toLowerCase().includes(search.trim().toLowerCase())
  const selections = files.filter(file => file.kind !== 'source' && matches(file))
  const source = files.filter(file => file.kind === 'source' && matches(file))
  const reviewCount = files.filter(file => file.kind === 'review').length
  const sourceRows = (items: HistoryFile[]) => <div className={styles.scroll}><table className={styles.historyTable}>
    <thead><tr><th>Document</th><th>Employee</th><th>Pay date</th><th>Pay period</th><th>File</th></tr></thead>
    <tbody>{items.map(file => <tr key={file.id}>
      <th scope="row"><span className={file.kind === 'review' ? styles.reviewTag : undefined}>{file.title}</span>
        {(file.note || file.filename) && <details className={styles.rowDetails}><summary>Details</summary>
          <small>{file.filename}</small>{file.note && <small>{file.note}</small>}</details>}</th>
      <td>{file.person}{file.personKey !== 'company' && file.person !== file.personKey && <small>{file.personKey}</small>}</td>
      <td>{file.date ? dateLabel(file.date) : '—'}</td><td>{file.period || '—'}</td>
      <td>{file.download ? <button type="button" onClick={file.download} aria-label={`Download ${file.title}${file.date ? ` for ${file.person} on ${dateLabel(file.date)}` : ''}`}>
        <Download size={15} /> Download</button> : '—'}</td>
    </tr>)}</tbody>
  </table></div>
  return <>
    <HistoryFilters mode={mode} setMode={setMode} month={month} setMonth={setMonth} months={visibleMonths(files)}
      employee={employee} setEmployee={setEmployee} employees={employees}
      extra={<><label>Document type<select value={kind} onChange={event => setKind(event.target.value)}>
        <option value="">All documents</option>{Object.entries(archiveLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label><label>Search archive<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Employee, filename or date" /></label>{sort.controls}</>} />
    {reviewCount > 0 && <button type="button" className={styles.reviewLink} onClick={() => { setKind('review'); setMonth(''); setEmployee(''); setSearch('') }}>
      {reviewCount} {reviewCount === 1 ? 'period needs' : 'periods need'} review</button>}
    {!!selections.length && <GroupedHistory key={mode} items={selections} mode={mode} sort={sort} unit="record" render={sourceRows} />}
    {!!source.length && <details className={styles.group} open={kind === 'source' || undefined}><summary className={styles.groupHeading}><strong>Source files</strong><span>{source.length}</span></summary>{sourceRows(source)}</details>}
    {!selections.length && !source.length && <p className={styles.empty}>No files match these filters.</p>}
  </>
}
