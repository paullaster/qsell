# Receiving goods against a purchase order

Status: examined 2026-12-07; built 2026-12-08 in five slices (section 5 says what is and is not in each). Extends `docs/architecture/stock-locations.md` (ledger, bins, batches) and the vendor design (purchase orders, received goods notes, landed costs, three-way match).

## 1. What exists today

There are two ways stock comes in from a supplier, and they are not the same thing.

**A. The "Receive PO" button on Stock levels (`/admin/inventory`).** A modal for one product: a quantity, a free-typed supplier name, a free-typed PO number, an optional cost, a note. It is not tied to a purchase order, so nothing on any order is updated, nothing is checked against what was ordered, nothing is matched to an invoice, and the goods always go into the default location. This is the screen that reads as a toy.

**B. Received goods notes (`/admin/vendors/receipts`, `RgnService`).** The real thing, and a good base: a note is made against one sent order; it carries the vendor's delivery note number (a vendor's delivery note can be posted once), the date, a vehicle and notes; each line has what was delivered, what was rejected and why, a batch with make and expiry dates; it respects one company-wide over-delivery tolerance; it costs stock at the order's price in the order's currency (rate of the day); it moves the order to partly or fully received; it feeds "received, not invoiced"; it can be reversed while nothing is invoiced or returned; landed costs (freight, duty) can be spread over a posted note.

What B does not do, and what a distributor, wholesaler or liquor distributor needs:

| Area | Today | What a mature system does |
|---|---|---|
| Where goods go | Always the default location; no bin | Receive at a chosen location and dock, put away to bins by rule or by hand (Business Central: warehouse receipt, then put-away) |
| Doubtful or damaged goods | A rejected count with a reason text; the stock is simply not received | A disposition for each rejected amount: back to the vendor, to a quarantine or damaged location, to a claim; stock under inspection is held, not sellable (BC: quality holds, blocked lots) |
| Units | The order's unit must equal the item's unit | Receive in cases, packs or pallets and convert to the item's unit with the item's own unit sizes; bottles per case; litres |
| Over and under delivery | One tolerance for the whole company; an over-delivery is simply refused | Tolerance by vendor, item, category; an over-delivery within tolerance posts, beyond it waits for a buyer to accept or refuse; a short delivery is closed short with a reason or left to come |
| Without an order | Impossible | Policy: never, or only for chosen vendors or users (small shops buy at the market), with the same checks and an audit mark |
| One delivery, many orders | One note per order | One vendor delivery note against several orders (BC: a warehouse receipt can hold lines of many orders from one vendor) |
| Scanning | None | Scan a barcode to add or count a line; blind receiving (the receiver does not see the ordered quantity) |
| Batch and expiry | Needed only when the default location uses bins | Always for goods followed by batch; expiry checked against a minimum shelf life the company sets (a retailer refuses goods with less than so many days left) |
| Cost | The order's net price | Net price, plus landed costs at receipt (freight, duty, excise, clearing) shared by value, weight or quantity; price differences found at invoice (3-way match exists) |
| Evidence | A text field | Photo or scan of the delivery note and of damage; seal and temperature for chilled goods; receiver, time, dock, driver and plate |
| Control | Anyone with the permission posts | Receive and post are separate permissions; a receipt above a value or an over-delivery needs a second person; a discrepancy report goes to the buyer and the vendor |
| Pre-advice | None | An advance ship notice or the vendor's confirmation pre-fills the note |
| Returns | Purchase returns exist | A reject at the dock can start a return to the vendor at once |

## 2. How the mature systems do it (the parts that matter)

**Microsoft Dynamics 365 Business Central.** A purchase order is released, goods arrive. In a basic setup, the buyer fills "Qty. to Receive" on each purchase line and posts "Receive": that makes a posted purchase receipt, raises "Quantity Received" on the order, and posts stock and the value received but not yet invoiced. In a warehouse setup (location with "Require Receive" and "Require Put-away") the order creates a **warehouse receipt**: the receiving team works from it, can scan, receive by lines of several orders, choose the zone and bin, receive in a different unit of measure, and then **posts the receipt**, which creates **put-away** work for the warehouse staff, who place the goods in bins by put-away templates (fixed bin, floating bin, bin ranking, max cubage and weight). **Item tracking** lines carry lot, serial and expiry; an item tracking code says whether expiry is mandatory, whether a lot may be sold before it is received (negative inventory), and how many days to warn. **Quality** is handled by blocking a lot, by receiving into a quarantine location or bin, or with the Quality Management extension. **Over-receipt** is a code on the purchase line that allows a percentage or a quantity above the order. **Receive and invoice** are separate postings, matched later, with **item charges** (freight, duty) assigned to receipt lines and added to cost. A posted receipt is not edited: **Undo Receipt** reverses it while nothing was invoiced. **Reason codes** go on corrections and returns. **Approvals** are by workflow on the order, not on the receipt.

**Other mature systems (SAP, Oracle, NetSuite).** The same shape: goods receipt against the order with movement types; blind and scanned receiving; inspection lot with a usage decision (accept, reject, block); delivery tolerances by vendor and material (over, under, "unlimited over"); a goods receipt/invoice receipt clearing account; ASN; cross-docking; vendor performance fed from on-time and in-full and from rejects; GR confirmation to the vendor.

**For liquor and other regulated goods:** receiving by the case with a known bottle count and litres per bottle; **batch and best-before**; **excise duty and import duty as landed cost**, some paid at receipt and some suspended while stock is **in bond** until it leaves the bond; **excise or duty stamps** captured by serial range on the receipt; strength (percentage alcohol) and volume so that **litres of pure alcohol** can be reported; **returnable containers** (crates, bottles, kegs) received and returned as deposit-bearing items; breakage and spillage in transit claimed from the carrier or vendor; temperature and seal for chilled goods.

## 3. Target design

Principle: one receiving process, driven by the order, configurable, with the Stock levels button becoming a door into it. Nothing is rewritten that already works: the received goods note stays the posted document (and stays the thing "received, not invoiced", landed costs, returns and reversal point to); it grows.

### 3.1 The screens

* **Receive goods** (`/admin/vendors/receipts/new`, also reached from the Stock levels button and from an order): choose the vendor or scan or type the delivery note number; the open orders of that vendor are listed with what is still to come; tick one or several orders; one worksheet with a line for each order line. The Stock levels **Receive PO** button now opens this with the item's open order lines already listed (and, only when the company allows it, **Receive without an order**).
* **The worksheet** (phone and desktop, scan first): scan or search to find a line; for each line **Delivered** (in the unit on the delivery note, converted to the item's unit as it is typed), **Rejected** with a reason and what happens to it (send back, hold for inspection, damaged), the **batch** and **expiry** (with the minimum shelf life checked as it is typed), the **bin** where it goes (or the putaway rule's suggestion), the cost shown with landed costs. Blind receiving hides the ordered quantity from the receiver until the lines are handed in. Totals and discrepancies show before posting.
* **Discrepancy review**: lines over or under the order, a price or unit difference, a short shelf life, a rejected amount: each listed with what the company's rules say (allowed, needs a buyer, refused) so nobody finds out at the invoice.
* **After posting**: the note, the put-away list for the receiver, the discrepancy notice to the buyer and (optionally) to the vendor, and a short printed or PDF goods received note.

### 3.2 Configuration (everything above is a setting)

Per company, overridable per vendor and per item category where it makes sense:

* Over-delivery tolerance (percent or quantity) and under-delivery handling (leave open, or close short with a reason after so many days); what happens beyond tolerance: refuse, or ask a buyer.
* Whether receiving is allowed without an order, for whom, and up to what value.
* Blind receiving; scanning required; delivery note number required; photo required for rejects; temperature and seal fields shown for chosen item categories.
* The location goods are received into (by branch), whether put-away is needed, whether receipts wait for a second person above a value.
* Minimum shelf life on arrival (days or percent of the item's shelf life), for retail and for chosen customers.
* Rejection reasons and their disposition (back to the vendor, quarantine, damaged, scrap), each with whether it raises a vendor return or a claim.
* Landed costs: the charge types (freight, duty, excise, clearing, insurance), how each is shared (by value, quantity, weight, volume), and whether it is entered on the receipt or later.
* Which unit conversions are allowed at the dock.
* Notifications: who is told of a short, over or rejected delivery.

### 3.3 Data (outline)

* `rgns` gains the location received into, a dock, the driver and the plate, seal and temperature, the order of receipt mode (against an order, against several, without an order), a blind flag, an approval state and the person who agreed; `rgn_orders` links one note to several orders; `rgn_lines` gains the unit as delivered and its size, the bin, the disposition of rejected goods and the reason code, an over-delivery decision, the landed cost taken at receipt and a line for each excise stamp range.
* `receiving_settings` and `receiving_reasons` (the settings above and the rejection reasons with their dispositions); vendor and category overrides in `receiving_rules`.
* Attachments for the delivery note and the damage photographs use the existing file store.
* Posting stays one transaction: one ledger movement for each accepted line into the chosen location and bin with its batch, one movement for stock sent to quarantine or damaged locations, a vendor return started for goods that go back, the order's counters, the journal that feeds the books, and the history of the note.

### 3.4 Liquor and other regulated goods

* Receiving by the case and by the bottle through the item's own units; litres and strength kept on the item so that litres of pure alcohol can be reported.
* Batch and best-before always; expiry rules by item category.
* Excise and import duty as landed cost charge types; duty-suspended (in-bond) stock as a location kind or a stock status that cannot be sold until released, with the release recorded.
* Excise or duty stamp serials captured as ranges on the receipt line and cleared when sold or destroyed (a later slice; it is a register, not a stock quantity).
* Returnable containers as ordinary items with deposits, received and returned by the same note.

## 4. Order of work

1. The Stock levels button becomes the door to the real receipt; the worksheet is rebuilt for several orders, units, location and bin, scanning and blind receiving.
2. Rejections with dispositions, quarantine, and returns started from the dock; photographs and the discrepancy review.
3. Tolerances by vendor and category, approvals, receiving without an order by policy, minimum shelf life.
4. Landed costs taken at receipt, with the charge types and sharing rules; duty-suspended stock.
5. Excise stamps register, returnable containers, vendor notices and the printed goods received note.

Each slice ships with its settings screen, the guide chapter, and unit, database and browser tests.

## 5. What was built, and what was left out

1. **Door and worksheet.** The start screen of orders waiting for goods (also from an item on Stock levels); the place goods go into (default, the company's receiving place, or the note's own); other units at the dock converted on the server; the bin for each line; blind receiving (the quantities are not sent to the page); settings under Settings, Inventory, Receiving goods (`receiving_settings`).
2. **Refusals.** `receiving_reasons` (a company's own list, each with what happens to refused goods: back to the vendor, or destroyed with a claim); goods held for inspection go to a holding place; the check before posting (`src/lib/rgn-review.ts`) shared by the form and the server.
3. **Rules and approvals.** Extra allowed and shortest life by vendor, category or both (`receiving_rules`); over-delivery refused or sent to a second person; a value limit; the status `awaiting_approval` with the reasons, `rgn:approve` and send-back; goods with no order by an order made at the dock (`rgn:no_order`); one delivery across several orders as notes of one group, the delivery note being received once for each order.
4. **Landed costs and bond.** Charges listed on the note (`rgn_charges`) become landed cost drafts when it is posted, so the existing rule for posting them (another person) and the existing spreading by value or quantity apply; excise duty added as a kind; goods in bond go to a bonded place that does not sell.
5. **Stamps, containers, notices, print.** `excise_stamp_ranges` and the register with counting off; the category of returnable containers and the list of what each vendor holds; the vendor email as an editable template; the printed goods received note.

7. **Vendor performance and phone photographs.** `/admin/vendors/receipts/performance` lists each vendor that delivered in a period (default the last 90 days) with three shares: lines refused, deliveries that came after the date the order was wanted (with the most days late), and order lines closed with less than was ordered. Counts are of lines and deliveries, never of quantities, because units differ between items. A share with nothing to count is left out. Reads need `rgn:read`; the period is checked on the server and the list is paged by vendor name. A photograph over 400 KB is shrunk on the phone to at most 1600 pixels on its longer side as a JPEG before it is sent (`src/components/ui/shrinkImage.ts`); the server checks whatever arrives as before, and anything that cannot be shrunk goes up as it was.

6. **Added afterwards.** One worksheet for several orders (`DeliveryWorksheetClient`: one header shared by a part for each order, each saved as its own note in one group, posted in turn); photographs and papers kept with a note (`rgn_attachments`, using the vendor file store with its content check and virus scan); temperature and seal on the note with a warmest-allowed limit; refusing goods only with a file attached when the company asks; spreading a charge by weight or volume from the item cards; and the vendor's advance notice (`po_asns`, declared in the vendor portal, shown to the clerk, closed when the note with that delivery note number is posted).

Left out on purpose, and why:

* **A delivery as a document of its own.** The worksheet writes one note per order and links them by a group; there is no separate "delivery" record above the notes. The notes of one delivery are posted together or not at all (`RgnService.postDelivery`: one transaction, each note posted in a savepoint). If one stops for a rule or a missing batch, nothing is posted and the message names the order; if one needs a second person, that note alone is handed in, with its reasons, and the others stay drafts.
* **A scan of the delivery note read by machine.** Nothing is read out of the files. A reading would only be a claim to check against the order (section 17 of the project rules) and needs a chosen service, with its cost and its keys; that choice is the owner's.

* **Releasing goods from bond as a single step.** Release is a stock transfer out of the bonded place plus the duty entered as a charge on the note.
* **Putting the stamps on sale.** The register counts stamps used and destroyed by hand; it is not tied to the till or to each sale.
