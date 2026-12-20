# Advance Payments: a Finance document with its own hub (design)

Status: built 2026-12-20 (slices AD-0 to AD-5), with the differences listed in section 11. Decisions 1 to 4 of section 10 were taken as recommended (asset until cleared, staff advances now, one live advance per source, permissions renamed with no alias). It replaces the "Advance payment" block on the purchase order screen, which treated an advance as a field of the order.

## 1. What it is

An advance payment is money paid out before the thing it pays for has happened. It is a **financial document**, owned by Finance, with its own number, its own flow, its own register and its own accounting. It is created from anywhere (an order, a bill, payroll, an expense claim, or the hub itself) and always lands in the same place: a **draft in the Advance hub**, where it goes through the whole flow. The screen it was started from only shows that it exists and links to it.

An advance is not a payment. It authorises one and then tracks what the money was used for. The money itself leaves through a **payment voucher** (see `payment-voucher.md`), where the advance is a payable source.

## 2. The kinds of advance, and how each is recorded

The kind decides who is paid, what is debited when the money goes out, how the advance is cleared, and whether it is ever an expense.

| Kind | Paid to | When paid | How it is cleared | Where the expense shows |
|---|---|---|---|---|
| **Supplier advance** (on an order or on a bill) | a supplier | Dr vendor prepayments (asset), Cr bank | applied against the supplier's invoice when it is booked: Dr payables, Cr prepayments | on the **invoice**, when it is booked (an expense, or stock through the receipt). Never when the advance is paid |
| **Salary advance** | an employee | Dr staff advances (asset), Cr bank | recovered from pay in instalments set at approval: Dr salaries payable, Cr staff advances | never; it is the employee's own money coming back |
| **Expense advance** (imprest, travel, per diem) | an employee | Dr staff advances (asset), Cr bank | **retired** with receipts: each receipt is an expense line, Dr expense (and input tax), Cr staff advances; the rest is returned in cash or topped up by a payment voucher | at **retirement**, on each receipt, by its own account |

What is left unused is never silently written off: a supplier advance with no invoice is **refunded** (Dr bank, Cr prepayments, through the existing vendor refund) or **written off** with an approval and a reason (Dr advances written off, an expense, Cr prepayments). A salary advance of someone who leaves is written off or deducted from final pay by the same two paths.

A company can choose, per kind, to treat an advance as an expense when it is paid (small businesses on cash accounting). That is a setting with its expense account; the default is the asset treatment above, which is what the accounting standards expect.

Customer deposits and the customer wallet are the other direction of money and stay where they are.

## 3. Lifecycle

Draft, Waiting for approval, Approved, Paid, then **In recovery** (partly applied, instalments running or receipts awaited), then **Cleared**. The ends that are not Cleared are Cancelled, Refunded and Written off. Every change is timestamped with the actor, the source and a reason where one applies (project rule 11 style), and appears on the advance's timeline.

- Written by one person, approved by another; a third pays above the company's threshold (the voucher's rule).
- One live advance per source document unless the company allows more (a PO may need a deposit and a later stage payment): a limit, not a design.
- Amount never above the ceiling for its source (the order total less other live advances; a pay-grade limit for salary advances; a policy limit for imprest).
- The payee's bank or mobile destination is fixed at approval, as for suppliers today.
- A request that cannot be approved yet says why: the policy limit, an earlier advance still uncleared for that employee, a supplier bank account under its cooling-off.

## 4. Where it lives

Finance gets a **hub**, Advances (project rule 16: it opens on its list of nested screens, never on the first):

| Screen | What it is |
|---|---|
| **Advances** | the register: a table (cards on a phone) of every advance with number, kind, payee, source, amount, recovered, left, due, status and the action the current person may take on that row |
| **New advance** | the full document screen to write one |
| **Awaiting my approval** | the inbox for approvers (the register with the view set) |
| **Recoveries and retirements** | what is paid and not yet cleared: supplier advances waiting for an invoice, salary instalments due, expense advances waiting for receipts, with ageing |
| **Advance rules** | limits by kind, who may approve, the expense-on-payment choice, instalment limits, retirement deadlines |

The register is the shared `DataList` with quick views (To approve, To pay, In recovery, Cleared, All), filters (kind, payee, source, date), figures over the whole match (count, amount out, left to recover), downloads, newest first, and a bulk bar for steps on several rows. The **actions column** shows only what the viewer's permission and the advance's state allow: Send for approval, Approve, Send back, Pay (opens the voucher), Cancel, Apply, Refund, Write off. A person with no permission sees the row and no buttons.

## 5. Starting one from anywhere

One server action, `createAdvanceDraft`, takes the kind, the payee, the source (`purchase_order`, `supplier_invoice`, `payroll`, `expense_claim` or none), the amount, the due day and the purpose, checks every part on the server (rule 17) and writes the draft. Every entry point calls it.

The shortcut from another screen is an **intercepted modal** (the `@modal` slot, rule 4's pattern): a link to `/admin/finance/advances/new?kind=supplier&source=purchase_order:<id>` opens the new-advance form over the screen it came from, already filled in (the payee, the ceiling, the currency, the order's expected day), and on save returns there. A direct visit to the same address shows the full screen. The origin screen keeps only a short **Advances** table (number, amount, status, a link) and the button that opens the modal; the whole flow happens in the hub.

## 6. Connection to the rest

- **Supplier and procurement:** a supplier advance on an order or a bill. `hasCover` (an invoice with no delivery note is allowed when an advance is approved or paid) keeps working. The vendor portal shows the advance on its order, read-only.
- **Payment voucher:** the advance is a payable source; a voucher pays it, and a reversed voucher reopens it.
- **HR and Payroll (not built):** the recovery schedule is a port (`AdvanceRecoverySource`). When payroll exists it reads the instalments due in a pay run and calls back when each is taken. Until then an instalment is recorded by a receipt or a journal.
- **Expense claims and petty cash:** an expense advance is retired through the same receipt lines a claim uses. Petty cash stays its own module.
- **Approvals:** the existing approvals engine applies, with `advance_payments` as the document kind.
- **Notifications:** approved, paid, sent back and recovery-due notices are editable email templates in Settings and Configuration > Email > Templates (rule 15).

## 7. What changes in what exists

- `vendor_advance_payments` is generalised in place into `advance_payments`: `kind`, `payee_type`, `payee_id`, `source_type`, `source_id`, `recovery` (apply, instalments or receipts) and the recovery fields (amount recovered, instalments, deadline); numbered from its own series. Existing rows become `kind = 'supplier'`, `source_type = 'purchase_order'`.
- Permissions `vendor_advance:*` are renamed to `advance_payments:*` in place by migration (as `vendor_payments:*` was), so no one loses access, with no alias.
- The advance service becomes the Finance advance service; the supplier code calls it. `applyAdvance` and the refund path keep their ledger postings.
- The purchase order block (`AdvancePaymentCard`) is cut down to the short table and the button.

## 8. Controls (rules 11 and 17)

Everything typed is a claim: the amount against the ceiling, the payee against the source, the source against the company, the destination against the payee's recorded details. A salary advance is checked against the employee's earlier uncleared advances. Retirement receipts are evidence, each with a document; an unevidenced line is held, not posted. Every stage has a server time, an actor and a reason. Tests send a false, reused, altered and mismatched value on each path.

## 9. Build order

| Slice | What |
|---|---|
| AD-0 | Schema generalised and permissions renamed; Finance advance service; hub with the register (table, per-permission actions) and the hub page |
| AD-1 | New-advance screen and the intercepted modal; `createAdvanceDraft`; the purchase order block reduced to the short table and button |
| AD-2 | The flow on the register and a detail page: send, approve, send back, cancel with reasons, pay through the voucher, timeline |
| AD-3 | Supplier recovery: apply to a booked invoice, refund, write off; ageing |
| AD-4 | Staff advances: salary (instalments) and expense (receipt lines and retirement); the recovery port for payroll |
| AD-5 | Advance rules, reports, email templates, implementor guide, platform SEO registration, the 10,000-row register test |

Each slice ships with unit, integration, API and browser tests, and is looked at on a phone and a desktop before it is called done.

## 10. Decisions needed

1. The default treatment is **asset until cleared** for all three kinds, with the per-kind "expense when paid" choice for companies on cash accounting. Agree?
2. **Salary and expense advances are in scope now** (AD-4) even though payroll does not exist; payroll plugs into the recovery port later. Agree?
3. **One live advance per source by default**, with a setting to allow stage payments on an order. Agree?
4. **Rename `vendor_advance:*` to `advance_payments:*`** by migration with no alias, as you decided for the voucher. Agree?

## 11. What was built, and where it differs from the design

- The table `vendor_advance_payments` was generalised in place (migration 0297): a number from the `advance_payment` series, `kind`, the staff payee, the source, `recovered`, `instalments` and `deadline`. `advance_recoveries` records each step of clearing (append-only). Staff kinds have no order and no vendor; a check constraint ties each kind to its own shape.
- A supplier advance keeps its money path in the supplier modules (the supplier voucher, `applyAdvance`); the register lists it, and `recovered` rises as invoices use it. Staff advances are paid by a payment voucher through the payable source `advance_payment`, and cleared by `AdvanceService.recover` and `writeOff`.
- The "Recoveries and retirements" screen became the quick view *Out and not cleared*, with the account-for-by day and an *Overdue* mark, instead of a screen of its own.
- Not built: the per-kind "expense when paid" choice for cash-basis companies, stage payments on one order, approval workflows for staff advances (the two-person rule applies), photos of receipts, refund and write-off of a supplier advance from the register, the payroll recovery port (instalments are recorded by hand), and emails for the steps (so no template was added).
