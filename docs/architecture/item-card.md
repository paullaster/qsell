# The item card

Status: design, written 2026-12-05. IC-1 to IC-5 are built (sections 12 to 16).

## 1. What this is for

One page per item that tells a person everything about it that matters to stock, cost and price, and lets them change it. In Business Central this is the Item Card with its fact boxes. Today the nearest thing is the product edit modal: a good form, but it reads nothing live. It cannot say how many are on hand in each place, what is promised, what is on order, what the item cost last time, which discounts touch it, or where it sits in the warehouse.

## 2. What exists today

| Need | Where it is now |
|---|---|
| Item fields | `products` (nine tabs in `AdminProductModal`, shown as a modal at `/admin/products/[id]`) |
| Stock by place | `stock_balances` per location, read through `StockAvailability` |
| Promises | `stock_reservations` (reservation ledger) |
| Bins and batches | `stock_bin_balances`, `stock_lots` |
| Movements | `stock_movements` (the Ledger screen lists them for all items) |
| Cost | one moving-average figure, `products.cost_price`; each movement freezes its own `unit_cost` |
| Posting | finance has product posting groups and general posting setup, but no product is assigned to a group and posting does not read one |
| Discounts and prices | `discount_rules` and `price_lists` / `price_list_lines`, each naming the products it covers in its scopes |
| Reorder | one number, `products.low_stock_threshold` |
| Barcodes, item references | nothing |
| Vendor of an item | nothing on the item (vendor contracts and purchase orders carry products, but the item does not point back) |

## 3. The card

A full page at `/admin/products/[id]/card`. It is a route of its own (not `/admin/products/[id]`) because that address is intercepted into the edit modal on a soft click, and the card must open the same way from every screen. The product list has an Item card link on each row. The edit modal stays for quick edits from lists and from other screens, and the card's Edit item button opens it over the card (`?quick=1`); on save the card reads every box again. The page has three parts.

1. **Header.** Name, item number, picture, whether it is active, sellable and on the web shop, and the figures people look at first: on hand, available, on order.
2. **The form**, in groups, not nine tabs: General, Stock handling, Costing and posting, Prices and discounts, Replenishment, Barcodes and references, Packaging, Description and media, KRA eTIMS. Each group saves on its own with the version check the other settings screens use, so two people editing different groups do not collide.
3. **Facts beside the form** (below it on a phone):
   * Stock by location: on hand, reserved, unavailable, available, and the same by bin when the location uses bins.
   * Batches with the next expiry.
   * On purchase orders (ordered, received, still open) and on sales orders and quotes.
   * Cost: current average, last receipt cost, last vendor.
   * Discounts and price lists that cover it, with their dates.
4. **Related lists** as tabs: Movements, Documents (where it appears), Bins, Batches.

Everything that can be read is read on the server, in parallel, and handed to the page as un-awaited promises, so the form shows first and each fact box fills as its query returns.

## 4. What is new in the database

Kept small and each piece separate.

* **`item_barcodes`** (company, product, optional unit, code, kind, is_primary). One code means one item and unit in a company (unique index). Codes are text, never numbers, so leading zeros survive. Lookup by code is an index read.
* **`item_vendors`** (company, product, vendor, vendor item code, vendor barcode, last cost, lead time days, is_preferred). One preferred vendor per item (partial unique index). This is the Business Central "item vendor" and the source of the reorder suggestion.
* **Replenishment on `products`:** `reorder_point`, `reorder_max`, `safety_stock`, `lead_time_days`, and the same four per location in **`item_location_settings`** (company, product, location, the four numbers). The existing `low_stock_threshold` is kept and shown as the reorder point until a person sets a real one.
* **`products.product_posting_group_id`**, nullable, pointing at the finance product posting group. See section 6.

No existing column changes meaning. No new write path for stock: nothing on the card writes balances.

## 5. Facts: how they are read

All reads go through the existing readers, never straight from the tables the old counters live in.

* Stock by location and bin: `StockAvailability` and the bin balances.
* Promises: the reservation ledger.
* On order: purchase order lines (ordered less received), sales order lines not yet issued.
* Movements: `stock_movements`, paged by id with a keyset cursor, newest first.
* Each fact box is its own server action with its own permission (`inventory:read` for stock, `products:read` for the rest) so a person who may not see cost does not get it by opening the card.
* Cost and margin figures need `products:cost_read` if that permission exists; if it does not, adding it is part of slice 1 and the built-in roles that read cost today keep it.

## 6. Costing and posting: the honest position

* The system costs by company-wide moving average. The card shows that, and the last receipt cost, and says so in words. It does **not** offer FIFO or standard cost: the ledger does not do them, and a setting that changes nothing is a lie on a screen. Lot or location costing is a separate design (bins document, section 18).
* The finance posting groups exist but posting does not read them. Adding a picker that does nothing would break the project's own rule against decoration. So slice 5 first makes posting read the item's product posting group (falling back to today's company-wide accounts when the item has none, so nothing changes for anyone who does not opt in), with its own tests against the books, and only then shows the field on the card. This needs the finance owner's agreement: it touches what reaches the general ledger.

## 7. Discounts

Decided 2026-12-05: a person creates a discount from the card, and the card shows every discount that reaches the item.

* **Showing.** Every live or draft discount rule whose target reaches the item (named, through its category chain, brand or product group, "every product", or through a slot of a deal or a gift) and every price list with a line for the item, each with how it reaches the item, its state and its dates. The matching is the sale's own (`targetMatches`), so the card and a sale never disagree about what a rule covers.
* **Creating.** "New discount for this item" opens the existing discount form with the item already named in its target (`/admin/pricing/discounts/new?product=<id>`). The rule is made by the same service, with the same checks, approval and decision log as any other; the card does not get a second way to make one. Needs `pricing:manage`. This is slice IC-6.
* **Changing or stopping** a discount stays on the discount's own screen (the card links to it). Two screens editing one rule would let them drift.

## 8. Security

* Every action checks its permission on the server; every query is scoped to the company.
* Barcodes and vendor codes are validated on the server (length, characters, uniqueness in the company).
* The card never trusts an id from the browser: the item is read by id inside the company, a missing or malformed id shows the not-found page.
* Changes to replenishment, barcodes, vendors and posting group are written to the decision log with who, when, the old value and the new.

## 9. Slices

Each slice ships with unit, integration, API and browser tests (phone and desktop), the implementor guide, and its platform-modules entry. A slice is not done until they pass.

| Slice | Contents | Gate |
|---|---|---|
| **IC-1 The page and the facts** | The full page, header, grouped form (the existing fields, saved by group), stock by location and bin, batches, on order, cost, covering discounts and lists, Movements tab. Read-only facts, no new tables | Opens in under 300 ms to first paint on a 20,000-item catalogue; every fact equals what the Ledger and the reports say; a person without cost permission sees no cost |
| **IC-2 Barcodes and references** | `item_barcodes`, add and remove on the card, scan lookup in the till, in receiving and in counts | A code finds one item and unit; a repeated code is refused in words; leading zeros survive |
| **IC-3 Replenishment** | The four numbers per item and per location, preferred vendor and `item_vendors`, a "needs reordering" list from them | The list agrees with a hand count on a seeded set; nothing writes stock |
| **IC-4 Where-used and documents** | The Documents and Bins tabs, quotes and orders that carry the item | Paged by keyset; no query reads a whole table |
| **IC-5 Posting group** | Posting reads the item's product posting group; the card field | Books balance; an item with no group posts exactly as before; a posting test per kind of movement |
| **IC-6 Discounts from the card** | The discount form opens with the item named; the card lists what is made | A rule made from the card is the same as one made from the discounts screen, and appears on the card at once |

## 10. What this deliberately does not do

* Variants (size, colour). The catalogue has none today and they change every document line; separate design.
* Serial numbers.
* Standard cost, FIFO and landed-cost layers in the ledger (bins document, section 18).
* Editing discounts or price lists from the item.

## 11. Decisions (taken 2026-12-05)

1. **Posting group (slice 5):** agreed. Posting reads the item's group and falls back to the company-wide accounts when the item has none.
2. **Discounts on the card:** a person can create a discount from the card, and the card shows every discount linked to the item (section 7).
3. **Per-location reorder numbers (slice 3):** yes, per item and per location.
4. **Cost visibility:** a permission of its own, `product_costs:read`, given to every role that can read products today, so nobody loses sight of cost and a company can take it away from a role.

## 12. Slice IC-1 as built (2026-12-05)

* `src/lib/item-card.ts`: the shapes, the open-quantity, availability, discount-reach and expiry rules (pure, unit tested).
* `src/server/domains/item-card/facts.ts`: seven readers, each company-scoped and one or two queries however much the item holds; the item ledger is paged by movement number.
* `src/server/domains/item-card/actions.ts`: one action per box, each with its own permission. Stock boxes need `inventory:read`, bins need `stock:bins_view`, the header and discount box need `products:read`, and cost needs `product_costs:read` (migration `0244_item_card_permissions`, which grants it to every role that has `products:read`).
* The page `app/admin/products/[id]/card/page.tsx` draws its frame at once; each box waits only for its own answer; a missing item shows the not-found page.
* Tests: unit (`item-card.test.ts`), database (`facts.integration.test.ts`: places, promises, unsellable places, deleted and unknown items, another company, open orders only, cost, paging with no repeats or gaps, discount reach) and browser (`e2e/item-card.spec.ts`, desktop and phone).
* Not in this slice: barcodes, replenishment, the posting group, the Documents tab, creating a discount from the card (the button is shown to people with `pricing:manage` and goes to the discount form; naming the item there is IC-6).

## 13. Slice IC-2 as built: barcodes (2026-12-05)

* **Table `item_barcodes`** (migration `0245_item_barcodes`): company, item, optional unit, code, kind, main flag, note, who made it. A code is unique in a company; at most one code of an item is its main one (partial unique index); the code is checked in the database as well (`^[A-Z0-9._/-]{1,48}$`).
* **A code is text**: kept with leading zeros, in capitals, without spaces. The kind (EAN-13, EAN-8, UPC-A, GTIN-14 or own code) is worked out from the digits by the server (`src/lib/barcodes.ts`), never taken from the browser. A code of 8, 12, 13 or 14 digits must end in the right GS1 check digit; the refusal names the digit it should be, because a wrong one is nearly always a typing slip.
* **A code stands for a unit.** A carton of twelve can have a code of its own that names the carton unit. The unit must be the item's base unit or one of its other units (checked in the service). The scan lookup returns the item, the unit and how many base units it holds. The till, receiving and counts carry the scanned unit into the line (section 14): a carton code adds the carton's quantity in the base unit. The till still prices per base unit: the catalogue, the price lists and the pricing rules hold one price per item for its base unit, so there is nowhere to hold a carton price. A carton price is a pricing feature (a price for each unit of an item, read by the pricing engine for the shop, quotes, orders and the till), not an item card one.
* **Rules the service keeps:** at most 20 codes per item; a code held by another item is refused in words naming that item (and saying so when that item is in the trash); the first code of an item is its main one; removing the main one promotes the oldest left, so a labelled item always has a main code; a deleted item is not found by its code.
* **Scan lookup.** Every list of products (`tableSource` over `products`, so every picker, present and future) , the till's tiles, the admin product list (`useScannedProduct`: once typing stops, a code-shaped search is asked of the server and the item it stands for is shown) and the public shop's search (`scannedBarcodeInShop`, for live products only) also find an item by an exact barcode typed or scanned into their search box. Exact, not "contains". `findItemByCodeAction` answers a code with the item and unit, or with nothing for a code nobody holds (never a refusal).
* **Permission:** `item_barcodes:manage`, given to every role that can change products (migration and seed). Looking a code up needs `products:read`.
* **Every change is in the decision log** (`barcodes.added`, `barcodes.removed`, `barcodes.made_main`).
* **Tests:** unit (`barcodes.test.ts`, `actions.test.ts`), database (`barcodes.integration.test.ts`: leading zeros, kinds, check digits, duplicates across items and case, main code rules, units, deleted items, the limit, the decision log, another company, the database's own check, the till and lists finding a scanned code) and browser (`e2e/item-card.spec.ts`: add, refuse a mistyped code, refuse a repeat, remove).
* **Not in this slice:** label printing, and a "make a code for me" for shops with no codes of their own.

## 14. Slice IC-3 as built: reordering and vendors (2026-12-05)

* **Tables** (migration `0246_item_replenishment`). Different from section 4: the numbers live in one table, `item_replenishment`, with an optional place, not in columns on `products` plus a second table. A row with no place is the item's own numbers and a row with a place overrides them for that place; one partial unique index each keeps one row per item and one per item and place. This leaves `products` untouched (it has no company, and the old low-stock check refers to it). `item_vendors` holds the vendor, the vendor's item code and barcode, the last cost, lead time, smallest order and a preferred flag.
* **Rules in the database**: numbers are zero or more; the most to hold is zero or not below the reorder point; lead time is 0 to 365 days; an item has a vendor once; one preferred vendor per item (partial unique index); a vendor's item code is unique within the vendor, so a code names one item there.
* **Inheritance**: a number left blank at a place is taken from the item; a blank reorder point falls back on the old `low_stock_threshold`. A reorder point of zero that a person sets is kept (zero is not blank).
* **The verdict** (`src/lib/replenishment.ts`, pure and unit tested): needs ordering when available plus on order is at or below the point; the suggestion is the maximum less that position, or the point plus the safety stock when no maximum is set, never less than one.
* **Vendor line vs lead time**: on the reorder list the preferred vendor's own lead time wins over the item's.
* **List**: `needsReordering` reads up to 500 items with a reorder point at a time, in item order, with a cursor; balances, open order lines and preferred vendors are fetched for the whole step at once, so the cost does not grow per item. A place with its own numbers is judged by what sits at that place. Purchase orders carry no receiving place, so what is on order counts against the item as a whole only; this is said in the guide.
* **Permission**: `item_replenishment:manage`, given to every role that can change products (migration and seed). Reading the numbers needs `products:read`, the list needs `inventory:read`.
* **Decision log**: `replenishment.changed` (old and new numbers), `item_vendors.added`, `changed`, `removed`, `made_preferred`.
* **Screens**: the "Reordering and vendors" box on the card, and `/admin/inventory/reorder` (Items to reorder), registered in the navigation and for platform SEO.
* **Tests**: unit (`replenishment.test.ts`, `actions.test.ts`), database (`replenishment.integration.test.ts`: numbers, refusals, places, old low-stock fallback, on-order, promised stock, excluded items, preferred vendor, vendor code clashes, another company, the database's own checks) and browser (`e2e/item-card.spec.ts`).
* **Scan on counts and receiving**: `ScanBox` (one shared component) finds the item by its code and each screen decides what to do (`src/lib/scan-lines.ts`, unit tested). A count adds the scanned quantity to the item's one line, offers an item that is not on the sheet as "another product" for the person to confirm, and leaves an item on several lines (a bin each) to be counted on the line the person means. A goods-received note adds it to the "Arrived" figure of the one order line of that item, and says so when the item is on no line or on two. Nothing is kept until the person saves.
* **Not in this slice**: creating a purchase order from the list, minimum order rounding, seasonal numbers, and on-order by place.

## 15. Slice IC-4 as built: the Documents tab (2026-12-05)

* **What it lists**: sales orders, quotes, purchase orders, stock transfers, stock counts, credit notes, deliveries and returns to vendors that carry the item, newest first, with the document's total of the item in the base unit. Invoices and cash sales are not listed apart: a credit invoice or a till sale is the sales order it was made from, which is listed. The credit note index on the product came with migration `0249`.
* **How it is read**: one query, each kind read on its own down to one page and the few rows merged, so no kind reads more than a page however long the item's history is. The cursor is the document's time to the microsecond plus its kind and id, compared in byte order in every branch and in the merge, so documents made at the same instant are neither repeated nor lost.
* **Indexes** (migrations `0247_item_document_indexes` and `0249`): `order_items`, `sales_quote_lines`, `purchase_order_lines` and `credit_note_lines` had no index on the product; they have one now. The other line tables already had one.
* **Company scope**: quotes, purchase orders and stock documents are read inside the company. Sales orders carry no company of their own in this system, so they are found by the item alone, as the item itself is.
* **A quote has no page to link to** (it opens from the quotes list), so its number is plain text.
* **Tests**: unit (cursor, links, status words, action), database (all five kinds together, one document with two lines, paging across documents made at one instant, another item and another company, a made-up cursor) and browser (the tab, its empty state, layout on phone and desktop).

## 16. Slice IC-5 as built: the posting group (2026-12-05)

* **Column**: `products.product_posting_group_id` (migration `0248_item_posting_group`), nullable, restrict on delete, with a partial index. Null means the company's default product group (`finance_settings.default_product_group`).
* **What reads it** (everything that used the default product group for an item):
  * stock changes (`InventoryPostingService.postRow`): stock, cost of sales, adjustments and clearing accounts of the item's group;
  * stock go-live: the opening stock is one line per group against one offset (`stockValueByGroup`); a group of another company counts as the default;
  * stock reconciliation: the balance of the stock accounts of the default group and of every group in use against the shelves;
  * vendor invoices and credit memos: stock lines are cleared group by group (`postingPlan` keys stock by group), so each group's clearing account is cleared by what went into it;
  * cash sales and credit invoices: the sale's income is shared over the groups' sales accounts by line value, to the cent (`allocateCents`, largest remainder, earlier first on a tie);
  * credit notes: returns debited to the groups of the goods credited, shared by the value of the credit note's own lines (so returning a food item debits the food group's returns account, not a share of the whole order);
  * readiness of sales and stock: checks every group in use, naming the group and the account missing.
* **Nothing to change for discounts**: a sale is posted net of its discounts (no posting uses the sales discount account; only reports read it), so there is no discount entry to split. Service charge and tax are not item income and have no group.
* **How income is shared**: by each line's value without tax, worked out from the item's own tax rate (a tax-inclusive price is divided by one plus the rate), so goods taxed at 16% and goods at 0% share the income by what they earned. The order does not keep tax by line, so an item with no rate of its own, or whose rate changed since the sale, counts at its value as it stands; the total is always exact to the cent.
* **Changing the group**: needs `posting_setup:edit` (finance), not just product editing. A group is refused unless it has an account for every purpose it will be asked for. Once stock is in the books the item's stock value (units on hand times cost, the same figure the stock events use) is moved from the old group's stock account to the new one's by a journal posted in the same transaction as the change (`stock_reclassification`), with the item's row locked so nothing changes its stock in between; nothing moves when both groups share an account, and a closed period refuses the whole change. The change waits only while changes to the item's stock are still waiting to be posted, since the value could not be agreed with the books then. Before stock goes live it can change freely.
* **Tests**: unit (`item-groups.test.ts`, `supplier-invoice.test.ts`, the sale and credit-note line builders, `item-posting.test.ts`, actions); database (`inventory-posting.integration.test.ts`: every kind of stock change posts to the group's accounts, a group half set up fails with the reason and posts once fixed, go-live opening by group; `sales-posting.integration.test.ts`: an order of two groups credits two accounts and balances, an order with no group posts one line as before, readiness names the group; `posting-group.integration.test.ts`); browser (`e2e/item-card.spec.ts`).
* **Also tested end to end**: a vendor invoice and a vendor credit memo of an item in a group clear that group's account; a credit note of goods in a group debits that group's returns account, of goods with no group the default one, and of both each its own share (`credit-notes.integration.test.ts`). An order or credit note whose items are all in one non-default group posts to that group's account alone: the first version of the split ignored that case and posted to the default account, which these tests caught.

## 17. Follow-up: gaps closed after IC-5 (2026-12-05)

* **Barcode search** in the admin product list and the public shop (section 13).
* **Documents tab** lists credit notes, deliveries and returns to vendors as well (section 15).
* **Draft purchase orders from the reorder list** (`ReorderOrderService`, `makeReorderDraftsAction`, permission `purchase_orders:create`). The server recomputes what is needed from the reorder list for the items chosen; the browser sends only item ids and a category. One draft for each preferred vendor, priced at the vendor's last cost (or the item's cost), sized up to the vendor's smallest order, at the item's tax rate, expected on today plus the longest lead time. An item already on a draft order to that vendor is left out, so the action is safe to repeat. Items that cannot be ordered are returned with a reason in words, never silently dropped. Tests: `reorder-orders.integration.test.ts` and the browser test of the reorder list.
* **Own codes and labels.** `ItemBarcodeService.generate` makes an EAN-13 in the GS1 in-store range (`20` plus ten random digits plus the check digit, `internalCode`), added through `add` so every rule holds, retried on the rare clash. The labels page (`/admin/products/[id]/labels`) draws EAN-13, UPC-A and EAN-8 from `src/lib/barcode-bars.ts` (pure; the digit tables are checked against the standard's relations: the right set is the left inverted, the second left set is the right read backwards, and UPC-A is EAN-13 with a leading zero) as SVG rectangles, so it draws the same on screen and on paper. Code 128 and Code 39 for other own codes are not drawn: their text is printed instead, which is why made codes are always EAN-13.

## 18. Follow-up: the prices box (2026-12-06)

* **What was missing.** The card showed carton prices, the cost box and the lists that reach the item, but not the item's own selling price, its standard price, or what a branch or a route pays.
* **The box.** `PricesBox` is the first box of the Overview tab and has its own action, `itemPricesAction` (`products:read`). It shows the selling price, the standard price (saying so when it only follows the selling price) and the cost price, each with the margin on the price without tax (`marginOn`, `src/lib/item-prices.ts`), then one line for each price list that has a current line for the item and is limited with `in` to branches or routes.
* **Cost.** The same action asks for `product_costs:read` itself and sends `cost: null` when the person lacks it, so cost and margin never reach a browser that may not see them. The card shows neither, not a zero.
* **How a list is read.** `ItemFacts.prices`: one query for the item, one for its open lines in active and draft lists of the company, then branch, group, customer and route names in one query each, only for the ids the lists name. A route in a price list is a code typed by a person and the engine compares it as written, so the card matches it to a route by code ignoring case and shows the code as written when no route has it. A list limited with `not_in`, one with neither a branch nor a route, a retired list and a closed line are left out.
* **Not here.** Which price wins for a sale (the engine's specificity order and the price check do that), and carton prices of a list (the Units and prices box).
* **Tests.** Unit (`item-prices.test.ts`, `actions.test.ts`), database (`prices.integration.test.ts`: own prices, cost withheld, branch, route by code in either case, other limits, left-out lists, draft, missing and deleted items, another company) and browser (`e2e/item-card.spec.ts`, desktop and phone, with a seeded item `Place tea`).

## 19. Follow-up: HS codes and the codes KRA gave (2026-12-07)

* **Data.** `products.hs_code` and `categories.hs_code` (migration 0253), digits only, null when none, each with a check that it is four to ten digits. A sub-category is a category with a parent, so it has its own column. The rules (`normalizeHsCode`, `formatHsCode`, `effectiveHsCode`) are in `src/lib/hs-code.ts`; the catalog service normalises on create and update and refuses a bad code in words, and the forms check first with the same function.
* **Which code applies.** The item's own, else the nearest category up the chain (`categoryChain`) that has one. The card says when it comes from a category.
* **The box.** `CodesBox` (`itemCodesAction`, `products:read`, `ItemFacts.codes`): the HS code, and the item codes of the item's `etims_items` rows that are not deleted, the company's first then each branch's. The KRA part is left out when the item has no registration. Nothing is edited on the card.
* **Not done.** The product import file has no HS code column yet; the eTIMS item classification code of a registration (`item_class_code`) is a different code and is unchanged.
* **Tests.** Unit (`hs-code.test.ts`), database (`codes.integration.test.ts`, `catalog/hs-code.integration.test.ts`) and browser (`e2e/item-card.spec.ts`, `e2e/hs-codes.spec.ts`).
