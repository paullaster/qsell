# Guide 20: Advance Payments

## 1. Executive overview and commercial value

**What it is.** An advance payment is money paid out before the thing it pays for has happened: a deposit to a supplier before delivery, a part of a person's salary paid early, or cash given to a member of staff to spend for the business. It is a document of Finance with its own number, its own register and its own accounting. It is written from wherever the need arises (an order, the register, later payroll) and always ends up in one place, Finance > Advance Payments, where it goes through its whole life: written, approved by someone else, paid by a payment voucher, then cleared.

**Problems it solves.**
- Cash handed out on a phone call, with no record of who asked, who agreed and what it was for.
- A supplier deposit that nobody sets against the supplier's invoice, so the business pays twice.
- Salary advances kept on paper or in a spreadsheet, and forgotten when pay is run.
- Money given to staff for expenses that is never accounted for, and sits in the books as an expense it never was.
- Staff advances written off by quietly adjusting a journal.

**Who buys it.** Distributors, contractors, farms and any business that pays suppliers before delivery, advances pay, or sends staff out with cash.

**Talk track for the demo.** Write an expense advance for a driver, show that its writer cannot approve it, approve it as another person, pay it through its payment voucher, then record a receipt and the cash handed back, and watch the amount left fall to nothing. Then open the books and show that the money sat in *Staff advances*, an asset, until the receipts turned part of it into an expense.

**Measurable gains.** Every advance has two named people and a time for each step. Money out to staff is never lost in the expenses before it is accounted for. What is still out, and how late, is one list.

## 2. Prerequisites and set-up sequence

1. **Chart of accounts**: an account to keep staff advances in (an asset, such as *Staff advances*), open for direct posting. A supplier advance uses the *prepayments* account of the supplier's posting group, as before.
2. **Advance rules** (Finance > Advance Payments > Advance rules): choose that account, set the most one salary advance and one expense advance may be (0 for no limit), and the days allowed to account for an expense advance.
3. **Payment methods** for paying out, as for any payment voucher (Guide 19).
4. **Permissions** (Users & Access): *Advance payments: read, create, approve, recover, write off, settings*. Paying uses *Payment vouchers: create*. The old *Vendor advance: create / approve* permissions became *Advance payments: create / approve* with the same people; give *read* to everyone who should see the register.
5. For an advance on an order: the order must be approved and flagged as needing an advance (Vendor Management > Purchase orders).

## 3. Module architecture

- **Finance > Advance Payments** (a hub): *Advances* (the register), *New advance*, *Advance rules*.
- Three kinds:
  - **Supplier advance**: on a purchase order. Paid with a supplier payment voucher and set against the supplier's invoice when it is booked, which is also what lets an invoice without a delivery note be accepted.
  - **Salary advance**: to a member of staff, taken back from pay over a number of pay periods. Until payroll exists the instalments are recorded by hand; when it does, it will record them itself.
  - **Expense advance**: to a member of staff to spend, accounted for by receipts, with any rest returned in cash.
- Accounting: paid out, the money is debited to *Staff advances* (an asset), never to an expense. Each receipt moves its amount from the asset to the expense account named. Pay taken back moves it to the pay owed. Cash handed back moves it to the bank or cash account. What is written off moves it to an expense, with a reason.
- Upstream: purchase orders (supplier advances), users (staff). Downstream: payment vouchers (the payment), the general ledger and the bank ledger.

## 4. Interface-by-interface walkthrough

- **Advances (the register).** A table of every advance, newest first, cards on a phone. Quick views: *To approve*, *To pay*, *Out and not cleared*, *Cleared*, *All*, each with its count. Search by number, person, supplier or order; more filters for kind and the dates written. Figures over everything the list matches: how many, the amount, and what is paid and not yet cleared. Downloads (CSV, Excel, PDF) of exactly what is listed. The last column shows only the step the signed-in person may take on that row: *Send for approval*, *Approve*, *Send back*, *Pay*, *Record recovery*, *Write off*, *Cancel*. A person with no permission sees the row and no step. An expense advance past its deadline is marked *Overdue*.
- **New advance.** The full form: the kind, who is paid (chosen from staff), the amount (with the most allowed shown), the day it is needed or, for a salary advance, how many pay periods it is taken back over and what each comes to, and what it is for. It saves as a draft. Opened from an order, the same form appears over the order, already filled in with the supplier and the order total, with amounts offered as a share of it.
- **An advance.** The amount, who is paid, where it stands, and the steps (written, approved, paid, cleared). Under it, the one action available to the person looking. *Pay* asks how it will be paid and writes the payment voucher, then goes to it. *Record recovery* and *Write off what is left* open a form in place. Further down: what it is, how much is cleared, the list of what cleared it, and the history, newest first and reversible.
- **Advance rules.** The account, the two limits and the days to account for spending.
- **On an order.** A short table of that order's advances and one button, *New advance*, which opens the form over the order.

## 5. Field-by-field reference

| Field | What it takes | Rules |
|---|---|---|
| Kind | Supplier, salary or expense | Supplier only from an order. |
| Paid to | An active member of staff (not a customer) | Checked again by the server. One live advance of each kind per person: an earlier one must be cleared first. |
| Amount | A figure above zero, two decimals | Never above the limit for its kind, or, for a supplier, the order total. |
| Taken back over | 1 to 24 pay periods | Salary advance only. The instalment is the amount divided by the periods. |
| Needed on / by | A day | Optional. |
| What it is for | At least three characters | Required. |
| Recovery: how | Taken from pay (salary), receipt for spending (expense), cash handed back (either) | Pay cannot be taken back from an expense advance, nor a receipt against a salary advance. |
| Recovery: amount | Above zero, no more than what is left | |
| Recovery: day | Not in the future | |
| Recovery: account | An open account that may be charged directly | A receipt needs a receipt number; cash needs a reference and a way of receiving. |
| Write-off: reason | At least five characters | Charged to the expense account chosen. |

## 6. Step-by-step user actions

1. **Write.** New advance, fill it in, *Save as a draft*. It has its number at once.
2. **Send for approval.** By the person who wrote it. The staff advance account must be chosen under Advance rules first.
3. **Approve or send back.** By another person with *Advance payments: approve*. Sending back needs a reason and returns it to the writer as a draft. Nobody approves their own.
4. **Pay.** *Pay* asks how it will be paid, then writes a payment voucher to the person. The voucher is sent for approval, approved and released like any payment (Guide 19), by different people above the company's limit. Paying marks the advance paid, and for an expense advance sets the day it must be accounted for by.
5. **Clear.** *Record recovery*: pay taken, a receipt for spending, or cash handed back. Each posts at once and reduces what is left. When nothing is left the advance is *Cleared*.
6. **Write off.** *Write off what is left*, with the expense account and a reason, for an advance that will not be recovered. It closes the advance.
7. **Cancel.** A draft, a waiting or an approved advance can be cancelled with a reason; one on a live payment voucher cannot until that voucher is cancelled. A paid advance is cleared or written off, not cancelled.
8. **Reverse the payment.** Reversing the payment voucher puts the advance back to approved, as long as nothing has been recovered from it yet.

## 7. Conditions, business rules and edge cases

- Four eyes at every step: the writer cannot approve; the payment voucher keeps its own rules, including three people above the company's limit, a supporting document above its limit, the look-alike check and one use of a payment reference.
- A second voucher cannot be written for an advance already on one; asking to pay again opens the first.
- The payee, the amount and the state are read again by the server when the voucher is approved and when it is paid.
- Cash is taken back only in the company's own currency.
- A supplier advance is changed by cancelling it and writing another; it is approved, paid and applied through the supplier modules as before, and appears in the register with how much has been used.
- Staff advances do not go through approval workflows yet: the two-person rule applies. A supplier advance still can.
- Receipts are recorded with their number; photos of receipts are not attached to the advance yet.
- Waiting for approval and sent back are not emailed to staff yet. No email is sent by this module.

## 8. Implementor checklist and go-live verification

- [ ] The staff advance account exists, is open for direct posting, and is chosen under Advance rules.
- [ ] Both limits and the days to account are set to the company's policy.
- [ ] Roles have the advance permissions they should; approvers are not the writers.
- [ ] A payment method for paying staff exists and its bank account is open.
- [ ] Test: write, approve, pay and clear an expense advance with a receipt and a cash return; the Staff advances account ends at nil, and the expense account holds the receipt.
- [ ] Test: write off what is left of a second one; the register shows *Written off* and the books show the expense.
- [ ] Test: a salary advance taken back in two instalments.
- [ ] Test: the register's downloads match what is on screen.
- [ ] Common pitfall: an old advance on an order shows its order number in the register where the number is blank. It was written before advances were numbered.

**Who may approve an advance.** Under Settings and Configuration > Finance > Advance Payment, the box *The person who wrote an advance may also approve it* is off by default. A business run by one person turns it on. An approval workflow, where one is set up, decides first, and its step can allow self-approval too.
