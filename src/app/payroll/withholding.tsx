'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { dollars, taxFields, totalWithheld } from '@/lib/payroll'
import type { PayrollArchiveItem, PayrollRun } from '@/lib/payroll'
import { buildPayrollReport, dateLabel, defaultReportFields, reportFields, reportLayouts, reportValue } from '@/lib/payroll-report'
import type { ReportField, ReportLayout, ReportOptions } from '@/lib/payroll-report'
import styles from './payroll.module.css'
import { payrollCollator, sortMultiplier, usePayrollSort } from './sort-controls'
import type { SortChoice } from './sort-controls'

const withholdingSortChoices: SortChoice<ReportField | 'employee'>[] = [
  { value: 'employee', label: 'Employee name', format: 'text' },
  ...taxFields.map(([value, label]) => ({ value, label, format: 'number' as const })),
  { value: 'withheld', label: 'Total withheld', format: 'number' },
]

function throughDate(year: string) {
  const values = new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Puerto_Rico',
  }).formatToParts(new Date())
  const parts = Object.fromEntries(values.map(part => [part.type, part.value]))
  return year === parts.year ? `${parts.year}-${parts.month}-${parts.day}` : `${year}-12-31`
}

function CpaExport({ runs, year, through, exportReport }: {
  runs: PayrollRun[]; year: string; through: string;
  exportReport: (options: ReportOptions, format: 'csv' | 'pdf') => Promise<void>
}) {
  const fromYear = `${year}-01-01`
  const toYear = `${year}-12-31`
  const [from, setFrom] = useState(fromYear)
  const [end, setEnd] = useState(through)
  const [layout, setLayout] = useState<ReportLayout>('Company and employees')
  const [fields, setFields] = useState<ReportField[]>(defaultReportFields)
  const [employees, setEmployees] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const selection = { from, through: end, layout, employees, fields }
  const choices = buildPayrollReport(runs, {
    from: fromYear, through: toYear, layout, employees: [], fields,
  }).balances.map(row => row.employee)
  const valid = Boolean(from && end && from >= fromYear && end <= toYear && from <= end)
  const preview = valid ? buildPayrollReport(runs, selection) : null

  async function download(format: 'csv' | 'pdf') {
    setBusy(true)
    try {
      await exportReport(selection, format)
    } finally {
      setBusy(false)
    }
  }

  return <section className={styles.exportPanel} aria-label="CPA export settings">
    <h3>CPA export</h3>
    <div className={styles.fields}>
      <label>First pay date<input type="date" value={from} min={fromYear} max={end || toYear} onChange={event => setFrom(event.target.value)} /></label>
      <label>Last pay date<input type="date" value={end} min={from || fromYear} max={toYear} onChange={event => setEnd(event.target.value)} /></label>
      <label>Report layout<select value={layout} onChange={event => setLayout(event.target.value as ReportLayout)}>
        {reportLayouts.map(option => <option key={option}>{option}</option>)}
      </select></label>
    </div>
    <div className={styles.exportOptions}>
      <fieldset><legend>Columns to include</legend>
        {reportFields.map(([key, label]) => <label key={key} className={styles.check}>
          <input type="checkbox" checked={fields.includes(key)} onChange={event => setFields(current =>
            event.target.checked ? [...current, key] : current.filter(field => field !== key))} />{label}</label>)}
      </fieldset>
      <fieldset><legend>Employees</legend>
        <label className={styles.check}><input type="checkbox" checked={!employees.length} onChange={event => {
          if (event.target.checked) setEmployees([])
          else if (choices.length) setEmployees(choices.map(employee => employee.id))
        }} />All employees</label>
        {choices.map(employee => <label key={employee.id} className={styles.check}><input type="checkbox"
          checked={!employees.length || employees.includes(employee.id)} onChange={event => {
            const checked = event.target.checked
            setEmployees(current => {
              const existing = current.length ? current : choices.map(item => item.id)
              const selected = checked ? [...existing, employee.id] : existing.filter(id => id !== employee.id)
              return selected.length ? selected : existing
            })
          }} />{employee.name}</label>)}
        <small>Keep at least one employee selected.</small>
      </fieldset>
    </div>
    <div className={styles.exportFooter}>
      <p>{!valid ? 'Choose a valid date range in this tax year.' :
        !preview?.entries.length ? 'No payroll matches this selection.' :
          `${preview.balances.length} ${preview.balances.length === 1 ? 'employee' : 'employees'} · ${preview.entries.length} payroll and opening balance entries`}</p>
      <div className={styles.actions}>
        <button type="button" disabled={busy || !fields.length || !preview?.entries.length} onClick={() => void download('csv')}><Download size={16} /> Download CSV</button>
        <button type="button" disabled={busy || !fields.length || !preview?.entries.length} onClick={() => void download('pdf')}><Download size={16} /> Download PDF</button>
      </div>
    </div>
  </section>
}

export function WithholdingView({ runs, archive, year, exportReport, openingAction }: {
  runs: PayrollRun[]; archive: PayrollArchiveItem[]; year: string;
  exportReport: (options: ReportOptions, format: 'csv' | 'pdf') => Promise<void>;
  openingAction: React.ReactNode
}) {
  const [filter, setFilter] = useState('')
  const [exportOpen, setExportOpen] = useState(false)
  const sort = usePayrollSort(withholdingSortChoices, 'employee', 'asc')
  const through = throughDate(year)
  const summary = buildPayrollReport(runs, {
    from: `${year}-01-01`, through, employees: [], fields: defaultReportFields, layout: 'Company and employees',
  })
  const pending = archive.filter(file => file.kind === 'review' && file.pay_date && file.pay_date <= through).length
  const visibleEmployees = summary.balances.filter(({ employee }) =>
    `${employee.name} ${employee.employee_code}`.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => {
      const byName = payrollCollator.compare(a.employee.name, b.employee.name)
      const column = sort.value
      const comparison = column === 'employee' ? byName : reportValue(a.money, column) - reportValue(b.money, column)
      return comparison * sortMultiplier(sort.direction) || byName ||
        payrollCollator.compare(a.employee.employee_code, b.employee.employee_code)
    })
  function columnOrder(column: ReportField | 'employee') {
    if (sort.value !== column) return undefined
    return sort.direction === 'asc' ? 'ascending' : 'descending'
  }
  return <>
    <div className={styles.sectionHeading}>
      <div><h2>{year} withholding overview</h2><p>Through {dateLabel(through)} by pay date{summary.latestPayDate && <> · Latest payroll {dateLabel(summary.latestPayDate)}</>}</p></div>
      <div className={styles.actions}>{openingAction}
        <button type="button" className={styles.primary} onClick={() => setExportOpen(!exportOpen)} aria-expanded={exportOpen}>
          <Download size={16} /> {exportOpen ? 'Close CPA export' : 'Customize CPA export'}</button></div>
    </div>
    {exportOpen && <CpaExport key={year} runs={runs} year={year} through={through} exportReport={exportReport} />}
    <div className={styles.companyMetrics} aria-label="Company withholding by tax">
      <div className={styles.totalMetric}><span>Total employee withholding</span><strong>{dollars(totalWithheld(summary.total))}</strong></div>
      {taxFields.map(([key, label]) => <div key={key}><span>{label}</span><strong>{dollars(reportValue(summary.total, key))}</strong></div>)}
    </div>
    <h3>Employee withholding</h3>
    <div className={styles.historyFilters}>
      <label>Find an employee<input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
      {sort.controls}
    </div>
    {visibleEmployees.length === 0 ? <p className={styles.empty}>{summary.balances.length ? 'No employees match your search.' : 'Withholding totals appear after the first finalized run or verified opening balance.'}</p> :
      <div className={styles.scroll}><table className={styles.withholdingTable}>
        <thead><tr><th scope="col" aria-sort={columnOrder('employee')}>Employee</th>
          {taxFields.map(([key, label]) => <th scope="col" key={key} aria-sort={columnOrder(key)}>{label}</th>)}
          <th scope="col" aria-sort={columnOrder('withheld')}>Total withheld</th></tr></thead>
        <tbody>{visibleEmployees.map(({ employee, money }) => <tr key={employee.id}>
          <th scope="row">{employee.name}<small>{employee.employee_code}</small></th>
          {taxFields.map(([key]) => <td key={key}>{dollars(money[key])}</td>)}<td><strong>{dollars(totalWithheld(money))}</strong></td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Company total</th>{taxFields.map(([key]) => <td key={key}>{dollars(summary.total[key])}</td>)}
          <td>{dollars(totalWithheld(summary.total))}</td></tr></tfoot>
      </table></div>}
    {pending > 0 && <p className={styles.reconciliation}>{pending} archived {pending === 1 ? 'period needs' : 'periods need'} reconciliation and {pending === 1 ? 'is' : 'are'} excluded from these totals. See Archive for details.</p>}
  </>
}
