const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { PDFDocument } = require('pdf-lib')

function loadTripModule(relativePath, importModule = require) {
  const module = { exports: {} }
  const filename = path.join(__dirname, '../src', relativePath)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  new Function('require', 'module', 'exports', code)(importModule, module, module.exports)
  return module.exports
}

const { renderExpenseReport, expensePdfFilename } = loadTripModule('lib/expense-report-pdf.ts')
const fixture = {
  title: 'November site visit', client: 'Alligator Services LLC', contractor: 'Demo Contractor', period: '2026-11-06 to 2026-11-14',
  lines: [{
    date: '2026-11-06', merchant: 'Test hotel', description: 'Hotel folio', category: 'Hotel',
    amount: 163.93, original_amount: 5473.92, fx_rate: 0.02994729, currency: 'THB',
    receipt_url: 'hotel.pdf,meal.png',
  }],
}

test('one client-named report combines every receipt file and every page', async () => {
  const receipt = await PDFDocument.create()
  receipt.addPage([400, 700])
  receipt.addPage([700, 400])
  const receiptBytes = await receipt.save()
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSWQAAAAASUVORK5CYII=', 'base64')
  const opened = []
  const result = await renderExpenseReport(fixture, async file => {
    opened.push(file)
    return file === 'hotel.pdf' ? receiptBytes : image
  })
  const combined = await PDFDocument.load(result)
  assert.equal(combined.getPageCount(), 4)
  assert.deepEqual(combined.getPages().map(page => page.getSize()), [
    { width: 792, height: 612 }, { width: 400, height: 700 }, { width: 700, height: 400 }, { width: 612, height: 792 },
  ])
  assert.deepEqual(opened, ['hotel.pdf', 'meal.png'])
  assert.equal(expensePdfFilename(fixture.client, fixture.title), 'Alligator-Services-LLC - November-site-visit - Expense-Report.pdf')
})

test('an unreadable attachment identifies the expense instead of publishing a partial report', async () => {
  await assert.rejects(renderExpenseReport(fixture, async () => Buffer.from('invalid')), /Receipt for line 1 could not be included/)
})

test('large itemized reports paginate their summaries', async () => {
  const report = { ...fixture, lines: Array.from({ length: 90 }, (_, index) => ({
    ...fixture.lines[0], description: 'Item ' + index, receipt_url: null,
  })) }
  const result = await PDFDocument.load(await renderExpenseReport(report, async () => assert.fail('No attachment expected')))
  assert.ok(result.getPageCount() >= 4)
})

test('approved report exports stream the same stored PDF for an admin and contractor without a signed URL', async () => {
  const bytes = await renderExpenseReport({ ...fixture, lines: [{ ...fixture.lines[0], receipt_url: null }] }, async () => assert.fail('No receipt expected'))
  const report = { id: 'trip', company_id: 'company', team_member_id: 'member', client_id: 'client', title: fixture.title, status: 'approved' }
  const lookups = []
  const db = {
    from(table) {
      const row = table === 'expense_reports' ? report : { name: table === 'clients' ? fixture.client : fixture.contractor }
      return {
        select() { return this },
        eq(column, value) { lookups.push([table, column, value]); return this },
        neq() { return this },
        single: async () => ({ data: row, error: null }),
        maybeSingle: async () => ({ data: row, error: null }),
      }
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'contractor-trip-reports')
        return {
          download(path, _options, fetchOptions) {
            assert.equal(path, 'company/member/trip/report-v2.pdf')
            assert.equal(fetchOptions.cache, 'no-store')
            return { asStream: async () => ({ data: new Blob([bytes]).stream(), error: null }) }
          },
        }
      },
    },
  }
  const pdfModule = { renderExpenseReport, expensePdfFilename }
  const document = loadTripModule('lib/expense-report-document.ts', name => {
    assert.equal(name, './expense-report-pdf')
    return pdfModule
  })
  const { GET } = loadTripModule('app/api/expense-reports/pdf/route.ts', name => {
    if (name === '@/lib/expense-report-document') return document
    if (name === '@/lib/admin-context') return { adminContext: async () => ({ db, companyId: 'company' }) }
    if (name === '@/lib/contractor-auth') return { getSupabaseAdmin: () => db, readSessionFromCookie: async () => ({ contractorId: 'member' }) }
    return require(name)
  })
  for (const headers of [new Headers({ Authorization: 'Bearer test' }), new Headers()]) {
    const response = await GET({ headers, nextUrl: new URL('https://example.test/api/expense-reports/pdf?report_id=trip') })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'application/pdf')
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="Alligator-Services-LLC - November-site-visit - Expense-Report.pdf"')
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes)
  }
  assert.ok(lookups.some(([table, column, id]) => table === 'expense_reports' && column === 'company_id' && id === 'company'))
  assert.ok(lookups.some(([table, column, id]) => table === 'expense_reports' && column === 'team_member_id' && id === 'member'))
})

const databaseModule = process.env.PGLITE_TEST_MODULE
test('reimbursements are atomic, retry-safe, and preserve existing payment records', { skip: !databaseModule }, async () => {
  const { PGlite } = require(databaseModule)
  const db = new PGlite()
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, 'trip-expenses-schema.sql'), 'utf8'))
    const migration = fs.readdirSync(path.join(__dirname, '../supabase/migrations')).find(file => file.endsWith('_trip_expense_reimbursements.sql'))
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations', migration), 'utf8'))
    const company = '10000000-0000-0000-0000-000000000000'
    const member = '20000000-0000-0000-0000-000000000000'
    const report = '30000000-0000-0000-0000-000000000000'
    const legacy = '40000000-0000-0000-0000-000000000000'
    const alreadyPaid = '50000000-0000-0000-0000-000000000000'
    await db.query('insert into team_members values ($1,$2,$3)', [member, company, 'active'])
    await db.query("insert into expense_reports (id, company_id, team_member_id, title, status, internal_trip) values ($1,$4,$5,'Pilot','draft',true),($2,$4,$5,'Legacy','approved',null),($3,$4,$5,'Paid','draft',true)", [report,legacy,alreadyPaid,company,member])
    await db.query("insert into contractor_expenses (report_id,company_id,team_member_id,status,amount) values ($1,$3,$4,'draft',14.82),($1,$3,$4,'draft',2.13),($2,$3,$4,'paid',869.42)", [report,alreadyPaid,company,member])
    await db.query("update expense_reports set status='approved' where id=$1", [alreadyPaid])
    await assert.rejects(db.query('select submit_trip_reimbursement($1,$2)', [report,member]), /Only approved trips/)
    await assert.rejects(db.query('select submit_trip_reimbursement($1,$2)', [legacy,member]), /Confirm the trip client/)
    await assert.rejects(db.query('select submit_trip_reimbursement($1,$2)', [alreadyPaid,member]), /require reconciliation/)
    await db.query('select submit_trip_report($1,$2)', [report,member])
    const retryReport = await db.query('select submit_trip_report($1,$2) as result', [report,member])
    assert.equal(retryReport.rows[0].result.changed, false)
    await assert.rejects(db.query('update contractor_expenses set amount=999 where report_id=$1', [report]), /only change while/)
    await db.query("select review_trip_report($1,$2,'approved',true,null)", [report, company])
    await assert.rejects(db.query('select submit_trip_reimbursement($1,$2)', [report,legacy]), /could not be found/)
    await db.exec("alter table contractor_invoice_lines add constraint simulate_failure check (amount = 0)")
    await assert.rejects(db.query('select submit_trip_reimbursement($1,$2)', [report,member]), /simulate_failure/)
    assert.equal((await db.query('select count(*)::int as records from contractor_invoices')).rows[0].records, 0)
    assert.equal((await db.query('select status,invoice_id from expense_reports where id=$1', [report])).rows[0].invoice_id, null)
    await db.exec('alter table contractor_invoice_lines drop constraint simulate_failure')
    const first = (await db.query('select submit_trip_reimbursement($1,$2) as result', [report,member])).rows[0].result
    const second = (await db.query('select submit_trip_reimbursement($1,$2) as result', [report,member])).rows[0].result
    assert.equal(first.created, true)
    assert.equal(second.created, false)
    assert.equal(first.id, second.id)
    assert.equal(first.amount, 16.95)
    assert.equal((await db.query('select count(*)::int as records from contractor_invoice_lines')).rows[0].records, 1)
    await assert.rejects(db.query('update contractor_invoices set total_amount=999 where id=$1',[first.id]), /cannot be changed/)
    await db.query("update contractor_invoices set status='paid' where id=$1", [first.id])
    assert.equal((await db.query('select status from expense_reports where id=$1', [report])).rows[0].status, 'paid')
    assert.deepEqual((await db.query('select distinct status from contractor_expenses where report_id=$1', [report])).rows, [{ status: 'paid' }])
    await assert.rejects(db.query("update contractor_invoices set status='submitted' where id=$1", [first.id]), /cannot be changed/)
  } finally {
    await db.close()
  }
})
