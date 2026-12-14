import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { adminContext } from '@/lib/admin-context'
import { addMoney, emptyMoney, openingFields, paymentMethods, payrollFrequencies, payTypes, prPayroll, regularHourly, socialCaps } from '@/lib/payroll'
import type { Money, PaymentMethod, PayrollEmployee, PayrollPayment, PayrollRun, PayrollSetup, RunLine } from '@/lib/payroll'
import { payrollDocuments } from '@/lib/payroll-pdf'
import { buildPayrollReport, payrollCsv, reportFields, reportLayouts } from '@/lib/payroll-report'
import { payrollReportPdf } from '@/lib/payroll-report-pdf'

export const dynamic = 'force-dynamic'

const employeeColumns = 'id,name,employee_code,jurisdiction,frequency,sinot_plan,active,setup'
const paymentColumns = 'run_id,employee_id,paid_on,method,reference,recorded_at'
const runColumns = 'id,kind,pay_date,period_start,period_end,lines,source_reference,finalized_at'
const archiveColumns = 'id,pay_date,period_start,period_end,employee_code,kind,filename,note,media_type'
const json = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store' },
})
const asId = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
const shortText = (value: unknown, max: number) => typeof value === 'string' &&
  value.trim().length <= max && !/[\u0000-\u001F\u007F]/.test(value) ? value.trim() : ''
const date = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value

class InputError extends Error {}
const validMethod = (value: unknown): value is PaymentMethod =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(paymentMethods, value)
function payrollSetup(input: Record<string, unknown>): PayrollSetup {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Enter valid employee setup details.')
  const { start_date, address, city_state_zip, pay_type, annual_salary, hourly_rate,
    paychecks_per_year, payment_method, bank_last4, filing_status, withholding_allowances } = input
  if (!date(start_date) || !payTypes.some(type => type === pay_type) || !validMethod(payment_method)) {
    throw new InputError('Choose the start date, pay type, and payment method.')
  }
  const setup: PayrollSetup = {
    start_date, pay_type: pay_type as PayrollSetup['pay_type'], payment_method,
    address: shortText(address, 160), city_state_zip: shortText(city_state_zip, 120),
    filing_status: shortText(filing_status, 80),
  }
  if (pay_type === 'Hourly') {
    setup.hourly_rate = cents(hourly_rate, 'hourly rate')
    if (!setup.hourly_rate) throw new InputError('The hourly rate must be greater than zero.')
  } else {
    setup.annual_salary = cents(annual_salary, 'annual salary')
    const checks = typeof paychecks_per_year === 'string' && /^\d{1,2}$/.test(paychecks_per_year)
      ? Number(paychecks_per_year) : 0
    if (!setup.annual_salary || checks < 1 || checks > 53) throw new InputError('Enter an annual salary and 1–53 scheduled checks per year.')
    setup.paychecks_per_year = checks
  }
  if (payment_method === 'direct-deposit' && bank_last4) {
    if (typeof bank_last4 !== 'string' || !/^\d{4}$/.test(bank_last4)) throw new InputError('Enter only the last four bank-account digits.')
    setup.bank_last4 = bank_last4
  }
  if (withholding_allowances !== undefined && withholding_allowances !== '') {
    if (typeof withholding_allowances !== 'string' || !/^\d{1,3}$/.test(withholding_allowances)) {
      throw new InputError('Enter a whole number of withholding allowances.')
    }
    setup.withholding_allowances = Number(withholding_allowances)
  }
  return setup
}
function cents(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) {
    throw new InputError(`Enter a valid amount for ${label}, including 0 where applicable.`)
  }
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

async function payrollOwner(request: Request) {
  const context = await adminContext(request)
  return context?.role === 'owner' ? context : null
}

type Context = NonNullable<Awaited<ReturnType<typeof payrollOwner>>>
async function history(context: Context, year: string) {
  const runs: PayrollRun[] = []
  const pageSize = 100
  for (let offset = 0; ; offset += pageSize) {
    const result = await context.db.from('payroll_runs').select(runColumns)
      .eq('company_id', context.companyId).gte('pay_date', `${year}-01-01`)
      .lte('pay_date', `${year}-12-31`).order('position', { ascending: false })
      .range(offset, offset + pageSize - 1)
    if (result.error) throw result.error
    const page = result.data as PayrollRun[]
    runs.push(...page)
    if (page.length < pageSize) return runs
  }
}

async function paymentHistory(context: Context, year: string, byPaidDate: boolean) {
  const items: PayrollPayment[] = []
  const join = byPaidDate ? runColumns : 'pay_date'
  const key = byPaidDate ? 'paid_on' : 'run.pay_date'
  for (let start = 0; ; start += 100) {
    const result = await context.db.from('payroll_payment_receipts')
      .select(`${paymentColumns},run:payroll_runs!payroll_payment_receipts_run_fk!inner(${join})`)
      .eq('company_id', context.companyId).gte(key, `${year}-01-01`).lte(key, `${year}-12-31`)
      .order('paid_on', { ascending: false }).order('run_id').order('employee_id').range(start, start + 99)
    if (result.error) throw result.error
    const page = result.data as unknown as PayrollPayment[]
    items.push(...page.map(item => byPaidDate ? item : { ...item, run: undefined }))
    if (page.length < 100) return items
  }
}

export async function GET(request: Request) {
  const context = await payrollOwner(request)
  if (!context) return json({ error: 'Payroll is available to the company owner.' }, 403)
  const params = new URL(request.url).searchParams
  if (params.has('access')) return json({ allowed: true })
  try {
    const archive = params.get('archive')
    if (archive !== null) {
      if (!asId(archive)) return json({ error: 'Invalid archive document.' }, 400)
      const { data, error } = await context.db.from('payroll_history_archive')
        .select('content_base64,media_type,filename').eq('company_id', context.companyId)
        .eq('published', true).eq('id', archive).maybeSingle()
      if (error) throw error
      if (!data?.content_base64) return json({ error: 'Archive document not found.' }, 404)
      return new Response(new Uint8Array(Buffer.from(data.content_base64, 'base64')), {
        headers: {
          'Content-Type': data.media_type,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(data.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    const run = params.get('run')
    if (run !== null) {
      const document = params.get('document') || 'register'
      if (!asId(run) || (document !== 'register' && !asId(document))) return json({ error: 'Invalid document.' }, 400)
      const { data, error } = await context.db.from('payroll_runs').select('documents')
        .eq('company_id', context.companyId).eq('id', run).maybeSingle()
      if (error) throw error
      const pdf = data?.documents?.[document]
      if (typeof pdf !== 'string') return json({ error: 'Document not found.' }, 404)
      const filename = document === 'register' ? `Mano-payroll-${run}.pdf` : `Mano-paystub-${run}-${document}.pdf`
      return new Response(new Uint8Array(Buffer.from(pdf, 'base64')), {
        headers: {
          'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    const year = params.get('year') || ''
    if (!/^20\d{2}$/.test(year)) return json({ error: 'Select a tax year.' }, 400)
    const [employees, runs, archiveList, recorded, paid] = await Promise.all([
      context.db.from('payroll_employees').select(employeeColumns).eq('company_id', context.companyId).order('name'),
      history(context, year),
      context.db.from('payroll_history_archive').select(archiveColumns)
        .eq('company_id', context.companyId).eq('published', true).eq('tax_year', Number(year))
        .order('pay_date', { ascending: false, nullsFirst: true }).order('kind').order('filename'),
      paymentHistory(context, year, false),
      paymentHistory(context, year, true),
    ])
    if (archiveList.error) throw archiveList.error
    if (employees.error) throw employees.error
    return json({ employees: employees.data, runs, archive: archiveList.data, recorded, paid })
  } catch {
    return json({ error: 'Payroll records could not be loaded.' }, 503)
  }
}

export async function POST(request: Request) {
  const context = await payrollOwner(request)
  if (!context) return json({ error: 'Payroll is available to the company owner.' }, 403)
  try {
    const body = await request.json()
    if (body.action === 'export-report') {
      const { from, through, employees, fields, layout, format } = body
      if (!date(from) || !date(through) || through < from || from.slice(0, 4) !== through.slice(0, 4) ||
          !reportLayouts.includes(layout) || !['csv', 'pdf'].includes(format) ||
          !Array.isArray(employees) || !employees.every(asId) || employees.length > 200 ||
          !Array.isArray(fields) || !fields.length || !fields.every(key => reportFields.some(([field]) => field === key))) {
        throw new InputError('Choose a reporting period in one tax year, a layout, and at least one column.')
      }
      const year = from.slice(0, 4)
      const [runs, settings, company, exceptions] = await Promise.all([
        history(context, year),
        context.db.from('company_settings').select('company_name').eq('company_id', context.companyId).maybeSingle(),
        context.db.from('companies').select('name').eq('id', context.companyId).maybeSingle(),
        context.db.from('payroll_history_archive').select('pay_date,employee_code')
          .eq('company_id', context.companyId).eq('published', true).eq('kind', 'review')
          .gte('pay_date', from).lte('pay_date', through),
      ])
      if (settings.error || company.error || exceptions.error) throw settings.error || company.error || exceptions.error
      const name = settings.data?.company_name || company.data?.name
      if (!name) throw new InputError('Set the company name before exporting payroll reports.')
      const employeeCodes = new Set(runs.flatMap(run => run.lines)
        .filter(line => employees.includes(line.employee.id)).map(line => line.employee.employee_code))
      const flagged = (exceptions.data || []).filter(item => !employees.length || employeeCodes.has(item.employee_code)).length
      const report = buildPayrollReport(runs, { from, through, employees, fields, layout })
      if (!report.entries.length) throw new InputError('There is no payroll for this reporting period and employee selection.')
      const reportMeta = { name, flagged, generatedAt: new Date().toISOString() }
      const output = format === 'csv' ? payrollCsv(report, reportMeta) : new Uint8Array(await payrollReportPdf(report, reportMeta))
      return new Response(output, {
        headers: {
          'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
          'Content-Disposition': `attachment; filename="Vantage-withholding-${from}-to-${through}.${format}"`,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    if (body.action === 'employee') {
      const name = shortText(body.name, 120)
      const employee_code = shortText(body.employee_code, 35).toUpperCase()
      if (!name || !employee_code || !payrollFrequencies.includes(body.frequency) ||
          !['shared', 'employer'].includes(body.sinot_plan) || body.jurisdiction !== 'PR') {
        throw new InputError('Enter the employee name, ID, pay frequency, and confirmed Puerto Rico SINOT setup.')
      }
      const setup = body.setup === undefined ? undefined : payrollSetup(body.setup)
      const values = { name, employee_code, jurisdiction: 'PR', frequency: body.frequency,
        sinot_plan: body.sinot_plan, active: body.active !== false, ...(setup && { setup }) }
      const query = context.db.from('payroll_employees')
      const operation = body.id
        ? (asId(body.id) ? query.update(values).eq('company_id', context.companyId).eq('id', body.id) : null)
        : query.insert({ ...values, company_id: context.companyId })
      if (!operation) throw new InputError('Invalid employee.')
      const result = await operation.select(employeeColumns).maybeSingle()
      if (result.error?.code === '23505') throw new InputError('This employee ID already exists.')
      if (result.error) throw result.error
      if (!result.data) return json({ error: 'Employee not found.' }, 404)
      return json({ employee: result.data })
    }

    if (body.action === 'record-payment') {
      const { runId, employeeId, paidOn, method } = body
      const today = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Puerto_Rico' }).format(new Date())
      if (!asId(runId) || !asId(employeeId) || !date(paidOn) || paidOn < '2000-01-01' ||
          paidOn > today || !validMethod(method)) throw new InputError('Enter the actual payment date and method.')
      const reference = shortText(body.reference, 120)
      if (body.reference && !reference) throw new InputError('Enter a confirmation reference of up to 120 characters.')
      const lookup = await context.db.from('payroll_runs').select('kind,lines').eq('company_id', context.companyId).eq('id', runId).maybeSingle()
      if (lookup.error) throw lookup.error
      if (lookup.data?.kind !== 'payroll' || !(lookup.data.lines as RunLine[]).some(line => line.employee.id === employeeId)) {
        return json({ error: 'Payroll payment not found.' }, 404)
      }
      const payment = { run_id: runId, employee_id: employeeId, paid_on: paidOn, method, reference: reference || null }
      const result = await context.db.from('payroll_payment_receipts').insert({
        ...payment, company_id: context.companyId, recorded_by: context.user.id,
      }).select(paymentColumns).single()
      if (result.error?.code === '23505') {
        const existing = await context.db.from('payroll_payment_receipts').select(paymentColumns)
          .eq('company_id', context.companyId).eq('run_id', runId).eq('employee_id', employeeId).single()
        if (existing.error) throw existing.error
        const prior = existing.data as PayrollPayment
        return prior.paid_on === paidOn && prior.method === method && prior.reference === payment.reference
          ? json({ payment: prior }) : json({ error: 'A different payment confirmation is already on file.' }, 409)
      }
      if (result.error) throw result.error
      return json({ payment: result.data }, 201)
    }

    if (body.action === 'opening') {
      const { id, employeeId, through } = body
      const reference = shortText(body.reference, 180)
      if (!asId(id) || !asId(employeeId) || !date(through) || !reference || body.verified !== true) {
        throw new InputError('Enter an employee, opening date, and CPA-verified source reference.')
      }
      const year = through.slice(0, 4)
      if (!socialCaps[year]) throw new InputError('Use an opening date in 2026 or 2027.')
      const [head, employee] = await Promise.all([
        context.db.from('payroll_runs').select('id').eq('company_id', context.companyId)
          .order('position', { ascending: false }).limit(1).maybeSingle(),
        context.db.from('payroll_employees').select(employeeColumns).eq('company_id', context.companyId)
          .eq('id', employeeId).maybeSingle(),
      ])
      if (head.error || employee.error) throw head.error || employee.error
      if (!employee.data) throw new InputError('Employee not found.')
      const current = { ...emptyMoney }
      for (const [key, label] of openingFields) current[key] = cents(body.money?.[key], label)
      if (!current.gross) throw new InputError('Opening earnings must be greater than zero.')
      const approval = createHash('sha256').update(JSON.stringify({ employeeId, through, reference, current })).digest('hex')
      const runs = await history(context, year)
      const existing = runs.find(run => run.id === id)
      if (existing) {
        const stored = await context.db.from('payroll_runs').select('approval_hash').eq('company_id', context.companyId).eq('id', id).single()
        if (stored.error) throw stored.error
        return stored.data.approval_hash === approval ? json({ id }) : json({ error: 'Opening balance already saved.' }, 409)
      }
      if (runs.some(run => run.lines.some(line => line.employee.id === employeeId))) {
        throw new InputError('Record the opening balance before this employee’s first Vantage run in the tax year.')
      }
      const { setup: _setup, ...profile } = employee.data as PayrollEmployee
      const result = await context.db.from('payroll_runs').insert({
        id, kind: 'opening', company_id: context.companyId, previous_run_id: head.data?.id ?? null,
        pay_date: through, period_start: `${year}-01-01`, period_end: through,
        lines: [{ employee: profile, regular: 0, overtime: 0, otherEarnings: 0, current, ytd: current }],
        documents: {}, approved_by: context.user.id, approval_hash: approval,
        rule_version: 'verified-opening-v1', source_reference: reference,
      })
      if (result.error?.code === '23505') return json({ error: 'Payroll changed. Check YTD withholding and retry if needed.' }, 409)
      if (result.error) throw result.error
      return json({ id }, 201)
    }

    if (body.action !== 'preview' && body.action !== 'finalize') throw new InputError('Unknown payroll action.')
    const { id, pay_date, period_start, period_end } = body
    if (!asId(id) || !date(pay_date) || !date(period_start) || !date(period_end) ||
        period_end < period_start || pay_date < period_start || !Array.isArray(body.entries) ||
        body.entries.length < 1 || body.entries.length > 30) throw new InputError('Check the pay dates and include 1 to 30 employees.')
    if (body.ordinaryWagesConfirmed !== true) throw new InputError('Confirm ordinary wages and verified prior payroll before calculating.')
    const year = pay_date.slice(0, 4)
    if (!socialCaps[year]) throw new InputError('Use a pay date in 2026 or 2027.')
    const ids = body.entries.map((entry: { employeeId?: unknown }) => entry?.employeeId)
    if (!ids.every(asId) || new Set(ids).size !== ids.length) throw new InputError('Choose each employee only once.')
    if (body.action === 'finalize') {
      const existing = await context.db.from('payroll_runs').select('id,approval_hash')
        .eq('company_id', context.companyId).eq('id', id).maybeSingle()
      if (existing.error) throw existing.error
      if (existing.data) return existing.data.approval_hash === body.approval
        ? json({ id }) : json({ error: 'This run was already finalized.' }, 409)
    }

    // Read the predecessor first. A different finalization can claim it only once.
    const head = await context.db.from('payroll_runs').select('id').eq('company_id', context.companyId)
      .order('position', { ascending: false }).limit(1).maybeSingle()
    if (head.error) throw head.error
    const [employees, runs, settings, company] = await Promise.all([
      context.db.from('payroll_employees').select(employeeColumns).eq('company_id', context.companyId).eq('active', true).in('id', ids),
      history(context, year),
      context.db.from('company_settings').select('company_name').eq('company_id', context.companyId).maybeSingle(),
      context.db.from('companies').select('name').eq('id', context.companyId).maybeSingle(),
    ])
    if (employees.error || settings.error || company.error) throw employees.error || settings.error || company.error
    const employer = settings.data?.company_name || company.data?.name
    if (!employer) throw new InputError('Set the company name before processing payroll.')
    const roster = new Map((employees.data as PayrollEmployee[]).map(employee => [employee.id, employee]))
    const balances = new Map<string, Money>()
    for (const past of runs) {
      for (const line of past.lines) {
        if (ids.includes(line.employee.id) && past.source_reference?.startsWith('Imported payroll')) {
          throw new InputError(`${line.employee.name}: this tax year contains imported history. Have the CPA reconcile historical taxable wage bases before running more payroll in this year.`)
        }
        if (ids.includes(line.employee.id) && (past.pay_date > pay_date || (past.kind === 'opening' && past.pay_date === pay_date))) {
          throw new InputError(`${line.employee.name}: use a pay date after their opening balance and on or after their latest finalized check.`)
        }
        if (past.kind !== 'opening' && past.period_start === period_start && past.period_end === period_end && ids.includes(line.employee.id)) {
          throw new InputError(`${line.employee.name} already has payroll for this period.`)
        }
        balances.set(line.employee.id, addMoney(balances.get(line.employee.id) || emptyMoney, line.current))
      }
    }
    const lines: RunLine[] = body.entries.map((entry: Record<string, unknown>) => {
      const profile = roster.get(String(entry.employeeId))
      if (!profile) throw new InputError('Select an active Puerto Rico employee.')
      const { setup, ...employee } = profile
      if (setup?.start_date && period_end < setup.start_date) throw new InputError(`${employee.name} starts after this pay period.`)
      const regular = cents(entry.regular, 'regular earnings')
      const regular_hours = entry.regularHours ? cents(entry.regularHours, 'regular hours') : undefined
      if (regular_hours !== undefined && (regular_hours > 74400 || regularHourly(profile, regular_hours) !== regular)) {
        throw new InputError(`${employee.name}: recalculate regular earnings using the saved rate and approved hours.`)
      }
      const overtime = cents(entry.overtime, 'overtime earnings')
      const otherEarnings = cents(entry.otherEarnings, 'other earnings')
      const pr = cents(entry.pr, 'CPA-approved Puerto Rico income tax')
      const other = cents(entry.other, 'other deductions')
      const gross = regular + overtime + otherEarnings
      if (!gross) throw new InputError(`${employee.name} needs earnings greater than zero.`)
      const prior = balances.get(employee.id) || emptyMoney
      try {
        const current = prPayroll(year, prior, gross, pr, other, employee.sinot_plan)
        return { employee, regular, overtime, otherEarnings, current, ytd: addMoney(prior, current), payment_method: setup?.payment_method, regular_hours }
      } catch (error) {
        throw new InputError(`${employee.name}: ${(error as Error).message}`)
      }
    })
    const run: PayrollRun = { id, pay_date, period_start, period_end, lines }
    const ruleVersion = `PR-public-SINOT-FICA-${year}-v1`
    const approval = createHash('sha256').update(JSON.stringify({ run, employer, previous: head.data?.id, ruleVersion })).digest('hex')
    if (body.action === 'preview') return json({ run, approval })
    if (approval !== body.approval) return json({ error: 'Payroll changed since review. Calculate again before finalizing.' }, 409)
    const documents = await payrollDocuments(run, employer)
    const result = await context.db.from('payroll_runs').insert({
      ...run, documents, company_id: context.companyId, previous_run_id: head.data?.id ?? null,
      approved_by: context.user.id, approval_hash: approval, rule_version: ruleVersion,
    })
    if (result.error?.code === '23505') {
      const existing = await context.db.from('payroll_runs').select('approval_hash')
        .eq('company_id', context.companyId).eq('id', id).maybeSingle()
      if (existing.data?.approval_hash === approval) return json({ id })
      return json({ error: 'Another payroll was finalized. Calculate again before continuing.' }, 409)
    }
    if (result.error) throw result.error
    return json({ id }, 201)
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, 400)
    if (error instanceof SyntaxError) return json({ error: 'Invalid payroll request.' }, 400)
    return json({ error: 'Payroll could not be saved. Check the run history before retrying.' }, 503)
  }
}
