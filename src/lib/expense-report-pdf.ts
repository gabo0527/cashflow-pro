import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib'

const MANO_LOGO_B64 =
  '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'

export interface ExpensePdfLine {
  date: string
  description: string
  merchant?: string | null
  category: string
  amount: number
  currency?: string | null
  original_amount?: number | null
  fx_rate?: number | null
  receipt_url?: string | null
}

export interface ExpensePdfReport {
  title: string
  client: string
  contractor: string
  period: string
  lines: ExpensePdfLine[]
}

const ink = rgb(0.086, 0.11, 0.122)
const gray = rgb(0.36, 0.42, 0.48)
const light = rgb(0.84, 0.88, 0.91)
const white = rgb(1, 1, 1)
const money = (amount: number) => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const decimal = (amount: number) => amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function supported(value: string, font: PDFFont) {
  return Array.from(value.replace(/\s+/g, ' '), character => {
    try { font.encodeText(character); return character } catch { return '?' }
  }).join('')
}

function wrap(value: string, width: number, font: PDFFont, size: number) {
  const lines: string[] = []
  let line = ''
  for (const word of supported(value, font).split(' ')) {
    const next = line ? line + ' ' + word : word
    if (font.widthOfTextAtSize(next, size) <= width) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = ''
    for (const character of word) {
      if (font.widthOfTextAtSize(line + character, size) > width) {
        lines.push(line)
        line = ''
      }
      line += character
    }
  }
  return [...lines, line]
}

export function receiptPaths(value?: string | null) {
  return (value || '').split(',').map(path => path.trim()).filter(Boolean)
}

export function expensePdfFilename(client: string, title: string) {
  const slug = (value: string) => value.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90)
  return [slug(client) || 'Client', slug(title) || 'Trip', 'Expense-Report'].join(' - ') + '.pdf'
}

export async function renderExpenseReport(report: ExpensePdfReport, readReceipt: (path: string) => Promise<Uint8Array>) {
  const pdf = await PDFDocument.create()
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const logo = await pdf.embedPng(Buffer.from(MANO_LOGO_B64, 'base64'))
  const total = report.lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100
  const summaries: PDFPage[] = []
  const columns = [32, 94, 204, 287, 506, 580, 636, 709]
  const widths = [56, 104, 77, 213, 68, 50, 67, 49]
  const textSize = 8.5
  let page = pdf.addPage([792, 612])
  let y = 0

  function header() {
    summaries.push(page)
    page.drawRectangle({ x: 0, y: 545, width: 792, height: 67, color: ink })
    page.drawRectangle({ x: 30, y: 558, width: 144, height: 39, color: white })
    page.drawImage(logo, { x: 43, y: 566, width: 118, height: 23 })
    page.drawText('EXPENSE REPORT', { x: 585, y: 570, font: bold, size: 17, color: white })
    const titleLines = wrap(report.title, 728, bold, 15)
    titleLines.forEach((line, index) => page.drawText(line, { x: 32, y: 519 - 17 * index, font: bold, size: 15, color: ink }))
    const labels = [
      { x: 32, width: 276, label: 'CLIENT', value: report.client },
      { x: 322, width: 176, label: 'CONTRACTOR', value: report.contractor },
      { x: 510, width: 145, label: 'TRIP DATES', value: report.period },
      { x: 670, width: 92, label: 'TOTAL USD', value: money(total) },
    ]
    y = 519 - titleLines.length * 17 - 6
    let maxLines = 1
    for (const field of labels) {
      page.drawText(field.label, { x: field.x, y, font: bold, size: 8, color: gray })
      const lines = wrap(field.value, field.width, regular, 10)
      maxLines = Math.max(maxLines, lines.length)
      lines.forEach((line, index) => page.drawText(line, { x: field.x, y: y - 13 - index * 12, font: regular, size: 10, color: ink }))
    }
    y -= 25 + maxLines * 12
    page.drawRectangle({ x: 28, y: y - 6, width: 736, height: 20, color: ink })
    ;['Date', 'Merchant', 'Category', 'Description', 'Original', 'Currency', 'USD / unit', 'USD'].forEach((label, index) => {
      page.drawText(label, { x: columns[index], y, font: bold, size: 8, color: white })
    })
    y -= 19
  }

  header()
  for (let index = 0; index < report.lines.length; index++) {
    const line = report.lines[index]
    const currency = line.currency || 'USD'
    const cells = [
      line.date, line.merchant || '–', line.category, (index + 1) + '. ' + line.description,
      decimal(Number(line.original_amount ?? line.amount)), currency,
      currency === 'USD' ? '1' : Number(line.fx_rate || 0).toLocaleString('en-US', { maximumFractionDigits: 8 }),
      money(Number(line.amount)),
    ].map((value, column) => wrap(value, widths[column], regular, textSize))
    const height = Math.max(...cells.map(lines => lines.length)) * 10.5 + 8
    if (y - height < 57) {
      page = pdf.addPage([792, 612])
      header()
    }
    cells.forEach((lines, column) => lines.forEach((value, row) => {
      page.drawText(value, { x: columns[column], y: y - row * 10.5, font: regular, size: textSize, color: ink })
    }))
    page.drawLine({ start: { x: 28, y: y - height + 11 }, end: { x: 764, y: y - height + 11 }, thickness: 0.5, color: light })
    y -= height
  }
  page.drawText('Total ' + money(total), { x: 660, y: y - 3, size: 10, color: ink, font: bold })

  for (let index = 0; index < report.lines.length; index++) {
    const line = report.lines[index]
    for (const path of receiptPaths(line.receipt_url)) {
      try {
        const bytes = await readReceipt(path)
        const isPdf = Buffer.from(bytes.subarray(0, 5)).toString() === '%PDF-'
        if (isPdf) {
          const source = await PDFDocument.load(bytes, { updateMetadata: false })
          const pages = await pdf.copyPages(source, source.getPageIndices())
          if (pages.length === 0) throw new Error('Empty PDF')
          for (const receiptPage of pages) pdf.addPage(receiptPage)
        } else {
          const picture = bytes[0] === 137 ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
          const receipt = pdf.addPage([612, 792])
          const scale = Math.min(540 / picture.width, 700 / picture.height, 1)
          receipt.drawImage(picture, {
            x: (612 - picture.width * scale) / 2, y: (792 - picture.height * scale) / 2,
            width: picture.width * scale, height: picture.height * scale,
          })
          receipt.drawText(wrap((index + 1) + '. ' + line.description, 540, regular, 9)[0], { x: 36, y: 26, font: regular, size: 9, color: gray })
        }
      } catch {
        throw new Error('Receipt for line ' + (index + 1) + ' could not be included. Replace it with a readable photo or PDF.')
      }
    }
  }

  const pages = pdf.getPageCount()
  summaries.forEach((summary, index) => {
    const documents = pages > summaries.length ? '   |   Supporting documents: pages ' + (summaries.length + 1) + '–' + pages : ''
    summary.drawText('Mano CG LLC   |   Page ' + (index + 1) + ' of ' + pages + documents, { x: 32, y: 29, size: 8, font: regular, color: gray })
  })
  return pdf.save()
}
