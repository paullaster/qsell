# Guide 19: Payment Vouchers and Petty Cash

## 1. Executive overview and commercial value

**What it is.** A payment voucher is the document that authorises one payment going out of the business and keeps the evidence behind it. It belongs to Finance. A supplier invoice, a reimbursement to an employee, a payment to a tax authority, a petty cash top-up and an advance to a supplier are all paid the same way: one person writes the voucher, another approves it, and the money goes out only after that. Petty cash is a module of its own, for small cash payments; topping up a float is paid through a payment voucher.

**Problems it solves.**
- Payments made on one person's word, with no second pair of eyes.
- The same supplier paid twice for the same invoice because nobody noticed.
- Payments with nothing to show an auditor: no invoice copy, no receipt, no bank slip.
- A reference typed twice, so one transfer is claimed against two payments.
- Petty cash that cannot be tied to receipts and floats that quietly drift from the books.

**Who buys it.** Distributors, retailers, contractors and any business that pays suppliers by bank or M-Pesa and wants an audit-ready trail without an accountant checking every payment by hand.

**Talk track for the demo.** Write a payment, show that its writer cannot approve it, approve it as a colleague, pay it, then print the signed voucher and show the remittance advice the supplier receives. Then write the same payment again and show the system refusing it as a look-alike.

**Measurable gains.** Every payment has two named people and a time for each step. Payments above the company's own limit cannot go out without a document. A reference is used once.

## 2. Prerequisites and set-up sequence

1. **Chart of accounts and posting groups** in Finance (the accounts payments are charged to, and each supplier's group).
2. **Payment methods** for paying out (a bank transfer, a cheque or cash), each tied to a bank account (Finance > Bank & Cash).
3. **Permissions** (Users & Access): *Payment vouchers: read, create, approve, release, reverse, on account, apply advance, manage terms, override duplicate*; for petty cash: *Petty cash: read, manage, create, approve, pay, reverse*.
4. **Payment rules** (Finance > Payment Vouchers > Payment rules): withholding tax codes, accounts, tolerance.
5. **Ordering rules** (Vendor Management > Ordering rules, under Payments to vendors): the value from which a payment needs three people, the value from which it needs a supporting document, and how many days count for a repeated payment.
6. For a **supplier**: a bank account or M-Pesa destination that has passed its approval and waiting period.

## 3. Module architecture

- **Finance > Payment Vouchers** (a hub): *Vouchers*, *Payment runs*, *Payment rules*.
- **Petty Cash** (a hub in the main menu): *Floats* and *Cash-outs*.
- A voucher pays one of: supplier invoices; an advance; a payment on account (a supplier); or lines charged to accounts (an employee, an authority, someone else); or a petty cash top-up (a float's custodian).
- Upstream: supplier invoices and advances from Vendor Management, top-ups from Petty Cash. Downstream: the general ledger, the bank ledger (so bank statements can be matched), the supplier's account and statement, withholding certificates, the supplier's remittance email.

## 4. Interface-by-interface walkthrough

**Vouchers (the list).** Newest first. Views with a count each: *To approve*, *To pay*, *Paid*, *All*. A search for voucher number or payee. *More filters*: *For* (invoices, advance, on account, other) and *Written from / up to*. Figures for everything the list matches: how many vouchers, the amount and the cash out in each currency. Downloads: CSV, Excel and PDF of exactly what is on screen (shown to people who may export; a list over 20,000 vouchers must be narrowed first). Buttons: *What we owe*, *Payment runs*, *New payment*.

**New payment.** First choose *Who is paid*: **Supplier**, **Employee**, **Tax or other authority**, **Someone else**.
- *Supplier*: the vendor, how it is paid, then the invoices to pay (an amount for each, with the option to close a small leftover as tolerance), or an approved advance, or a payment on account.
- *Anyone else*: *Paid to* (a name), *How it will be paid*, *Paid into* (optional, what the approver can check), *Note*, then lines: *what it is for*, *Charged to* (an account chosen from the company's chart; accounts that only the system posts to are not offered) and *Amount*. *Add a line* and the remove button; at least one line stays. *Total to pay* is shown with a warning when a third person will be needed. Buttons: *Send for approval*, *Save as a draft*.

**The voucher page.** A header with the amount, who is paid, the status, the kind, and three steps (*Prepared*, *Approved*, *Paid*) with who and when. A panel with the one next step for the person looking. Sections: *What is paid*, *Settlement* (amount, early-payment discount, tax withheld, leftover closed, cash out), *Payment* (how, where it goes, cheque number, reference, date, who prepared, approved and paid), *Supporting documents*, and *History* (newest first, with a button to read it oldest first). Header buttons: *Print voucher*, *Remittance advice* (once paid), *All payments*.

**Printouts.** The **voucher** (A4): the company's heading, who is paid, the lines, how the cash is worked out, and a signature line for each step plus *Received by payee*. The **remittance advice**: what was paid to the supplier and how, with no internal steps. A detail that was never written is left out.

**Petty Cash > Floats.** The register of floats, newest first, with figures over everything the list matches: how many floats, the cash held in each currency, how many are below their minimum and how many are waiting for a top-up (the last two open that view when pressed). One-tap views are *All*, *In use*, *Below the minimum*, *Waiting for a top-up*, *Looked after by me* and *Switched off*. The search finds a float by its name, its code or who looks after it; the choices beside it are State, Looked after by and Sort, and *More filters* adds Currency and the least and most cash held. The heads Float and Cash in the float sort the list, ticked floats can be switched on or off together (each is done on its own, so one that still has vouchers in progress is named and the rest go through), and the list is downloaded as CSV, Excel or PDF of exactly what is on screen. **New float** is a page of its own at its own address and opens as a window over the list when reached from it; the person who saves it lands on the float's page. A float's page lists its cash-outs and its top-ups. **Cash-outs.** The register of every petty cash voucher, newest first and without a cap: figures over everything the list matches (how many, what was paid out in each currency, how many wait for approval and how many for the cash, the last two opening that view when pressed), views *All*, *To approve*, *To pay*, *Paid* and *Written by me*, a search over the voucher number, who was paid, what it was for, the receipt number and the float, and the choices Status, Float and Sort, with Kind, the days written between and the least and most paid under *More filters*. Ticked cash-outs waiting for approval can be approved together by someone with the right to approve; each is checked on its own, so a voucher the person wrote themselves is named and refused while the rest go through. The list is downloaded as CSV, Excel or PDF of exactly what is on screen. **New cash-out** opens the voucher form; when it is reached without a float, the page first asks which float the cash comes out of and then carries on.

## 5. Field-by-field reference (payee payments)

| Field | Rule |
|---|---|
| Paid to | Text, 2 to 120 characters. Required. |
| How it will be paid | A payment method set up for paying out. Not an M-Pesa method for these payees. Required. |
| Paid into | Text up to 300 characters. Optional. A claim the approver reads; it is not verified by the system. |
| Note | Up to 500 characters. Optional. |
| Line: what it is for | At least 3 characters. Required. |
| Line: charged to | An open posting account the company allows direct posting to. Required. |
| Line: amount | Above zero, at most two decimals. Required. |
| Supporting document | A photo or scan (JPEG, PNG or WebP). Optional unless the company's limit applies. A PDF cannot be kept yet. |
| Payment reference | Up to 120 characters. Required when recording a payment. Used once per way of paying. |
| Date paid | A day not in the future. Required when recording a payment. |

## 6. Step-by-step user actions

1. **Write.** *New payment*, choose who is paid, fill the form, *Save as a draft* or *Send for approval*.
2. **Add documents.** On the voucher page, *Supporting documents*: choose a photo or scan, say what it is, *Add document*. The person who added a document can take it off until the voucher is approved.
3. **Send.** *Send for approval*. If the company's limit needs a document, it is refused until one is kept. If the payment looks like one already made, the earlier voucher is named; a person with *Override duplicate* may *Send it anyway* by giving a reason, which is kept in the history.
4. **Approve.** Another person opens it and chooses *Approve*, or *Send back* with a reason. The writer can never approve their own.
5. **Pay.** A person allowed to release the payment pays the money by the chosen way, then records it: *Payment reference* and *Date paid*, *Record the payment*. For an M-Pesa supplier, *Pay through M-Pesa* sends it from the screen. Above the three-people value, the person who pays is neither the writer nor the approver.
6. **After paying.** *Print voucher* for the file; *Remittance advice* for the supplier (it is also attached to the email the supplier gets, which is an editable template, *Payment made*, under Settings and Configuration > Email > Templates).
7. **Reverse.** A paid voucher can be reversed by someone with *Reverse*, giving a reason. The books are reversed, the invoices reopen and a petty cash top-up goes back to waiting.
8. **Cancel.** Before payment, *Cancel this voucher* with a reason.

## 7. Conditions, business rules and edge cases

- **Two people, or three.** The writer never approves. From the company's *three-people value*, the person who pays is a third person.
- **A document before sending.** From the company's *supporting document value*, a voucher cannot be sent or approved without at least one document.
- **A look-alike is refused.** Same payee, same amount and currency, written within the company's window and not cancelled or reversed. Only *Override duplicate* may send it, with a reason.
- **A reference stands for one payment.** If another paid voucher of the same way of paying already has it, the payment is refused.
- **Lines are checked again** when the voucher is sent, approved and paid, against what the source really holds.
- **A paid voucher cannot be changed.** Its lines, payee and amounts are locked by the system; only a reversal can change its state.
- **Payments to a supplier** use the supplier's approved bank account or M-Pesa destination, fixed at approval; a destination that changed since is refused.
- **Petty cash top-ups.** A top-up is for exactly the amount asked, belongs to one float and is on one voucher. Cancelling the voucher cancels the top-up. Top-ups that were waiting before this change were closed with a note and must be asked for again.
- **Permissions seen on the screen.** A person sees a row and a page but only the buttons they may use.

## 8. Implementor checklist and go-live verification

1. Set the three limits in the Ordering rules and write them down for the client.
2. Pay a test invoice end to end with three different test users; print the voucher and the advice.
3. Try to approve your own voucher; confirm it is refused.
4. Write the same payment twice; confirm the second is refused and that a user without *Override duplicate* has no way past it.
5. Above the evidence value, try to send without a document; add one; confirm it goes.
6. Pay an employee reimbursement charged to an expense account; check the ledger entry and the bank statement match.
7. Ask for a petty cash top-up; confirm its payment voucher appears; approve and pay it; confirm the float's cash is full. Reverse it and confirm the top-up waits again.
8. Common mistakes: a payment method with no bank account; a supplier with no posting group; a bank account still inside its waiting period; users given *Approve* but not *Release*.
