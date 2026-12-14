import { addMoney, emptyMoney, taxFields, totalWithheld } from './payroll'
import type { Money, PayrollEmployee, PayrollRun } from './payroll'

export const reportFields = [
  ...taxFields, ['withheld', 'Total employee withholding'], ['gross', 'Gross pay'], ['net', 'Net pay'],
] as const
export type ReportField = typeof reportFields[number][0]
export const reportLayouts = ['Company and employees', 'Company only', 'By employee', 'Payroll detail'] as const
export type ReportLayout = typeof reportLayouts[number]
export const defaultReportFields: ReportField[] = [...taxFields.map(([key]) => key), 'withheld']
export type ReportOptions = {
  from: string
  through: string
  employees: string[]
  fields: ReportField[]
  layout: ReportLayout
}
export type ReportMeta = { name: string; flagged: number; generatedAt: string }

const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const processedFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Puerto_Rico',
})
const longProcessedFormat = new Intl.DateTimeFormat('en-US', {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  timeZone: 'America/Puerto_Rico', timeZoneName: 'short',
})

export const monthLabel = (month: string) => monthFormat.format(new Date(`${month}-01T12:00:00Z`))
export const dateLabel = (date: string) => dateFormat.format(new Date(`${date}T12:00:00Z`))
export const processedLabel = (timestamp: string) => processedFormat.format(new Date(timestamp))
export const reportTimestamp = (timestamp: string) => longProcessedFormat.format(new Date(timestamp))
export const isHistorical = (run: PayrollRun) => Boolean(run.source_reference?.startsWith('Imported payroll'))
export const reportValue = (money: Money, key: ReportField) => key === 'withheld' ? totalWithheld(money) : money[key]
export const periodLabel = (start: string, end: string) => `${dateLabel(start)} – ${dateLabel(end)}`

export function buildPayrollReport(runs: PayrollRun[], options: ReportOptions) {
  const employeeIds = new Set(options.employees)
  const allowedFields = new Set(options.fields)
  const fields = reportFields.filter(([key]) => allowedFields.has(key))
  const entries = runs.filter(run => run.pay_date >= options.from && run.pay_date <= options.through)
    .flatMap(run => run.lines.filter(line => !employeeIds.size || employeeIds.has(line.employee.id))
      .map(line => ({ run, employee: line.employee, money: line.current })))
    .sort((a, b) => a.run.pay_date.localeCompare(b.run.pay_date) || a.employee.name.localeCompare(b.employee.name))
  const byEmployee = new Map<string, { employee: PayrollEmployee; money: Money }>()
  let total = emptyMoney
  for (const row of entries) {
    const prior = byEmployee.get(row.employee.id)
    byEmployee.set(row.employee.id, {
      employee: row.employee,
      money: addMoney(prior?.money ?? emptyMoney, row.money),
    })
    total = addMoney(total, row.money)
  }
  const balances = Array.from(byEmployee.values()).sort((a, b) => a.employee.name.localeCompare(b.employee.name))
  const latestPayDate = entries.filter(row => row.run.kind !== 'opening').at(-1)?.run.pay_date
  return { options, fields, entries, balances, total, latestPayDate }
}

export type PayrollReport = ReturnType<typeof buildPayrollReport>

export function reportNotes(report: PayrollReport, meta: ReportMeta) {
  const list = [
    'USD. Reporting period uses pay dates. Verified opening balances are included when their recorded dates fall within the reporting period.',
  ]
  if (report.latestPayDate) list.push(`Latest included payroll pay date: ${dateLabel(report.latestPayDate)}.`)
  if (report.options.employees.length) list.push('Totals reflect only the employees selected for this export.')
  if (meta.flagged) list.push(`${meta.flagged} archived ${meta.flagged === 1 ? 'period needs' : 'periods need'} reconciliation and ${meta.flagged === 1 ? 'is' : 'are'} excluded from these amounts.`)
  return list
}

const csvText = (value: string) => {
  // Force user-controlled text to remain text in spreadsheet apps.
  const safe = /^\s*[=+@\-]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value
  return '"' + safe.replace(/"/g, '""') + '"'
}
const rawAmount = (cents: number) => (cents / 100).toFixed(2)

export function payrollCsv(report: PayrollReport, meta: ReportMeta) {
  const { fields, options, total, balances, entries } = report
  const companyLabel = options.employees.length ? 'Selected employees total' : 'Company total'
  const amounts = (money: Money) => fields.map(([key]) => rawAmount(reportValue(money, key)))
  const summaries = options.layout !== 'Payroll detail'
  const heading = summaries ? ['Scope', 'Employee', 'Employee ID'] :
    ['Scope', 'Employee', 'Employee ID', 'Pay date', 'Period start', 'Period end', 'Processed at (Puerto Rico)', 'Record type']
  const rows: string[][] = [
    [csvText('Payroll withholding report'), csvText(meta.name)],
    [csvText('Reporting period'), csvText(options.from), csvText(options.through)],
    [csvText('Exported at (Puerto Rico)'), csvText(reportTimestamp(meta.generatedAt))],
    ...reportNotes(report, meta).map(note => [csvText(note)]),
    [],
    [...heading, ...fields.map(([, name]) => name)].map(csvText),
  ]
  if (options.layout !== 'By employee') rows.push([csvText(companyLabel), '', '', ...(!summaries ? ['', '', '', '', ''] : []), ...amounts(total)])
  if (options.layout === 'Company and employees' || options.layout === 'By employee') {
    for (const { employee, money } of balances) rows.push([csvText('Employee'), csvText(employee.name), csvText(employee.employee_code), ...amounts(money)])
  }
  if (!summaries) {
    for (const { run, employee, money } of entries) {
      const imported = isHistorical(run)
      rows.push([
        csvText('Payroll detail'), csvText(employee.name), csvText(employee.employee_code), run.pay_date,
        run.kind === 'opening' ? '' : run.period_start, run.kind === 'opening' ? '' : run.period_end,
        !imported && run.kind !== 'opening' && run.finalized_at ? csvText(reportTimestamp(run.finalized_at)) : '',
        csvText(run.kind === 'opening' ? 'Opening balance' : imported ? 'Imported payroll' : 'Finalized payroll'),
        ...amounts(money),
      ])
    }
  }
  return '\uFEFF' + rows.map(row => row.join(',')).join('\r\n') + '\r\n'
}
