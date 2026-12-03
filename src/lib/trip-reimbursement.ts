export const EXPENSE_REIMBURSEMENT = 'expense_reimbursement'

export function tripReimbursementEnabled(contractorId: string) {
  const pilot = process.env.TRIP_REIMBURSEMENT_PILOT?.trim()
  return pilot === 'all' || (!!pilot && pilot.split(',').some(id => id.trim() === contractorId))
}
