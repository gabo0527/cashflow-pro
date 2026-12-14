'use client'

import { useState } from 'react'
import type { FormEvent } from 'react'
import { defaultPaychecks, dollars, paymentMethods, payrollFrequencies, payTypes } from '@/lib/payroll'
import type { PayrollEmployee } from '@/lib/payroll'
import styles from './payroll.module.css'

const amountInput = (cents?: number) => cents === undefined ? '' : (cents / 100).toFixed(2)
const amountPattern = '[0-9]{1,7}(\\.[0-9]{1,2})?'
const countPattern = '[0-9]{1,3}'

export function EmployeeSetup({ employee, busy, save, close }: {
  employee: PayrollEmployee | null; busy: boolean; save: (values: unknown) => Promise<void>; close: () => void
}) {
  const stored = employee?.setup
  const [form, setForm] = useState({
    name: employee?.name ?? '', employee_code: employee?.employee_code ?? '', active: employee?.active ?? true,
    frequency: employee?.frequency ?? 'Biweekly', sinot_plan: employee?.sinot_plan ?? '',
    start_date: stored?.start_date ?? '', address: stored?.address ?? '', city_state_zip: stored?.city_state_zip ?? '',
    pay_type: stored?.pay_type ?? '', annual_salary: amountInput(stored?.annual_salary), hourly_rate: amountInput(stored?.hourly_rate),
    paychecks_per_year: String(stored?.paychecks_per_year ?? defaultPaychecks[employee?.frequency ?? 'Biweekly']),
    payment_method: stored?.payment_method ?? '', bank_last4: stored?.bank_last4 ?? '',
    filing_status: stored?.filing_status ?? '', withholding_allowances: String(stored?.withholding_allowances ?? ''),
  })
  function set<Key extends keyof typeof form>(key: Key, value: typeof form[Key]) {
    setForm(current => ({ ...current, [key]: value }))
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    const { name, employee_code, active, frequency, sinot_plan, ...setup } = form
    void save({ id: employee?.id, name, employee_code, active, frequency, sinot_plan, jurisdiction: 'PR', setup })
  }
  return <form onSubmit={submit} className={styles.form}>
    <fieldset disabled={busy}><legend>Employee information</legend><div className={styles.fields}>
      <label>Full name<input required maxLength={120} value={form.name} onChange={event => set('name', event.target.value)} /></label>
      <label>Employee ID<input required maxLength={35} value={form.employee_code} onChange={event => set('employee_code', event.target.value)} /></label>
      <label>Start date<input type="date" required value={form.start_date} onChange={event => set('start_date', event.target.value)} /></label>
      <label>Street address<input autoComplete="off" maxLength={160} value={form.address} onChange={event => set('address', event.target.value)} /></label>
      <label>City, state and ZIP<input autoComplete="off" maxLength={120} value={form.city_state_zip} onChange={event => set('city_state_zip', event.target.value)} /></label>
      <label className={styles.check}><input type="checkbox" checked={form.active} onChange={event => set('active', event.target.checked)} /> Active employee</label>
    </div></fieldset>
    <fieldset disabled={busy}><legend>Pay and schedule</legend><div className={styles.fields}>
      <label>Pay type<select required value={form.pay_type} onChange={event => set('pay_type', event.target.value as typeof form.pay_type)}>
        <option value="">Choose pay type</option>{payTypes.map(type => <option key={type}>{type}</option>)}
      </select></label>
      <label>Pay frequency<select value={form.frequency} onChange={event => {
        const frequency = event.target.value as PayrollEmployee['frequency']
        setForm(current => ({ ...current, frequency, paychecks_per_year: String(defaultPaychecks[frequency]) }))
      }}>{payrollFrequencies.map(frequency => <option key={frequency}>{frequency}</option>)}</select></label>
      {form.pay_type === 'Hourly' ? <label>Hourly rate (USD)<input required inputMode="decimal" pattern={amountPattern} value={form.hourly_rate} onChange={event => set('hourly_rate', event.target.value)} /></label>
        : form.pay_type && <>
          <label>Annual salary (USD)<input required inputMode="decimal" pattern={amountPattern} value={form.annual_salary} onChange={event => set('annual_salary', event.target.value)} /></label>
          <label>Scheduled checks per year<input required type="number" min="1" max="53" step="1" value={form.paychecks_per_year} onChange={event => set('paychecks_per_year', event.target.value)} /></label>
        </>}
    </div></fieldset>
    <fieldset disabled={busy}><legend>Payment instructions</legend><div className={styles.fields}>
      <label>Payment method<select required value={form.payment_method} onChange={event => set('payment_method', event.target.value as typeof form.payment_method)}>
        <option value="">Choose how the employee is paid</option>{Object.entries(paymentMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {(form.payment_method === 'direct-deposit' || (!form.payment_method && form.bank_last4)) &&
        <label>Bank account last four only<input autoComplete="off" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={form.bank_last4} onChange={event => set('bank_last4', event.target.value)} /></label>}
    </div><p>Send wages through your bank or payment provider, then record the confirmed payment in Vantage Payroll.</p></fieldset>
    <fieldset disabled={busy}><legend>Puerto Rico withholding</legend><div className={styles.fields}>
      <label>Jurisdiction<input value="Puerto Rico" readOnly /></label>
      <label>Filing status from Form 499 R-4<input placeholder="As shown on the employee’s form" maxLength={80} value={form.filing_status} onChange={event => set('filing_status', event.target.value)} /></label>
      <label>Withholding allowances<input inputMode="numeric" pattern={countPattern} maxLength={3} value={form.withholding_allowances} onChange={event => set('withholding_allowances', event.target.value)} /></label>
      <label>SINOT public plan<select required value={form.sinot_plan} onChange={event => set('sinot_plan', event.target.value as typeof form.sinot_plan)}>
        <option value="">Choose confirmed setup</option><option value="shared">Employee and employer share (0.30% each)</option><option value="employer">Employer pays all (0.60%)</option>
      </select></label>
    </div><p>Enter the CPA-reviewed Puerto Rico income tax amount on each payroll run.</p></fieldset>
    <div className={styles.actions}><button type="submit" disabled={busy}>Save employee</button><button type="button" disabled={busy} onClick={close}>Cancel</button></div>
  </form>
}

export function EmployeePayTerms({ employee }: { employee: PayrollEmployee }) {
  const setup = employee.setup
  if (!setup?.pay_type) return <>Setup incomplete</>
  if (setup.pay_type === 'Hourly') return <>Hourly{setup.hourly_rate !== undefined && <small>{dollars(setup.hourly_rate)} per hour</small>}</>
  return <>{setup.pay_type}{setup.annual_salary !== undefined && <small>{dollars(setup.annual_salary)} per year</small>}</>
}

export function EmployeePaymentMethod({ employee }: { employee: PayrollEmployee }) {
  const setup = employee.setup
  if (!setup?.payment_method) return <>Confirm method{setup?.bank_last4 && <small>Account ending {setup.bank_last4}</small>}</>
  return <>{paymentMethods[setup.payment_method]}
    {setup.payment_method === 'direct-deposit' && setup.bank_last4 && <small>Account ending {setup.bank_last4}</small>}</>
}
