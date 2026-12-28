// These labels are follow-up prompts, never gates on timesheet access.
export function missingFields(record: any): string[] {
  const r = record || {}
  const missing: string[] = []
  function check(field: string, label: string) {
    if (!String(r[field] || '').trim()) missing.push(label)
  }
  check('name', 'Full name')
  check('address', 'Street address')
  check('city', 'City')
  check('country', 'Country')
  check('ap_email', 'Payment contact email')
  if (r.payment_method === 'Wire') {
    check('bank_name', 'Bank name')
    check('bank_id_type', 'Bank ID type')
    check('bank_id', 'Bank ID')
    check('bank_address_1', 'Bank address')
    check('recipient_name', 'Recipient name')
    check('recipient_account', 'Recipient account / IBAN')
    check('recipient_address_1', 'Recipient address')
  } else if (r.payment_method === 'ACH') {
    check('bank_name', 'Bank name')
    check('account_type', 'Account type')
    check('routing_number', 'Routing number')
    check('account_number', 'Account number')
  } else missing.push('Payment method')
  check('tax_id_type', 'Tax ID type')
  check('tax_id', 'Tax ID')
  if (r.residency_status === 'US') check('w9_url', 'W-9')
  else if (r.residency_status === 'Foreign-Individual') check('w8ben_url', 'W-8BEN')
  else if (r.residency_status === 'Foreign-Entity') {
    check('entity_name', 'Legal entity name')
    check('w8bene_url', 'W-8BEN-E')
  } else missing.push('Tax status and form')
  return missing
}
