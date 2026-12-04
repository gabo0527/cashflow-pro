export function expenseReportExportUrl(reportId: string) {
  return '/api/expense-reports/pdf?report_id=' + encodeURIComponent(reportId)
}

export async function saveExpenseReportPdf(response: Response) {
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    throw new Error(result?.error || 'Could not download the expense report.')
  }
  if (response.headers.get('Content-Type') !== 'application/pdf') {
    throw new Error('The expense report PDF is unavailable.')
  }

  const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename || 'Expense-Report.pdf'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
