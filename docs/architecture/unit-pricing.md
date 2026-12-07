# Prices for each unit of an item (carton pricing)

Status: design written 2026-12-06; decisions D1 to D5 taken the same day (section 12). UP-1 to UP-3 are built (section 13); UP-4 (the shop) is designed and built in [unit-pricing-shop.md](./unit-pricing-shop.md). Part of the [pricing module](./pricing-module.md) (its section 3.1 lists "unit-of-measure price" as a price source that does not exist yet) and the follow-up to the barcode work in [the item card](./item-card.md) section 13.

## 1. The problem

A shop sells a tin of tea for 120, and a carton of 12 tins for 1,300 (the carton is cheaper than 12 tins). A cashier scans the carton's barcode. Today the till adds 12 tins at 120 and the sale comes to 1,440. The shop has no way to say the carton costs 1,300, because there is nowhere to put that number.

## 2. What exists today (read from the code, 2026-12-06)

| Part | What it does now |
|---|---|
| Items and units | An item has one base unit and other units (`product_units`, each with `qty_per_base`). A unit holds a size, not a price. |
| Price of an item | One standard price, for the base unit (`products.price`, `standard_price`). |
| Price lists | `price_list_lines`: one price per list and item, with quantity tiers and a floor. No unit. |
| The pricing engine | `resolvePrice` works per base unit. Its input (`PriceItemInput`) has no unit. Discounts, floors, rebates and tax all work on the base-unit price. |
| Quotes | A quote line can be typed in another unit with a typed price per unit. `convertLines` divides that price by `qty_per_base`, and the quote keeps the typed price and quantity (`entered_unit_price`, `entered_quantity`) and an exact amount, so 3 cartons at 1,300 is exactly 3,900. Nothing is stored; the price is typed each time. |
| Order lines | `order_items` already has `unit_id`, `unit_code`, `qty_per_unit`, `entered_quantity`, `entered_unit_price`. Credit note lines have the unit columns too. |
| The till and sales orders | `SalesOrderLineInput` has a quantity (in base units) and an optional typed price per base unit. No unit. A scanned carton becomes 12 base units. |
| Stock | Always in base units. Not affected by any of this. |

So the documents can already carry a line in a unit with its own price. What is missing is a stored price for a unit, and the engine reading it.

## 3. Principles

1. **The engine stays per base unit inside.** Discount rules, floors, margins, rebates, loyalty and tax all work on a base-unit price today and are tested. A unit price is turned into a base-unit price at the edge (price of one carton divided by pieces in a carton) and the rest does not change.
2. **A unit price is exact.** The carton's price is kept as set, to the cent. A line of 3 cartons is 3 times that, not 36 times a rounded piece price. The quote's `exact amount` mechanism is reused.
3. **No unit price means derived, and it says so.** An item with no price for a unit prices that unit at the base price times `qty_per_base`, as today. The trace says "derived from the piece price". Setting a unit price is always a choice.
4. **A unit price is a price like any other.** It needs the same permission to set (`products:set_standard_price`), it is recorded in the decision log with the old and the new value, and a price list can override it for a customer group in the same way it overrides the base price.

## 4. What is new in the database

* **`product_units.price`** (numeric 14,2, nullable: to the cent, as the item's standard price is): the standard price of one of that unit, in the item's own tax basis (the same basis as `products.price`). Null: derived. A check keeps it zero or more.
* **`price_list_lines.unit_id`** (uuid, nullable, restrict): the unit a list line prices. Null: the base unit, so every existing line keeps its meaning. The open-line unique index changes from (list, item) to (list, item, coalesce(unit, base)), so a list can hold one price for the piece and one for the carton. Quantity tiers on a line are counted in that line's unit.

* **A company setting, `unit_price_breaks`** ('none' or 'piece_breaks', default 'none'), in a small `pricing_settings` table (one row per company, versioned and recorded in the decision log like the other settings). See section 12, D2.

No existing column changes meaning.

## 5. How a price is chosen for a unit

For an item, a unit and a quantity. The engine already prefers a price list line to the standard price, and keeps doing so. What is new is a price for the unit itself, and how it meets the lists. That depends on the company setting of section 12 (D2).

**With "a carton price is the carton's price" (the default):**

1. A **price list line for that unit** in a list that applies (UP-3; scope, dates, priority and specificity as today). It is the price of one unit.
2. Otherwise, **the price set on the item for that unit** (`product_units.price`). Price lists' piece prices and piece breaks do **not** reach it: the carton price is the carton's price.
3. Otherwise, a **price list line for the base unit**, times `qty_per_base` (derived, as lists work today, with the line's breaks counted in pieces). The trace names the list and says "derived".
4. Otherwise, the item's **standard price** times `qty_per_base` (derived).

**With "count the pieces inside the cartons":**

1. A price list line for that unit, as above (a price a list gave the carton itself is final).
2. Otherwise the engine prices the **pieces** as it does today (a list's piece price and its breaks, else the standard price) and takes that as a share of the standard piece price. If the price set on the item exists, it is **scaled by that share** (a list or a break that makes pieces one sixth cheaper makes the carton one sixth cheaper). With no price set on the item, the carton is simply the pieces' price times `qty_per_base`, as in step 3 and 4 above.

Either way, the chosen price of one unit is divided by `qty_per_base`, **without rounding**, and handed to the engine as the per-piece standard price for that line. The engine already works the line total as that price times the quantity and rounds only the total, so 3 cartons at 1,300 is exactly 3,900. (A price typed on a quote keeps its own exact-amount mechanism.) Everything after that (discounts, floors, tax) is the engine as it is today.

## 6. How it meets the rest of pricing

* **Quantity tiers.** A tier on a list line counts the units of that line's unit (a carton line breaks at 5 cartons, not 60 pieces). A derived price uses the base line's tiers on the quantity in base units, as today. A price set on the item (`product_units.price`) has no tiers of its own; whether the lists' piece prices and breaks reach it is the company's choice (section 12, D2), so nothing is discounted twice unless the company chose that.
* **Discounts and promotions.** They apply to the base-unit price as they do now, so a 10% discount on a carton line is 10% off the carton price. Mix and kit rules count base units, unchanged.
* **Floors and margin.** The floor is per base unit. A carton price whose per-piece price falls under the floor is refused or flagged exactly as a piece price would be, with the same override permission.
* **Tax.** The unit price is in the item's tax basis, so the tax on a carton is the tax on the base price it converts to.
* **Rounding.** The unit price is held to the cent, the per-piece price to four places, and the line total to the exact amount, so a receipt never shows a carton at 1,299.96.
* **Cost and margin.** Cost is per base unit; a carton's margin is its price against 12 times the cost.

## 7. Where it shows

* **Item card: "Units and prices" box.** One row for each unit of the item: the unit, how many of the base unit it holds, the derived price, the price set (if any), and for people who may set prices, a field to set or clear it. A set price below 12 times the cost is flagged in words.
* **The till.** Scanning a carton code adds a carton line: "Carton of 12, 1,300", quantity in cartons, the quantity in pieces shown small. Tapping a tile still adds a piece. The line keeps its unit through to the order, the receipt and the stock issue (still in pieces).
* **Quotes and sales orders.** Choosing a unit on a line fills the price from section 5 instead of leaving it blank; a typed price still wins when the person may type one.
* **Price lists.** A list line has a unit (defaulting to the base unit).
* **Receipts and invoices.** Lines print in the unit sold ("2 × carton of 12 @ 1,300").
* **Credit notes and returns** of a carton line use the unit columns they already have.
* **The web shop** is in [its own design](./unit-pricing-shop.md) (decision D4 first left it out).

## 8. Security and safety

* Setting a unit price needs `products:set_standard_price`, is validated on the server (zero or more, to the cent, the unit must be one of the item's units), and is recorded in the decision log (`unit_price.changed` with old and new).
* A price typed at the till or on a quote keeps today's rules (permission, limits, floors, approval). A unit price is never taken from the browser: the browser sends the unit and the quantity; the server finds the price.
* Deleting a unit from an item that has a price set, or a price list line that names it, is refused with the reason (the unit is in use), as other references are.

## 9. Slices

Each slice ships with unit, database, API and browser tests (phone and desktop), the implementor guide, and the platform-modules entry.

| Slice | Contents | Gate |
|---|---|---|
| **UP-1 The price of a unit** | `product_units.price`; the engine chooses by section 5 steps 3 and 4 and carries the exact amount; the "Units and prices" box on the item card; the company setting for quantity breaks (D2) with its explanation on screen; decision log | A carton priced below 12 pieces totals exactly the carton price; an item with no unit price prices as before; every existing pricing test passes unchanged |
| **UP-2 Quotes, sales orders and the till** | `SalesOrderLineInput` gains the unit; the till adds a scanned carton as a carton line at its price; quotes fill the price on choosing a unit; receipts print the unit | Sale, receipt, stock issue (in pieces) and the books agree for a carton sale; a refund of a carton line returns what was paid |
| **UP-3 Price lists per unit** | `price_list_lines.unit_id`, the unique index, the list editor, resolution steps 1 and 2 | A customer-group list prices the carton on its own; a list with only a piece price still derives the carton |
| **UP-4 The shop** | Buying by the carton on the product page | Built: see [unit-pricing-shop.md](./unit-pricing-shop.md) |

## 10. What this deliberately does not do

* Prices per unit for kits and packages (they are sold whole).
* A different cost per unit (cost stays per base unit).
* Rounding a derived price to a "nice" number.
* Changing how stock, tax or discounts are calculated.

## 11. Decisions asked

1. **D1.** How far in the first release: price on the item then price lists, or both together.
2. **D2.** Whether a price set on the item has quantity breaks.
3. **D3.** A unit price below the floor or the cost.
4. **D4.** The web shop.
5. **D5.** Who may set a unit price.

## 12. Decisions taken (2026-12-06)

1. **D1: the price on the item first, then price lists.** UP-1 and UP-2 are built first (a price set on the item, used by quotes, sales orders and the till). UP-3 (a price for each unit in a price list) follows as a second release.
2. **D2: a company setting, "Quantity breaks on carton prices", with two ways of working. The default is the first.** A company chooses what suits it, and the screen explains each in plain words, with what it does to prices and when to use it, so nobody turns it on without knowing the effect. The words on the screen:

   * **A carton price is the carton's price** (default). *What it does:* when you set a price for a carton on an item, that is what one carton costs, however many are bought. The piece prices and quantity breaks in your price lists do not reach it. A customer group gets a different carton price only from a price list that names the carton itself, and that list counts cartons. *Example:* a carton of 12 is 1,300. Five cartons are 6,500, unless a price list says otherwise. *Use it when:* you want the carton price to mean what it says, with no extra discount that nobody chose. *What to expect:* the price on the till, on a quote and on the receipt is always the carton price times the number of cartons.
   * **Count the pieces inside the cartons.** *What it does:* the piece prices and quantity breaks in your price lists also reach cartons, by counting the pieces in them. Five cartons of 12 are 60 pieces, and if your piece price drops from 120 to 100 at 50 pieces, the carton price drops by the same share (one sixth), so each carton is 1,083.33 instead of 1,300. *Use it when:* your volume discounts are really on pieces and the carton price is only a convenient size to sell them in. *What to expect:* the price of a carton can fall as more are bought, without anyone choosing it at the till. Check your piece breaks before turning this on, and tell your cashiers, because two sales of the same carton on the same day can have different prices. Cartons with a price from a price list are not changed by this setting: the list's own breaks decide.

   Changing the setting affects prices from that moment on; documents already made keep their prices. The change is recorded with who made it, and the old way is kept in the record.
3. **D3: same as any price below the floor.** A carton price whose per-piece price is under the floor is refused at the till unless the person may override, and is flagged in words on the item card when set. Deliberate loss-leaders stay possible.
4. **D4: not now, then designed separately.** The web shop first kept selling in base units; buying by the carton in the shop was designed and built afterwards, in [unit-pricing-shop.md](./unit-pricing-shop.md).
5. **D5: the same permission as the standard price, nothing more.** `products:set_standard_price`. No approval step exists for standard-price changes today, so none is added; one for all price changes would be separate work.

## 13. As built (2026-12-06)

* **UP-1.** `product_units.price` (migration `0250`), the company setting `pricing_settings.unit_price_breaks`, the engine (`resolveUnitLine`, a pure function over the existing `resolvePrice`; `PriceItemInput.unit`), the "Units and prices" box on the item card, the Carton prices settings screen (`/admin/pricing/unit-prices`, with the full explanation of each way), decision-log entries `unit_price.changed` and `pricing.unit_price_breaks_changed`. A price set on the item is kept when the item is saved in its edit window, and a unit that has one cannot be taken away unseen.
* **How the engine does it.** The unit's price is divided by the pieces it holds and handed to the engine as the standard price of one piece, unrounded. The engine rounds only the line total, which is how 3 cartons at 1,300 are exactly 3,900. A line in a unit carries a `unit` entry on its price trace (`derived`, `set`, `scaled` or `list`) and a first step in words.
* **UP-2.** The order writer takes `items[].unit = { id, count }` (quantity stays in base units; the writer re-reads the unit's size and price and refuses a quantity that is not the count times the size), prices the line through the engine, works typed prices and discounts per carton, keeps the exact line total, and stores the unit on the order line (`unit_id`, `entered_quantity`, `qty_per_unit`, `entered_unit_price`). Sales orders, credit sales and invoices send `unitId` per line and have a Unit box; the till adds a scanned carton code as a carton line ("BOX of 12", "per BOX"). Quotes route a line in a unit through the same engine, so the price set on the item and the lists apply, and keep the engine's exact total.
* **UP-3.** `price_list_unit_lines` (migration `0251`), a table of its own: the existing piece-price lines, their editor, import, approval and price book are untouched. A carton price has the same approval gate as a piece price on a list in force (`set_unit_line` and `remove_unit_line` are released by the same approvals), the decision log (`pricing.unit_price_changed`, `pricing.unit_price_removed`) and the same reasons. Breaks count cartons. A list that holds only carton prices can be activated.
* **Where it differs from the design.** (1) D2 "piece_breaks" scales the item's price by the share the lists give the pieces; with no price set on the item the carton is priced as its pieces in both ways.
* **Added afterwards (2026-12-06).** (a) The price check screen takes a unit and shows the price of one and the total (`checkPriceAction`, `unit` on the result). (b) The price book prices each other unit of an item as a sale of one, with line discounts, and the export has a Units column (`BookRow.units`). (c) The list import has a `unit` column; its reading is a pure function (`readPriceLinesCsv`) and carton rows go through `setUnitLineGated` one at a time (the base rows go first; a carton row that needs approval is held like any other). (d) The quote editor's live price preview prices a line in a unit with the unit's price, so it shows what the save will use (before this it showed the pieces' price). (e) Discount rules were left counting the item's base unit, on purpose: stock, floors, mixes and conditions all count pieces, and rules that counted cartons for amounts alone but pieces for thresholds would disagree with themselves. What a rule does to a carton is said beside the reward on the discount form, and a discount typed on a line is per carton.
* **Tests.** Pure (`unit-price.test.ts`: exact totals, both ways, lists with breaks counted in cartons, floors), database (`unit-prices.integration.test.ts`, `unit-list-prices.integration.test.ts`, the cash sale and quote tests with cartons), actions, and the browser (`e2e/item-card.spec.ts`: the item card box, a scanned box at the till at its own price, the settings screen, a carton price in a list).

## 14. Follow-up: units on the till tiles (2026-12-07)

* **Why.** The till added a carton only when its barcode was scanned; tapping a tile always added a piece.
* **Setting.** `cash_sale_settings.sell_other_units` (migration 0256), off by default, edited with the other counter settings (`TillSettingsService`). Off means pieces only.
* **Tiles.** `CounterCatalogueService.withUnits` reads, for a whole page in two queries, the item's `product_units` that hold other than one base unit (smallest first, with their own price when they have one) and the base unit's code. It runs only when the setting is on; otherwise a tile has no units and the screen shows none.
* **The cart.** A cart line of such an item carries `choices` (the base price, the base unit's code and the units). `changeUnit` (`src/lib/till/cart.ts`) moves a line to another unit or back to pieces: the list price follows (`unitListPrice`, `src/lib/till/units.ts`), a typed price or discount is dropped, and a line that lands on an existing line of that unit joins it.
* **Off is enforced on the server.** `priceCashSaleAction`, `completeCashSaleAction` and `sendTillPromptAction` refuse a line with a unit while the setting is off; a scanned unit code returns `refusedUnit` and adds nothing. The van and other selling points are not affected.
* **Tests.** Unit (`cart.test.ts`, `units.test.ts`), database (`counter-units.integration.test.ts`: no units by default, units smallest first with their price, a unit of one piece left out, the setting saved and refused when not a yes or no, a scanned box code refused when off and added when on) and browser (`e2e/till-units.spec.ts`, `e2e/item-card.spec.ts`, desktop and phone).
