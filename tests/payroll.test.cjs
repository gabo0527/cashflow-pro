const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')
const { PDFDocument } = require('pdf-lib')

function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const compiled = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true })
  const module = { exports: {} }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, id =>
    Object.hasOwn(dependencies, id) ? dependencies[id] : require(id))
  return module.exports
}
const { addMoney, emptyMoney, prPayroll } = load('src/lib/payroll.ts')
const engine = load('src/lib/payroll.ts')
const { payrollDocuments } = load('src/lib/payroll-pdf.ts', { './payroll': engine })

test('SINOT annual cap is identical on weekly, biweekly, semimonthly and monthly schedules', () => {
  for (const count of [52, 26, 24, 12]) {
    for (const plan of ['shared', 'employer']) {
      let balance = emptyMoney
      for (let i = 0; i < count; i++) {
        balance = addMoney(balance, prPayroll('2027', balance, Math.round(45_000_00 / count), 0, 0, plan))
      }
      assert.equal(balance.sinot, plan === 'shared' ? 2700 : 0)
      assert.equal(balance.employerSinot, plan === 'shared' ? 2700 : 5400)
    }
  }
})

test('cap-crossing check with an opening balance and the first paycheck next year', () => {
  const prior = { ...emptyMoney, gross: 890_000, sinotWages: 890_000 }
  const crossing = prPayroll('2026', prior, 50_000, 0, 0, 'shared')
  assert.equal(crossing.sinot, 30)
  assert.equal(prPayroll('2026', addMoney(prior, crossing), 50_000, 0, 0, 'shared').sinot, 0)
  assert.equal(prPayroll('2027', emptyMoney, 50_000, 0, 0, 'shared').sinot, 150)
  assert.equal(prPayroll('2027', emptyMoney, 1_000_000, 0, 0, 'shared').sinot, 2700)
})

test('2027 Social Security wage cap and Additional Medicare use their own wage bases', () => {
  let prior = { ...emptyMoney, socialWages: 19_200_000, medicareWages: 19_990_000 }
  const check = prPayroll('2027', prior, 50_000, 1000, 500, 'employer')
  assert.equal(check.social, 1860)
  assert.equal(check.medicare, 725)
  assert.equal(check.additionalMedicare, 360)
  assert.equal(check.net, 45555)
  assert.equal(prPayroll('2026', prior, 50_000, 1000, 500, 'employer').social, 0)
  assert.throws(() => prPayroll('2028', prior, 50_000, 0, 0, 'shared'), /2026 and 2027/)
  assert.throws(() => prPayroll('2027', emptyMoney, 100, 100, 100, 'shared'), /exceed/)
})

test('one saved letter-size paystub per employee plus a multipage branded register', async () => {
  const current = prPayroll('2027', emptyMoney, 100_000, 5_000, 0, 'shared')
  const lines = Array.from({ length: 30 }, (_, index) => ({
    employee: { id: `employee-${index}`, name: `María Muñoz ${index}`, employee_code: `E-${index}`, frequency: 'Biweekly' },
    regular: 100_000, overtime: 0, otherEarnings: 0, current, ytd: current,
  }))
  const docs = await payrollDocuments({
    id: 'sample', pay_date: '2027-01-15', period_start: '2027-01-01', period_end: '2027-01-12', lines,
  }, 'Mano CG LLC')
  assert.equal(Object.keys(docs).length, 31)
  const register = await PDFDocument.load(docs.register)
  const statement = await PDFDocument.load(docs['employee-0'])
  assert.equal(register.getPageCount(), 2)
  assert.equal(statement.getPageCount(), 1)
  assert.deepEqual(statement.getPage(0).getSize(), { width: 612, height: 792 })
  assert.ok(JSON.stringify(statement.getPage(0).node.Resources().toString()).includes('XObject'))
  if (process.env.PAYROLL_SAMPLE_DIR) {
    fs.writeFileSync(path.join(process.env.PAYROLL_SAMPLE_DIR, 'stub.pdf'), Buffer.from(docs['employee-0'], 'base64'))
    fs.writeFileSync(path.join(process.env.PAYROLL_SAMPLE_DIR, 'register.pdf'), Buffer.from(docs.register, 'base64'))
  }
})

const reporting = load('src/lib/payroll-report.ts', { './payroll': engine })
const { payrollReportPdf } = load('src/lib/payroll-report-pdf.ts', {
  './payroll': engine, './payroll-report': reporting,
})

test('withholding totals and exports use pay date, selected employees and recorded amounts', async () => {
  const a = { id: 'employee-a', name: '=Example Formula', employee_code: '001' }
  const b = { id: 'employee-b', name: 'María Muñoz', employee_code: '002' }
  const makeRun = (id, date, rows, extra = {}) => ({
    id, pay_date: date, period_start: date, period_end: date, finalized_at: '2027-02-01T03:30:00Z',
    lines: rows.map(([employee, amounts]) => ({
      employee, current: { ...emptyMoney, ...amounts },
      ytd: { ...emptyMoney, social: 999999 }, // Reports must never sum statement snapshots.
    })),
    ...extra,
  })
  const runs = [
    makeRun('original', '2027-01-10', [[a, { social: 123, pr: 240 }]], { source_reference: 'Imported payroll' }),
    makeRun('opening', '2027-01-01', [[b, { sinot: 150 }]], { kind: 'opening' }),
    makeRun('new', '2027-01-30', [[a, { social: 320, pr: 120 }], [b, { social: 724, pr: 88 }]]),
    makeRun('later', '2027-02-01', [[b, { pr: 89 }]]),
  ]
  const selection = { from: '2027-01-01', through: '2027-01-31', employees: [],
    fields: ['pr', 'social', 'withheld'], layout: 'Company and employees' }
  const meta = { name: 'Mano CG LLC', flagged: 1, generatedAt: '2027-02-03T13:12:00Z' }
  const whole = reporting.buildPayrollReport(runs, selection)
  assert.equal(whole.total.social, 1167)
  assert.equal(whole.total.pr, 448)
  assert.equal(engine.totalWithheld(whole.total), 1765)
  assert.equal(whole.entries.length, 4)
  assert.deepEqual(whole.balances.map(item => engine.totalWithheld(item.money)), [803, 962])
  const scoped = reporting.buildPayrollReport(runs, { ...selection, employees: [a.id], layout: 'Payroll detail' })
  const csv = reporting.payrollCsv(scoped, meta)
  assert.match(csv, /Selected employees total/)
  assert.match(csv, /'\=Example Formula/)
  assert.match(csv, /"Imported payroll",1\.23,2\.40,3\.63/)
  assert.match(csv, /Jan 31, 2027 at 11:30 PM AST|Jan 31, 2027, 11:30 PM AST/)
  assert.doesNotMatch(csv, /María Muñoz|8\.12/)
  assert.match(csv, /1 archived period needs reconciliation/)
  const pdf = await payrollReportPdf(whole, meta)
  const restored = await PDFDocument.load(pdf)
  assert.equal(restored.getTitle(), 'Payroll withholding report')
  assert.equal(restored.getPageCount(), 1)
  if (process.env.PAYROLL_SAMPLE_DIR) fs.writeFileSync(path.join(process.env.PAYROLL_SAMPLE_DIR, 'withholding-report.pdf'), pdf)
})

test('employee compensation suggests scheduled salary and calculates approved hourly earnings', () => {
  const salary = { frequency: 'Biweekly', setup: { pay_type: 'Salary Non-Exempt', annual_salary: 7_200_000, paychecks_per_year: 27 } }
  assert.equal(engine.regularSalary(salary), 266667)
  assert.equal(engine.regularSalary({ ...salary, setup: { ...salary.setup, paychecks_per_year: undefined } }), 276923)
  assert.equal(engine.regularSalary({ frequency: 'Monthly' }), null)
  const hourly = { frequency: 'Weekly', setup: { pay_type: 'Hourly', hourly_rate: 1825 } }
  assert.equal(engine.regularHourly(hourly, 3750), 68438)
  assert.equal(engine.regularSalary(hourly), null)
  assert.equal(engine.regularHourly(salary, 4000), null)
})
