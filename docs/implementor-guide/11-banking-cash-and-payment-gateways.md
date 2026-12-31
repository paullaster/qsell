# Guide 11: Banking, Cash & Payment Gateways (`/admin/finance/bank-accounts`, `/admin/payments`, `/admin/currencies`)

The **Banking, Cash & Payment Gateways** module governs the physical and digital cash flow of the business. It encompasses commercial bank accounts, physical cashier cash drawers, Safaricom M-Pesa merchant integrations (STK Push, Paybill, Till, and Bill Manager), automated bank statement CSV reconciliations, multi-currency exchange rates, and raw integration audit logs.

---

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **The "Missing M-Pesa Payment" Nightmare**: In typical businesses, customers send money to a Paybill number, but network drops or customer typos mean the order remains "Unpaid" on the screen while funds are deducted from the customer's phone. Staff argue with customers and manually check Safaricom statement portals. QSell provides **Real-Time Payment Activity Telemetry**: every inbound webhook, STK prompt, and transaction payload is captured live. If an orphan payment arrives, the **Reconciliation Workspace** matches it to the pending order with a single click.
- **Cash Till Shortages & Till Theft**: In busy retail stores, cashiers collect physical cash notes all day. Without strict controls, till shortages are discovered days later when it is impossible to identify which cashier was responsible. QSell mandates **End-of-Day Cash Drawer Counts**: cashiers count their physical notes (KES 1,000s, 500s, 200s, 100s, 50s, coins) against the system's expected book balance, and variances are automatically flagged and posted.
- **Manual Bank Statement Reconciliation**: Financial controllers spend days each month printing bank statements and ticking off line items against customer deposits. QSell features an **Automated Bank Statement CSV Reconciler**: upload a standard bank statement, and the system automatically matches deposits to open invoices and customer ledger entries based on reference numbers, dates, and amounts.
- **Exposing API Keys in Plaintext**: Many platforms store payment provider API keys and consumer secrets in unencrypted configuration files. QSell encrypts all API credentials at rest in the database with hardware-grade cryptographic sealing; keys are never exposed on screen or printed in server logs.

### Target Client Profiles
- **High-Velocity Omnichannel Retailers**: Processing hundreds of M-Pesa and card transactions hourly across in-store POS and web shop.
- **Multi-Branch Store Networks**: Operating independent bank accounts and cash drawers per branch location.
- **Cross-Border Regional Traders**: Invoicing and collecting in multiple currencies (KES, USD, EUR, UGX, TZS) with daily exchange rate revaluations.

### Commercial Sales Pitch & Talk Track
> *"With QSell, you will never lose track of a single payment. We integrate natively with Safaricom M-Pesa (both STK Push and Bill Manager), major Kenyan banks, and card processors. When a customer pays, your books update immediately. If a network blip occurs, our payment activity dashboard shows you the raw gateway response in real time. And at the end of every day, your cashiers conduct digital till counts that verify physical cash against book sales down to the last five-shilling coin."*

### Measurable ROI & Safeguards
- **100% Payment Ingress Visibility**: Zero lost mobile-money transactions; orphan payments matched in seconds.
- **Instant Till Shortage Detection**: Physical cash variances highlighted before cashiers leave the premises.
- **Zero API Credential Exposure**: Sealed cryptographic storage ensures bank and M-Pesa secrets cannot be stolen.

---

## 2. Prerequisites & Configuration Sequence

```mermaid
graph TD
    CURR[1. Currencies Configured: KES Base, USD, EUR] --> BANK[2. Bank Accounts & Cash Drawers Created]
    BANK --> PROV[3. Payment Providers Configured: M-Pesa, Banks, Cards]
    PROV --> METH[4. Payment Methods Bound to Operating Branches]
    METH --> RECON[5. Daily Bank Statements & Till Counts Active]
```

1. **Currencies Active**: Base currency (KES) and foreign currencies established under `/admin/currencies`.
2. **Bank Accounts Created**: Defined under `/admin/finance/bank-accounts` (Commercial banks and physical tills).
3. **Payment Providers Configured**: Credentials entered under `Settings > Payments`.
4. **Public Base URL Set**: Company or branch must have a valid public HTTPS URL configured so gateway webhooks can reach the server.
5. **Staff Permissions**: `bank_accounts:read/write`, `cash_counts:read/create`, `payment_activity:read`, `transactions:reconcile`.

---

## 3. Module & Sub-Module Architecture

The Banking and Payment ecosystem is structured into three operational layers:

```mermaid
graph TD
    subgraph Ingress["1. Ingress & Settlement Channels"]
        STK["M-Pesa STK Push (Online / POS)"]
        C2B["Paybill / Till C2B Inbound"]
        BILL["M-Pesa Bill Manager (E-Invoices)"]
        CARD["Credit / Debit Cards (Pesapal)"]
        CASH["Cashier Physical Till Drawers"]
    end

    subgraph Telemetry["2. Activity & Audit Telemetry"]
        ACT["Payment Activity Webhook Stream"]
        AUDIT["Integration Audit Log (Payload Inspector)"]
        TRANS["Raw Transaction Ledger"]
    end

    subgraph Reconciliation["3. Financial Reconciliation"]
        RECON["Payment Reconciliation Matcher"]
        STMT["Bank Statement CSV Import"]
        TILL["End-of-Day Cash Till Counts"]
        GL["General Ledger Bank Posting"]
    end

    Ingress --> Telemetry
    Telemetry --> Reconciliation
    Reconciliation --> GL
```

---

## 4. Interface-by-Interface Walkthrough

### 1. Bank Accounts (`/admin/finance/bank-accounts`)
- Master directory of corporate liquid funds:
  - Commercial Bank Accounts (e.g. KCB, Equity Bank, Standard Chartered).
  - Mobile Money Settlement Accounts (Safaricom M-Pesa Paybill / Buy Goods Till).
  - Physical Cash Drawers (e.g. *Till #1 - Westlands*, *Till #2 - Mombasa*).
- Displays real-time Book Balance, Last Reconciled Date, Currency, and Status.

### 2. Bank Statements & Reconciliation (`/admin/finance/bank-statements`)
- Reconciles bank reality with general ledger books:
  - Upload official bank statement CSVs.
  - Interactive split screen: Statement Lines on the left; System Bank Ledger Entries on the right.
  - **Auto-Match Button**: Matches transactions by Reference ID, Date, and Shilling Amount.
  - Unmatched transactions can be posted directly as bank charges, interest income, or direct customer deposits.

### 3. Cash Counts (`/admin/finance/cash-counts`)
- End-of-shift retail till verification:
  - Select Branch and Cash Drawer.
  - Enter physical denomination counts (Quantity of KES 1,000, 500, 200, 100, 50, 40, 20, 10, 5, 1).
  - Displays Expected Balance vs. Counted Balance, calculating exact **Shortage or Overage**.
  - Posts variance adjustment entries with mandatory supervisor approval.

### 3a. Staff Debtors (`/admin/finance/staff-debtors`)
- **What it is for**: what staff owe the business, kept the way customers' balances are kept in Business Central. A **staff posting group** names the one **control account** that its members' debts post to; each staff member is in a group (the company's default group, *STAFF*, when none was chosen; it is made with the control account *1250 Staff debtors (control)* the first time it is needed). The general ledger sees only the control account's total; who owes what is in the staff ledger, one entry for each debt and each repayment, kept for good.
- **M-Pesa not yet verified**: every payment a cashier closed a till sale with on a code that could not be confirmed, with the code, the amount, the sale, the cashier and what it is waiting for. **Check against the statements** (needs the permission *Staff debtors: settle…*) looks at the bank statements imported so far; it also runs by itself each time a statement of the till's account is imported. A payment is **verified** when the statement has the code and the amount and the payment is then found among the till's unused payments received or confirmed by Safaricom. It is **charged to the cashier** when a statement that covers the day of the sale and the day after does not have it, or the payment cannot be found, is already used for something else or does not agree. Until a statement covers the day it only waits. If no way to ask Safaricom is set up (the API operator, or Pull Transactions), a payment found on the statement waits and says so, and is never charged for that reason.
- **What a charge does**: the till's M-Pesa account is credited and the staff control account is debited, in the same posting (and the till account's own ledger moves by the same amount), and the cashier's ledger gets the debt. Repeating the check never charges twice.
- **What staff owe**: each person with a balance, their group and the balance. **Entries** lists each debt and repayment. **Record a repayment** takes an amount (at most what is owed), the way of paying it back through and an optional reference; the money goes to that method's account and the debt falls by the same amount.
- **Staff posting groups**: the groups, and **Put in this group**, which moves a staff member to another group (or back to the default). A debt keeps the group the person was in when it was charged.
- **Permissions**: *Staff debtors: read* shows the screen; *Staff debtors: manage* settles, takes repayments and moves staff between groups. Neither is held by cashiers by default, so the person who sold cannot verify their own payment.

### 4. Currencies & FX (`/admin/currencies`)
- Multi-currency management: Base currency (KES) and foreign currencies (USD, EUR, GBP, UGX, TZS).
- Maintain daily spot exchange rates and view monthly FX revaluation logs.

### 5. Transactions Ledger (`/admin/transactions/ledger`)
- Low-level payment record: Shows every payment attempt, gateway transaction ID, channel, customer phone number, monetary value, and settlement status (`Pending`, `Paid`, `Failed`, `Reconciled`).

### 6. Payment Activity (`/admin/payments/activity`)
- Real-time developer & operations log: Displays live stream of incoming gateway webhook notifications from Safaricom Daraja, banks, and card processors.
- Essential for customer care desks investigating delayed or disputed payments.

### 6a. KCB Buni payment notifications (`Settings > Payments`, the KCB Buni provider's card)
- **What it is for**: when a customer pays into a KCB till or account, KCB sends us a signed notice. The system writes the notice down, checks the signature and records the payment once, marked **unverified**. It is counted only after it is verified (see "Verified before it is counted" below). Nobody has to key in a code.
- **KCB public key** (a credential field on the card): the key KCB gives for your organisation, pasted whole with its BEGIN and END lines. A key that cannot be read, is not RSA or is shorter than 2048 bits is refused when saved. **Until it is saved, every notice is refused** and kept in Payment Activity so nothing is silently lost.
- **Show the notification address**: shows the address to give KCB for each till or account. It contains a secret that belongs to this provider, so it is shown only to people who may edit providers, and only when asked for. The company's public address (Settings > Payments) must be set first.
- **Signature**: *RSA with SHA-256*. KCB's developer portal states that the signature is SHA256withRSA over the request body, checked with KCB's public key. *RSA with SHA-512* is there only in case KCB changes it.
- **Two kinds of notice, one address**: KCB sends a flat notice for payments into an account (it names the till number and shortcode) and a nested notice for Vooma and Lipa Na KCB tills (it names neither). Both come to the same address and both are answered the same way: KCB's own message id, a status code of "0" when received (any other value means refused) and a short message.
- **Verified before it is counted**: a signature proves KCB sent the notice. It does not prove the money reached the account, so by default no KCB notice is counted on its own. The company can change that with *When a KCB payment is counted* (next item). Every notice waits in Payment Activity under "Announced but not confirmed" as *unverified*, with the reason, until KCB's own verification or an uploaded bank statement confirms it. Until then it is not on any customer and not in the books.
- **When a KCB payment is counted** (its own small form on the card, with its own permission, *Choose how KCB payments are verified*): *Only after KCB or a bank statement confirms it* is the default, and an unconfirmed payment stays unverified and cannot be posted. *When the signature is valid and the sender is on the allowed list* counts a notice as soon as it carries KCB's valid signature and arrives from an address in *Only these addresses*. It cannot be chosen until KCB's public key is saved and at least one sender address is listed, and a notice from an unlisted address is refused. Saving the notification settings never changes this choice, and each change is recorded with who made it. A payment kept before the choice was switched on is finished when KCB announces it again.
- **Once a payment is verified**: *A person places it* (the default) leaves each verified payment in Payment Activity > Money received for someone to put on a customer. *Put it on the customer whose number was given* applies only after verification and only when the reference KCB sends is a customer number of ours.
- **Auth base URL** (its own small form on the card, above the notification settings): where KCB gives out access tokens. *Same as the API base URL* is ticked by default, and then `/oauth2/token` is added to the provider's API address. Untick it and enter an https address (for example the KCB accounts address) when the token host is different from the API host. It is used for the connection test, M-Pesa Express and the checks KCB answers. An address that is empty or not https is refused when saved. Staging and production each keep their own, because each is its own provider.
- **Only these addresses**: list of sender addresses (KCB gives them at go-live). Empty accepts any sender and the signature is still checked, but then *When a KCB payment is counted* cannot rely on the sender, so a payment stays unverified.
- **Matching a payment to a till**: the till number in the notice is matched to the *Channel number* of a payment method under this provider. A notice for a number that is not one of ours is kept and flagged, never counted.

### 7. M-Pesa Bill Manager Invoices (`/admin/payments/bills`)
- Push electronic bills directly to customer Safaricom M-Pesa apps:
  - Select customer invoice.
  - Send M-Pesa Bill Manager notification.
  - The customer receives an official Safaricom notification on their phone displaying invoice details and a single *"Pay Now"* prompt.
  - Receipting is 100% automated upon PIN entry.

### 8. Reconciliation (`/admin/reconciliation`)
- The orphan payment matching engine:
  - Lists payments received by M-Pesa or bank transfer that could not be automatically matched to an order (e.g. customer entered wrong account number).
  - Search pending customer orders and click **Manually Match & Settle** to instantly confirm the order.

### 9. Integration Audit Log (`/admin/integration-audit`)
- Deep forensic payload viewer: Inspect the complete HTTP headers, request payloads, and response bodies for every outbound API call and inbound webhook.

---

## 5. Granular Field-by-Field Reference

**Money not yet on the statement.** When a bank account's posting group has an *unreconciled receipts account*, what is received into the account waits in that account until its statement line is matched; matching moves it to the account's G/L cash or bank account and unmatching moves it back. The reconciliation screen shows the held amount. Money received in another currency waits in that currency and, when the group has an *exchange differences account*, any gain or loss between the rate it came in at and the rate of the day it is matched is booked there. See Guide 10, Action 4, point 10.

### Bank Account Master Fields (`/admin/finance/bank-accounts/new`)

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Account Code** | Internal accounting ID. | Text (Max 20 chars, uppercase) | **Required** | Unique e.g. `BANK-KCB-01`. |
| **Account Name** | Descriptive label. | Text (Max 120 chars) | **Required** | e.g. *"KCB Operating Account - Industrial Area"*. |
| **Account Type** | Nature of the account. | Dropdown | **Required** | `Commercial Bank`, `Cash Drawer (Till)`, `Mobile Money Settlement`. |
| **Bank Name** | Institution name. | Text (Max 120 chars) | Required for Bank | e.g. *"KCB Bank Kenya"*. |
| **Account Number** | Official account number. | Text (Max 40 chars) | Required for Bank | Account number at the bank. |
| **Currency** | Monetary denomination. | Dropdown | **Required** | e.g. `KES`, `USD`. Locked after transactions occur. |
| **Linked G/L Account** | General Ledger posting account. | Lookup Autocomplete | **Required** | Maps to Asset account in Chart of Accounts (e.g. `1110 Bank`). |
| **Bank posting group** | Which bank group the account is in. Its charges account replaces the one on the account, and its differences account is where a cash count or a till difference is written. | Dated field, shown to people who may assign bank groups | Optional | Empty is the default group, which has no accounts and changes nothing. A new account takes its group from today, once saved. A charges account cannot be changed by hand while the group decides it. See Guide 10, Action 4, point 10. |

### Payment Method: Bank Posting Group

On the method's form, **Bank posting group** names the group that decides the G/L account the method posts to. Empty means the method follows the group of the bank account it pays into. When the group has a cash or bank account (or, for a clearing account, a cheques in clearing account), that account replaces the method's own G/L account, and the G/L account cannot be changed by hand while the group decides it. Entries already posted keep the account they were posted to. See Guide 10, Action 4, point 10.

### Payment Method: Pay When Approved (`Settings > Payments`, a method's form, under **Paying out**)
- *Pay a vendor as soon as the payment is approved, where this method can pay by itself* is a choice for each payment method, on by default. When a vendor payment voucher (or a payment run's voucher) paid through this method is approved, and the method goes through a provider that can pay on its own (an M-Pesa connection), the payment is sent in the name of the last approver and nobody presses Pay. Turn it off for a method whose payments should always be released by a person.
- A method that cannot pay by itself (a bank transfer, cash, a cheque) needs the reference only the person who pays has, so its Pay step stays with that person whatever this choice says. A voucher the three-people rule bars the approver from releasing, or one waiting for a release workflow, also stays for the releaser.

### Payment Method: Where It Can Be Used (`Settings > Payments`, a provider's card, *Add a payment method* or *Edit*)

Each payment method is marked for the places it may be offered. The list is on the method's form under **Where it can be used**:

| Place | What it controls |
|---|---|
| Cash sales at the till | The ways of paying shown on the till's payment screen, and the methods an M-Pesa prompt can be sent for. |
| Web shop checkout | The ways of paying offered to shoppers. A method also needs its provider switched on. |
| Van sales | The ways of paying a rep sees on a van, for sales and for money collected at a visit. |
| Payment at the door on delivery | The cash method a rider's collections go into, and the M-Pesa method a door prompt is recorded against. |
| Receipts recorded by staff | The methods offered when a person records a customer receipt by hand (Finance, receipts, and turning a statement line into a receipt). |

- **Default**: a new method, and every method that existed before this setting, is marked for all five places, so nothing changes until someone narrows it.
- **At least one place** must stay ticked; the form will not save with none.
- Narrowing a method does not touch what it already paid. Receipts and sales made through it stay as they were.
- A method marked for the till still has to be switched on, be of kind cash, M-Pesa or card, pay into a cash or bank account and be usable for customer receipts, as before.
- Typical use: a paybill that only the web shop should use is marked for **Web shop checkout** alone, and a drawer's cash method for **Cash sales at the till** and **Van sales** alone.

### Cash Drawer Count Fields (`/admin/finance/cash-counts/new`)

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Cash Drawer** | Target till being audited. | Dropdown | **Required** | Select from active tills at user's branch. |
| **Count Date & Time** | Timestamp of audit. | DateTime | System | Recorded at server time of count submission. |
| **Denominations** | Physical note and coin counts. | Integer per denomination | **Required** | Enter quantity of notes: KES 1000, 500, 200, 100, 50, coins. |
| **Supervisor Witness** | Witnessing staff member. | Lookup Autocomplete | **Required** | Staff member co-signing the physical count. |
| **Variance Explanation** | Reason for cash mismatch. | Text (Max 500 chars) | Required if Variance $\ne 0$ | Explains shortage or overage before posting. |

---

## 6. Step-by-Step User Actions (Down to the Last Click)

### Action 1: Reconciling an Orphan M-Pesa Payment to an Order
1. A customer calls claiming they paid via M-Pesa Paybill, but their web order still shows *"Pending Payment"*.
2. Navigate to `/admin/reconciliation`.
3. In the **Unmatched Payments** table, search by the customer's phone number or the M-Pesa transaction code (e.g. `QA9912048X`).
4. The payment is located: *"KES 4,500.00 received at 11:42 AM from 0712345678"*.
5. In the **Candidate Orders** pane on the right, the system automatically suggests Order #`ORD-10928` based on matching phone number and shilling amount.
6. Click **Link Payment to Order**.
7. An `InlineConfirm` prompt appears: *"Match transaction QA9912048X (KES 4,500.00) to Order ORD-10928?"*
8. Click **Confirm Match**.
9. The order status updates instantly to `Paid`, stock is reserved, a confirmation SMS is sent to the customer, and the payment is marked reconciled in the transaction ledger.

### Action 2: Executing an End-of-Day Cash Till Count
1. At store closing, the cashier navigates to `/admin/finance/cash-counts` and clicks **New Cash Count**.
2. Select **Cash Drawer**: *"Till #1 - Westlands"*.
3. The system shows that the cashier's till is locked for new sales during counting.
4. Count the physical banknotes and enter the counts:
   - `KES 1,000 notes`: `45` ($= \text{KES } 45,000$)
   - `KES 500 notes`: `12` ($= \text{KES } 6,000$)
   - `KES 200 notes`: `8` ($= \text{KES } 1,600$)
   - `KES 100 notes`: `15` ($= \text{KES } 1,500$)
   - `Coins`: `KES 240.00`
5. Total Counted calculates: `KES 54,340.00`.
6. System Book Balance shows: `KES 54,350.00` (Variance: `- KES 10.00` Shortage).
7. In the explanation box, enter: *"Small coin shortage due to change deficit"*.
8. Select the **Supervisor Witness** and click **Submit & Close Till**.
9. The count is saved, the till is closed, and an adjustment journal for KES 10.00 is posted to the Cash Shortage expense account.

---

## 7. Conditions, Business Rules & Edge Cases

### Payment Provider Webhook Signature Verification
- Inbound webhooks from payment gateways (Safaricom Daraja, Pesapal) are cryptographically validated against sealed company secrets.
- Any request lacking a valid HMAC signature or originating from an unauthorized IP address is rejected immediately with HTTP 401 and logged in the **Integration Audit Log** as a security incident.

### KCB Buni Notifications: What Is Counted and What Is Refused
- A notice is **written down first**, whatever happens next: who sent it, when, what it said (phone numbers masked, the account balance dropped) and its signature. Separately, the call audit keeps the request exactly as it arrived, before anything was read from it, with the sender's address, the address called (a secret in it replaced), the sender's software and the headers (credentials replaced), and then the answer we sent back.
- It is **refused** (HTTP 401, 403 or 404, nothing counted, reason kept in Payment Activity > Callbacks received) when: the secret in the address is wrong; the connection is not https in production; the sender is outside the allowed addresses; the body is larger than the limit; the signature is missing, wrong or made by another key; or KCB's key has not been saved. The reply never says which.
- It is **recorded as unverified** when the signature is good and the notice is readable. It is answered as received so KCB stops resending, and it stays unverified until KCB's verification or a bank statement confirms it. Nothing is counted before that.
- It is **kept for a person** (answered as received so KCB stops resending) when the signature is good but the notice cannot be recorded as a payment: a till that is not ours, a currency other than KES, an amount that is zero, negative or not a plain amount, or a transaction reference that cannot be read.
- A **till notice names no till**, so it is counted against the provider's till or paybill only when the provider has exactly one enabled. With more than one, it is kept for a person (Payment Activity shows that the till could not be identified) and must be matched by hand.
- A payment is recorded **once** under KCB's transaction reference, however many times KCB resends it, even all at once. The same reference arriving with a different amount is not recorded again and is flagged.
- If our system could not write the notice down (a database problem), it answers 503 so KCB resends; the resend is recorded once.
- The signed notice proves who sent it, not that the money arrived. Verification, by KCB or by the uploaded bank statement, is what makes it a payment. Protect who may edit the provider, because the signature is only as strong as KCB's key.
- A KCB notice for money leaving the account (a supplier, tax or other debit) is not yet told apart from one for money arriving. Until KCB says how the two differ, such a notice would be recorded as an unverified payment received and must not be placed on a customer.

### The call audit: every call to and from another system
- Every call from another system is written to the integration call log as it came, before it is processed: the exact body, the headers (credentials replaced), the address called, the sender's address and software, and then the exact answer we returned with its status. This covers payment callbacks (KCB notices, M-Pesa, Pesapal, Jenga and other hooks), courier pushes and bank feeds.
- Every call we make is written with the address, the headers (credentials replaced), the exact body sent, the exact answer with its status and headers, the address the server's name resolved to, the software it said it was (its *Server* header) and how long it took. A call that got no answer is kept too. This covers payment platforms, KRA eTIMS, SMS providers (Africa's Talking, Twilio), maps (OpenStreetMap), courier systems and the time zone list.
- Email is kept as the message handed to the mail server (sender, envelope, recipients, subject, text and HTML; attachments by name, type and size only) with the server's answer or refusal. A one-time token in a link (a password reset, an invitation) is replaced.
- Credentials are never kept: authorization and any header or field called a key, token, secret or password is replaced, in requests and in answers. Phone numbers and other details are kept exactly as sent, so who may read the log matters: the listing needs a signed-in person with the audit permission.
- Nothing in these records is changed or deleted before its retention date (about 13 months); the database refuses it.
- The address our own server left from is not recorded, because a server behind a router or a hosting provider cannot tell its public address from the inside. KCB's whitelist needs your public address from your hosting provider.
- Not in this log: media provider calls (pictures and documents), the sign-in provider's own calls, and the shop's own screens and apps talking to this system.

### Reconciling Multi-Currency Bank Accounts
- A bank account denominated in USD can only be reconciled against statement CSVs in USD.
- When customer payments in USD are allocated to KES invoices, the system automatically uses the active spot exchange rate and writes any currency conversion discrepancy to the **Foreign Exchange Gain/Loss G/L Account**.

---

## 8. Implementor Checklist & Go-Live Verification

| Step | Verification Task | Expected Result | Pass/Fail |
|---|---|---|---|
| 1 | Create Bank Account and Cash Drawer master records. | Accounts render in Bank Accounts directory with correct GL bindings. | [ ] |
| 2 | Configure M-Pesa Daraja STK Push credentials. | Test KES 10.00 STK push successfully prompts test phone. | [ ] |
| 3 | Verify Payment Activity Webhook Stream. | Gateway callback response renders in real time with status "Confirmed". | [ ] |
| 4 | Upload a sample Bank Statement CSV. | Auto-Match button successfully pairs statement lines to system receipts. | [ ] |
| 4a | KCB Buni: save KCB's public key, show the notification address and give it to KCB, then have KCB send a test notice for a KES 10.00 payment to the till. | The notice appears in Payment Activity under "Announced but not confirmed" as unverified, and nothing is in Money received or on a customer. A second send of the same notice changes nothing. | [ ] |
| 4b | KCB Buni: send the same notice with the signature removed. | It is refused and shown as rejected; nothing is counted. | [ ] |
| 5 | Perform an End-of-Day Till Count with a KES 50 variance. | Variance calculation accurate; adjustment journal posted upon supervisor sign-off. | [ ] |
