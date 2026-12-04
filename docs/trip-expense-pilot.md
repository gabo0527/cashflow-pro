# Trip expense pilot

Run this workflow on a protected preview first. The existing production service invoice path remains in use during the pilot.

- Apply the trip expense migration to the preview database, or confirm the additive migration is present if the preview uses the production database. Deploy the preview without promoting it.
- Set `TRIP_REIMBURSEMENT_PILOT` for the preview branch to one active contractor's member ID. A missing setting keeps the dedicated reimbursement action disabled. To expand after acceptance, add individual IDs or set it to `all`.
- The preview host needs to be a permitted contractor Google sign-in callback. Verify the admin sign-in flow on the same host. Use the participant's own account.
- Use one new, legitimate trip with an assigned client. Include one phone photo and a multi-page PDF. Add a foreign currency receipt if available.
- Confirm that the contractor and admin get the same PDF, labeled with the client and trip in the filename. Compare its itemized total and every receipt page with the originals.
- Review and approve the report. Submit reimbursement and verify the same record is returned on retry. Check that the trip has one payable in Expenses, is absent from AP Invoices, and leaves a regular service invoice reminder due.
- Record payment only after verifying it in the ledger. Confirm that the reimbursement and the trip both display Paid. Leave existing mixed invoices in their original payment queue and keep references to them on the linked trips.
- Check the current desktop browser, iPhone Safari and Android Chrome. Keep the pilot limited until the contractor and admin complete the flow and the result ties out.
