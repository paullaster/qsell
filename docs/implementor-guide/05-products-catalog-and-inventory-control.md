# Guide 05: Products Catalog & Inventory Control (`/admin/catalog`, `/admin/inventory`)

The **Products & Inventory Control** module governs the entire physical life of products—from SKU master definition and multi-level category classification to multi-location warehouse management, units of measure conversions, kits and hampers, two-step stock transfers, and continuous physical cycle counts.

---

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **The "Single Stock Number" Blind Spot**: In basic systems, a product has one global stock number (e.g. *"50 units on hand"*). Management has no idea if those 50 units are in the Nairobi central depot, the Mombasa branch, or on a rider's delivery van, leading to false promises to customers.
- **Lost Goods in Transit**: Moving stock between warehouses or out on delivery vans is where theft and shrinkage occur. Traditional spreadsheets write off stock immediately upon dispatch, losing all accountability while goods are on the road. QSell introduces an **In-Transit Ledger** where goods remain on the company's books until formally acknowledged and received at the destination.
- **Stock Counts That Force Business Closures**: Businesses often shut down operations for an entire weekend to conduct physical inventory counts. In QSell, **Continuous Cycle Counting** allows warehouse staff to count shelves while retail cashiers and the web shop continue selling without discrepancy errors.
- **Unit of Measure Confusion**: Selling a product in pieces, 12-packs, and 24-box cartons typically causes inventory chaos. QSell enforces strict base-unit decimal conversions (e.g., kilograms, litres, pieces).

### Target Client Profiles
- **Multi-Branch Retailers & Wholesalers**: Operating central distribution hubs, regional branch stores, and mobile van-sales fleets.
- **Hardware, Agro-Dealers & Building Suppliers**: Selling goods by weight, length, volume, or pack sizes (cement, paint, fertilizer, cabling).
- **Gift, Hamper & Food Distributors**: Assembling multi-item gift hampers and combo kits priced as a single unit but fulfilled and taxed as individual components.

### Commercial Sales Pitch & Talk Track
> *"With QSell, you always know exactly what you have, exactly where it sits, and what it is worth. Your inventory isn't just a number on a spreadsheet—it is an immutable ledger. You can see real-time stock across every warehouse, branch shop, and delivery van. When you move stock between locations, it is tracked in transit. And best of all, you can perform physical stock audits on your shelves during business hours while your cashiers keep ringing up sales."*

### Measurable ROI & Safeguards
- **Zero Shrinkage in Transit**: Two-step transfers require sender dispatch and receiver sign-off with variance reporting.
- **Zero Interrupted Trading**: Continuous cycle counts eliminate the need for costly weekend store closures.
- **Kit Component Explosion**: Bundles automatically deduct stock and calculate KRA tax for individual underlying components.

---

## 2. Prerequisites & Configuration Sequence

```mermaid
graph TD
    UOM[1. Units of Measure: Pcs, Kg, Box Defined] --> CLAS[2. Business Classifications: Stocked, Service]
    CLAS --> LOC[3. Stock Locations Created: Warehouses, Stores, Vans]
    LOC --> CAT[4. Categories & Tax Classes Mapped]
    CAT --> PROD[5. SKUs & Kits Configured]
    PROD --> CUT[6. Stock Ledger Opening Balance Cutover]
```

1. **Units of Measure**: Defined under `/admin/settings/units` (Base units and conversion multipliers).
2. **Business Classifications**: Defined under `/admin/item-types` (Determining whether an item is physical stock, service, or consumable).
3. **Stock Locations**: Defined under `/admin/inventory/locations` (At least one default warehouse or shop).
4. **Categories**: Created under `/admin/categories` with mapped KRA tax classifications.
5. **Staff Permissions**:
   - `products:read`, `products:manage`: Create and manage catalog SKUs.
   - `stock:read`, `stock:manage`: View stock levels, issue transfers, and conduct counts.
   - `stock:cutover`: Execute initial opening balance migration.

---

## 3. Module & Sub-Module Architecture

The Products & Inventory module is divided into two operational domains:

```mermaid
graph TD
    subgraph CatalogDomain["Catalog Definition (/admin/catalog)"]
        PROD["Products Master & SKUs"]
        CAT["Category Hierarchy"]
        CLAS["Business Classifications"]
        UOM["Units of Measure & Decimals"]
        KITS["Kits & Hampers (Bundles)"]
    end

    subgraph InventoryDomain["Warehouse Management (/admin/inventory)"]
        LOC["Stock Locations (Depot, Shop, Van)"]
        BAL["Stock Balances: On-Hand vs Reserved"]
        TRANS["Stock Transfers & In-Transit"]
        COUNTS["Physical Cycle Counts & Audits"]
        LEDGER["Immutable Stock Ledger"]
    end

    CatalogDomain --> InventoryDomain
```

---

## 4. Interface-by-Interface Walkthrough

### Sub-Module 1: Products Master (`/admin/products`)
- **Product Directory**: Server-paged table with instant filtering by Category, Stock Status (`In Stock`, `Low Stock`, `Out of Stock`), Classification, and Channel visibility.
- **Product Editor (`/admin/products/[id]`)**:
  - **Basic Info**: Title, SKU, stock code, Brand, Category, Short Description, and HTML Rich-Text Body.
  - **HS code** (Basic Info, under Brand): the customs classification of the goods, four to ten digits, typed with or without dots or spaces ("8517.12.00" and "85171200" are the same) and shown with dots. Leave it empty and the item uses the HS code of its category. A code with letters, or with fewer than four or more than ten digits, is refused with a message.
  - **HS code on a category or sub-category** (the Add and Edit category windows): every item filed in it uses the code unless the item has its own. An item in a sub-category with no code of its own, in a sub-category with none, uses the nearest category above that has one.
  - **Pricing & Tax**: Selling Price, Cost Price (for gross margin calculation), KRA Tax Classification (16% VAT, Zero-Rated, Exempt).
  - **Stock & Units**: Unit of Measure picker, the low-stock threshold, and how the item is kept (kept in stock, a service, and so on). Barcodes are kept on the item card (Sub-Module 1A). The reorder point, the most to hold, the safety stock and the lead time are set on the item card (Sub-Module 1A); the low-stock threshold here stands in as the reorder point until one is set.
  - **Web Shop Flags**: `Show on Web Shop` toggle, `Sold only inside packages` toggle, SEO title/description, and high-resolution gallery image uploader.

### Sub-Module 1A: The Item Card (`/admin/products/[id]/card`)
One page for one item, with its live facts beside its details. It opens from the **Item card** icon on each row of the Product Directory, and the page's **Edit item** button opens the product editor over it (saving there refreshes the card).
- **Header**: name, SKU, stock code, category and brand; whether the item is in use, for sale, on the web shop, followed by batch, or not kept in stock. Four figures: **On hand**, **Promised** (held for orders), **Available** (can be sold now) and **On order** (still to come from vendors).
- **Overview tab**, in boxes that each fill in on their own, so one slow box never holds back the rest:
  - **Stock at each place**: on hand, promised, what sits where it cannot be sold, and what is available, for every place that holds the item. Places that are switched off or not for sale are marked.
  - **Batches**: batches with stock left, soonest expiry first, with how many days remain, and any that are on hold, recalled or expired. Only for items followed by batch.
  - **On order from vendors**: open purchase orders for the item with the vendor, the status, the expected date, how many were ordered and received, and how many are still to come. Each order number opens that order. Draft, cancelled and closed orders are left out.
  - **Prices** (the first box under the tabs): the **selling price**, the **standard price** and, for people allowed to see cost, the **cost price**, each for one of the item's base unit, with the margin on the price without tax. The standard price says "Follows the selling price" until someone sets one of its own. Under them, one line for each price list that gives the item a price only at certain **branches** or on certain **routes**: where it applies (branch names, route names), the list it comes from (a link for people who manage pricing), the price, its margin, whether the list is in use or still a draft, its dates, any other limit of the list (a customer group, a sales type, a channel) and a note when the list also has cheaper prices for larger quantities. A route is written in a list as a code; the card shows the route's name when a route has that code, and the code as written when none does. Lists with no branch or route, retired lists and prices that have been replaced are not shown. The card only reads: prices are changed on the item (the edit window), in the price lists, and for cartons in the Units and prices box. When a customer buys at a branch or on a route, the pricing engine picks the price as [Guide 04](04-pricing-engine-promotions-and-margins.md) describes; this box shows what is on offer, not what one particular sale was charged.
  - **Cost** (only for people allowed to see cost): the average cost the books use, the last receipt cost and its date, the vendor it last came from, and what the stock is worth. The company costs by one average for the whole company; the card says so.
  - **Customs and tax codes**: the item's **HS code**, with the category it comes from when it is not the item's own (or a line saying none is set and where to add it), and the **KRA item code** from each eTIMS registration of the item: the whole company's, and one for each branch that acts on its own. Until KRA has given a code, the line says where the registration stands (sent and waiting, not yet returned, or not accepted with KRA's reason). A registration KRA has deleted is not listed. A registration is made in Settings and Configuration, Tax Compliance, KRA TIMS & eTIMS; the card only reads, and HS codes are changed on the item or the category.
  - **Prices and discounts**: every discount that reaches the item (named on the rule, through its category, brand or product group, for every product, or as part of a deal) with its state and dates, and every price list that has a price for it. **New discount for this item** (for people who may manage pricing) opens the new discount form already aimed at the item.
- **Best-before dates in the web shop** (for an item followed by batch **and expiry date**, and shown on the web shop). Under the quantity on the product page a shopper sees **Best before**: *As it comes* (the default: the shop gives the oldest date first) and each date that can be bought now, soonest first, with how many are available (at most eight dates). Choosing a date changes the most that can be bought to what that date has. The date is a line of its own in the cart: the same item with a date and without one, or with two different dates, are separate lines. The cart, the checkout summary and the order show "best before" and the date; **the batch number is never shown or sent to the shopper**. The shop checks the choice again when the order is placed and refuses it in words of dates ("The best-before date you chose for X is no longer available. Please choose another." or "Only 3 of X are left with the best-before date you chose.") if the batch is on hold, recalled, past its date or short. The choice is kept in the browser cart and on a signed-in shopper's saved cart, and joins the account cart on sign-in like any other line. An item followed by batch with no expiry dates, an item kept off the web shop, and a page with fewer than two dates to choose between show no choice at all.
- **Barcodes**: the codes the item is known by. A person who may manage barcodes types or scans a code into the box and presses **Add barcode** (a scanner types the digits and presses Enter, which adds it). Optionally they write a note, choose which unit the code stands for (for an item sold by the carton as well as by the piece, the carton can have a code of its own) and tick **Make it the main barcode**. Each row shows the code, whether it is the main one, its kind (EAN-13, EAN-8, UPC-A, GTIN-14 or an own code) and its unit; **Make main** and **Remove** (asks once) change it.
  - A code is kept as text with its leading zeros, in capitals, without spaces. Letters, digits and . _ / - are allowed, up to 48 characters.
  - A code of 8, 12, 13 or 14 digits is taken to be a trade code and must end in the right check digit; if it does not, the screen says what the last digit should be. Check the code against the label before trying again.
  - One code belongs to one item in the company. A code another item already holds is refused, naming that item; if that item is in the trash, the message says so (restore it or remove it for good first).
  - An item has at most 20 barcodes. The first one added is the main one; removing the main one makes the oldest left the main one.
  - Every product picker (quotes, orders, receiving, counts, transfers and the rest), the till's search, the product list's search box and the web shop's search find an item by its exact barcode. In the shop only live products are found, and part of a code finds nothing. A scanned code that stands for a carton (or any other unit of the item) is handled as the carton: the till adds one carton to the sale, priced as a carton (by a price list that names the carton, else the price set for the carton on the item, else as its pieces, [Guide 04](04-pricing-engine-promotions-and-margins.md)), with the stock still moving in pieces; a count adds the pieces in it to the counted figure, and receiving adds them to what arrived.
  - **Make a code for me.** For goods that carry no code, this makes one of the shop's own and adds it as if it had been typed (the note, the unit and *Make it the main barcode* are used as set). It is an EAN-13 that starts with 20, the range the international standard keeps for use inside one business, so it can never clash with a manufacturer's code and any scanner reads it. If the item has no barcode yet it becomes the main one.
  - **Print labels.** Opens a page of labels for one of the item's barcodes: choose the barcode, the label size (a 50 × 30 mm roll, or a 70 × 37 mm sheet of 24, three across) and how many (up to 200), then press Print. Each label has the item's name, the bars and the code in digits. EAN-13, UPC-A and EAN-8 are printed as bars; a carton (GTIN-14) code or a code of the shop's own kind that is not a trade code is printed as digits and text only, and the page says so. Only the labels print, not the menus around them.
  - Needs the permission *Add, change and remove the barcodes of an item*, given to every role that can change products. Seeing barcodes and scanning need only product viewing.
- **Reordering and vendors**: when the item is ordered again and from whom. People who may manage replenishment (the permission *Set when an item is reordered and how much, and which vendors it is bought from*, given to every role that can change products) set four numbers for **This item**: the **Reorder point**, **Most to hold**, **Safety stock** and **Lead time (days)**. A blank number is not set; saving all four blank takes the numbers away. The most to hold cannot be below the reorder point (zero means no limit) and the lead time is a whole number of days, at most 365. Where one place needs different numbers, **Different numbers for one place** adds a block for that place; a number left blank there is taken from the item. Until a reorder point is set, the old low-stock threshold answers.
  - **Vendors**: each line is a vendor with its own code for the item, its barcode, the last cost, the lead time and the smallest order. The first vendor added is the preferred one; **Make preferred** moves it (there is only ever one), and removing the preferred vendor makes the oldest left preferred. A vendor appears once on an item. A vendor's code can name only one item at that vendor: a code already used for another item is refused, naming that item. The same code at a different vendor is a different code.
  - Nothing here changes stock or creates an order. Every change is in the decision log.
- **Documents tab**: every document that carries the item, newest first, a page at a time: sales orders (cash sales and credit invoices are sales orders), quotes, purchase orders, stock transfers, stock counts, credit notes, deliveries and returns to vendors. Each row shows the kind, the document number (a link to the document, except a quote, which opens from the quotes list, and a credit note, which is found in the returns list), when it was made, the customer or vendor, its state and how much of the item it carries in the item's base unit. A document that has the item on several lines shows the total. Only people who may view products see it.
- **Units and prices**: one row for each unit of the item other than its base unit (a carton, a pack): how many of the base unit it holds, what it costs when it is priced as its pieces, and the price set for it, if any. People who may set a standard price type the price of one of the unit and press **Save**, or press **Price as pieces** to clear it. A price below what the pieces in it cost is flagged in words, and still allowed (it may be a deliberate loss-leader). The box also says how price lists meet a carton price, with a link for people who manage pricing to change it ([Guide 04](04-pricing-engine-promotions-and-margins.md)). A unit with a price set cannot be taken away from the item in its edit window until the price is cleared. Under each unit a tick, **Sold on the web shop**, offers that unit to shoppers on the web shop (off by default, so nothing changes until someone ticks it; the base unit is always sold). People who may change the item can tick it, and only while the item itself is shown on the web shop. Every change is in the decision log. Take the tick off and the unit leaves the shop at once: it is taken out of any cart that holds it, with a note to the shopper. Write the weight of one carton on the unit (in the item's edit window) if deliveries are charged by weight and the company uses the carton's own weight ([Guide 04](04-pricing-engine-promotions-and-margins.md)). The item's edit window keeps the tick, like the price, when the item is saved.
- **Posting group**: the finance group whose accounts the item posts to (sales, returns, stock, cost of sales). With none, the company's default group is used, as before. Only people who may edit posting setup (finance) see the picker; everyone else sees the group. A group is refused unless it already has an account for sales, sales returns, cost of sales, stock, stock adjustments and stock received but not invoiced; the message names what is missing. **Use the default group** (asks once) takes the item back to the default.
  - **When it can change.** The item's stock sits in its group's stock account, so changing the group moves what the item's stock is worth at cost from the old group's stock account to the new group's, in one entry dated today (it reads "Stock of A moved to B"); the box shows the amount before you change it. If both groups use the same stock account, nothing moves. The change waits while any change to the item's stock has not yet reached the books, and the box says so. Sales already posted stay where they were posted.
  - Every change is in the decision log. How the accounts are chosen is in [Guide 10](10-finance-general-ledger-and-accounts-receivable.md).
- **Movements tab**: the item's own stock ledger, newest first, a page at a time: what happened, where, when, on which document and why.
- **Bins tab** (only for people allowed to see bins): every bin that holds the item, listed by branch, then location, then soonest expiry. On a wide screen it is a table with the columns Branch, Location (name and code), Bin, Batch, Expires, On hand, Promised, Unit and Status (*Cannot be sold* for stock in a bin that is not for sale or a batch that is on hold, recalled or expired), with a *Total in bins* line at the foot. On a phone each bin is a card with the same facts and a total card at the end. Quantities are in the item's own unit. A place that belongs to no branch leaves the Branch cell empty. The list is capped at 200 lines; a longer list is read in the Warehouse reports.
- **Permissions**: the card needs `products:read`; stock, batches, on-order and movements need `inventory:read`; bins need `stock:bins_view`; cost needs `product_costs:read` (given to every role that can read products when this was introduced, so nobody lost sight of cost; take it away from a role in Users & Access to hide cost from it). A person without a permission does not get a refusal message in a box: the box is simply not there.
- **An item that does not exist** (or was deleted) shows the not-found page.

### Sub-Module 2: Trash (`/admin/trash/products`)
- Soft-delete recovery screen. Products removed from the catalog can be **Restored as Drafts** or permanently purged (only if no historic transaction or stock ledger records exist).

### Sub-Module 3: Business Classifications (`/admin/item-types`)
- Establishes product accounting behavior:
  - *Stocked Goods*: Physical inventory tracked in warehouses.
  - *Non-Stocked Services*: Labor, installation, delivery fees, consulting.
  - *Consumables / Packaging*: Boxes, tape, branded bags used at checkout.
  - Controls whether the item is *"Sold to Customers"* across quotes, orders, and storefront.

### Sub-Module 4: Units of Measure (`/admin/settings/units`)
- Global table of measurement units (e.g., `PCS`, `KG`, `LTR`, `BOX`, `MTR`).
- Enforces decimal precision (e.g. Kilograms allow 3 decimals `1.425 kg`, while Pieces allow 0 decimals `1 pc`).
- Defines conversion ratios (e.g., 1 Box = 24 Pieces).

### Sub-Module 5: Categories (`/admin/categories`)
- Multi-level tree view for organizing products into departments, categories, and subcategories. Drives storefront mega-menus and automated KRA tax inheritance.

### Sub-Module 6: Kits and Hampers (`/admin/pricing/kits`)
- Bundle creator: Defines combo packages (e.g., *"Solar Home Kit 1kVA"* or *"Executive Christmas Hamper"*).
- Line component mapping: Links 4 individual panels, 1 inverter, 2 batteries, and 1 mounting kit into a single sellable SKU.
- Component Tax Handling: Automatically apportions VAT across components with differing tax rates.

### Sub-Module 6A: Packages (`/admin/pricing/packages`)
A **package** is one product made of **choices**, for a business whose customers build what they buy: a lunch with a fish, a starch and vegetables to pick; a computer set with a choice of memory, storage and screen. A kit is always the same parts; a package lets the shopper decide some of them. Permission: *pricing read* to see, *pricing manage* to make, change or remove. Every change needs a reason from the pricing reasons list and is written to the decision log.

**What you set up, in order**
1. Make the **parts** as ordinary stock products. A part that nobody should buy alone (brown ugali, a side portion) is marked **Sold only inside packages** on its product; it keeps its stock, cost and tax but is not listed, found or sold by itself.
2. Make the **package product** (for example *Express lunch*) with its base price. It must be sold to customers; it cannot be a kit, a part of a kit, a part of another package or marked sold only inside packages.
3. On the Packages screen choose **New package**, pick that product and set:
   - **How the package is priced**: *one base price plus a difference for each option* (the usual), or *each option priced on its own and added up*.
   - **How the price is split over the parts** (for the tax and stock lines on the order): in proportion to the parts' prices (usual), their cost, or shares you set.
   - **An option that is out of stock**: hide it (usual), show it greyed out saying it is sold out, or show it greyed out and suggest another.
   - **In use**: when off, the product sells as an ordinary product.
4. Add **slots**, one for each decision (Fish, Starch, Vegetables, Extras). For each slot give the **fewest and most picks** (1 and 1 is a single choice; 0 as the fewest makes it optional; 1 and 2 lets the shopper pick one or two), whether **the same option can be chosen more than once** (extra portions), and whether it is **included, not a choice** (one option that is always part of it).
5. Add **options** to each slot: the product, the **quantity** of it in one pick, a **difference** to the base price (zero, higher or lower; in *base plus differences* mode) or a **fixed price** (in *summed* mode; empty means the product's own selling price), and whether it is **pre-selected**.
6. Choose a **reason** and **Save package**. The change applies to the next order; orders already made keep what was chosen.

**Rules the screen enforces (the server checks them again)**: the fewest servings is not more than the most, closing needs a time of day, a group audience needs at least one group; at least one slot (at most 20) with at least one option (at most 50); the fewest picks is not more than the most; the same product is not listed twice in a slot; a package cannot contain itself, a kit or another package; every product must exist and be sold to customers; in summed mode every option needs a price; with shares you set every option needs a share. The package list shows the **"from" price** (the cheapest valid choice), warns in red when that choice **sells below what its parts cost**, and flags options that can no longer be chosen because their product was switched off or deleted. **Pricing → Insights** raises the same two warnings.

**Protection**: a product that a package offers cannot be deleted (switch it off, or take it out of the package first). Removing a package does not touch orders or quotes already made.

**Slots filled from a category, a note on each serving, and order again**
- **Where a slot's options come from**: for each slot choose *a list I make, product by product* (the usual) or *every product of a category*. With a category, every product of it that can be sold (switched on, sold to customers, not checkout packaging, not a kit, not a package, not the package itself) is an option, up to 100 by name, so a vegetable added to the category later appears on the package by itself. Set once for the slot: the **category**, the **quantity of each pick** and the **difference** to the base price (or, in *summed* pricing, a **fixed price**; empty means each product's own selling price). A category slot cannot be an *included* slot, and shares you set (the split by shares) cannot be used with it: split by price or by cost. Saving is refused for a category that does not exist or has nothing that can be sold in a package. A category cannot be deleted while a package slot uses it.
- **Customers can write a note on each serving** (a setting on the package, off until turned on): a box under the builder, up to 200 characters, kept with the cart line and the order and shown on the preparation sheet ("Note: no pepper") and in the quote. The note is plain text, never markup. The same choices with another note are another line. A package that does not take notes refuses one.
- **Order again**: a signed-in shopper opening a package sees their own earlier selections of it (newest first, each once, up to three) with the servings, the note and today's price, and **Add again** puts one in the cart. Each earlier choice is found again by slot and part against today's package and stock. A part that is **sold out today is swapped for the nearest available option of the same slot** (the first available one), and the card says so ("Cabbage instead of Sukuma, which is sold out today"); a selection that cannot be made today at all is not offered. The server checks it again when it is added, like anything else. A signed-out visitor sees none.

**How shoppers order a package: Add to cart, Request a quote, or either (a setting on each package)**
- In **Pricing → Packages**, open a package (**Change …**) and choose **How shoppers order it on the web shop**: **Add to cart and pay at checkout** (the usual, and what every existing package keeps), **Request a quote only: we send the price first**, or **Either: the shopper chooses Add to cart or Request a quote**. The list shows a chip (**Quote request only** or **Cart or quote request**) for packages that are not cart-only. Saving needs a reason like every package change, and the change applies to the next visitor.
- **Request a quote only** (for corporate, event and large-group packages whose price and terms you agree first): the package page shows **Request a quote** and no Add to cart, Buy now, Order for a group or Order again. Every option is shown even when stock is short, because a quote promises nothing from the shelves; stock is checked when the quote becomes an order.
- **Either** shows **Add to cart** and **Buy now** as before with **Request a quote** beside them.
- **What the shopper does**: builds the package as usual (the price moves with each choice), presses **Request a quote**, and fills in a short form: **name**, **email**, **phone** (an email address or a phone number is needed so you can answer), **Needed on** (optional) and **Anything we should know** (optional). A signed-in shopper's details are filled in from their account. They see **We have your request: quote …** with the quote number. The request is limited per visitor and per email or phone, so nobody can fill your quote list.
- **What you see**: a new quote in **Sales Quotes**, a draft priced from the package as it is now (the shopper's browser never sets a price), with the customer's details, the date it is needed, their message in the internal notes, and **Requested on the web shop** shown where *Created by* normally is. Check or adjust it, **Send via Email**, and when the customer accepts it through their link it **converts to an order** as any quote does; the order is allowed even though the package is quote-only, because staff documents are not the cart.
- **Rules**: a package that is Add-to-cart only refuses a quote request; a quote-only package refuses the cart at checkout and at the basket check, and refuses to start a group order, each with a plain message. Rules of ordering (notice, closing time, daily limit, who may order) are applied when the quote becomes an order, not when it is requested. **Two mails go out** when a request is made, queued so a mail server that is down only delays them. Who they go to is set in **Settings, Email Routing** (several staff, Cc, Bcc, Reply-To; by default the company's own email address for the alert and the shopper for the confirmation). The alert says who asked, how to reach them, what was asked for, the date and what they wrote, with a link to Sales Quotes; and, when the shopper gave an email address, a **confirmation to the shopper** with their request number, what they asked for and the price as it stands, saying nothing is ordered or charged until they accept. A shopper who gave only a phone number gets no confirmation (unless Email Routing names others for it), so call them. If nobody can be found for the alert (no company email and nobody chosen), none is sent. Signed-in shoppers also see their requests in **My account, My quote requests**, with where each stands (*Being prepared*, *Sent to you*, *Accepted* with the order, *Declined*, *Expired*, *Cancelled*).

**Group orders (a link where each person chooses their own, and one person pays)**
- On any package's page a **signed-in shopper** can press **Order for a group**, optionally say what it is for, the date it is needed and the time by which people must choose, and **Start the group order**. They land on the group's page, which has a **link to share** (a long unguessable address, kept only as a one-way fingerprint) and a **Copy link** button. A signed-out visitor is asked to sign in first. One organiser can have at most 20 open group orders.
- **Anyone with the link** (no account needed) opens `/group/…`, sees the title, who is organising, the package, the date and the closing time, types **their name**, and chooses **one serving** with the same builder as the shop (no servings control; the note box reads "Anything the kitchen should know" where the package takes notes). The choice is checked like an order's: the package as it is today, the choices, the note and stock for a serving. They are told **Your choice is saved**. Their browser remembers it, so reopening the link shows **Your choice**, with **Change my choice** and **Withdraw my choice** (asks first). Nobody can change or withdraw anyone else's: each choice has a secret that only that browser holds (kept only as a fingerprint on the server). Up to 100 people per group order.
- The **organiser's page** shows, to the organiser only, **who has chosen what** with each note, and lets them **remove** anyone's choice (asks first), **stop taking choices**, **take choices again**, or **cancel** the group order. Everyone else sees only how many people have chosen. A visitor who opens the link after the closing time, after the organiser stopped it, or after it was cancelled is told so in words and cannot choose.
- **Put everyone's lunch in my cart** puts the choices in the organiser's cart as ordinary package lines: **identical choices (same options, same note) become one line with that many servings**. The group is then closed to new choices. A person whose choice can no longer be made today (a part sold out or taken out of the package) is **named, not dropped**, with the reason, so the organiser can sort it out with them (reopen the group, or order that lunch separately). The organiser then **checks out once and pays once**: the order is an ordinary order, so the package's ordering rules (fewest servings, notice, daily limit, who may order), stock, price and the preparation sheet all apply as to any order.
- The group's page is not indexed by search engines and is left out of the sitemap; opening links and choosing are rate limited per visitor and per link.
- **The order is tied back to the group.** When the organiser places the order with the lines that came from the group, the group is marked **ordered** with the **order number** and the time, and the group's page says **You ordered this group as order …** with a link to **My orders**. From then on it cannot be put in the cart again, opened again or cancelled (it is done), so the same lunches are never paid for twice. Only the organiser's own order counts: another customer's order that names the group, a cancelled group, or an address that is not a group changes nothing and the order is placed as usual.
- **My group orders** (account → **My group orders**, `/profile/groups`): the organiser's groups, newest first, each with its title or package, the date, **how many people have chosen**, its state (**Taking choices**, **Closed**, **Ordered**, **Cancelled**), the order number and a link to the order when there is one, and **Open this group** to get back to the page with the link, the choices and the cart button. The link is kept sealed under the shop's data key so it can be shown again; a group made before this was added, or while no data key was set, says **The link for this group was not kept**. A signed-out visitor is asked to sign in.
- **Not built yet**: a reminder to people who have not chosen (the shop does not know who was invited, only who has chosen, so there is nobody to remind; the organiser shares the link again from the group's page).

**What the shopper sees (the web shop builder)**
- A package is an ordinary product page with a **step-by-step builder** in place of the quantity box: one group for each slot, the rule in words ("Choose 1", "Choose 1 to 2", "Choose up to 2 (optional)", "Included"), the pre-selected options already chosen, and on every option card what it adds ("+ KES 120", "Included", "− KES 20", or its own price in *summed* mode). A slot with one pick is a set of round buttons (choose another to replace); a slot with several picks is a set of tick boxes, with **+ / −** on an option when the same one may be chosen more than once.
- The **price is live**: it moves with every choice and shows the total for the servings chosen ("KES 660 each for 2"). **Servings** have their own + / − (1 to 1,000).
- **Add to cart** and **Buy now** are off until the choices are valid, and the reason is written next to them ("Choose an option for Vegetables."). One tap adds when the pre-selected options already make a valid choice.
- **Stock is read for all the servings, not one at a time.** What the shop shows follows the package's *option out of stock* setting: hidden (nothing to choose, no dead end), greyed out saying "Sold out today", or greyed out with a one-tap "Try ..." suggestion. If a slot that needs a choice has nothing left, the package shows "not available right now" instead of a form. Two lunches asking for the last portion of ugali are refused while the shopper builds, naming the part ("Ugali is sold out for 4 servings."). Parts that are services or not counted never run out.
- The **cart line** reads as a sentence: "Express lunch: Large fish, Ugali, Sukuma and Cabbage", with its price, a servings counter, **Edit** (reopens the builder with the choices kept and saves over the line) and **Remove**. The same choices are one line with more servings; different choices are different lines. The line is kept in the shopper's browser as choices only, never prices; on opening the cart, and after every change, the shop prices and checks it again and says plainly what is wrong (a part sold out, a choice removed from the package).
- **Product cards** and listings show **Choose options** instead of Add and Buy now, so a package is never put in the cart as it stands. The package page does not show the product's own price (the builder shows the live one).
- **Security**: the browser sends only product, option and slot ids and counts. Prices, quantities, tax and which options exist are all decided on the server; a choice from another package, a missing or duplicated option, too many or too few picks, a negative or fractional count, a package that is switched off or not sold on the web, or more than 20 package lines in one cart is refused with a plain message.

**Rules of ordering (set per package on the Packages screen; empty means no rule)**
- **Fewest and most servings per order** (a group lunch from 10 servings), counted over all lines of one package in the order.
- **Notice needed** (hours), **ordering closes** (a number of days before the date, at a time of day) and **days it can be served** (none ticked means every day), all counted in the company's time zone against the date the order is for.
- **Most servings promised for one day**. The count is of orders that still stand (a cancelled order gives its servings back). Two orders for the last servings arrive at the same moment: the database queues them and one is told "Only 2 servings left for that date" or "fully booked", with no stock held for it.
- **Who may order**: anyone, signed-in customers only, or only customers in the groups you choose. Group and corporate prices are not a setting here: they come from the price lists of those groups, which price the package product as they price any product. A different offer for a different audience is simply another package.
- **The date an order is for** is the delivery time the shopper chose. A package with notice, closing, day or daily-limit rules asks for it; with none, the shopper is told "choose the date you need it". Notice is counted to the start of the chosen day. A staff channel without a delivery passes the date itself.
- Every refusal says the rule in plain words and is kept on the checkout's record with its time and a reason ("Package ordering rule" or "Package choice problem").

**What happens when a package is ordered**
1. The shop re-reads the package, checks every choice, prices it again (the base price through the price lists for that customer, plus what the choices add; or the choices' own prices added up) and checks stock for all the servings together. Nothing the browser says about price is used.
2. Promotions and coupons apply to the package line like any line; then the price is shared over the chosen parts by the package's split method, each part taxed at its own product's rate, exactly like a kit. Parts of the same product that also appear elsewhere in the order fold into one line, so invoices, returns and credit notes work product by product. The order lines read "Large fish (Express lunch)".
3. The choice actually made must not sell for less than its parts cost; otherwise the order is refused ("would sell for less than its parts cost").
4. Stock is held for each part (never for the package product), in the same step as for any order. A cancelled order gives each part back; a return or credit note of one part credits that part's share.
5. The exact selection is saved with the order (the package and its version, servings, price after discounts, the date, and every pick with its slot and the part's name as it was). This record, not the folded lines, says what to prepare, and it survives a later change or removal of the package.
6. A package product added as a plain item (for example from an old saved cart) is refused.

**On the shop**: the package card and the package's structured data and share card show the **from** price (the cheapest valid choice). The checkout lists each package line with its price and the cart badge counts servings.

**Preparation sheet**: what to make for a day, from the choices saved with each order, with totals and print: Sub-Module 2A of guide 03 (`/admin/orders/preparation`).

**Quotes and staff orders**: a package can be sold on a quote with **Add a package** (guide 03) using the same builder, kept by slot name and part, converted to an order whose price stands, with a part the package no longer offers named and the conversion stopped. The documents that can sell a package are listed in one registry (web shop and staff orders, quotes); the point of sale, sales orders, sales invoices and credit sales are added to it when they are built, and a shared test runs the same package cases (same price, same tax, same parts, same refusals) against every registered document type.

**What is not built yet (later slices)**: **Request a quote** instead of Add to cart; a package offered only on some channels; staff taking a package order directly (there is no staff order screen other than quotes yet); point of sale, sales orders, invoices and credit sales (they register themselves when built). A signed-in shopper's package lines are kept in the browser, not on the account yet. Notice is counted to the start of the day, not to a delivery slot's start time. The package's price does not yet go through option-by-option price lists (an option is charged at its product's selling price or the fixed price given). The package is already defined once and will be sold the same way everywhere.

**Go-live check**: make a package of two slots, open its page in the shop and confirm each choice moves the price as you expect, add it to the cart and edit it there, set an option's stock to zero and confirm it is hidden (or greyed out, per the setting), confirm the "from" price is what you expect, make the cheapest choice cost more than its parts, and confirm the red warning disappears. Switch one option's product off and confirm it is flagged.

### Sub-Module 7: Stock Locations (`/admin/inventory/locations`)
- Defines physical locations:
  - **Warehouses**: Central distribution godowns.
  - **Retail Stores**: Front-office shops where point-of-sale orders draw inventory.
  - **Delivery Vans**: Mobile stock locations assigned to riders for run dispatch.
  - **Quarantine / Damaged**: Holding locations for defective customer returns.

### Sub-Module 8: Stock by Location (`/admin/inventory/by-location`)
- Real-time stock matrix displaying product rows across location columns, showing:
  - `On-Hand`: Total physical units on shelves.
  - `Reserved`: Units committed to active customer orders awaiting dispatch.
  - `Available`: Uncommitted stock available to promise (`On-Hand - Reserved`).

### Sub-Module 8A: Items to Reorder (`/admin/inventory/reorder`)

Seen by anyone who may read inventory. It lists the items to order now: an item is on the list when what can be sold (on hand less what is promised and what cannot be sold) plus what is already on open purchase orders has fallen to its reorder point. Each line shows the item (a link to its card), available, on order, the reorder point, how many to order and the preferred vendor with its code and lead time.

- How many to order: up to the most to hold when one is set, otherwise up to the reorder point plus the safety stock, and never less than one.
- An item with numbers set for a particular place is judged at that place from what sits there. What is on order is not kept by place, so it counts against the item as a whole only.
- Only active stock items appear; services, items that are switched off and items in the trash are left out.
- A long catalogue is read in steps: **Look further** reads the next part.
- **Make draft orders.** People who may create purchase orders see a tick box on each line that has a preferred vendor. Tick the items (or **Tick all**), choose the **Category of the orders**, and press **Make draft orders**. One draft purchase order is made for each preferred vendor, and a link to each appears below the list. The server works out the quantities and prices itself: the quantity is what the list suggests (the sum over places for an item judged place by place), never below the vendor's smallest order; the price is the vendor's last cost, or the item's cost when none is set; tax is the item's tax rate; the expected date is today plus the longest lead time among the lines. The order says it was reordered because stock reached the reorder point, so no request for quotation is needed to save it. The drafts are ordinary drafts: look them over, then send them for approval as usual.
- **What is left out**, with the reason shown under the links: an item with no preferred vendor, an item with no price (set the vendor's last cost on the item card), an item already on a draft order to the same vendor (so pressing twice makes no second order), an item that no longer needs ordering, and the items of a vendor whose order is refused (for example an archived vendor).

### Sub-Module 9: Stock Transfers (`/admin/inventory/transfers`)
- Two-step inter-location workflow:
  1. **Dispatch Transfer**: Source location picks and dispatches goods. Stock moves from source `On-Hand` to `In-Transit`.
  2. **Receive Transfer**: Destination location inspects physical delivery and accepts goods. Stock moves from `In-Transit` to destination `On-Hand`.
  3. **Discrepancy Reporting**: Records damaged or missing items during transit.

### Sub-Module 10: Stock Counts (`/admin/inventory/counts`)
- Cycle counting engine:
  - Create a count session for a specific warehouse, aisle, or category.
  - Staff scan barcodes and record physical counts on mobile or desktop.
  - **Scan to count.** While a count is open, **Scan an item to count it** takes a barcode from a scanner (which types the code and presses Enter) or the keyboard. It adds what the code stands for to the counted figure of that item's line: a piece code adds one, a carton-of-twelve code adds twelve. The figure is only typed into the line; **Save counted figures** keeps it. An item that is not on the sheet is filled into *Found something that is not on the list?* for the person to confirm (in a count by bin it asks for the bin first). An item on several lines of the count, one for each bin, is not chosen for the person: the screen says so and they count it on the line they mean. A code nobody holds is said in words.
  - System freezes an inventory snapshot at count initiation: **Cashiers keep selling!**
  - Reconciliation view highlights positive/negative variances with KES financial impact.
  - Manager approves count, posting adjustment entries to the stock ledger.
  - **Count by bin.** For a location that uses bins ([Guide 18](18-bins-and-layout.md)), choose *Count by bin* when opening a count, and optionally one aisle or bin. The count lists each product in each bin, batch by batch, with what the bin ledger says it should hold. Staff write what they find on each line; something found that is not on the list is added with its bin, and its batch and expiry date if it has them. Differences are posted to the bin they were found in, a sale made while counting is not taken for a loss, and bins blocked from counting are left out. A product followed by batch that turns up with no batch cannot be posted until the batch is written.

### Sub-Module 10A: Stock Adjustments (`/admin/inventory/adjustments`) and Adjustment Rules (Settings & Configuration → Inventory → Adjustment rules, `/admin/settings/inventory/adjustments`)
- **What it is for**: putting stock right when goods are found, lost, damaged, spilled, evaporated or miscounted. One adjustment is one numbered document (ADJ-…) for one location with any number of items; nothing moves until it is posted, and a posted adjustment is never changed (a mistake is put right with another adjustment).
- **The list**: newest first, paged, with a search on the number and filters for the state (Draft, Waiting for approval, Ready to post, Posted, Cancelled) and the location. **New adjustment** is shown to people who may make adjustments.
- **The form**: **Where the stock is** (the location; not asked when the company has not yet moved to stock kept place by place, when the adjustment is made on the item's own total), a **Reason for the lines that have none**, and a **Note**. Items are added by searching a name, SKU or stock code, by scanning or typing a code and pressing Enter (the code of a carton or drum is entered in that unit, and the same code again adds one more), or by **Paste rows from a sheet** (one row for each item: code, quantity, reason code; a minus before the quantity takes stock out, an equals sign sets it to what is really there; rows that match nothing are listed). The *Adjust* button on each row of Stock levels opens a new adjustment with that item already on it.
- **Each line**: **More** (stock in), **Less** (stock out) or **Set to** (what is really there, for a count or a measured figure such as a tank dip: the difference is worked out when the adjustment posts, from what is there at that moment, so a sale made while it waited is not undone); the **quantity** and the **unit** it is typed in (the item's own unit or any other unit it is kept in, such as a drum of 200 litres or a carton of 12, so 2.5 drums of oil is 500 litres; the quantity may have as many decimals as the unit allows, litres to three, pieces none); a **Reason** (only the reasons that fit the way round: stock added or stock lost), a **Note**, the **Cost of each unit added** (when the company asks for it), and, where the location keeps stock in bins or the item is followed by batch, the **Bin**, the **Batch** and its **Expiry**. Under each line the screen shows, as it is typed, what is on hand now, what it will be, the change and its value at cost, and anything that stops the line, in words.
- **Handing it in**: **Hand in** posts it at once when no one else needs to agree (and the company posts as soon as it is ready); otherwise the button reads **Hand in for approval**, the reasons are listed above it, and the adjustment waits as *Waiting for approval*. **Save as a draft** keeps it for later; a draft can be opened again and changed by anyone who may make adjustments (two people changing one draft are told, not overwritten), or cancelled with a reason.
- **Approving**: a person with the permission to approve sees **Approve** (which posts it too when the company posts as soon as it is ready) and **Send back** with what has to change, which returns it to a draft. By default the approver must be someone other than the person who made it. **Post it** is shown on an adjustment that is ready but waiting for someone to post it.
- **What posting does**: one ledger movement for each line that changes (an *adjustment*, or a *write-off* for a reason recorded as one), at the item's cost (or the cost typed for stock added), with the document, the reason and the person; the matching line in the stock journal that feeds the books (stock added debits Inventory and credits the inventory adjustment account, a loss does the reverse); the figures frozen on the line; and a history of who did what and when. The stock never goes below nothing where the location does not allow it, nor below what is promised to customers unless the company allows that.
- **Adjustment rules** (permission *Choose the reasons for stock adjustments and the company rules for them*): **When a second person has to agree**: *Every adjustment needs approval*; *Stock added worth more than* and *Stock lost worth more than* (0 means no limit; a loss that a reason allows for is left out of the loss compared with the limit); *The approver must be someone else*; *Post as soon as it is ready*. **What may be typed**: *Quantities in other units*, *Set to what is really there*, *A note on every line*, *May leave less than is promised to customers*, and **Cost of stock added** (*The item's cost*, *Typed each time*, or *Typed, or the item's cost*). **Reasons**: a company starts with a list (found, recount, damaged, expired, spoiled, theft, lost, spillage, evaporation, leakage, loss in decanting, own use or sample, other) and can add its own, change a name, and stop or bring back any reason; for each: whether it is for stock added, stock lost or either, *needs a note*, *always needs a second person*, *recorded as a write-off*, and *expected loss (%)*. The code of a reason is fixed once made, and a reason that has been used is stopped, never deleted.
- **Liquids and bulk goods**: set the item's unit to litres (three decimals) and give it the drum, jerrycan or tank as other units; use *Set to* for a measured dip; give evaporation, spillage and decanting loss an expected loss (for example 0.5 or 1 per cent) so that a normal loss posts without waiting for approval while an unusual one asks for it. Temperature or density correction of a volume is not done.
- **Permissions**: *Make a stock adjustment…* (make, hand in, post and cancel), *Approve or send back a stock adjustment…*, *Choose the reasons for stock adjustments…* (the rules screen), and *See stock by location…* to read.

### Sub-Module 10B: Stock Moves (`/admin/inventory/moves`)
Its own item under Products & Inventory, after Stock levels. It replaces the "Stock Movement History" tab that used to sit on Stock levels; that tab is gone.
- **What it is**: every change to the stock, newest first, thirty at a time with *Show more*. Anyone who may see inventory may read it.
- **Columns**: *Posting date* (the day, with the time under it, in the business's time zone), *Document no.* (the order number for a sale; the purchase order, adjustment or count number otherwise), *Entry type* (Sale, Purchase receipt, Purchase return, Adjustment, Stock count, Damage write-off, Loss, Restock, Correction, Receipt reversed, Held for an order, Hold released, Product removed), *Item no.* (the SKU), *Item*, *Quantity* (plus for stock in, minus for stock out), *Unit* (the item's own unit, in a column of its own), *Stock after* (what the item stood at right after this movement), *Left to fulfil* (for a sale: what the order still has to take out, as at that movement; empty once nothing is left), *Customer* (sales only), *Branch*, *Location*, *Unit price* and *Sales amount* (sales only: the price the order charged for the item and what the quantity moved comes to at that price), *Vehicle no.* and *Project code*. A cell with nothing to say is left empty.
- **Branch and location**: from the per-location ledger where the company keeps stock place by place. Before that, stock is kept at the company's main location, so that is the one shown, with the branch of the order for a sale.
- **Narrowing**: a search box (item name, SKU or stock code, document number or customer), *Entry type*, and *From* and *To* dates (business dates, both included). Filters combine.
- **Vehicle no. and Project code**: a movement is a record and is never edited, here or anywhere, so there is no edit button on this screen. Both columns are filled from the documents the movement comes from. For a sale that went out on a delivery run, the Vehicle no. is the vehicle written on that run. Nothing records a project against stock yet, so Project code stays empty until the documents that carry one (a sale, a purchase, a transfer for a project) are connected to it; the column is already in place for that.
- **Phones**: each movement is a card with its quantity, unit and stock after at the top and the rest below, empty items left out.

### Sub-Module 11: Stock Ledger & Cutover (`/admin/inventory/ledger`)
- The single source of truth: An immutable, append-only log of every physical movement (receipts, sales dispatches, transfers, adjustments, returns, write-offs).
- Includes the **Cutover Wizard** used during client onboarding to import verified opening inventory balances.

---

## 5. Granular Field-by-Field Reference

### Product SKU Master Fields (`/admin/products/new`)

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Product Title** | Name displayed on shop & quotes. | Text (Max 160 chars) | **Required** | Must be unique within company. |
| **SKU Code** | Unique internal stock identifier. | Text (Alphanumeric, Max 40) | **Required** | Uppercase recommended (e.g. `SLR-PAN-500W`). |
| **Barcode** | EAN/UPC barcode for POS scanners. | Text (Max 48 chars) | Optional | Must be unique across all active products. |
| **Category** | Organizational department. | Dropdown | **Required** | Determines tax rate and storefront navigation. |
| **Unit of Measure** | Selling unit. | Dropdown | **Required** | Select from active UOMs (e.g. *Piece*, *Box*). |
| **Selling Price** | Base retail price. | Currency (KES) | **Required** | Inclusive or exclusive of VAT per company setting. |
| **Cost Price** | Landed purchase cost. | Currency (KES) | **Required** | Used for margin floors and gross profit KPI. |
| **Tax Classification** | KRA eTIMS tax rate. | Dropdown | **Required** | General Rate (16%), Zero-Rated (0%), Exempt. |
| **Track Inventory** | Enables warehouse stock tracking. | Toggle (On/Off) | **Required** | Set to `Off` for services and digital goods. |
| **Low Stock Threshold** | Alert trigger limit. | Integer / Decimal | Optional | Generates dashboard attention warning when stock drops below. |
| **Space it takes per unit (litres)** | How much room one base unit takes in a vehicle (1,000 litres is a cubic metre). Delivery adds it up for a run and checks it against the vehicle's *Most space it holds*. | Number | Optional | More than nothing, at most 1,000,000. Empty means not known: the product counts as nothing on a run. Once set it can be changed but not emptied from this form (as with the shipping weight). Not part of the CSV import. |
| **Show on Web Shop** | Customer storefront visibility. | Toggle (On/Off) | **Required** | If `Off`, product only sellable via POS or B2B Quotes. |
| **Sold only inside packages** | For a part that a customisable package offers as a choice (for example brown ugali in an *Express lunch*) but that nobody should buy on its own. | Toggle (On/Off) | Optional, default `Off` | When `On` the product keeps its stock, cost, tax, suppliers and purchasing, but it is not listed in the shop, not found by search, has no page or sitemap entry, and cannot be ordered, quoted or invoiced by itself (staff and quotes included); a package sells it. `Show on Web Shop` is switched off for it and cannot be turned on. Needs a sellable item type and a selling price so a package can price it. Cannot be combined with checkout packaging. Turning it `Off` later does not put the product back in the shop: switch `Show on Web Shop` on again if you want that. |

### Stock Transfer Fields (`/admin/inventory/transfers/new`)

| Field Label | Purpose | Type & Format | Required? | Validation Rules & Hints |
|---|---|---|---|---|
| **Transfer Number** | Document sequence ID. | Text (Auto-generated) | System | e.g. `TRF-2026-0042`. |
| **Origin Location** | Source warehouse or shop. | Dropdown | **Required** | Must have sufficient available stock. |
| **Destination Location** | Receiving warehouse or van. | Dropdown | **Required** | Cannot equal Origin Location. |
| **Product Line: SKU** | Item being transferred. | Lookup Autocomplete | **Required** | Must exist at Origin Location. |
| **Product Line: Qty** | Number of units to move. | Decimal / Integer | **Required** | Cannot exceed Origin's available stock. |
| **Carrier / Driver** | Person or courier moving goods. | Text (Max 120 chars) | Optional | Staff driver or courier tracking code. |

---

## 6. Step-by-Step User Actions (Down to the Last Click)

### Action 1: Executing an Inter-Branch Stock Transfer
1. Navigate to `/admin/inventory/transfers` and click **New Transfer**.
2. Select **Origin Location**: *"Central Depot - Industrial Area"*.
3. Select **Destination Location**: *"Westlands Retail Store"*.
4. In the lines section, search for the product (e.g., *"100Ah Deep Cycle Battery"*).
5. Enter **Quantity**: `10`. The system verifies that 10 units are available at Central Depot.
6. Click **Dispatch Transfer**.
7. An `InlineConfirm` prompt appears: *"Dispatch 10 units into In-Transit status?"* Click **Confirm Dispatch**.
8. Print the **Transfer Delivery Note** for the driver.
9. When the truck arrives at Westlands, the storekeeper opens `/admin/inventory/transfers`, selects the transfer, and clicks **Receive Goods**.
10. If all 10 arrived safely, click **Accept All into Stock**.
11. If 1 battery was cracked during transport, enter `Received: 9`, `Damaged: 1`.
12. Click **Confirm Receipt**. The system places 9 batteries into Westlands stock and automatically routes the 1 damaged battery into the Quarantine location.

### Action 2: Conducting a Cycle Count While Trading Continues
1. Navigate to `/admin/inventory/counts` and click **Start New Count**.
2. Select **Location**: *"Mombasa Road Showroom"*.
3. Select **Scope**: *"Lighting & Fixtures"* category.
4. Click **Initialize Count Session**.
5. The system captures an immutable snapshot of current book stock. Staff take barcode scanners to the shelves and scan physical items.
6. Even if a customer buys a light bulb at the counter while the count is underway, the system's timestamped calculation accounts for the transaction without throwing off the audit.
7. Click **Review Variances**.
8. The screen displays discrepancies (e.g. Book Stock: 42, Physical Scanned: 40, Variance: -2 units, Financial Loss: KES 1,600).
9. Enter an explanation reason: *"Damaged showroom display units written off"*.
10. Click **Approve & Post Adjustments**.
11. Stock balances are instantly aligned with physical reality, and an inventory write-off entry is posted to the General Ledger.

---

### Action 3: Writing Off Spilled Stock With a Second Person Agreeing
1. Open **Inventory → Stock adjustments** and press **New adjustment**.
2. Choose the location, search the item (or scan its code) and choose **Less**.
3. Type the quantity in the unit it was spilled in (for example 2.5 drums) and choose the reason *Spillage*; add a note.
4. Check the figures under the line (what is on hand, what it becomes, the value). If the screen says a second person will be asked to agree, **Hand in for approval**; otherwise **Hand in** posts it.
5. The approver opens the adjustment from the list, reads the reasons and the lines, and presses **Approve** (or **Send back** with what to change). Check the stock at the location afterwards, and the history on the adjustment.

## 7. Conditions, Business Rules & Edge Cases

### The Three Stock Numbers (`On-Hand`, `Reserved`, `Available`)
$$\text{Available Stock} = \text{On-Hand Stock} - \text{Active Unfulfilled Reservations}$$
- **On-Hand**: Physical boxes on the shelf.
- **Reserved**: Goods promised to orders currently being packed or awaiting dispatch.
- **Available**: What the storefront and sales reps can sell. An order for 10 units will be refused if only 8 units are *Available*, even if 15 units are physically *On-Hand*.

### How Large a Quantity or Cost May Be
A quantity on one line, and the stock of one product, may be up to **1,000,000,000,000** (one trillion). A unit cost may be up to **9,999,999,999.9999**, and cannot be negative. Stock is also valued at its cost in the books, which hold money up to **999,999,999,999.99**, so a quantity that is fine on its own can still be refused when quantity times cost is more than that (for example, one trillion units at KES 15). Anything above these limits is refused with a plain message before anything is saved, and no stock changes: receiving 10,000,000,000,000 units says "The received quantity is too large to record: the most is 1,000,000,000,000. Check for an extra zero." The limits apply to receiving stock from a supplier, adjusting stock, writing off, counting and every document line, whether or not the product has a unit of measure set. In practice a figure this large is nearly always a typing slip, which is why the message asks the person to check for an extra zero. These are fixed limits of the system, not settings.

### Deactivating a Stock Location
- A location cannot be deleted or deactivated if:
  1. It holds physical `On-Hand` stock $> 0$.
  2. It has open in-flight stock transfers.
  3. It has active orders with unfulfilled reservations.
- The system blocks deactivation with the message: *"Cannot deactivate location: 14 units remain on hand. Transfer or write off stock first."*

---

## 8. Implementor Checklist & Go-Live Verification

| Step | Verification Task | Expected Result | Pass/Fail |
|---|---|---|---|
| 1 | Create Base Units of Measure (PCS with 0 decimals, KG with 3 decimals). | Decimal constraints enforced accurately during entry. | [ ] |
| 2 | Create Central Warehouse, Retail Shop, and Van locations. | Locations appear in Stock by Location matrix. | [ ] |
| 3 | Execute Opening Balance Cutover via Stock Ledger Wizard. | On-hand quantities reflect physical counts accurately. | [ ] |
| 4 | Perform a 2-step stock transfer from Warehouse to Retail Shop. | Stock moves to In-Transit upon dispatch, and to destination upon receipt. | [ ] |
| 5 | Build a Kit Product and place a test order. | Master kit is sold; individual component stock quantities are deducted. | [ ] |


### Business classification: tax authority code

The **Tax authority code** on a business classification is optional. Leave it empty when the company does not send items to KRA eTIMS; any number of classifications may have no code. When a code is entered it must be a whole number that no other classification uses. A product of a classification with no code cannot be sent to eTIMS: the registration is refused with a message asking for the code to be added on the classification first. The code can be added or cleared later on the classification's edit screen.
