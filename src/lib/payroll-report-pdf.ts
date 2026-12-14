import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, rgb } from 'pdf-lib'
import type { PDFPage } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { dollars } from './payroll'
import type { Money } from './payroll'
import { dateLabel, isHistorical, periodLabel, reportNotes, reportTimestamp, reportValue } from './payroll-report'
import type { PayrollReport, ReportMeta } from './payroll-report'

export async function payrollReportPdf(report: PayrollReport, meta: ReportMeta) {
  const { options, fields } = report
  const [mark, normal, heavy] = await Promise.all([
    readFile(path.join(process.cwd(), 'public', 'payroll', 'mano-blue-night.png')),
    readFile(path.join(process.cwd(), 'public', 'fonts', 'DejaVuSans.ttf')),
    readFile(path.join(process.cwd(), 'public', 'fonts', 'DejaVuSans-Bold.ttf')),
  ])
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const regular = await pdf.embedFont(normal, { subset: true })
  const bold = await pdf.embedFont(heavy, { subset: true })
  const logo = await pdf.embedPng(mark)
  pdf.setTitle('Payroll withholding report')
  pdf.setAuthor(meta.name)
  const ink = rgb(0.141, 0.2, 0.231)
  const muted = rgb(0.31, 0.38, 0.41)
  const pale = rgb(0.92, 0.95, 0.96)
  const left = 35
  const right = 757
  const details = options.layout === 'Payroll detail'
  const labelWidth = details ? 250 : 205
  const colWidth = Math.min(135, (right - left - labelWidth) / fields.length)
  let page: PDFPage
  let y = 0

  function write(value: string, x: number, at: number, size: number, width: number, strong = false, alignRight = false) {
    const font = strong ? bold : regular
    const ideal = font.widthOfTextAtSize(value, size)
    const fitted = ideal > width ? size * width / ideal : size
    page.drawText(value, {
      x: alignRight ? x - font.widthOfTextAtSize(value, fitted) : x,
      y: at, size: fitted, font, color: strong ? ink : muted,
    })
  }

  function newPage() {
    page = pdf.addPage([792, 612])
    page.drawImage(logo, { x: left, y: 555, width: 96, height: 96 * logo.height / logo.width })
    write(meta.name, right, 563, 10, 300, true, true)
    write(`Exported ${reportTimestamp(meta.generatedAt)}`, right, 547, 8.5, 365, false, true)
    write('Payroll withholding report', left, 512, 24, 500, true)
    write(`${periodLabel(options.from, options.through)}  ·  ${options.layout}`, left, 492, 10, 650)
    write('Confidential payroll report · USD', left, 25, 8, 350)
    write(String(pdf.getPageCount()), right, 25, 8, 40, false, true)
    page.drawRectangle({ x: left, y: 441, width: right - left, height: 28, color: pale })
    write(details ? 'Employee and payroll dates' : 'Company or employee', left + 9, 452, 9, labelWidth - 20, true)
    fields.forEach(([key, label], index) => {
      const x = left + labelWidth + (index + 1) * colWidth - 6
      const parts = key === 'additionalMedicare' ? ['Additional', 'Medicare'] :
        key === 'withheld' ? ['Total', 'withheld'] : key === 'pr' ? ['Puerto Rico', 'income tax'] :
        key === 'social' ? ['Social', 'Security'] : [label]
      parts.forEach((part, i) => write(part, x, parts.length > 1 ? 456 - i * 10 : 452, 8, colWidth - 9, true, true))
    })
    y = 425
  }

  function row(label: string, money: Money, strong = false, detail?: string) {
    if (y < 80) newPage()
    if (strong) page.drawRectangle({ x: left, y: y - 7, width: right - left, height: 20, color: pale })
    write(label, left + 9, y, 9.5, labelWidth - 20, strong)
    if (detail) write(detail, left + 9, y - 13, 8, labelWidth - 20)
    fields.forEach(([key], index) => {
      const x = left + labelWidth + (index + 1) * colWidth - 6
      write(dollars(reportValue(money, key)), x, y, 9, colWidth - 10, strong, true)
    })
    y -= detail ? 31 : 23
  }

  newPage()
  if (options.layout !== 'By employee') {
    row(options.employees.length ? 'Selected employees total' : 'Company total', report.total, true)
  }
  if (options.layout === 'By employee' || options.layout === 'Company and employees') {
    for (const { employee, money } of report.balances) row(`${employee.name} · ${employee.employee_code}`, money)
  }
  if (details) {
    for (const { run, employee, money } of report.entries) {
      const type = run.kind === 'opening' ? 'Opening balance' : isHistorical(run) ? 'Imported payroll' : 'Finalized payroll'
      const detail = type === 'Finalized payroll' && run.finalized_at
        ? `Pay date ${dateLabel(run.pay_date)} · Processed ${reportTimestamp(run.finalized_at)}`
        : `${dateLabel(run.pay_date)} · ${type}`
      row(`${employee.name} · ${employee.employee_code}`, money, false, detail)
    }
  }
  const notes = reportNotes(report, meta)
  if (y - notes.length * 13 < 48) newPage()
  for (const note of notes) {
    write(note, left, y - 4, 8.5, right - left)
    y -= 13
  }
  return pdf.save()
}
