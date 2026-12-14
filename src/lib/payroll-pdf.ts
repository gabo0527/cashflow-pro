import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, rgb } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { PDFPage } from 'pdf-lib'
import { addMoney, dollars, emptyMoney, paymentMethods, payrollFields, totalWithheld } from './payroll'
import type { PayrollRun, RunLine } from './payroll'

const night = rgb(36 / 255, 51 / 255, 59 / 255)
const soft = rgb(.93, .95, .96)
const white = rgb(1, 1, 1)
const left = 44
const right = 568

async function makePdf(run: PayrollRun, employer: string, assets: { logo: Uint8Array; normal: Uint8Array; heavy: Uint8Array }, line?: RunLine) {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const regular = await pdf.embedFont(assets.normal, { subset: true })
  const bold = await pdf.embedFont(assets.heavy, { subset: true })
  const wordmark = await pdf.embedPng(assets.logo)
  const title = line ? 'Employee pay statement' : 'Payroll register'
  pdf.setTitle(title)
  pdf.setAuthor(employer)
  let page: PDFPage

  function text(value: string, x: number, y: number, size = 10,
    strong = false, alignRight = false, maxWidth = right - left, color = night) {
    const font = strong ? bold : regular
    const fitted = Math.min(size, maxWidth * size / (font.widthOfTextAtSize(value, size) || 1))
    const width = font.widthOfTextAtSize(value, fitted)
    page.drawText(value, { x: alignRight ? x - width : x, y, size: fitted, font, color })
  }
  function band(y: number, height = 23, color = soft) {
    page.drawRectangle({ x: left, y, width: right - left, height, color })
  }
  function heading() {
    page = pdf.addPage([612, 792])
    page.drawImage(wordmark, { x: left, y: 721, width: 135, height: 135 * wordmark.height / wordmark.width })
    text(employer, left, 701, 11, true, false, 300)
    text('Puerto Rico', left, 686, 9)
    text(title, left, 648, 25, true)
    text(`Pay date  ${run.pay_date}`, right, 701, 10, true, true)
    text(`Period  ${run.period_start} to ${run.period_end}`, right, 685, 9, false, true)
    text(`Run ${run.id}  |  USD  |  Confidential`, left, 42, 8)
    text(String(pdf.getPageCount()), right, 42, 8, false, true)
  }

  heading()
  if (line) {
    const { employee, current, ytd } = line
    text(employee.name, left, 620, 13, true, false, 330)
    text(`${employee.employee_code}  |  ${employee.frequency}`, left, 602, 9, false, false, 350)
    band(508, 75, night)
    text('NET PAY THIS PERIOD', left + 14, 561, 9, true, false, 230, white)
    text(dollars(current.net), left + 14, 529, 26, true, false, 225, white)
    text('NET PAY YEAR TO DATE', right - 14, 561, 9, true, true, 230, white)
    text(dollars(ytd.net), right - 14, 529, 24, true, true, 225, white)
    text(line.payment_method ? `Planned payment method: ${paymentMethods[line.payment_method]}. Wage payment is handled separately.` :
      'Payroll finalized. Wage payment is handled separately.', left, 487, 9)
    const columns = [446, 554]
    const row = (label: string, now: number, y: number, annual?: number, strong = false) => {
      text(label, left + 9, y, 10, strong, false, 267)
      text(dollars(now), columns[0], y, 10, strong, true, 106)
      if (annual !== undefined) text(dollars(annual), columns[1], y, 10, strong, true, 106)
    }
    const table = (title: string, y: number) => {
      band(y - 7)
      text(title, left + 9, y, 10, true)
      text('CURRENT', columns[0], y, 8, true, true)
      text('YTD', columns[1], y, 8, true, true)
    }
    table('Earnings', 453)
    row('Regular earnings', line.regular, 426)
    row('Overtime earnings', line.overtime, 406)
    row('Other earnings', line.otherEarnings, 386)
    row('Gross pay', current.gross, 361, ytd.gross, true)
    table('Employee tax withholding', 330)
    payrollFields.slice(1, 6).forEach(([key, label], index) => row(label, current[key], 304 - 20 * index, ytd[key]))
    row('Total employee taxes', totalWithheld(current), 201, totalWithheld(ytd), true)
    table('Other deductions', 169)
    row('Other deductions (post-tax)', current.other, 144, ytd.other)
    row('Total taxes and deductions', totalWithheld(current) + current.other, 118, totalWithheld(ytd) + ytd.other, true)
    text(`Statement ${run.id} / ${employee.employee_code}`, left, 66, 8)
  } else {
    const columns = [335, 414, 487, 561]
    const registerHeader = () => {
      band(590)
      text('Employee', left + 8, 598, 9, true)
      const labels = ['Gross pay', 'Taxes withheld', 'Deductions', 'Net pay']
      labels.forEach((label, i) => text(label, columns[i], 598, 8, true, true))
    }
    const totals = run.lines.reduce((total, item) => addMoney(total, item.current), emptyMoney)
    const registerRow = (label: string, money: typeof totals, y: number, strong = false) => {
      text(label, left + 8, y, 9, strong, false, 202)
      const amounts = [money.gross, totalWithheld(money), money.other, money.net]
      amounts.forEach((value, i) =>
        text(dollars(value), columns[i], y, 9, strong, true, 70))
    }
    registerHeader()
    let y = 571
    for (const item of run.lines) {
      if (y < 97) {
        heading()
        registerHeader()
        y = 571
      }
      registerRow(item.employee.name, item.current, y)
      y -= 19
    }
    if (y < 205) {
      heading()
      registerHeader()
      y = 571
    }
    registerRow('Company total', totals, y - 6, true)
    y -= 51
    band(y - 7)
    text('Employee withholding', left + 8, y, 10, true)
    text('Tracked employer taxes', 308, y, 10, true)
    payrollFields.slice(1, 6).forEach(([key, label], i) => {
      text(label, left + 8, y - 26 - 18 * i, 9)
      text(dollars(totals[key]), 283, y - 26 - 18 * i, 9, false, true)
    })
    const employerTaxes = [
      ['Social Security', totals.employerSocial],
      ['Medicare', totals.employerMedicare],
      ['SINOT', totals.employerSinot],
    ] as const
    employerTaxes.forEach(([label, value], i) => {
      text(label, 308, y - 26 - 18 * i, 9)
      text(dollars(value), right, y - 26 - 18 * i, 9, false, true)
    })
  }
  return pdf.saveAsBase64()
}

export async function payrollDocuments(run: PayrollRun, employer: string) {
  const [logo, normal, heavy] = await Promise.all([
    readFile(path.join(process.cwd(), 'public', 'payroll', 'mano-blue-night.png')),
    readFile(path.join(process.cwd(), 'public', 'fonts', 'DejaVuSans.ttf')),
    readFile(path.join(process.cwd(), 'public', 'fonts', 'DejaVuSans-Bold.ttf')),
  ])
  const assets = { logo, normal, heavy }
  const docs: Record<string, string> = { register: await makePdf(run, employer, assets) }
  for (const line of run.lines) docs[line.employee.id] = await makePdf(run, employer, assets, line)
  return docs
}
