# Guide 10: Finance, General Ledger & Accounts Receivable (`/admin/finance`)

The **Core Finance & Accounts Receivable** module provides a complete, double-entry financial accounting system with the discipline of Microsoft Dynamics 365 Business Central. It encompasses the Chart of Accounts, General Journals, immutable G/L Entries and Registers, Real-Time Trial Balances, Fiscal Periods, the Posting Setup Matrix, Customer Receipts Allocation, Customer Wallets (Store Credit), Safeguarded Refunds, Foreign Exchange Revaluation, and Debtor Ageing.

---

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved

- **The Month-End "Disappearing Debtors" Hunt**: In traditional systems, sales invoices, cashier receipts, and warehouse dispatches are recorded in separate tables that frequently disagree with the general ledger. Accountants spend weeks chasing discrepancies between the Accounts Receivable sub-ledger and the G/L balance. QSell guarantees **Sub-Ledger and G/L Invariant Harmony**: every invoice, receipt, return, and wallet credit is posted together with its balancing G/L double entries in the exact same atomic transaction.
- **Accidental Back-Dated Posting Chaos**: A rogue or untrained user edits an invoice from three months ago, throwing off previously certified and tax-audited financial statements. In QSell, **Posted Means Immutable**. Past journal lines can never be edited or deleted. Errors must be corrected by formal reversals or credit memos with mandatory reason logging. Furthermore, closed fiscal periods are cryptographically locked.
- **Overpayment & Customer Credit Chaos**: When a customer pays KES 10,000 for an KES 8,000 order, most systems treat the extra KES 2,000 as a negative debt or loose money. QSell features a native **Customer Wallet Sub-Ledger**: unallocated overpayments or return credits are securely parked in the customer's digital store wallet as a clean liability, ready to automatically offset future purchases.
- **Refund Embezzlement & Fraud**: Internal staff frequently issue unauthorized cash refunds to personal phone numbers. QSell enforces a **Separation of Duties Refund Framework**: refunds require dual managerial approval, mandatory upload of supporting evidence, phone-number velocity limits, and daily payout caps.

### Target Client Profiles

- **Corporate CFOs, Financial Controllers & Chief Accountants**: Demanding IFRS-compliant double-entry accounting, audit-ready journal registers, and instant drill-down from financial statements to source transactions.
- **High-Volume Retail & Wholesale Distributors**: Managing thousands of customer invoices, partial payments, credit notes, and multi-currency transactions.
- **B2B Trade Merchants**: Managing credit customers with strict 30/60/90-day payment terms and debt collection schedules.

### Commercial Sales Pitch & Talk Track

> _"With QSell, you get the financial rigor and posting discipline of tier-one enterprise ERPs like Microsoft Dynamics Business Central, built specifically for modern African businesses. There are no batch delays and no month-end reconciliation surprises. The second a cashier rings up a sale or an M-Pesa payment confirms, your General Ledger, Accounts Receivable sub-ledger, and Trial Balance update simultaneously. Your books are permanently audit-ready, your customer store wallets are automated, and your refund payouts are locked with anti-fraud limits."_

### Measurable ROI & Safeguards

- **Zero Reconciliation Hunting**: General Ledger control accounts and Accounts Receivable balances match at all times.
- **100% Audit Integrity**: Append-only ledger registers record _Who, What, When, Why, and From Where_ for every shilling.
- **Guaranteed Fraud Protection**: Segregation of duties prevents the person creating a credit memo or refund from approving or disbursing the payout.

---

## 2. Prerequisites & Configuration Sequence

```mermaid
graph TD
    COA[1. Chart of Accounts Defined] --> POST[2. General Posting Setup Matrix Configured]
    POST --> PER[3. Fiscal Calendar Periods Opened]
    PER --> WAL[4. Customer Credit & Wallet Policy Set]
    WAL --> LIMIT[5. Refund Anti-Fraud Limits Assigned]
    LIMIT --> TRANS[6. Financial Invoicing & Postings Active]
```

1. **Chart of Accounts and the company's currency**: set up once, on the first finance screen ("Set up your books"). You choose the starting chart and, from the standard list of currencies, **the company's currency**. Nothing in the system assumes one: a company in Rwanda chooses the Rwandan franc, one in Kenya the Kenyan shilling. It is set once and is not changed afterwards. The chart is then edited under `/admin/finance/accounts` (Assets, Liabilities, Equity, Revenue, COGS, Expenses).
2. **Posting Setup Matrix**: Configured under `/admin/finance/posting-setup` (Mapping which G/L accounts receive sales revenue, inventory, tax, and receivables postings).
3. **Fiscal Calendar**: Periods opened under `/admin/finance/periods` (At least one active open accounting period).
4. **Customer Credit & Wallet Policy**: Defined under `/admin/finance/receivables/wallet-policy`.
5. **Refund Limits**: Defined under `/admin/finance/refunds/limits`.
6. **Required Permissions**: `gl_accounts:read`, `journals:read/post`, `ledger_registers:read`, `trial_balance:read`, `receipts:read/create`, `refunds:read/act`.

---

## 3. Module & Sub-Module Architecture

The Finance architecture coordinates the General Ledger and Accounts Receivable sub-ledgers:

```mermaid
graph TD
    subgraph OperationalSources["Operational Triggers"]
        SALE[Sales Invoices & POS]
        PMT[Customer Payments & M-Pesa]
        RET[Goods Returns & Credit Notes]
        STK[Warehouse Cost Issues]
    end

    subgraph PostingEngine["Core Financial Engine (src/server/domains/finance)"]
        MATRIX[Posting Setup Matrix]
        VAL[Fiscal Period & Balance Validation]
        POST[Atomic Multi-Ledger Commit]
    end

    subgraph PermanentBooks["Immutable Financial Ledgers"]
        GL[General Ledger Entries: gl_entries]
        REG[Posting Registers: ledger_registers]
        AR[Customer Sub-Ledger: customer_detailed_entries]
        WAL[Customer Wallet Liability: wallet_entries]
        TB[Real-Time Trial Balance]
    end

    OperationalSources --> PostingEngine
    PostingEngine --> MATRIX
    MATRIX --> VAL
    VAL --> POST
    POST --> GL
    POST --> REG
    POST --> AR
    POST --> WAL
    GL --> TB
```

---

## 4. Interface-by-Interface Walkthrough

### Part A: General Ledger (`/admin/finance`)

#### 1. Chart of Accounts (`/admin/finance/accounts`)

- Master list of accounts organized by category: _1000 Assets_, _2000 Liabilities_, _3000 Equity_, _4000 Revenue_, _5000 Cost of Goods Sold_, _6000 Operating Expenses_.
- **New account** opens its own screen (`/admin/finance/accounts/new`): a wide dialog over the list, or a full page when the address is opened directly. Changing an account stays in the list.
- Account configuration: Account Code, Account Name, Account Type (`Posting`, `Heading`, `Total`), Direct Posting Toggle, Blocked Status, and Balance Sheet / Income Statement mapping.

#### 2. General Journals (`/admin/finance/journals`)

- Manual journal preparation workspace:
  - Create balanced debit and credit entries with Document Number, Posting Date, G/L Account, Description, Amount, and Dimension Sets (Branch, Department).
  - **Posting Preview**: Runs the complete posting simulation in memory and renders every entry that would be created before writing to the database.

#### 3. G/L Entries (`/admin/finance/entries`)

- The immutable general ledger: Search and filter millions of ledger lines by Account, Date, Document No, or Register ID. Shows Debit, Credit, and Source Document link.

#### 4. Postings / Registers (`/admin/finance/registers`)

- The master audit log: Each row represents one atomic posting event, recording Register No, Starting/Ending Entry ID, Posting Date, User ID, Source Document, and Reason Code.
- **Reverse Transaction Action**: Reverses an entire register with an equal-and-opposite posting in one click with mandatory reason capture.

#### 5. Trial Balance (`/admin/reports/trial-balance`)

- Real-time trial balance report: Filter by Date Range, Dimension (Branch/Cost Center), or Account Group. Shows Opening Balance, Period Net Movement (Debits/Credits), and Closing Balance. Total Debits strictly equal Total Credits.

#### 6. Fiscal Periods (`/admin/finance/periods`)

- Fiscal calendar management: Configure 12 monthly periods per fiscal year. Set period status (`Open`, `Soft-Closed`, `Closed`, `Locked`). Prevents back-dated postings into audited periods.

#### 7. Posting Setup (`/admin/finance/posting-setup`)

- The business-to-accounting translation matrix: Maps product business classifications, customer groups, and payment methods to specific G/L accounts (e.g. _Retail Hardware Sales $\rightarrow$ Account 4100; Wholesale Cement Sales $\rightarrow$ Account 4200_).
- **Item posting groups.** Each row of the matrix is a business group (domestic, export) against a *product posting group*. An item belongs to the company's default product group unless it is given another on its item card (Posting group box, [Guide 05](05-products-catalog-and-inventory-control.md)). The item's group decides the accounts of:
  - its **sales** on cash sales and credit invoices: when an order holds items of several groups, the income is shared between the groups' sales accounts by what each group's lines earned without tax (worked out from each item's own tax rate), to the cent (tax and shipping are not part of the share);
  - its **returns** on credit notes: the returns account of the group of each item credited, shared by the value of the credit note's own lines (returning one item debits only that item's group);
  - its **stock**, **cost of sales**, **stock adjustments** and **stock received, not invoiced**: every change in stock posts to the item's group, and a vendor invoice or credit memo clears stock group by group, because each group's receipts went in against its own clearing account;
  - the **opening stock** when stock is switched on: one line for each group the stock is in, against one offset.
  A company that gives no item a group posts exactly as before. A group that an item uses must have an account for every one of these purposes: the item card refuses a group with accounts missing, and the readiness checks of sales and stock name the group and the account that is missing. The stock reconciliation adds up the stock accounts of the default group and of every group in use.

---

### Part B: Accounts Receivable (`/admin/finance/receipts`, `/admin/finance/receivables`)

#### 8. Receipts (`/admin/finance/receipts`, `/new`)

- Customer payment recording:
  - Select Customer, Payment Method (Cash, Bank Transfer, Cheque, M-Pesa), Amount Paid, and Payment Reference.
  - **Invoice Allocation Grid**: Displays customer's open unpaid invoices. Allows auto-allocating payment to oldest invoices first, or manually selecting specific invoices to settle.

#### 9. Customer Wallets (`/admin/finance/receivables/wallets`)

- Customer store credit liability sub-ledger:
  - Displays customer wallet balances.
  - History of wallet funding (overpayments, returned goods, cash advances) and redemptions against orders.

#### 10. Credit Adjustments (`/admin/finance/receivables/credit-adjustments`)

- Manual adjustments to customer balances (bad debt write-offs, courtesy credits):
  - Requires mandatory 2nd-person managerial approval before affecting the general ledger.

#### 11. Customer Refunds & Limits (`/admin/finance/refunds`, `/limits`)

- Payout governance:
  - Multi-tier refund request workflow (Request $\rightarrow$ Verification & Evidence $\rightarrow$ Approval $\rightarrow$ Disbursement).
  - Anti-Fraud Limits: Sets maximum daily refund amount per customer phone number, per cashier, and per branch.

#### 12. Receivables Ageing (`/admin/reports/receivables-ageing`)

- Debtor analysis dashboard: Buckets outstanding customer debt into _Current_, _1-30 Days_, _31-60 Days_, _61-90 Days_, and _90+ Days_. Drill down to individual overdue invoices to trigger dunning notices or pause credit accounts.

#### 13. Customer Statement (`/admin/customers/{id}` and `/admin/finance/receivables/customer/{id}`)

- The statement is a dated, running-balance account view for one customer: the **Statement of Account** shows **Balance brought forward**, **Invoices and other debits**, **Payments and credits** and **Closing balance** above the transaction list, with the customer's open invoices in an **Aged analysis** (Current, then 1–30, 31–60, 61–90 and over 90 days past due). The same words are used on the screen, the PDF and the CSV.
- The customer centre's **Balance** card is the net position: open invoices less credits that have not yet been used. A customer with KES 400 in unapplied credit who is invoiced KES 4,000 has a Balance of KES 3,600. A credit balance is shown in brackets. The statement keeps its own opening, period and closing balances and does not repeat the current Balance. **Approved credit limit** always shows the limit on the account; **Available credit** is the limit less the Balance and appears only when the company chose the running display. The static display hides the available figure but never changes the credit checks.
- Entries are shown oldest first. Sales invoices are debits (money the customer owes); receipts, credit notes and refunds are credits (money received or given back). The **Balance** column starts at the opening balance and carries forward through every transaction, including payments applied to more than one invoice.
- The **Period from** and **Period to** inputs hold what the person chose; both empty means every transaction. They do not change as the list scrolls. Pressing **Apply period** recalculates the opening and closing figures and the transaction list together. The list is a continuous screen: the first 100 transactions load with the page and the rest load automatically as the person scrolls to the end (a loading line shows at the foot, and a **Try loading more transactions again** button appears if a load fails). The running balance continues unbroken across the loads.
- Every **Debit** and **Credit** amount is a link to a guarded transaction view showing the document, original amount, outstanding amount, ageing date, invoice lines where relevant, the documents a payment was applied to, and the full posting/application history with reasons and the person who made each change.
- The detail dialog carries clearly labelled **Download receipt / Print receipt** or **Download invoice / Print invoice** actions, shown only with the matching receipt or order read permission. The statement and drilldown require **View a customer ledger and statement**; company scoping is enforced on the server for every row and action.

- **The PDF is a formal statement of account** a customer can give to a bank or lender. It carries: the issuing company's legal name, address, KRA PIN, VAT and registration numbers; the **account holder** (name, account number, KRA PIN and address from the customer card); the **statement details** (statement date, period, currency, payment terms and approved credit limit); an **account summary** that reads *Balance brought forward + invoices and other debits − payments and credits = Closing balance due*; the **aged analysis** as at the statement date; every transaction with its running balance, starting at *Balance brought forward* and ending at *Closing balance due* with the period totals; the company's bank details and the customer number as the payment reference; and notes explaining debits, credits, credit balances and ageing. Dates are written as 02 Sep 2026. The statement is refused, with a message to refresh, if the opening balance plus debits less credits does not equal the closing balance. **Download PDF** and **Download CSV** always contain every transaction in the applied period, however many the screen has loaded so far; the server reads the whole period itself. A period of more than 5,000 transactions is refused with a request to choose a shorter one, so a statement is never cut short. Press **Apply period** first if you have typed new dates: the file follows the period shown, not dates typed but not applied.
- To make the PDF fully useful to a lender, complete the **company profile** (legal name, KRA PIN, address, bank details) and the **customer card** (KRA PIN, address, credit terms).

#### 14. Foreign Exchange & Revaluation (`/admin/finance/exchange-rates`)

- Multi-currency rate table and month-end FX revaluation wizard: Automatically calculates and posts unrealized foreign exchange gains or losses on foreign currency receivables (USD, EUR, GBP) to the G/L.

---

## 5. Granular Field-by-Field Reference

### Chart of Accounts Fields (`/admin/finance/accounts/new`)

| Field Label        | Purpose                                     | Type & Format               | Required?    | Validation Rules & Hints                                                       |
| ------------------ | ------------------------------------------- | --------------------------- | ------------ | ------------------------------------------------------------------------------ |
| **Account Code**   | Unique accounting number.                   | Text (Alphanumeric, Max 20) | **Required** | Must be unique (e.g. `1100`, `4100`).                                          |
| **Account Name**   | Description of the account.                 | Text (Max 120 chars)        | **Required** | e.g. _"Accounts Receivable - Trade"_.                                          |
| **Account Type**   | Role in the financial chart.                | Dropdown                    | **Required** | `Posting` (holds entries), `Heading`, `Total` (summary).                       |
| **Category**       | Primary financial statement classification. | Dropdown                    | **Required** | `Asset`, `Liability`, `Equity`, `Revenue`, `COGS`, `Expense`.                  |
| **Currency**       | Limits the account to one currency.         | Choice from the company's enabled currencies | Optional | Left empty, the account takes any currency. Fixed once the account has postings. |
| **Direct Posting** | Allows manual journal entries.              | Toggle (On/Off)             | **Required** | Set to `Off` for control accounts (AR, AP, Stock) to prevent manual tampering. |
| **Blocked Status** | Prevents future postings.                   | Toggle (On/Off)             | **Required** | Blocked accounts reject all new journal postings.                              |

### Customer Receipt Fields (`/admin/finance/receipts/new`)

| Field Label              | Purpose                          | Type & Format       | Required?    | Validation Rules & Hints                                   |
| ------------------------ | -------------------------------- | ------------------- | ------------ | ---------------------------------------------------------- |
| **Customer**             | Account making the payment.      | Lookup Autocomplete | **Required** | Loads customer's open invoices and current wallet balance. |
| **Receipt Date**         | Date funds cleared.              | Date (YYYY-MM-DD)   | **Required** | Must fall within an open fiscal period.                    |
| **Payment Method**       | Ingress payment channel.         | Dropdown            | **Required** | e.g. _M-Pesa Paybill_, _KCB Bank Transfer_, _Cash Till_.   |
| **Amount Received**      | Monetary sum paid.               | Currency (the receipt's own) | **Required** | Must be $> 0$. Format: 2 decimal places.                   |
| **Reference / Trx ID**   | Bank or M-Pesa transaction code. | Text (Max 60 chars) | **Required** | e.g. `QA812739182` or Cheque number.                       |
| **Overpayment Handling** | What to do with excess cash.     | Dropdown            | **Required** | `Credit to Customer Wallet`, `Leave as Unapplied Receipt`. |

---

## 6. Step-by-Step User Actions (Down to the Last Click)

### Action 1: Recording and Allocating a Customer Payment

1. Navigate to `/admin/finance/receipts` and click **New Receipt**.
2. In the **Customer** lookup, select _"Nairobi Hardware Wholesalers"_.
3. Enter **Amount Received**: `KES 150,000.00`.
4. In the **Payment Method** dropdown, select _"Bank Transfer - KCB"_.
5. In the **Reference** box, enter the bank deposit slip number: `DEP-99412`.
   - **M-Pesa is checked, not believed.** For an M-Pesa way of paying, the reference must be the ten-letter code from the customer's message. If the method goes through Safaricom, the code must be a payment Safaricom confirmed to the method's till or paybill number, for the amount entered or more, and never used before; the receipt is refused with the reason otherwise, and the payment is counted against the receipt once. A customer who paid more than the amount entered is received in full: the receipt is for what was paid, it pays the invoices oldest first, and what is beyond what is owed follows the company's overpayment policy (Finance › Wallet policy: into the customer's wallet or held unapplied on the account). Money already received is never refused for being too much. For an M-Pesa way that does not go through Safaricom, the code must be on the imported bank statement of the method's account for that amount or more, and never used before; import the statement first, or record the receipt from the statement line. A receipt made from a statement line needs no further check, because the line is the evidence.
6. The screen displays the customer's unpaid invoices:
   - Invoice #`INV-1002`: Balance KES 80,000.00.
   - Invoice #`INV-1008`: Balance KES 50,000.00.
   - Invoice #`INV-1014`: Balance KES 40,000.00.
7. Under **Where the money goes**, choose one of four ways to settle:
   - **Oldest invoices first** (the default): the receipt settles the customer's unpaid invoices in the order they fall due, then by the date they were made.
   - **I choose the invoices**: name the invoices and type the amount for each. A box, ticked by default, says *Put what is left of the receipt on the customer's other unpaid invoices, oldest first*. The invoices you did not name then show *Settled from the rest* with the amount, and the totals under the list show what you chose, what went to the oldest invoices and what stays on the account. Untick it to settle only the invoices you named and keep the rest on the account.
   - **Keep it on the account**: nothing is settled now; apply it later from the receipt.
   - **Advance deposit** (only where customer wallets are on and you may take deposits): the whole amount is kept in the customer's wallet.
   Invoices are settled when you choose **Save and post**. A draft is applied from its own page.
8. The system allocates KES 80,000 to INV-1002 (paid in full), KES 50,000 to INV-1008 (paid in full), and the remaining KES 20,000 to INV-1014 (partial payment, KES 20,000 remaining).
9. Click **Save and post**.
10. The receipt is posted. General ledger entries are generated instantly (`Dr KCB Bank / Cr Accounts Receivable`), and official payment receipts are generated. Any order whose invoice is settled in full also shows the selected payment method code and payment reference, so staff can see how the order was paid.

### Action 2: Posting a General Journal with Posting Preview

1. Navigate to `/admin/finance/journals` and open the _"General Operations"_ batch.
2. Click **Add Journal Line**:
   - Account: `6100 - Office Electricity & Water`.
   - Side: `Debit`, Amount: `KES 18,500.00`.
   - Description: _"March Power Bill - Head Office"_.
3. Click **Add Balancing Line**:
   - Account: `1120 - Petty Cash Float`.
   - Side: `Credit`, Amount: `KES 18,500.00`.
4. Click the **Posting Preview** button in the header.
5. The preview modal renders showing the exact G/L entries that will be written, proving debits equal credits.
6. Click **Confirm & Post Journal**.
7. The register number is generated (`REG-2026-0182`), entries are written to `gl_entries`, and the batch clears.

### Action 3: Reversing an Erroneous Financial Posting

1. Navigate to `/admin/finance/registers`.
2. Locate the register created in error (e.g. `REG-2026-0182`).
3. Click **View Register Details**.
4. In the top action bar, click **Reverse Register**.
5. The system displays a confirmation modal requiring a **Mandatory Reversal Reason**:
   - Type reason: _"Incorrect electricity bill amount entered; will re-enter with official KPLC receipt."_
6. Click **Confirm Reversal**.
7. The system creates a new balancing register (`REG-2026-0183`) containing exact equal-and-opposite debits and credits, permanently linking it to the original register in the audit trail.

---

## 7. Conditions, Business Rules & Edge Cases

### Action 4: Putting a customer, vendor, item or staff member in a posting group (Finance › Posting groups, `/admin/finance/posting-groups`)
A posting group decides which ledger accounts a customer, vendor, item or staff member posts to, so the general ledger sees only the control account totals while each person's balance sits in the sub-ledger. Anyone not given a group is in the kind's default group.
1. Open **Finance › Posting groups**. It has a tab for **Customers**, **Vendors**, **Items** and **Staff**. Each tab lists the kind's groups with how many were put in each by choice, then **Put a ... in a group**, then the **Changes** made and planned.
2. Choose who, choose the group (leave it empty for the default group) and the date it starts, then **Save**. The same choice is on the customer's page, the vendor's page, the item card's posting box and the user editor (for a staff member), where the field shows the group now, what is planned and a **Change** button.
3. **Dates.** A change starts today or on a later date; a date in the past is refused, because what was posted before keeps the accounts it was posted to. A change for today is carried out at once. A later one is kept and carried out on its date (the server checks every ten minutes, and again whenever a posting groups screen is opened). Two changes cannot start on the same day for the same person.
4. **Money open under the old group holds the change.** A customer or vendor with unsettled items, or a staff member who owes money, cannot be moved: the control account would no longer match what is owed. Settle first. A planned change that reaches its date while money is open waits, says so in the Changes list, and is carried out once it is settled. An item follows its own rules (the group must have all its accounts, and stock in the books holds the change) and its stock is reclassified when it moves.
5. **A vendor always has a group.** Choosing "the default group" for a vendor is refused; choose one.
6. **Staff groups.** On the Staff tab **Add a staff group** makes a group with a code, a name and, optionally, the control account its members' debts post to. The account must be closed to manual posting, so only the staff ledger can write to it; with none chosen the standard staff debtors account is used. The accounts of customer and item groups are set under Posting setup; vendor groups are set up with the vendors.
7. **Who may.** Seeing the screens needs *Posting groups: read*. Changing a group needs *Posting groups: assign*, held by no role until it is given, because it decides where money is posted. Adding a staff group needs *Staff debtors: manage*.
8. Every change is kept as it was made: it cannot be edited or removed, only a new one made.
9. **On the forms.** The same field appears on the customer page, the vendor page, the user editor (for staff) and the item card, where it replaces the item card's old posting box that changed the group at once. On the forms that make a new customer or vendor, a *posting group* choice appears for anyone who may assign groups; leaving it blank puts the new record in the default group. The group is applied from today, right after the record is saved. If it cannot be applied, the record is still saved and the message says so; set it later from the record's page. Someone with *Posting groups: read* but not *assign* sees the group on these pages and cannot change it.
10. **Bank accounts and payment methods (the Bank accounts and Payment methods tabs).** These two use *bank groups*, which name six accounts: the **cash or bank account**, the **charges account**, the **count differences account**, the **cheques in clearing account**, the **unreconciled receipts account** and the **exchange differences account**. Any of the six can be left empty, and an empty one changes nothing for the records in the group.
    - **The group wins.** The accounts in the group replace the ones on the record: a payment method's G/L account becomes the group's cash or bank account (or, for a method that pays into a clearing account, the cheques in clearing account), and a bank account's charges account becomes the group's. A cash count and a till difference at close are written to the group's differences account; the till setting is used only when the group has none. Trying to change one of these accounts by hand on the bank account or the method while its group decides it is refused, and the message names the group.
    - **Unreconciled receipts.** When a group has this account (an asset account), money received into a bank or mobile-money account in the group is booked to it, not to the cash or bank account, until the bank statement shows it. This covers customer receipts (including those made from a statement line and staff repayments) a refund received from a vendor, and sales and order payments taken into a bank or mobile-money account, in the company's own currency or in the currency the account holds. When the statement line is matched to the receipt, the amount moves from the unreconciled receipts account to the cash or bank account; if the match is undone, it moves back; matched again, it moves again. The moves are dated the day the match is made. Reversing a receipt reverses its moves with it. Cash drawers and clearing accounts have no statement, so they never hold; cash handed in at a delivery door is not held either. Money in another currency is held in that currency at the rate it came in at. Without this account in the group, nothing is held and receipts post to the cash or bank account as before. The reconciliation screen shows what is held as *Held until the statement shows it*, so the ledger and the bank book can be compared. A later change to the group does not affect money already held: it keeps the accounts it was booked to.
    - **Exchange differences.** Money held in another currency clears at the exchange rate of the day the match is made. When that rate differs from the one the money came in at, the difference is booked to the group's exchange differences account: a gain when the day's rate is higher, a loss when it is lower. Undoing the match books the same amounts back. A group without this account, or a day with no rate set under Finance, Exchange rates, clears the money at the rate it came in at and books no difference.
    - **Who is in which group.** A bank account is in a group, or in the default one. A payment method is in a group of its own, or follows the group of the bank account it pays into. Both are chosen on their own forms, in the same dated field as other records, and on the tab here.
    - **The default group.** Every company has one, made the first time it is needed, with no accounts. Nothing changes for anyone until a group is given accounts and records are put in it.
    - **Making a group, changing its accounts.** **New group** takes a code, a name and the accounts (each must be an open account that can be posted to; the cash or bank and cheques in clearing accounts must be asset accounts). **Change accounts** takes a date: today applies at once, a later date is kept and carried out on it (checked every ten minutes and whenever a posting groups screen is opened). Two changes cannot start on the same day for one group, and a date in the past is refused. A change is kept as it was made and cannot be edited or removed.
    - **What is not held back.** A bank account always has entries in it, so nothing holds a change: what was posted before keeps the account it was posted to, and cash reports include the old account. The record's own earlier account is not remembered when it leaves a group that set it.
    - **Who may.** Seeing the screens needs *Posting groups: read*. Putting a bank account or a method in a group, making a bank group and changing its accounts need *Posting groups: assign bank*, a separate permission from *assign*, held by no role until it is given, because it moves where cash, charges and cheques are booked.

### The company's currency, other currencies, and currency by country (Currencies and FX, `/admin/currencies`)

This is one rule for the whole system (project rule 29): no screen, message, email, column or setting assumes a currency. There is one source of truth and everything else follows it.

- **The company's currency** is chosen once, in the books' setup, from the standard list. Everything given no currency of its own (a new quote, a vendor with no currency, an order placed in the shop, a report, a till) uses it. The Currencies and FX screen names it at the top and says so. Until it is chosen the screen says that it has not been, with a link to the books' setup, and nothing that needs a currency is guessed.
- **It is always on the list.** The company's own currency is on the list of currencies at a rate of 1. It cannot be switched off, deleted or given another rate, and it is set once, with the books, and not changed afterwards.
- **Other currencies** are added with **Add a currency**: search the standard list by code or name, and the name, symbol and the digits after the point come with it (none for the Rwandan franc, two for the dollar, three for the Kuwaiti dinar). You then say how many units of the company's currency one of the new currency is worth, whether it is switched on, and whether the symbol goes before or after the amount. A currency that has a rate under *Finance, Exchange rates* takes that rate from Finance and shows where it comes from; one with no Finance rate is typed here, and documents in it cannot be booked until Finance has a rate.
- **Every place that asks for a currency** (vendors, purchase orders, quotations, price lists, requests for quotation, exchange rates, bank accounts, gift cards) picks from this one list of switched-on currencies. Add a currency once and it can be chosen everywhere.
- **Currency by country.** The section below the list lets the company say that everything for a country is in a currency of its own, for example Uganda in US dollars. A country that is not listed uses the company's currency. Choosing the country on a vendor then offers the currency set for it; the person can still change it. Taking a country off the list returns it to the company's currency.
- **Who may.** Adding, changing and removing currencies and setting currency by country needs *Currencies: manage*; setting the company's currency needs *Apply a chart template*.
- **Cash counting** (till shifts) no longer has a fixed list of notes and coins: the person enters each kind that the drawer holds and how many there are, in whatever the company's currency has.
- **What a provider carries is not a default.** M-Pesa (Safaricom), KCB and KRA's eTIMS each carry the Kenyan shilling by their own nature; they say so for themselves and refuse an amount in another currency. They never fill in a currency that a document does not have. A company that does not use them is not affected.

### Direct Posting Lock on Control Accounts

- Control accounts (such as _Accounts Receivable 1200_, _Accounts Payable 2100_, and _Inventory at Cost 1300_) have `direct_posting = false`.
- If a user attempts to create a manual general journal line posting directly to Account 1200, the system blocks the action with the error: _"Direct posting is disabled for Account 1200 (Accounts Receivable). Post customer transactions through customer invoices, receipts, or credit memos to preserve sub-ledger integrity."_

### Fiscal Period Locking Rules

- If an accounting period is set to `Closed` or `Locked` (e.g. December 2025):
  - Any transaction dated within that period is **strictly rejected**.
  - Transactions must have their posting date moved into the earliest open fiscal period.

### Payment Details on Settled Orders

- When a receipt makes an order fully paid, the order records the receipt's selected payment method code and payment reference.
- Part payments, wallet credits, credit notes, and orders that were already paid keep their existing payment details.
- Reversing a receipt removes the paid state; applying it again records the payment details on the order.
- The payment recheck also fills missing payment details on orders that were already marked paid before this rule applied, without changing their fulfilment state.

---

## 8. Implementor Checklist & Go-Live Verification

| Step | Verification Task                                             | Expected Result                                                             | Pass/Fail |
| ---- | ------------------------------------------------------------- | --------------------------------------------------------------------------- | --------- |
| 1    | Import or configure standard Chart of Accounts.               | Accounts appear in numerical order with categories assigned.                | [ ]       |
| 2    | Configure Posting Setup matrix for Sales, Inventory, and Tax. | Test invoice posts accurately without missing account errors.               | [ ]       |
| 3    | Execute Posting Preview on a manual General Journal.          | Preview modal displays balanced debits and credits.                         | [ ]       |
| 4    | Post a customer receipt and verify Trial Balance.             | Accounts Receivable decreases; Bank Account balance increases; TB balances. | [ ]       |
| 5    | Attempt to post a journal into a Closed Fiscal Period.        | System rejects entry with explicit period closed warning.                   | [ ]       |
