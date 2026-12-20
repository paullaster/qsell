# Payment Voucher: a Finance document (design)

Status: approved 2026-12-19 (decisions in section 9). Slices in section 8 are built in order; the permission rename is done.

## 1. What it is

A payment voucher is an accounting document owned by **Finance**. It authorises and records one outgoing payment, and ties that payment to the evidence behind it (invoices, orders, receipts, claims, bank references) so audits and bank reconciliations stay clean. It is not a vendor feature. Suppliers are the first source of payments, not the only one.

Modules that pay money out feed the voucher; they never pay on their own:

| Source module | What it asks Finance to pay |
|---|---|
| Supplier and procurement | booked purchase invoices, advance payments, payments on account |
| HR and Payroll (to come) | net pay of a pay run, statutory remittances (PAYE, NSSF, SHIF, housing levy), staff reimbursements and expense claims |
| Petty cash (its own module) | replenishment of a float |
| Finance itself | tax authority remittances, loan repayments, rent and other payees that are not suppliers |

Finance does not import any of these modules. Each registers itself as a **payable source** (section 3), so a new source is added without touching the voucher.

## 2. What Business Central does, and what we keep

| Business Central | Here |
|---|---|
| Payment Journal line: posting date, document no., account type and no., external document no., applies-to, amount, balancing bank account, payment method, payment reference | Voucher header and lines carry the same facts, in a document a person can read, not a grid |
| Suggest Vendor Payments | Payment runs (exists): proposals of due items, then one voucher each or one per payee |
| Apply Entries | The voucher's lines are the application; amounts can never exceed what is open |
| Payment discount and tolerance, withholding | Kept (exists): fixed at approval, shown as a settlement block |
| Check printing, void check | Cheque numbers per method (exists); voiding a cheque reopens the voucher |
| Reverse transactions | Reversal with reason, reversing journal and reopening of the sources (exists) |
| Payment Reconciliation Journal | Bank statement matching (exists); a matched line is stamped on the voucher |
| Approval workflows | Approvals module (exists) plus the built-in four-eyes and three-person rules |
| Document attachments | Supporting documents on the voucher (new, section 5) |
| Navigate / Find entries | Timeline and ledger entries on the voucher (new) |
| Dimensions | Company dimensions on the voucher (exists in the engine) |
| Remittance advice report | Remittance advice PDF and email to the payee (new, an editable email template) |

## 3. Architecture

**One table family, one lifecycle.** Today `vendor_payment_vouchers` already carries four-eyes approval, a third person above a threshold, withholding, discount, tolerance, foreign exchange, cheques, run batches and statement matching. It is generalised in place, not replaced:

- `payee_type` (`vendor | employee | authority | custodian | other`) and `payee_id` replace the vendor-only reference. Vendor rows migrate with `payee_type = 'vendor'`.
- `source_type` on each voucher line names the module that owns the thing being paid, with `source_id`. The line holds the amount paid against it.
- The paying account is the company bank account; the payee's destination (bank, M-Pesa phone, paybill, till) is fixed at approval, as it is for suppliers today.

**Payable source port** (`src/server/ports/payable-source.ts`). Each module registers an adapter at the composition root with:

- `open(payee)` lists what is open to pay: id, label, due date, open amount, currency, evidence links.
- `check(lines)` re-reads the sources at approval and at payment and refuses anything changed, closed or already on another live voucher.
- `onPaid(line)` and `onReversed(line)` set the source's own state in the same transaction (an invoice becomes paid, a claim is settled, a float is topped up).
- `accounts(line)` says which account the debit goes to (vendor payables, staff payables, petty cash float, a statutory liability).

**Posting** keeps going through the one engine (`engine.post`), idempotent by voucher id, in the voucher's own transaction.

**Lifecycle**: Draft, Waiting for approval, Approved, Paid, with Reversed and Cancelled as ends. Each change is timestamped with the actor, the source and a reason where one applies, and appears on the timeline.

## 4. Controls (permanent rules 11 and 17 apply)

- Written by one person, approved by another; a third pays above the company's threshold (exists).
- A source document can be on one live voucher at a time, and a voucher can never pay more than is open on a source. Checked on the server at write, approval and payment.
- A payee's bank or mobile details are fixed at approval; a change after that sends the voucher back. A recent change to the payee's details holds a payment for the existing cooling-off (exists for suppliers; extended to every payee type).
- Duplicate guard: the same payee, amount and reference within a window is refused, with a reason a person can override only with their own permission.
- Evidence: a voucher above a company limit cannot be approved without at least one supporting document. A typed bank or M-Pesa reference is a claim until confirmed against the statement or the provider.
- Everything typed or sent is checked on the server; the screen checks only for convenience.

## 5. Screens

Finance gets one nav parent, **Payment vouchers**, which opens its own hub (rule 16) with: Vouchers, Payment runs, Cheques, Remittances. Supplier Management keeps "Payments to vendors" as a link into the same list filtered to suppliers.

- **List** on the shared `DataList`: quick views (To approve, To pay, Paid, All), filters (payee type, payee, method, bank account, date), figures over the whole match, downloads, newest first.
- **Voucher page**, in sections like a Business Central card but laid out in columns, with no scrolling at 1280 by 720:
  1. General: number, payee, posting date, currency, the voucher's status and the one next step.
  2. What is paid: the lines, each with its source document, open amount and amount paid (paged for large vouchers).
  3. Settlement: withholding, discount, tolerance, cash out.
  4. Payment: method, paying bank account, payee destination, reference, cheque number.
  5. Supporting documents: upload, view, and links to the source documents.
  6. Timeline and ledger entries.
- **Printouts**: the voucher (A4, the document that is signed and filed) and the remittance advice for the payee. Both follow the printing rules in section 14 of the project rules: no stand-in words for missing values.

## 6. Petty cash

Petty cash becomes its **own module** with its own navigation, moved out from under Supplier Management. It keeps its floats and its small cash-out records (those are petty cash vouchers, a different and smaller document). Topping up a float is a payable source: the custodian asks for a replenishment, and Finance pays it by a payment voucher. Names stay apart on screen: "petty cash voucher" for the small cash-out, "payment voucher" for money leaving a bank.

## 7. HR and Payroll

There is no HR or payroll module yet. The payable source port is built so that, when they arrive, a pay run registers as a source: one voucher (or one batch of vouchers) for the net pay, with the bank file or mobile-money payout built from it, and statutory remittances as vouchers to the authorities. A pay run can have thousands of lines, so a voucher and a batch are built to the rule 23 standard from the start: lines on the server, paged, searchable, saved in chunks.

## 8. Build order

Each slice ships complete: schema, server rules, screens, tests at every level, implementor guide, platform registration.

| Slice | What | Schema |
|---|---|---|
| PV-0 | List on the shared list with quick views, filters, figures and downloads; the old screen's duplicate heading and select box removed | none |
| PV-1 | The voucher page in sections, one next step, timeline | none |
| PV-2 | Supporting documents; the voucher PDF; the remittance advice and its email template | attachments table |
| PV-3 | Payee types and the payable source port; the supplier adapter wraps today's invoices, advances and on account; `vendor_payment_vouchers` generalised | migration of existing rows |
| PV-4 | Duplicate guard and the evidence limit; controls extended to every payee type | settings |
| PV-5 | Petty cash as its own module; replenishment as a source | nav and module split |
| PV-6 | HR and Payroll adapters, when those modules exist | in their modules |

## 9. Decisions (taken 2026-12-19)

1. **The existing voucher table is generalised in place**, not duplicated.
2. **The permission keys are renamed, not kept.** `vendor_payments:*` is now `payment_vouchers:*` (read, create, approve, release, reverse, on_account, apply_advance, revalue, manage_terms), in the Finance & Payments category. Migration `0293` renames the stored rows in place, so every role keeps what it had; nothing has an alias. The audit trail keeps its old `vendor_payments/...` surface names, since those are history.
3. **Navigation**: Payment vouchers under Finance, with its own hub.
4. **Petty cash** leaves Supplier Management in PV-5, not earlier.
