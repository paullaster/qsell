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
4. **Withholding tax codes** (Vendor Management > Withholding tax codes): the rate and what it is taken on; a vendor is given a code on its card. **Payment accounts** (Settings and Configuration > Vendors > Payment accounts): the accounts vendor payments are booked to and the largest leftover closed as tolerance. **Payment rules** (Settings and Configuration > Finance > Payment Voucher): who approves and pays.
5. **Ordering rules** (Vendor Management > Ordering rules, under Payments to vendors): the value from which a payment needs three people, the value from which it needs a supporting document, and how many days count for a repeated payment.
6. For a **supplier**: a bank account or M-Pesa destination that has passed its approval and waiting period.

## 3. Module architecture

- **Finance > Payment Vouchers** (a hub): *Vouchers* and *Payment runs*. The payment rules are under Settings and Configuration > Finance > Payment Voucher.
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

**Who may approve a payment voucher.** Under Settings and Configuration > Finance > Payment Voucher, the box *The person who prepared a payment voucher may also approve it* is off by default, so another person approves every voucher. A business run by one person turns it on. Where an approval workflow covers payment vouchers, the workflow decides, and its step can allow self-approval too (*Let people approve their own requests*). Only people whose role may approve payments can approve either way.

**Who pays a large payment.** Under Settings and Configuration > Finance > Payment Voucher the company enters the value from which a payment needs a third person to pay it. There is no built-in figure: 0, the starting point, means no payment needs a third person. A second box, *The person who prepared or approved a voucher may also pay it*, switches the rule off whatever the value. Where the company wants the release decided by named people, it adds an approval workflow for *Approved payment ready to be paid*: the approved voucher is then held until that workflow releases it, it appears in the Approvals inbox, and a refusal stops the payment (cancel the voucher or ask the approvers to reopen). Where no such workflow exists, the third person pays it, as the rule says.

**Who may do both steps of other documents.** Every rule that says "someone else must do this step" can be relaxed by the company, for a business with only a few people. Each switch is on the settings page of its own concern and is recorded with who changed it and when (permission: change who may do both steps):
- *Settings > Purchases > Approval*: change to an order, vendor contract, purchase requisition, return of goods to a vendor, stock return, landed cost charge, refund from a vendor, vendor application, vendor credit memo, supplier invoice, vendor bank change.
- *Settings > Finance > Payment Voucher*: the payment run's confirmation, plus who prepares, approves and pays a voucher.
- *Settings > Finance > Petty Cash*: petty cash voucher and float top-up.
- *Settings > Finance > Refunds and credits*: customer refund approval, payment file and confirmation, credit adjustment.
- *Settings > Inventory > Stock approvals*: stock count approval, first and second count of a line, stock transfer.
Each of these steps is also a trigger in the approval module (Approval workflows, *New workflow*, then choose the situation): *Change to a sent purchase order*, *Vendor contract approved*, *Purchase requisition approved*, *Goods sent back to a vendor, posted*, *Stock returned to a vendor, posted*, *Freight, duty or other charge posted*, *Refund from a vendor booked*, *Vendor qualification decided*, *Vendor credit memo approved*, *Change of a vendor's bank account approved*, *Payment run confirmed as paid*, *Refund put in a payment file by the person who approved it*, *Refund payment file confirmed as paid*, *Stock count approved* and *Stock transfer approved*. Where a workflow covers a step, nobody carries it out on their own authority: the first attempt sends it to the approvers and says so, the request appears in the Approvals inbox, and once the approvers agree the step is carried out again, by whoever asks, and the approval is used once. A refusal sends nothing on; asking again starts a new request and keeps the refused one as history. Where no workflow covers a step, the switch on its settings page applies. The conditions a workflow can use are the amount (where the document has one), the branch and who asked. The petty cash voucher, supplier invoice, customer credit adjustment and refund payout were already workflow triggers, and a petty cash top-up is approved with its payment voucher. A second person counting a line again is a way of counting, not an approval, and stays a switch.


## Who may take the next step on what they prepared

For every document one person prepares and another takes on (a contract, a requisition, a return, a landed cost charge, a vendor refund, a prequalification decision, a credit memo, a bank change, a supplier invoice, a payment run, a refund payment file, a customer refund payout, a credit adjustment, a stock transfer, a stock count, a petty cash voucher), the screen shows one of four things, always the same answer the server will give:

- **The button**, when the person did not prepare it, or the company has allowed the person who prepared it to take the step too (Settings, under the area the document belongs to), or an approval workflow covers the step (the first attempt asks the approvers and, once they agree, the step goes ahead).
- **A note in place of the button**: "You wrote this contract, so another person approves it. To approve it yourself, turn that on under *Settings, Purchases, Approval*, or set up who approves it under *Approval workflows*." It names what the person did (and, for a supplier invoice, which of linking, checking and recording it applies). Both places are links.
- **"Sent to the approvers"**, while the approvers decide in the Approvals inbox.
- **"An approval workflow covers this, so it is decided in the Approvals inbox"**, for documents the workflow holds itself (a purchase order, a petty cash voucher, a supplier invoice, a payment voucher).

A supplier invoice that was sent for approval before the workflow for supplier invoices existed is held by nothing: the screen offers **Send to the approvers**, which puts it in the approvers' inbox where a workflow applies to it, and says so where none does.

Only staff accounts can be chosen as approvers, group members, someone's approver or their cover; a vendor's portal login or any account without a staff role is neither offered nor accepted.
