import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib'

const MANO_WHITE_LOGO_B64 =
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
  const logo = await pdf.embedPng(Buffer.from(MANO_WHITE_LOGO_B64, 'base64'))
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
    const logoWidth = 118
    page.drawImage(logo, { x: 32, y: 566, ...logo.scale(logoWidth / logo.width) })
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
