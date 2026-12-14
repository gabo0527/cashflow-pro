export const payrollFrequencies = ['Weekly', 'Biweekly', 'Semimonthly', 'Monthly'] as const
export type PayrollEmployee = {
  id: string
  name: string
  employee_code: string
  jurisdiction: 'PR'
  frequency: typeof payrollFrequencies[number]
  sinot_plan: 'shared' | 'employer'
  active: boolean
}
export type Money = {
  gross: number
  social: number
  medicare: number
  additionalMedicare: number
  pr: number
  sinot: number
  other: number
  net: number
  employerSocial: number
  employerMedicare: number
  employerSinot: number
  socialWages: number
  medicareWages: number
  sinotWages: number
}
export type RunLine = {
  employee: PayrollEmployee
  regular: number
  overtime: number
  otherEarnings: number
  current: Money
  ytd: Money
}
export type PayrollRun = {
  id: string
  kind?: 'payroll' | 'opening'
  source_reference?: string | null
  finalized_at?: string
  pay_date: string
  period_start: string
  period_end: string
  lines: RunLine[]
}
export const payrollFields = [
  ['gross', 'Gross pay'], ['social', 'Social Security'], ['medicare', 'Medicare'],
  ['additionalMedicare', 'Additional Medicare'], ['pr', 'Puerto Rico income tax'],
  ['sinot', 'Employee SINOT'], ['other', 'Other deductions (post-tax)'], ['net', 'Net pay'],
] as const
export const taxFields = payrollFields.slice(1, 6)
export const emptyMoney: Money = {
  gross: 0, social: 0, medicare: 0, additionalMedicare: 0, pr: 0, sinot: 0,
  other: 0, net: 0, employerSocial: 0, employerMedicare: 0, employerSinot: 0,
  socialWages: 0, medicareWages: 0, sinotWages: 0,
}
export const dollars = (cents: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD',
}).format(cents / 100)

export function addMoney(a: Money, b: Money): Money {
  const total = { ...a }
  for (const field of Object.keys(total) as (keyof Money)[]) total[field] += b[field]
  return total
}
export function totalWithheld(money: Money) {
  return money.social + money.medicare + money.additionalMedicare + money.pr + money.sinot
}
export const socialCaps: Readonly<Record<string, number>> = {
  '2026': 18_450_000,
  '2027': 19_230_000,
}
const sinotCap = 900_000
const additionalMedicareThreshold = 20_000_000
const rate = (cents: number, basisPoints: number) => Math.floor((cents * basisPoints + 5_000) / 10_000)
const covered = (before: number, pay: number, cap: number) => Math.min(pay, Math.max(0, cap - before))

// This calculator is for ordinary PR wages subject to FICA and public SINOT.
export function prPayroll(year: string, prior: Money, gross: number, pr: number, other: number, plan: PayrollEmployee['sinot_plan']): Money {
  const cap = socialCaps[year]
  if (!cap) throw new Error('Payroll tax rules are available for pay dates in 2026 and 2027.')
  const social = rate(covered(prior.socialWages, gross, cap), 620)
  const medicare = rate(gross, 145)
  const additionalMedicare = rate(gross - covered(prior.medicareWages, gross, additionalMedicareThreshold), 90)
  const sinotBefore = Math.min(prior.sinotWages, sinotCap)
  const sinotAfter = Math.min(prior.sinotWages + gross, sinotCap)
  // Round the cumulative difference so pay frequency cannot change the annual cap.
  const sinotUnit = rate(sinotAfter, 30) - rate(sinotBefore, 30)
  const sinot = plan === 'shared' ? sinotUnit : 0
  const net = gross - social - medicare - additionalMedicare - pr - sinot - other
  if (net < 0) throw new Error('Deductions and withholding exceed gross pay.')
  return {
    gross, social, medicare, additionalMedicare, pr, sinot, other, net,
    socialWages: gross, medicareWages: gross, sinotWages: gross,
    employerSocial: social, employerMedicare: medicare,
    employerSinot: plan === 'shared' ? sinotUnit : rate(sinotAfter, 60) - rate(sinotBefore, 60),
  }
}

export const openingFields = [
  ['gross', 'Gross earnings'], ['socialWages', 'Social Security wages'],
  ['medicareWages', 'Medicare wages'], ['sinotWages', 'SINOT-covered wages'],
  ...taxFields,
  ['other', 'Other deductions'], ['net', 'Net pay'],
] as const

export type PayrollArchiveItem = {
  id: string
  pay_date: string | null
  period_start: string | null
  period_end: string | null
  employee_code: string | null
  kind: 'original' | 'reconstructed' | 'register' | 'source' | 'review'
  filename: string
  note: string | null
  media_type: string | null
}
