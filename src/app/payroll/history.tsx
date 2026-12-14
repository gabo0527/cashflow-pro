'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { dollars } from '@/lib/payroll'
import type { PayrollArchiveItem, PayrollEmployee, PayrollRun } from '@/lib/payroll'
import { dateLabel, isHistorical, monthLabel, periodLabel, processedLabel } from '@/lib/payroll-report'
import styles from './payroll.module.css'

type GroupMode = 'Month' | 'Employee' | 'Month, then employee' | 'Employee, then month'
const groupModes: GroupMode[] = ['Month', 'Employee', 'Month, then employee', 'Employee, then month']
type GroupItem = { id: string; date: string | null; person: string; personKey: string }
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

function makeGroups<T extends GroupItem>(items: T[], mode: GroupMode) {
  const byMonth = mode.startsWith('Month')
  const groups = new Map<string, { title: string; items: T[] }>()
  for (const item of items) {
    const key = byMonth ? monthOf(item) : personOf(item)
    const title = byMonth ? (item.date ? monthLabel(key) : 'Source files') : item.person
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { title, items: [item] })
  }
  return Array.from(groups.entries()).sort(([a, x], [b, y]) =>
    byMonth ? b.localeCompare(a) : x.title.localeCompare(y.title))
}

function GroupedHistory<T extends GroupItem>({ items, mode, render, unit, focusId }: {
  items: T[]; mode: GroupMode; render: (rows: T[]) => React.ReactNode; unit: string; focusId?: string
}) {
  const groups = makeGroups(items, mode)
  const secondary = mode === 'Month, then employee' ? 'Employee' : mode === 'Employee, then month' ? 'Month' : null
  const focusVisible = groups.some(([, group]) => group.items.some(item => item.id === focusId))
  return <div className={styles.groupList}>
    {groups.map(([key, group], index) => (
      <details key={key} open={(focusVisible ? group.items.some(item => item.id === focusId) : index === 0) || undefined} className={styles.group}>
        <summary className={styles.groupHeading}><strong>{group.title}</strong><span>{group.items.length} {unit}{group.items.length === 1 ? '' : 's'}</span></summary>
        {secondary ? makeGroups(group.items, secondary).map(([id, child]) => (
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

type RunRow = GroupItem & { run: PayrollRun; lines: PayrollRun['lines'] }
export function RunsHistory({ runs, employees, selected, download }: {
  runs: PayrollRun[]; employees: PayrollEmployee[]; selected: string; download: DownloadRun
}) {
  const [mode, setMode] = useState<GroupMode>('Month')
  const [month, setMonth] = useState('')
  const [employee, setEmployee] = useState('')
  const split = mode !== 'Month'
  const rows: RunRow[] = []
  for (const run of runs) {
    const lines = run.lines.filter(line => !employee || line.employee.employee_code === employee)
    if (!lines.length) continue
    if (split) {
      rows.push(...lines.map(line => ({
        id: `${run.id}/${line.employee.id}`, date: run.pay_date, personKey: line.employee.id, person: line.employee.name,
        run, lines: [line],
      })))
    } else {
      rows.push({ id: run.id, date: run.pay_date, personKey: '', person: '', run, lines })
    }
  }
  const filtered = rows.filter(row => !month || monthOf(row) === month)
  return <>
    <HistoryFilters mode={mode} setMode={setMode} month={month} setMonth={setMonth}
      months={visibleMonths(runs.map(run => ({ id: run.id, date: run.pay_date, person: '', personKey: '' })))}
      employee={employee} setEmployee={setEmployee} employees={employees} />
    {!filtered.length ? <p className={styles.empty}>No payroll runs match these filters.</p> : <GroupedHistory key={mode} items={filtered} mode={mode}
      unit={split ? 'pay statement' : 'run'} focusId={filtered.find(row => row.run.id === selected)?.id}
      render={items => <div className={styles.scroll}><table className={styles.historyTable}>
        <thead><tr><th>Pay date</th><th>Pay period</th><th>{split ? 'Employee' : 'Employees'}</th>
          <th>Processed / imported</th><th className={styles.numeric}>Net pay</th><th>Documents</th></tr></thead>
        <tbody>{items.map(({ id, run, lines }) => {
          const imported = isHistorical(run)
          const net = lines.reduce((sum, line) => sum + line.current.net, 0)
          return <tr key={id}>
            <th scope="row">{dateLabel(run.pay_date)}</th>
            <td>{periodLabel(run.period_start, run.period_end)}</td>
            <td>{lines.length === 1 ? lines[0].employee.name : <span title={lines.map(line => line.employee.name).join(', ')}>{lines.length} employees</span>}</td>
            <td><span className={styles.badge}>{imported ? 'Imported' : 'Finalized'}</span>
              {run.finalized_at && <small>{processedLabel(run.finalized_at)} AST</small>}</td>
            <td className={styles.numeric}>{dollars(net)}</td>
            <td><details className={styles.rowDetails} open={run.id === selected || undefined}>
              <summary>View files</summary><div className={styles.fileActions}>
                <button type="button" onClick={() => download(run, 'register', 'payroll-register')}><Download size={14} /> Register</button>
                {lines.map(line => <button type="button" key={line.employee.id} onClick={() => download(run, line.employee.id, line.employee.employee_code)}>
                  <Download size={14} />{lines.length === 1 ? 'Paystub' : line.employee.name}</button>)}
              </div></details></td>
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
  const directory = new Map(employees.map(item => [item.employee_code, item.name]))
  const historical = archive.map(file => ({
    id: file.id, date: file.pay_date, personKey: file.employee_code || 'company',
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
      ...base, id: `${run.id}/${line.employee.id}`, person: line.employee.name, personKey: line.employee.employee_code,
      kind: 'paystub' as const, title: 'Vantage paystub', filename: `Mano-${run.pay_date}-${line.employee.employee_code}.pdf`,
      download: () => downloadRun(run, line.employee.id, line.employee.employee_code),
    }))]
  })
  const files = [...historical, ...generated].sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title))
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
      </select></label><label>Search archive<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Employee, filename or date" /></label></>} />
    {reviewCount > 0 && <button type="button" className={styles.reviewLink} onClick={() => { setKind('review'); setMonth(''); setEmployee(''); setSearch('') }}>
      {reviewCount} {reviewCount === 1 ? 'period needs' : 'periods need'} review</button>}
    {!!selections.length && <GroupedHistory key={mode} items={selections} mode={mode} unit="record" render={sourceRows} />}
    {!!source.length && <details className={styles.group} open={kind === 'source' || undefined}><summary className={styles.groupHeading}><strong>Source files</strong><span>{source.length}</span></summary>{sourceRows(source)}</details>}
    {!selections.length && !source.length && <p className={styles.empty}>No files match these filters.</p>}
  </>
}
