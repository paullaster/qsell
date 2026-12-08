# Buying by the carton in the web shop

Status: design written 2026-12-06; decisions W1 to W5 taken the same day (section 11); SH-1 to SH-4 built (section 13). This is UP-4 of [unit pricing](./unit-pricing.md), which left the shop out on purpose (its decision D4). Cartons, their prices on the item and in price lists, and the order writer's handling of a carton line are built; this note is only about the shopper's side.

## 1. The problem

A shop sells a tin of tea for 120 and a carton of 12 tins for 1,300. At the till, on a quote and on a sales order a carton is sold at 1,300. On the web shop a shopper who wants a carton must type 12 as the quantity and pays 1,440, and the shop never tells them a carton is cheaper. A shop that sells to small traders, caterers and households that stock up loses the sale to a competitor that shows the carton.

## 2. What exists today (read from the code)

* **Cart.** The browser keeps lines of product id and quantity (`qsell_cart_v2`); a signed-in shopper's cart is also kept on the server (`shop_carts.lines`, `cleanCartLines`). Both treat a product as one line: `cleanCartLines` drops a second line for the same product and `mergeCartLines` keeps the larger quantity per product. Quantities are in the product's base unit.
* **Price shown.** `withShopPrices` asks the pricing engine for each product at the quantity in the cart (or the minimum order quantity). It knows nothing of units.
* **Checkout.** `BasketItem` is `{ productId, quantity }` (or a package line). The basket preview (`previewShopBasket`) and the order writer price the basket the same way. The writer already accepts `items[].unit = { id, count }` from the counter and quotes, re-reads the unit's size and price, and refuses a quantity that is not count times size. The shop does not send it.
* **Stock.** Reserved in base units when the order is placed. Available stock, minimum and maximum order quantities are all in base units.
* **Weight for delivery.** The basket preview multiplies the product's weight by the base-unit quantity. `product_units.weight_kg` exists (the weight of one carton) and is not used here.
* **Emails and tracking.** The order email prints `item.quantity`, which is in base units. A carton line would read "12" beside the price of one carton.
* **Which units exist.** An item's units are in `product_units`. Nothing says whether a unit may be offered to the public: a unit made for buying (a pallet from the supplier) would be offered to shoppers the moment the shop listed units.

## 3. Principles

1. **The browser sends the unit and the count, nothing else.** Size, price, total and stock are found on the server. A quantity sent along with a unit is ignored and worked out as count times size.
2. **A unit is offered in the shop only when someone chose to offer it.** A new flag on the item's unit, off by default, so nothing changes for any company until it is turned on.
3. **One price source.** The shop shows what the order will charge: the same engine, the same unit price, the same lists and settings (`unit_price_breaks` included) as the till and quotes.
4. **Stock moves in base units, always.** A carton reserves 12 tins. Nothing about stock, reservations, tax or the books changes.
5. **Nothing for a shopper who does not buy by the carton.** A product with no unit on offer looks and works as it does now.

## 4. What is new in the database

One column, migration 0252:

| Column | Meaning |
|---|---|
| `product_units.sold_on_web_shop` boolean, not null, default false | The unit is offered to shoppers on the web shop. The base unit is always offered and needs no flag. |

It can be set only on a unit that is not the base unit, and (a rule the server enforces, not a constraint) only when the item itself is shown on the web shop. Turning it off while carts hold the unit does not break them: those lines are removed from the cart with a plain notice the next time the cart is read (section 6).

The cart's stored lines (`shop_carts.lines`, jsonb) gain an optional `unitId`. No migration: a line without it is a line in the base unit, as every saved cart is now.

## 5. What the shopper sees

* **Product page.** Under the price, when the item has a unit on offer, a two-way choice: "Single" (the base unit's name) and "Carton of 12" (the unit's own name and size). Choosing the carton changes the price, the stepper (whole cartons only) and the line under the price: "1,300 for 12, 108.33 each". When the carton is cheaper than 12 singles, a second line says "Saves 140 against 12 singles"; when it is not cheaper, nothing is said. The choice is kept in the address (`?unit=`) so a link opens on the carton.
* **Product cards in lists.** Unchanged in the first release. A card has room for one price, and showing two would crowd the grid. (decision W4)
* **Cart and checkout.** A line says "Tea 250g, carton of 12" with the quantity in cartons and the pieces small beside it ("3 cartons, 36 tins"). The same product can be in the cart as singles and as a carton; they are two lines. Each line's total is exact (3 cartons at 1,300 are 3,900), as at the till.
* **Order confirmation, emails, tracking page, invoice, receipt.** The line reads "3 × carton of 12 at 1,300". These already print the unit where the order line has one; the order email, which prints a bare quantity, is changed (section 8).
* **Cart reminder email.** "× 3 cartons of 12" in place of "× 3". Its template variables are unchanged; only the text of an item changes.

Wording follows the project's rule: no banners, no "Great choice", no repeated price. A saving line appears only when there is a saving.

## 6. How it works

### 6.1 Reading the shop (catalog)

`PublicProduct` gains `units`: the units on offer, each `{ id, code, name, qtyPerBase, price, perBase, saving }`. They are read in one batched query for all products on the page (`inArray`), never one per product. `withShopPrices` prices each unit with the same `priceItemFor(product, count, unit)` the till uses, at the quantity in the cart for that line, so quantity breaks, customer-group lists and the company setting apply. A product with no unit on offer takes the path it takes today. Two queries however many products, as now.

### 6.2 The cart line

A cart line is identified by the product and the unit (`productId` + `unitId`, or `unitId` absent for the base unit). The pure cart code (`cleanCartLines`, `mergeCartLines`, `sameCartLines`, `addToCart`, `reconcileCart`, `setCartQuantity` in `src/lib/cart-lines.ts` and `shop-cart.ts`) uses that pair as its key. `mergeCartLines` still keeps the larger count for the same line, so joining one cart twice never doubles it.

Quantity rules for a carton line: a whole number of cartons from 1; at most the cartons that stock can fill, counted over **all lines of the product together** (3 cartons of 12 and 5 singles use 41 tins); the item's minimum and maximum order quantity are read in base units, so 2 cartons of 12 is 24 against a minimum of 20. When the stock cannot fill the count the shopper is told in the existing way ("only 2 cartons left"), and when not even one carton can be filled the carton choice is hidden for now while the singles remain.

### 6.3 Checkout and the order

`BasketItem` gains `unitId?`. The reader (`readBasketItem`) checks the id's shape and that the count is a whole number; `quantity` for a unit line means the count. The server then:

1. finds the unit among the product's units, refuses it unless `sold_on_web_shop` is set and the item is shown on the web shop;
2. sets the base quantity to count times size and passes `unit: { id, count }` to the order writer, which already re-checks size, price and exact total;
3. prices the basket preview the same way, so the value and the weight the delivery charge is worked from are the ones the order will have.

Nothing from the browser is trusted: not the size, the price, the total, nor the flag.

Delivery weight: the company chooses (decision W5, a setting on the Carton prices screen). *The carton's own weight* (default): a unit with its own weight (`product_units.weight_kg`) uses it per carton, since a carton weighs more than 12 loose tins (the packing); a unit with none is its pieces. *The pieces inside*: always count times size times the product's weight. The basket preview and the order writer use the same function (`cartonLineWeightKg`).

### 6.4 Discounts, promotions and codes

They count the base unit, as decided for the till (unit-pricing section 13, point e). A "buy 10 pieces, get 5% off" rule is met by a carton of 12 and discounts the carton's price by the same share. A promo code works as before. The basket preview and the order apply them the same way, so the shopper sees the final figure before paying.

### 6.5 Existing carts and orders

A saved cart without `unitId` is a cart in the base unit, exactly as it is read now. Orders already placed are untouched. A unit taken off sale (flag off, unit removed) disappears from carts the next time the cart is checked, with a notice: "Carton of 12 is no longer sold online. It has been taken out of your cart."

## 7. Where it does not reach

* **Packages and kits** are sold in servings or whole, not in units. A package line carries no `unitId`, and the writer already refuses one with a unit.
* **Group orders and wishlists** stay in the base unit.
* **Search** by a carton's barcode in the shop is not added. The product list's barcode search finds the product, and the choice is made on the product page.
* **Structured data (SEO).** The product's offer stays the single-unit price. A carton offer would be a second `Offer` for a quantity the page does show, which the SEO rules allow, but search engines already show one price per product and a second adds nothing a shopper searches for. Not in the first release.
* **Cost, margin and tax** are as unit-pricing section 6 already decided.

## 8. Emails and templates

The rule that every email is an editable template stands. No new email. Two changes to existing ones, both to what is filled into the template, not to its text:

* The order email's item line prints the unit when the line has one: "3 × carton of 12" (the line already stores `entered_quantity`, `qty_per_unit`, the unit code and the entered unit price).
* The cart reminder email's item quantity does the same.

Both have a test that renders a carton line and a base-unit line.

## 9. Security and safety

* A unit id is looked up, never trusted: it must be one of that product's units, on offer, and the item must be shown on the web shop. Another product's unit, a purchase-only unit and a deleted unit are refused with the same plain message as an unknown product.
* The count is a whole number from 1 to the cap already used for cart quantities; the base quantity is computed, never read.
* The flag is set from the item card by the people who may change the item's units (the permission that guards `ProductUnitsSection` today), and the change is recorded in the decision log (`unit.shop_offer_changed`, old and new).
* Stock is checked and reserved in base units inside the order transaction as it is now, so two shoppers racing for the last cartons cannot both get them.
* Checkout attempts record the refusal in the order timeline with the usual codes (`invalid_quantity`, `out_of_stock`), including a refusal because the unit is no longer on offer.

## 10. Slices

Each slice ships with unit, database, API and browser tests (phone and desktop), the implementor guide, and nothing visible until a unit is turned on.

| Slice | Contents | Gate |
|---|---|---|
| **SH-1 Offering a unit** | Migration 0252; the flag in the item card's "Units and prices" box with its decision log entry; `PublicProduct.units` and their prices (batched); the product page's choice and its price, saving line and stepper. "Add to cart" still adds a base-unit line until SH-2. | A unit with the flag off is invisible in the shop; the carton's price on the page equals the till's for the same customer and quantity; a product with no unit on offer is byte-for-byte as before |
| **SH-2 The cart** | Cart lines keyed by product and unit in the browser and on the server; stock, minimum and maximum across the product's lines together; notices for a unit taken off sale; the cart drawer and cart page wording | Carton and singles of one product are two lines; a saved old cart reads as before; joining a cart twice does not double it |
| **SH-3 Checkout and the order** | `BasketItem.unitId`; server checks; the preview and the order priced through the engine with the unit; delivery weight; order and cart-reminder email lines; tracking page and invoice | A cart of 3 cartons orders 36 tins at 3,900 exactly; stock, the order's unit columns, the receipt and the books agree; an order with a flag turned off between cart and checkout is refused in words |
| **SH-4 Close-out** | Implementor guides (item card, web shop, pricing); the SEO note in `seo.md`; the end-to-end test across item card, product page, cart, checkout and order | The whole path is covered in a browser test on desktop and phone |

## 11. Decisions taken (2026-12-06)

1. **W1: only the units someone switched on.** The flag `sold_on_web_shop`, off by default.
2. **W2: two separate lines** for pieces and for cartons of one product; the shop never converts one into the other.
3. **W3: the saving is said, only when there is one.**
4. **W4: product cards in lists are unchanged** in this release.
5. **W5: a company setting, not a fixed rule.** "Weight of a carton on a delivery" on the Carton prices screen: the carton's own weight (default, falling back on the pieces when none is written) or always the pieces inside. It sits in `pricing_settings.carton_weight` beside the setting for price lists, is saved with the same version check, and each change is in the decision log (`pricing.carton_weight_changed`) with the old and new way, and an explanation of each way on screen.

## 12. What this deliberately does not do

* Sell fractions of a carton, or a unit that is not a whole number of the base unit.
* Show a carton on the product list cards, or in search suggestions.
* Change what discounts and codes count (the base unit).
* Convert the cart on its own to the cheapest way of buying.

## 13. As built (2026-12-06)

* **SH-1 Offering a unit.** Migration `0252` (`product_units.sold_on_web_shop`, `pricing_settings.carton_weight`). The item card's "Units and prices" box has a **Sold on the web shop** tick for each unit (`setItemUnitShopOfferAction`, permission `products:update`; refused for the base unit and for an item not shown on the shop; decision log `unit.shop_offer_changed`); the item's edit window keeps the tick. `PublicProduct.shopUnits` is filled by `withShopUnits` inside `withShopPrices`: one read of the units of every product on the page and two batches of prices (the cartons, and the same pieces loose, for the saving). The product page offers "Buy it as" (the piece and each unit, with prices), the each-price line and the saving; `?unit=<id>` opens on a unit.
* **SH-2 The cart.** A line is identified by `lineKey(productId, unitId)` (`src/lib/shop-units.ts`) in the browser cart, the saved cart, the server cart and its merge. Stock, the item's least and most are shared over the product's lines in pieces (`roomOfLine`); a saved cart without a unit reads as pieces; a unit no longer offered is removed with a note; a carton's price change is noted like any price. `productsByIdsAction` takes `unitId` per entry and prices each unit at its own count.
* **SH-3 Checkout and the order.** `BasketItem.unitId` (count in `quantity`); `resolveShopUnits` reads size, price and weight from the database, refuses a unit that is not offered, and gives the order lines `quantity = count × size` and `unit: { id, count }`, which the order writer re-checks. The basket preview prices through the same engine and unit facts; delivery weight uses the company's setting in both the preview and the writer. The order email, the cart reminder email and the customer's order page read "3 × BOX of 12" (no template text changed).
* **SH-4 Close-out.** Guides 04 and 05; the structured data is unchanged (the product's offer stays the single price).
* **Tests.** Pure: `shop-units.test.ts`, `cart-lines.test.ts`, `shop-cart.test.ts`, `cart-storage.test.ts`, `basket-items.test.ts`, `unit-prices.test.ts`. Database: `orders/shop-units.integration.test.ts` (what is shown, what is accepted, the basket and order totals, stock reserved in pieces, both ways of weighing, the switch and the setting). Browser: `e2e/item-card.spec.ts` (the item card switch, the product page choice, the cart line and the checkout summary; the weight setting).
