# Guide 09: Vendor Management, Procurement & Payables (`/admin/vendors`)

The **Vendor Management & Procurement** module orchestrates the complete Procure-to-Pay (P2P) lifecycle. It encompasses vendor prequalification, sealed competitive quotation rounds (RFQs), purchase orders, Goods Received Notes (RGN), automated 3-way invoice matching, landed cost capitalization, vendor payment vouchers, Accounts Payable ageing, anti-fraud bank account controls, and KRA Withholding Tax certificates.

---

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **Procurement Fraud & Inflated Supplier Invoices**: In traditional businesses, suppliers submit invoices that charge higher prices than originally quoted, or bill for 100 units when only 80 arrived. Accounts departments often pay these blindly. QSell enforces strict **Automated 3-Way Matching**: a supplier invoice cannot be posted unless its line quantities and prices match the original Purchase Order (PO) and the physical Goods Received Note (RGN) within configured tolerance limits.
- **Vendor Bank Account Impersonation Fraud**: The single most common corporate cybercrime occurs when a fraudster hacks a supplier's email and requests that pending invoice payments be sent to a "new bank account". QSell eliminates this through **Mandatory Bank Change Quarantine**: changing a vendor's bank details triggers a phone call-back verification protocol, secondary managerial approval, and a 72-hour payment cool-off period.
- **Hidden Import & Freight Costs**: Importing goods involves sea freight, port clearance, customs import duty, and local transport. If these expenses are treated as general overhead rather than capitalized into the product's unit cost, the business underprices its goods and loses money. QSell's **Landed Cost Apportionment** wizard automatically divides freight and duty across product unit costs based on weight or value.
- **Statutory Withholding Tax (WHT) Penalties**: Kenyan tax law requires companies to withhold 2% VAT or 3%/5% Income Tax from vendor payments and remit it to KRA. QSell calculates withholding tax automatically on every payment voucher and generates monthly KRA Withholding Certificates in one click.

### Target Client Profiles
- **Importers & Large Distributors**: Managing container shipments, customs clearing agents, and multi-supplier product lines.
- **Manufacturing & Assembly Plants**: Procuring raw materials, packaging, and sub-components via competitive RFQs and blanket contracts.
- **Corporate Enterprises & Institutions**: Requiring formal procurement compliance (requisitions, multi-quote comparisons, separation of duties).

### Commercial Sales Pitch & Talk Track
> *"With QSell, you take total control of your company's spending. You eliminate procurement fraud before it happens. Your buyers can run sealed competitive quote rounds through our Vendor Self-Service Portal; your warehouse receives goods with digital Goods Received Notes; and your finance team never pays a single shilling until our system proves that the invoice matches the purchase order and the warehouse delivery note. Furthermore, our anti-fraud bank change security protects you against CEO and supplier wire fraud."*

### Measurable ROI & Safeguards
- **100% 3-Way Match Assurance**: Eliminates over-billing and paying for missing goods.
- **Automated Landed Costing**: True inventory valuation ensures selling prices maintain required profit margins.
- **Zero KRA Withholding Tax Fines**: Automated calculation and certificate generation ensure full compliance with the Tax Procedures Act.

---

## 2. Prerequisites & Configuration Sequence

```mermaid
graph TD
    CAT[1. Procurement Categories & Document Types Configured] --> VEND[2. Vendors Registered & Prequalified]
    VEND --> RULE[3. Ordering & Payment Rules Established]
    RULE --> POST[4. Vendor Posting Groups & AP Accounts Mapped]
    POST --> SEC[5. Anti-Fraud Bank Change Call-Back Policy Activated]
```

1. **Procurement Categories**: Defined under `/admin/vendors/categories` (e.g. *Raw Materials*, *Office Supplies*, *Logistics*).
2. **Document Types**: Compliance mandates set under `/admin/vendors/document-types` (e.g. KRA Tax Compliance Certificate, Business Permit).
3. **Vendor Accounts**: Created or invited under `/admin/vendors`.
4. **Payment Rules & Tax Codes**: Withholding VAT and Income Tax percentages set under `/admin/vendors/payment-rules`.
5. **Vendor Posting Groups**: Linked to General Ledger Accounts Payable under `Finance > Posting Setup`.
6. **Required Permissions**: `vendors:read`, `purchase_orders:read/write`, `rgn:read/write`, `supplier_invoices:read/write`, `vendor_payments:read/write`.

---

## 3. Module & Sub-Module Architecture

The Procure-to-Pay (P2P) pipeline spans 25 operational sub-modules:

```mermaid
graph TD
    subgraph Sourcing["1. Sourcing & Qualification"]
        PRE["Vendor Prequalification & Review Queue"]
        RFQ["Requests for Quotation (Sealed Rounds)"]
        CONT["Blanket Contracts & Price Locks"]
        DOC["Expiring Compliance Documents"]
    end

    subgraph Purchasing["2. Ordering & Goods Receipt"]
        REQ["Purchase Requisitions"]
        PO["Purchase Orders (Draft -> Approved -> Sent)"]
        RGN["Received Goods Notes (RGN / GRNI Accrual)"]
        RTV["Goods Sent Back (Return to Vendor)"]
    end

    subgraph Payables["3. Invoicing & Settlement"]
        INV["Supplier Invoices (3-Way Matching)"]
        MEMO["Credit Memos & Vendor Refunds"]
        VOUCH["Payment Vouchers (Dual Approval)"]
        WHT["Withholding Tax Certificates"]
        BANK["Anti-Fraud Bank Account Controls"]
    end

    Sourcing --> Purchasing
    Purchasing --> Payables
```

---

## 4. Interface-by-Interface Walkthrough

### 1. Vendors Directory (`/admin/vendors`)
- Master supplier cards: Company Name, KRA PIN, Primary Contact, Category, Prequalification Tier, Credit Terms (e.g. Net 30), and Balance Owed.

### 2. Requests for Quotation / RFQs (`/admin/vendors/rfqs`)
- Competitive bidding engine:
  - Create an RFQ for specific items or services.
  - Invite prequalified vendors to submit sealed bids through the Vendor Portal.
  - **Comparison Sheet**: Side-by-side bid matrix comparing unit prices, delivery lead times, and payment terms.
  - Award the winning vendor and auto-generate the Purchase Order in one click.

### 3. Purchase Orders (`/admin/vendors/orders`)
- Legally binding purchase commitments:
  - Header: Vendor, Delivery Warehouse, Target Delivery Date, Currency.
  - Lines: SKU, Quantity, Agreed Price, Tax Class.
  - Lifecycle: `Draft` $\rightarrow$ `Pending Approval` $\rightarrow$ `Released` $\rightarrow$ `Sent to Vendor` $\rightarrow$ `Confirmed` $\rightarrow$ `Partially Received` $\rightarrow$ `Fully Received` $\rightarrow$ `Closed`.

### 4. Received Goods / RGN (`/admin/vendors/receipts`)
- Goods Receipt Note (RGN):
  - **Where a delivery starts.** *New received goods note* (and the *Receive goods* button on an item in Stock levels) opens the orders still waiting for goods, soonest due first, late ones marked, with a search by order or vendor and paging. From an item, only the orders that still expect that item are listed, with how much of it is still to come; *Show every order* lifts that. Choosing an order opens the receiving form. A note is always made against an order.
  - **Adding a vendor from a form.** *Add a vendor* in a vendor picker (an order, a payment, a contract, a requisition) opens the new-vendor window over the form. When the vendor is saved the window closes and the form carries on with the new vendor already chosen; nothing typed on the form is lost. *Country* and *Currency* are chosen from lists, not typed: the countries come from Setup, Places, the currencies from those the company has switched on, and choosing a country offers its usual currency when the company has it. A country that is not on the list, or a currency that is not switched on, is refused.
  - **Counting in a case, pack or other unit.** An item that is also kept in other units shows *Counted in* on its line. Choose the unit the delivery was counted in and type what arrived and what was refused in that unit; the line says what it comes to ("1 Case = 5 Piece"), and the stock goes in as the item's own unit. The unit is looked up on the server from the item's own units, never taken from the screen. A count the item's own unit cannot hold (half a case of 5 pieces) is refused, saying why. Switched off in *Settings and Configuration, Inventory, Receiving goods*.
  - **Where the goods go.** When stock is kept by location, *Goods go into* names the place; left empty, the place set in *Receiving goods* is used, else the default location. The place is kept on the note, and a reversal takes the stock out of the same place. A place that is not in use, or not the company's, is refused.
  - **Which bin.** When that place uses bins, each line asks *Put into bin* (a bin of that place; left empty, the put-away rules choose) and, for a product followed by batch, the batch and expiry date. A bin of another place is refused.
  - **Counting blind.** With *Count without seeing the order* switched on, a draft note does not show what was ordered, what was received so far or what is still to come, and none of it is sent to the screen. The checks against the order (the over-delivery tolerance) still happen at posting. A posted note shows everything.
  - **Refusing goods, and what happens to them.** A refused quantity needs a reason from the company's list (*Reasons for refusing goods*, in the receiving settings): a company starts with damaged, not what was ordered, poor quality, expired, not to specification and another reason, and can change names, add its own, and stop or bring back any. Each reason says what happens to the goods: *The vendor takes them back*, or *We destroy them and claim*. That is kept on the line and shown to the vendor on its order page.
  - **Holding goods for inspection.** Where a place for it is set (*Goods held for inspection go into*, a place that does not sell) and stock is kept by location, each line has *Hold for inspection*: that part of what is accepted goes into the holding place, owned and costed but not for sale, and is moved out by a stock transfer once it is released. A reversal takes it out of the holding place.
  - **Before you post.** As lines are filled in, the form says what the company's rules make of them: more than the order and its tolerance allow, a short delivery, goods refused or held, and goods with little life left or already past expiry. The server decides again when the note is posted.
  - **A second person.** A note waits for a second person when a line is more than the order and its tolerance allow (if the company chose *A second person may accept it* rather than *Refuse the extra*), when goods have fewer days of life left than the minimum, or when the note is worth more than the company's limit. Posting then hands the note in: it shows *Waiting for a second person* with the reasons, no stock moves, and a person with permission to agree to received goods notes chooses *Agree and post* or *Send back…* with what has to change (the writer then sees it and corrects the draft). The one who handed it in cannot agree to it, unless the company switches *The second person must be someone else* off and that person may agree to notes. Goods already past their expiry date are refused outright, with no second person able to take them.
  - **Rules for a vendor or a category.** The extra allowed over the order and the fewest days of life left can differ for one vendor, one item category, or the two together (the item's own category). The vendor and category together win over the vendor alone, which wins over the category alone, which wins over the company's own figure; a blank figure falls through to the next.
  - **Goods with no order.** Switched on in the receiving settings (off by default, with an optional most-a-delivery-may-be-worth), and only for people with the permission to receive goods without an order. *Goods with no order*, on the start screen, takes the vendor, the order category, the vendor's delivery note number and the items with a quantity and a cost each. An order is made for it, sent and marked as made at the dock with the reason "Goods arrived without an order", and a draft note is written against it to check and post, so the books and the matching of the vendor's invoice work as for any other order. If the note cannot be written, the order made for it is cancelled again.
  - **One delivery, several orders.** On a note, *Another order on this delivery…* opens the orders of the same vendor and then the form, with the delivery note number, date and vehicle already filled in. One delivery note may be received once for each order, never twice for the same order. The notes of one delivery show each other.
  - **Charges that come with the goods.** *Charges on this delivery* lists freight, import duty, excise duty, insurance, clearing and other charges, each with its amount, the number of the invoice or document it came on and whether it is spread by value or by quantity. When the note is posted each becomes a landed cost draft for another person to post, as the existing rule for landed costs says; posting it adds the share to what the goods cost.
  - **Goods under duty suspension.** Where a bonded place is set, a line can be marked as in bond: the stock goes into the bonded place, which does not sell, with no bin chosen now. It leaves by a stock transfer once the duty is paid, and the duty is entered as a charge on the note. A reversal takes it out of the bonded place.
  - **Excise stamps.** On each line, *Excise stamps that came with these goods* takes ranges of serial numbers (a series of up to 10 letters or digits, a first and a last serial number). Together the ranges cannot be more than the goods accepted, no two may share a serial number, and none may already be on another note; the check is made one company at a time so two receivers cannot take the same range. Under *Stamps and containers* (from the start screen) the register lists each range of a posted note with what is used, destroyed and left; *Count stamps off* records stamps used, or destroyed with a reason, and refuses more than what is left. A note with stamps already counted off cannot be reversed.
  - **Returnable containers.** The category the crates, kegs and deposit bottles are in is chosen in the receiving settings. They are received and sent back as ordinary items (send them back with *Send goods back to the vendor* on the note), and *Stamps and containers* lists, by vendor and item, what is received less what was sent back, with the deposit value at cost.
  - **Telling the vendor.** When the company has *Tell the vendor when a delivery differed* on (the default) and a note is posted with goods refused, a short delivery or goods over the order, the vendor is sent an email listing the differences. The email is a template, *Your delivery differed from the order*, under Settings and Configuration, Email, Templates, Vendors. A message that cannot be sent does not undo the receipt.
  - **One worksheet for several orders.** On the start screen each order has a *Together* box. Choosing two or more orders of the same vendor offers *Receive them together*: one worksheet with the delivery note number, date, place and vehicle written once, and a part for each order with its own lines. *Save the drafts* writes a note for each order that has something typed (the notes share one delivery group); *Post the delivery* posts all the notes together or none of them, and then lists the result for each order. If one order stops (a rule, a batch missing, an order that no longer takes goods) nothing is posted and the message names that order; correct it and post again. If one order needs a second person, that note alone is handed in with its reasons and the others stay drafts, so the whole delivery goes in once it is agreed. An order whose lines are all left empty is skipped. A note that has been saved already is opened and posted by itself; to add another order to it use *Another order on this delivery…*.
  - **How vendors delivered.** *How vendors delivered*, on the receiving start screen, lists each vendor that delivered in a period (the last 90 days to begin with; change the first and last day). For each it shows the share of lines refused, the share of deliveries that came after the date the order was wanted and the most days late, and the share of order lines closed with less than was ordered. Shares are of lines and deliveries, not of quantities, because items are counted in different units. A figure with nothing to count is not shown. Needs the permission to read received goods notes.
  - **Photographs from a phone.** A photograph larger than about 400 KB is made smaller on the phone (longer side at most 1600 pixels, saved as JPEG) before it is sent, so it goes up quickly on weak signal. Papers (PDF) are sent as they are. The delivery note is kept as a picture; it is not read by machine.
  - **Photographs and papers.** A saved note has *Photographs and papers*: attach a photograph or PDF (JPEG, PNG, WebP or PDF, up to the size limit set for vendor files), say what it shows (delivery note, damage, temperature, other) and open it from the note. What a file really is, is read from the file; it passes the same virus check as vendor files; it is served only through the note, to people who may read notes. A draft can have a file taken off; a note that was handed in or posted keeps them. With *A photograph or paper is needed to refuse goods* on, a note with refused goods cannot be posted until one file is attached.
  - **Temperature and seal.** With *Warmest a delivery may arrive (°C)* set, the form asks for the temperature on arrival and the seal number; goods warmer than the limit wait for a second person. Both are kept on the note.
  - **Spreading a charge by weight or volume.** In addition to value and quantity, a charge can be spread by the weight (kg) or the volume (litres) set on the item cards. If no item on the note has the weight or volume, the charge is refused with the reason and can be spread another way.
  - **What the vendor says is on its way.** In the vendor portal an order that is waiting for goods has *Tell us what is on its way*: the vendor's delivery note number, the expected date, the vehicle, and how much of each line (never more than is still to come). The vendor can cancel its own notice. The people receiving see *On the way: <delivery note>* on the order in the start screen, and on the form *Fill in from this notice*, which fills the delivery note number, the vehicle and, unless counting blind, the quantities and batch. It is a claim, never stock: the goods are counted and anything that differs is corrected. Posting a note with that delivery note number closes the notice.
  - **Printed note.** A posted or reversed note prints as a goods received note (*Print the note*): the vendor, delivery note, order, date, vehicle and place, what arrived, what was accepted, what was refused and why, what was held, the batch, the charges, and a line each for the receiver and the driver to sign. A detail that was not written is left out.
  - **Receiving settings** (Settings and Configuration, Inventory, *Receiving goods*, `/admin/settings/inventory/receiving`; permission to manage vendor settings): *Goods go into*, *Goods held for inspection go into*, *Goods under duty suspension go into*, *Returnable containers are the items in*, *Tell the vendor when a delivery differed*, *Count without seeing the order* (off by default), *Count in a case, pack or other unit* (on by default), *More arrives than the order and its tolerance allow* (*Refuse the extra* or *A second person may accept it*), *Fewest days of life left* (0 for none), *A note worth more than* (0 for no limit), *The second person must be someone else*, *Allow receiving goods with no order* (off by default), *Most a delivery may be worth* (0 for no limit), *A photograph or paper is needed to refuse goods* (off by default) and *Warmest a delivery may arrive (°C)* (empty for no limit). Each applies to the next delivery received. Permissions: receiving needs *Write a received goods note*; posting needs *Post a received goods note*; agreeing to a note that waits needs *Agree to a received goods note that needs a second person, or send it back*; receiving with no order needs *Receive goods that arrived without a purchase order*.
  - When the delivery truck arrives, warehouse staff inspect physical boxes.
  - Record line-by-line acceptance (e.g. Ordered: 100, Received Good: 95, Damaged: 5).
  - Automatically posts the accounting accrual: `Dr Inventory / Cr Goods Received Not Invoiced (GRNI)`.
  - **Scan what arrived.** While the note is a draft, **Scan what arrived** takes a barcode and adds what it stands for to the *Arrived* figure of the order line for that item: a carton-of-twelve code adds twelve. An item that is not on the order, or that is on two lines of it, is said in words and nothing is added; fill in the line by hand. Scanning only fills the screen: nothing is kept until the draft is saved.
  - **Batch and expiry date.** For a product that is followed by batch (see [Guide 18](18-bins-and-layout.md)), when the stock is going into a location that uses bins, the line shows *Batch number*, *Made on*, *Expires on* and *Vendor's batch*. The batch number is needed to post; the expiry date is needed too when the product is followed by expiry date, and is filled in from the day it was made if the product has a shelf life. Posting without them is refused with the line named. A batch received again joins the stock in that batch, and a batch keeps its first expiry date. Reversing the note takes the stock back out of that same batch. These fields do not appear for products that are not followed by batch, nor while receipts go into a location that does not use bins.

### Goods sent back to vendors (`/admin/vendors/returns`)
- **Against a received goods note.** From the note, *Send goods back to the vendor*: choose how much of each line goes back and why. Another person posts it; posting takes the stock out at the cost it came in at and lowers what is received on the order.
- **Stock with no goods note** (*Send stock back*, on the same screen): for opening stock, stock found at a count or goods taken in before the system. Choose the vendor, the reason, the products, the quantity and the cost each; save; another person posts it, which takes the stock out. It refuses when the stock is no longer there.
- **The money.** Neither return moves money by itself: record the vendor's credit note under *Credit memos from vendors*.
- **Reading it.** *Vendor reports > Purchases* shows gross purchases (invoices booked), goods sent back at cost, vendor credit notes posted and net purchases, by vendor and for any dates, against the period before. See [Guide 17](17-returns.md).

### 5. Supplier Invoices (`/admin/vendors/invoices`)
- The 3-Way Matcher:
  - Vendor submits their invoice via the Vendor Portal (or staff type it in).
  - System automatically links the invoice lines to the corresponding RGN and PO lines.
  - Flags price variances, quantity discrepancies, or duplicate invoice numbers.

### 6. Landed Costs (`/admin/vendors/landed-costs`)
- Import cost capitalization: Apportions shipping freight, marine insurance, and customs duty across received product lines by weight, volume, or value.

### 7. Payments to Vendors (`/admin/vendors/payments`)
- Payment voucher management:
  - Select approved due invoices.
  - Automatically deducts Withholding Tax (WHT).
  - Routes voucher for **Dual Managerial Approval** before initiating bank EFT transfer or M-Pesa B2B payout.

### 8. What We Owe / Payables Ageing (`/admin/vendors/payables`)
- Accounts Payable ageing report: Current, 1-30 days, 31-60 days, 61-90 days, 90+ days overdue, with printable vendor statements.

### 9. Vendor Scorecards (`/admin/reports/vendor-scorecards`)
- Automated supplier rating based on: Delivery on-time %, quality acceptance rate (% goods rejected at RGN), and price stability.

### 10. Anti-Fraud Bank Changes (`/admin/vendors/bank-changes`)
- Controlled quarantine for vendor bank account edits:
  - Flags any request to update payment details.
  - Requires telephone call-back verification to the vendor's primary registered landline.
  - Requires 2nd senior manager sign-off.
  - Enforces a mandatory 72-hour payment cool-off quarantine before funds can be disbursed to the new account.

### 11. Petty Cash Floats (`/admin/vendors/petty-cash`)
- Office expense float management: Imprest float balance, petty cash expense vouchers with scanned receipts, float replenishment workflows, and GL account allocation.

### 12. Vendor Reports (`/admin/reports/vendor-reports`)
- Cross-vendor reports for buyers and management, behind the permission *Vendor reports: read*: what the business has **committed to buy** (open orders), how suppliers **perform**, what has been **purchased**, and a **watch list** of suppliers that need attention. It answers "what have we committed to, who is delivering, and who should we look at?".
- It also appears in the Reports hub (`/admin/reports`) under *Vendors and purchasing*, with the question it answers and the same permission.

---

## 5. Granular Field-by-Field Reference

### Purchase Order Form Fields (`/admin/vendors/orders/new`)

Write the order top to bottom, then press *Save the draft* under the lines. Sending it for approval comes after it is saved, from the order's own page.

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Vendor** | The supplier. | List (searched as you type), with *Add a vendor* and *View all vendors* | **Required** | A vendor added from here closes its window and is chosen on the order at once. Choosing a vendor fills *Currency* and *Payment terms* if they are still empty. |
| **Category** | What is being bought, for qualification and spend. | List | **Required** | The vendor must be qualified in it, or the order is sent with a reason by someone allowed to. |
| **Currency** | The currency of the order. | List of the currencies switched on | **Required** | Starts as the vendor's currency, or the company's when the vendor has none. Can be changed. |
| **Order date** | The date of the order. | Date | **Required** | Today to begin with. |
| **Expected delivery** | When the goods are wanted. | Date | Optional | Used to tell whether a delivery came late, in *How vendors delivered*. |
| **Payment terms** | The credit agreement. | Text | Optional | Starts as the vendor's days of credit (for example *30 days*), or *Payment on delivery* for none. |
| **Delivery terms**, **Notes for the vendor** | What the vendor is told. | Text | Optional | Printed on the order the vendor sees. |
| **Why this order is not from a request for quotation** | The reason, when no quotation round was held. | Text | When the order is above the company's limit | Shown only on an order not made from a request. |
| **Requires an advance payment** | Marks an order paid in part before delivery. | Tick box | Optional | Only people allowed to flag it can change it; it is approved with the order. |
| **Line: Stock item** | Ties the line to an item so receiving puts the goods into stock. | List | Optional | Choosing an item fills the description, the **unit the item is usually bought in** (its own unit when none is set), a **price for one of that unit** (the last price paid to this vendor, else the item's cost), and the item's tax. *Unit* then offers only that item's own units: its own unit and its cases and packs. **Choosing another unit restates the price** by the two sizes (a case of 12 costs twelve times a piece); the buyer can still change the price. |
| **Line: Description** | What is ordered. | Text, 2 to 300 characters | **Required** | |
| **Line: Quantity**, **Unit**, **Unit price** | How much, in what, at what price. | Number above zero (three decimals); list; amount | **Required** | *Unit* of a stock item is one of the item's own units; any other line chooses from the units of measure (Settings, Inventory, Units), starting with the piece. The server fixes how many of the item's own unit one of the line's unit holds when the line is saved, and the unit of a line cannot be changed once goods were received or invoiced on it. *Unit price* is for one unit, before discount and tax. |
| **Line: Discount** | The vendor's reduction on this line. | A figure, read as a percentage or as an amount (choose **%** or the order's currency beside it) | Optional | Switching between the two carries the figure across, and the other reading is shown under it ("Takes 500.00 off", "That is 5% of the line"). It comes off quantity × unit price before tax. A discount in money cannot be more than the line, and the order keeps both the amount and its percentage, so the total agrees to the cent. |
| **Line: Tax** | The tax added to the line. | List of the company's own taxes (Taxes) that are added to a price, with *Add a tax* | **Required** | Starts as the stock item's tax, else the company's usual one. The rate is read from the tax on the server, never from the screen; a tax that is included in the price is not offered, because an order is written at the price before tax. Zero-rated and exempt goods have a tax of their own to choose. An order written before taxes were chosen shows its old rate as *as first written* and keeps it until another tax is chosen. |
| **Line total** | What the line comes to. | Worked out under the line as you type | System | Quantity × price, less the discount, plus tax. |

### Supplier Invoice Matching Fields (`/admin/vendors/invoices/[id]`)

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Vendor Invoice No** | Number on vendor's bill. | Text (Max 60 chars) | **Required** | Unique per vendor. Duplicates blocked at entry. |
| **Invoice Date** | Date on vendor's paper. | Date (YYYY-MM-DD) | **Required** | Cannot be later than current server date. |
| **Linked RGN** | Matching Goods Receipt Note. | Lookup Autocomplete | **Required** | Pulls received quantities into match grid. |
| **Price Tolerance** | Acceptable variance %. | Decimal | System | Defined in settings (default 0.5%). Breaches require manager approval. |
| **Withholding Tax Code** | Applicable tax deduction. | Dropdown | Optional | e.g. *WHT 2% (VAT)* or *WHT 5% (Management/Services)*. |

---

## 6. Step-by-Step User Actions (Down to the Last Click)

### Action 1: Receiving Goods and Generating a Goods Received Note (RGN)
1. Navigate to `/admin/vendors/receipts` and click **New Goods Receipt**.
2. Select the **Purchase Order** (e.g. `PO-2026-0038` from *"SolarTech Kenya Ltd"*).
3. The lines auto-populate with the ordered items: *"100 units of 500W Panels"*.
4. Enter the vendor's physical **Delivery Note Number** (e.g. `DN-88192`).
5. In the **Received Qty** column, type `100`.
5a. For a product followed by batch that goes into bins, also write the batch number from the carton and the expiry date.
5b. If the delivery was counted in cases or packs, choose the unit in *Counted in* first, then type the count; the line shows what it comes to in the item's own unit.
5c. When stock is kept by location, check *Goods go into*, and choose the bin on each line where the place uses bins.
5d. For goods refused, enter the quantity and choose the reason; for goods to be inspected, enter *Hold for inspection*; for goods with stamps, open *Excise stamps that came with these goods* and add the ranges. List any freight or duty under *Charges on this delivery*.
5e. Read *Before you post*. If the note needs a second person, posting hands it in and someone else agrees to it; otherwise it posts.
6. If 2 panels are shattered upon inspection, enter `Accepted: 98`, `Rejected: 2`, and select Rejection Reason: *"Physical Transit Damage"*.
7. Click **Post Goods Receipt (RGN)**.
8. The system updates warehouse stock immediately by 98 units, posts the GRNI accrual in the general ledger, and generates formal PDF RGN documentation for the delivery driver.

### Action 2: 3-Way Matching and Booking a Supplier Invoice
1. Navigate to `/admin/vendors/invoices` and click **New Supplier Invoice**.
2. Select **Vendor**: *"SolarTech Kenya Ltd"*.
3. Type the **Vendor's Invoice Number**: `INV-99410`.
4. Link the invoice to **RGN #`RGN-2026-0024`**.
5. The system performs the 3-Way Match:
   - PO Price: `KES 12,000.00` per panel.
   - Invoice Price: `KES 12,000.00` per panel. $\rightarrow$ **MATCH**
   - RGN Accepted Qty: `98 units`.
   - Invoice Billed Qty: `98 units`. $\rightarrow$ **MATCH**
   - Tax Rate: `16% VAT`. $\rightarrow$ **MATCH**
6. Green badges confirm: *"3-Way Match Passed (0% variance)"*.
7. Click **Post Supplier Invoice**.
8. The document transitions to `Posted`, moves into Accounts Payable, clears the GRNI accrual, and books the liability to Vendor Payables.

### Action 3: Processing an Anti-Fraud Vendor Bank Account Change
1. Navigate to `/admin/vendors/bank-changes`.
2. A pending request appears: *"SolarTech Kenya Ltd submitted new bank details: Equity Bank, Acc #011223344"*.
3. The system locks all pending payment vouchers for SolarTech Kenya Ltd.
4. The Procurement Officer dials the vendor's registered landline telephone (taken from the original prequalification certificate, not from the email request).
5. After confirming the legitimacy of the change with the vendor's Managing Director, the officer enters the **Call-Back Verification Code** and notes.
6. The Finance Director opens the request and clicks **Approve Bank Change**.
7. The system initiates the **72-Hour Cool-Off Period**. A countdown timer displays on screen: *"Payments to this account unlock in 71h 59m"*, preventing immediate wire transfers.

---

## 7. Conditions, Business Rules & Edge Cases

### The Automated 3-Way Matching Tolerance Rule
- If the price billed on a supplier invoice exceeds the purchase order price:
  - If variance $\le \text{Configured Tolerance}$ (e.g. 0.5% or KES 50), the system permits booking with a price adjustment log.
  - If variance $> \text{Configured Tolerance}$, booking is **blocked** until the procurement manager issues an approved Purchase Order Amendment or the vendor submits a corrected invoice.

### Duplicate Invoice Protection
- The system enforces a strict composite database unique constraint: `(vendor_id, LOWER(TRIM(vendor_invoice_number)))`.
- If an accountant attempts to enter an invoice number that already exists for that vendor (even with extra spaces or different letter casing), the system blocks the entry with the message: *"Invoice [Number] has already been booked for this vendor on [Date]."*

---

## 8. Implementor Checklist & Go-Live Verification

| Step | Verification Task | Expected Result | Pass/Fail |
|---|---|---|---|
| 1 | Create a Vendor Master Card with KRA PIN and Credit Terms. | Vendor saved and visible in purchasing lookup lists. | [ ] |
| 2 | Issue a Purchase Order and receive goods via RGN. | Stock on hand increases; GRNI ledger accrual posted. | [ ] |
| 3 | Enter a Supplier Invoice with mismatched quantities. | System flags quantity discrepancy and blocks posting until reconciled. | [ ] |
| 4 | Test Anti-Fraud Bank Change Workflow. | Change triggers telephone call-back requirement and 72-hour cool-off. | [ ] |
| 5 | Post a Payment Voucher with Withholding Tax (WHT). | 2% VAT or 5% WHT deducted; KRA certificate generated. | [ ] |

### An order in a case or pack, from order to books

An order line in a case or pack runs through the whole purchase in that unit: the order, the quantity still to come, the received goods note, the supplier invoice, the credit note and the amount posted are all in cases, so quantity times price is the money on the order. Only stock is kept in the item's own unit. When the note is posted, stock goes up by the cases times their size (3 cases of 5 add 15 pieces), the item's cost is the price of a case divided by its size, a reversal or a return to the vendor takes the pieces back out, a charge on the note is spread over the pieces, and *On order* on the item card and in reorder planning counts pieces. At the dock a line in cases is counted in cases to begin with; the goods can be counted in pieces instead and the note converts them.
