# Guide 18: Bins and Layout (Products & Inventory > Bins and layout)

> **What a company can use today.** Switch a location on for bins, see what is in each bin, move stock between bins, and switch bins off again. Follow products by batch and expiry date, take the soonest expiry first, put a batch on hold or recall it, and see what is near its date. Write put-away rules that choose the bin arriving stock goes into, try them on an example before they are used, and publish them. Stock that sits in a bin that is not for sale (quarantine, damaged) is held out of what can be sold. Everything below about the layout comes first.
>
> **Layout.** Name the levels inside a location (for example Zone, Aisle, Rack, Shelf), lay out the bins with a pattern or import them from a file, print shelf labels, see the layout as a map, say which product belongs in which bin (pick faces, default bins and preferred bins), set each bin's type, storage class, limits and blocks, rename, retire and bring back places, and add bin types of the company's own. **Put-away rules, picking tasks, batches and expiry dates** follow in later releases. Switching a location on for bins changes no quantity, cost or figure in the books.

> **Warehouse work.** Choose which stock goes first when it is taken out (soonest expiry, oldest, newest, whole bins, the pick face, the nearest bin, whole bulk packs), and a customer's shortest shelf life. Give a category its own default bin. Switch a location to work from **job lists**: goods wait in the receiving bin, a put-away list sends each piece to its bin, orders, deliveries and transfers are picked from lists that hold the stock, pick faces are refilled from the reserve, and people confirm each job on a phone, with or without signal. Schedule cycle counts, have two people count the same bins, run the checks that prove the bins agree with the stock, and read the warehouse reports.

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **"It is somewhere in the warehouse."** A location holds stock as one figure. Bins give every shelf, rack and floor stack a code, so the next releases can say exactly where a product is.
- **A layout nobody wrote down.** The shape of the stockroom lives in the storekeeper's head. Here it is entered once, in the company's own words for each level, and can be printed from later.
- **Slow set-up.** A rack of 12 aisles by 4 shelves is made from a pattern in one step, after the person has seen what will be made.
- **Places that must not be used.** A leaking shelf or a damaged rack is blocked with a reason, and anyone looking at it sees why.

### Target Client Profiles
Wholesalers, distributors and larger shops with a stockroom, a cold room, racks or floor stacks. A shop with a single counter does not need bins and loses nothing by leaving them off.

### Commercial Sales Pitch & Talk Track
Ask: "If I asked your storekeeper where the 2 kg flour is right now, how long would it take?" Then show the layout of one location in a few minutes using *Shop with stockroom* or *Warehouse with racks*, and say that put-away, picking and expiry follow on this base.

### Measurable ROI & Safeguards
Faster finding and picking once stock is placed in bins; fewer mistakes when two people share a store. Nothing is deleted: a place that is retired keeps its history and can be brought back.

## 2. Prerequisites & Configuration Sequence

1. At least one stock location ([Guide 05](05-products-catalog-and-inventory-control.md)). The default location, Main stock, is always there.
2. Permissions: *See the layout of a location* to open the screen; *Name the levels of a location, make, rename, block and retire its bins, and add bin types* to change anything. A person with only the first sees everything and no buttons.
3. Decide, per location, before naming levels: how many levels, what the company calls them, and which character joins the parts of a code. The names and the joining character cannot be changed once bins exist.

## 3. Module & Sub-Module Architecture

- A **location** (warehouse, shop, van) is divided into **levels** of the company's own naming, one to five. The outer levels are **containers** (a zone, an aisle, a rack). The deepest level used is the **bin**. Only a bin can hold stock.
- Every location with a layout has one **unassigned** bin, made by the system. It will hold stock that has no better place when a location is switched on for bins. It cannot be renamed, changed or retired.
- A **bin type** says what a bin is for and what may be done in it. Ten come with the system (Receiving, Storage, Pick face, Bulk reserve, Floor stack, Dispatch, Returns, Quarantine, Damaged, Van shelf). The company may add its own, based on one of the ten.
- Two choices are kept per location, ready for when stock is placed in bins: how stock that cannot be sold is kept, and who chooses the bin when a sale takes stock.

| Choice | Options | Default |
|---|---|---|
| Stock that cannot be sold (quarantine, damaged) | Marked inside the same location, or kept in a location of its own | Marked inside the same location |
| When a sale takes stock, the bin is chosen by | The system, by rule, oldest stock first; or a person, afterwards, on the move screen | The system |
| Whether the location uses bins | Off, Track, Directed | Off. *Switch on bins* makes it Track; *Work from job lists* makes it Directed. Going back needs every job list finished or cancelled |

## 4. Interface-by-Interface Walkthrough

**Layout tab.**
- *Location*: a picker; choose the location to look at. The first time a location is opened it shows the setup form.
- *Setup form*: the level names in order, four ready-made starting points, the joining character, and the two choices above. A line shows what a bin code will look like.
- *Setup summary*: the level names, the joining character and the two choices in words, with *Change setup*.
- *Make bins*: opens the pattern form (section 6).
- *Import bins*: opens the file import (section 6).
- *Map*: opens a drawing of the bins, for the whole location or for the container you have opened (section 6).
- *Print labels*: opens the label sheet for the whole location, or for the container you have opened.
- *Find a bin*: search by bin code or by the printed label code, anywhere in the location.
- *Show retired places*: includes retired containers and bins, marked *Retired*.
- *The trail*: where you are, from the location down to the container you opened; each part can be clicked to go back up.
- *The list*: at the top, the unassigned bin and the outer containers. Each row shows its code, what it is, how many bins it holds (containers) or its storage class (bins), any block and its reason. *Open* goes into a container. *Edit*, *Rename*, *Retire* and *Bring back* appear for people allowed to manage.

**Pick faces tab.** The products that have a bin of their own in the chosen location. Each line shows the product and its code, the bin and its type, what the bin is for that product, the refill levels of a pick face, and *Kept when empty* or *Bin retired* where that applies. *Find a product or a bin* searches by product name, product code or bin code; the buttons beside it show all lines or only one kind. *Assign a product to a bin* adds a line; *Change* edits one; *Remove* takes one away after asking once.

**Stock in bins tab.** For a location that uses bins: every bin and what it holds, with the product, the quantity, *Not for sale* where the bin is not for sale, and any stock held for a pick. *Find a product or a bin* answers both "where is it?" and "what is in it?". *Move* takes stock out of a bin: choose the bin it goes to, how much, and a note if wanted. For a location that is not using bins the tab says so.

**Batches and expiry tab.** Batches of every product, soonest expiry first. Each shows the product, the batch number, how much is in bins, its state (*Good*, *On hold*, *Recalled*, *Expired*), the expiry date and the days left. The buttons narrow the list to *Near expiry*, *Expired*, *On hold* or *Recalled*; *Include batches with no stock left* adds the used-up ones. *Where is it* lists every bin, in every location, that holds the batch. *Hold*, *Release* and *Recall* ask why and keep the reason. *Follow a product by batch* at the top (for people who may manage batches) chooses, for one product: not followed, followed by batch, or followed by batch and expiry date, how many days it keeps, and how many days before expiry it counts as near. When the screen opens, batches whose date has passed are marked *Expired*.

**Put-away rules tab.** The rules that choose the bin when stock arrives in a location that uses bins. They run from the lowest *Order*; the first that finds a bin decides, except that a rule that finds room for only part of the arrival passes the rest to the next rule. Anything no rule places goes where it went before rules existed: the product's own default or preferred bin, a receiving bin, or the unassigned bin. Each rule shows its order, its method, what it is for, the location it covers, any safeguard that is off and why, and whether it is a draft, in use or stopped. *New rule*, *Start with the standard rules* (when none are in use), *Try it on an example* and *Show stopped rules instead* are at the top; *What a product needs from its bin* sets a product's storage class and how fast it sells.

**Bin types tab.** The ten types that come with the system and any the company has added, each with what it allows. *New bin type* adds one. *Stop* and *Restart* appear on the company's own types.

**Removal rules tab.** The rules that choose which stock goes first when it is taken out for a sale, a delivery or a transfer. They run from the lowest *Order* and the first that fits the line decides; a line no rule fits is taken soonest expiry first when the product is dated, oldest first when it has batches, and from the nearest bin otherwise. Each rule shows its order, its name, its state (*Draft*, *In use*, *Stopped*), how it picks and what it is for. *New rule* adds a draft; *Change* edits a draft; *Publish* puts it in use (and stops the rule it replaces); *Copy to a draft* starts a replacement for a rule in use; *Stop* ends a rule. *Show stopped rules instead* lists the stopped ones.

**Checks tab.** The result of the nightly check that the bins agree with what each location holds and with the record of every move, and *Check now* to run it at once. It lists, in words, a bin that disagrees with its location, a bin and its record of moves that disagree, a not-for-sale figure that is wrong, stock held for picking that no job explains, stock in a container or a retired bin, expired stock still counted for sale, a list open too long, and codes that differ only by capital letters. It changes nothing.

**Pick faces tab (additions).** Each pick face shows what it has to sell (on hand less what is held for picks, plus what is on its way) and goes amber with *below minimum* when it is due. *Refill the N faces below minimum* (or *Check the faces for a refill*) makes the refill list. Under the lines, *Bin for a whole category* sets the bin a category goes to when a product has none of its own.

**Put-away rules tab (additions).** *Sales speed from picks* works out A, B or C for each product from how often it was picked, shows what it would give, and sets it. Products that already have a speed keep it unless *Replace speeds already set* is ticked.

**Stock in bins tab (addition).** A product followed by batch shows its batch beside each line, and *Move* moves that batch. A bin holding two batches of a product needs the batch named, and the line you press *Move* on names it.

**Layout tab, location setup (addition).** *Work from job lists* / *Stop using job lists* switches the location between Track and Directed, asking why.

**Sales lines that name a batch (addition).** On a sales order, credit sale or sales invoice, a line for an item followed by batch can ask for one batch in its **Batch** box. The box lists only batches that can be sold now. See [Guide 03](03-sales-quotes-and-customer-orders.md) for how the line behaves.

**Pallets tab.** Pallets, cases and cages of the chosen location: scannable containers that sit in one bin and hold named amounts of products and batches, so a whole pallet moves with one scan. On the left, a search (by pallet code or by bin), *New pallet*, and the list: each shows its code (`HU-0000123`), what it is, the bin it is in and how many lines it holds. On the right, the one that is open: the lines on it (product, batch, expiry, quantity, unit, *Take off*), *Print the label*, *Move the whole pallet* (a bin, *Move it*), *Put stock on the pallet* (the stock in the pallet's bin that is not on any pallet, a quantity, *Put it on*) and *Take the pallet apart*. A person who may only see the layout sees the lists and no buttons. Stock never belongs to a pallet: it is always the bin's, so no stock figure, no value and no report in the books changes when a pallet is made, loaded or moved.

**Warehouse app, Move a pallet** (`/warehouse/pallets`, from *Move a pallet* on the home screen). *Scan or type the pallet*: the pallet's contents and bin appear. *Scan or type the bin it goes to*, then *Yes, move it*. The camera button shows only on a phone that can read codes; typing always works. The move is checked against the stock as it is now, so it needs a signal and is not kept for later like a confirmed job.

**Warehouse jobs** (Products & Inventory > Warehouse jobs). Every job list: its number, kind (*Put away*, *Pick*, *Refill*, *Move*), place, how many jobs are done, who has it, its priority and when it was made. Buttons narrow it by kind and by *Waiting or being done*, *Done*, *Done in part* or *Cancelled*; *Place* limits it to one location. With a place chosen, *Make a put-away list* lists what is waiting in the receiving bin (or the unassigned bin) and *Refill pick faces* makes the refill list. Choosing a list shows its jobs in walking order with the bin to take from, the bin to put in, the quantity and its unit, the state and why that bin was chosen. A supervisor can *Give out* a list to a member of staff or *Take back*, *Do sooner*, *Do later*, *Cancel the list* (with a reason) or *Set aside* a single job (with a reason).

**Warehouse app** (`/warehouse`, signed in as staff; add it to the phone's home screen). *My lists* shows the lists given to the person and, under *Nobody has these yet*, the ones they can *Take*. A list opens on its first job: the bin in large letters, how many of what (batch, expiry and why here under it), a box to scan or type the bin the person is at, a quantity box, and *Done*. A put-away can be put in a different bin (a reason is asked); less than asked needs a reason (not found, damaged, expired, other). With no signal the phone keeps what was confirmed and sends it in order when signal returns; a confirmation the server cannot accept (someone else did the job, the list was cancelled) is shown with its reason.

### Warehouse reports

Found under *Reports > Products and inventory*, where each report has its own line and its own address (for example `/admin/reports/warehouse-idle-stock`) and opens the Warehouse reports screen on that report. The old address `/admin/inventory/reports` goes to the first of them. Seeing them needs the permission to see stock. Every report can be narrowed by location, some by period, some by a way of grouping, and any of them can be downloaded as a spreadsheet (up to 50,000 lines for the bin ledger, 5,000 for the rest on screen). Nothing in a report changes any stock.

The screen lists the reports as cards. Choosing one shows its question, the filters it uses and *Show the report*; the result has a totals line where adding up makes sense, and a short note saying what is counted and what is left out.

| Report | The question it answers | Narrow it by | What it shows | Proved against |
|---|---|---|---|---|
| Stock by bin | What is in each bin, zone or class of bin, and how much of it is not for sale? | Location; each bin, each zone or each storage class | Per bin: location, bin, product, SKU, batch, expiry, on hand, held for picks, not for sale, and the unit. Per zone or class: bins in use, products, on hand, not for sale | What each location holds, to the unit |
| Expiry ageing | How much stock expires within 30, 60 and 90 days, and what is it worth? | Location | By category: quantity expired, within 30, 31 to 60, 61 to 90 days, later, and with no date; value of what is expired or within 30 days, at cost | What each location holds, to the unit |
| Bin utilisation | How full is each zone, which bins are empty, and which are over their capacity? | Location | By zone: bins, empty bins, units held, capacity in units, share of capacity used, bins over capacity | The bins' own limits and contents |
| Put-away performance | How long does it take to put goods away, and how often is the suggested bin not used? | Location; period | By person: jobs, units, median minutes from the list being made to the job being done, jobs put in another bin and their share, jobs where less was moved than asked | The done jobs of put-away lists |
| Pick performance | How many lines does each person pick, and how many come up short? | Location; period | By person: lists, lines picked, units, short lines and their share, lines per hour | The done jobs of pick lists |
| Count accuracy | Which bins and which counters have the most differences? | Location; period; each bin, each counter or each product | Lines counted, lines with a difference, the share that were exact, the net difference and the difference ignoring sign | The posted counts |
| Slotting suggestions | Which fast sellers sit far from dispatch, and which slow ones sit near it? | Location; period | Product, where it is now, times picked, a suggestion (move closer or farther) and why. Suggestions only; a person decides | The picks in the period |
| Shrinkage | Where and by whom is stock being written down? | Location; period | By bin, person and cause (a count found less, or written down): lines, units and value at cost | The bin ledger |
| Batch trace | Where did a batch come from, where did it go, and where is it now? | A batch number (needed); optionally one product | Every receipt, move and issue of the batch: when, what happened, bin, quantity, unit, the document and the customer; then where the rest is now | The bin ledger |
| Put-away overrides | When was goods put in a different bin than the one suggested, by whom, and why? | Location; period | When, person, product, the bin suggested, the bin used and the reason they gave | The done jobs of put-away lists |
| Bin ledger | Every change of what is in a bin, in order, for a period. | Location; period | Entry number, time, location, bin, product, SKU, batch, kind, quantity, unit, document, reason, person, note | The location's own stock ledger |
| Stock that cannot be sold | What is in the bins but cannot be sold, why, and what is it worth? | Location | Bin, product, SKU, batch, expiry, the reason (batch on hold, recalled or expired; bin not for sale; held for a pick), quantity, unit and value at cost | What each location holds, to the unit |
| Stock that has not moved | Which bins hold stock that nobody has touched for a long time? | Location; how long (60, 90, 180 days or a year) | Bin, product, SKU, batch, when it last moved, days idle, on hand, unit and value at cost, largest value first. The receiving and unassigned bins are left out | What each location holds, to the unit |
| Warehouse work | Which job lists are open or were made in a period, who has them, and how far along are they? | Location; period; all lists or open ones only | List number, kind (put away, pick, refill, move, count), place, state, who has it, priority, jobs, jobs done, short picks, when it was made and hours since | The job lists themselves |

**How to read them.** Value is the product's cost now, not what it was bought at. A line with no batch leaves the batch cell empty. Units are in the unit the product is counted in. A report that reaches 5,000 lines says so under the table; narrow it by location or period, or download it.

**Reading Stock that cannot be sold.** *Held for a pick* is stock that is good but promised to a pick list; it leaves the shelf when the order is issued. Everything else on that report needs a person: release a batch from hold, put a recalled batch right, write off what has expired, or move stock out of a bin that is not for sale.

**Reading Stock that has not moved.** It is a list to act on, not a verdict: a seasonal line may be idle for good reason. The usual actions are a price cut, a return to the vendor, a transfer to a shop that sells it, or a write-off.

**Stock counts (additions).** *Scheduled counts* lists when each part of a location is counted again, with *New schedule*, *Switch off* and *Open the counts that are due now*. A new count by bin can be limited to products of one sales speed and can need two people.

**Stock transfers (addition).** *Make the pick list* on a transfer waiting to be sent holds the stock in its bins and lists the picks, where the sending place works from job lists.

**Customer card (addition).** *Shortest shelf life accepted* gives the share of a batch's life (1 to 100%) and/or the days that must be left on the day of delivery.

**Send stock back (addition).** Each line can name the batch the goods go back from.

## 5. Granular Field-by-Field Reference

| Field | Where | Rule |
|---|---|---|
| Level names | Setup | 1 to 5 names, up to 24 characters each, none repeated |
| Joining character | Setup | Dash, dot, slash or colon; default dash |
| Level pattern | Make bins | A lettered range (`A to D`), a numbered range (`01 to 12`, keeping leading zeros) or a list (`Cold, Dry`); each part is 1 to 12 letters, digits or underscores; `UNASSIGNED` is reserved; at most 999 values per level |
| Bin type | Make bins, Edit | One of the active bin types |
| Storage class | Make bins, Edit | Ambient, Chilled, Frozen, Secure cage, Hazardous; default Ambient |
| What may share the bin | Edit | Anything, One product, One batch; empty means the bin type decides |
| Ranking | Edit | 1 to 100; default 50; higher is chosen first between otherwise equal places |
| Walking order | Edit | A whole number; pick lists will be sorted by it. Set from the order the pattern makes the bins in |
| Limits | Edit | Units, kilograms, cubic metres, positions; any or none; above zero when filled in |
| Block (put in, take out, count) | Edit | Needs a reason, up to 200 characters |
| Import file columns | Import | `code` (required), then `type` (a bin type code), `class` (storage class), `ranking`, `units`, `kg`, `m3`, `positions`; any order, any case; at most 2 MB and 20,000 lines |
| Removal rule: name, order, which stock goes first | Removal rules | Name up to 80 characters; order 1 to 9999; one of the seven ways |
| Removal rule: only for | Removal rules | Kinds of tracking, channels (web shop, sales orders, cash sales, sales invoices, van sales, transfers) and up to 50 products; nothing chosen means all |
| Removal rule: one batch for the whole line | Removal rules | Off by default; when on, a line no single batch covers is short rather than mixed |
| Category bin | Pick faces | One bin per category in each location; the bin must be a bin of that location that can take stock |
| Sales speed look-back | Put-away rules | 7 to 730 days; default 90 |
| Count schedule | Counts | Name up to 80 characters; a place; optionally an aisle or bin and a sales speed; repeats every 1 to 366 days; first count on a day (default today); blind (default on); two people (default off) |
| Shortest shelf life | Customer card | Share 1 to 100 and/or days 0 to 3650; empty means any batch |
| Batch on a returned line | Send stock back | Up to 60 characters; empty means the batch the removal rule chooses |
| Priority of a list | Warehouse jobs | -9 to 9; higher is done first |
| Reasons | Warehouse app | Less than asked: not found, damaged, expired, other. Put in another bin: the bin is full, the bin is blocked, another bin is closer, does not suit the bin, other |
| Label size | Print labels | Large: 12 on an A4 sheet; Small: 24 on an A4 sheet; Roll: one under another for a thermal printer 80 mm wide |
| Bin is the product's | Pick faces | Pick face, Default bin, Preferred bin |
| Refill when it falls below / Fill it up to | Pick faces | Pick face only. Numbers in the unit the product is counted in; the first is zero or more, the second above zero, and the first cannot be more than the second. Both are needed |
| Keep it assigned when it is empty | Pick faces | Pick face only; on by default |
| Pallet kind | Pallets | Pallet, Case or Cage |
| Pallet code | Pallets | `HU-` and seven digits, made by the system from its own number series, never reused; the label carries `qsell:hu:` and the code |
| Pallet note | Pallets | Up to 200 characters; optional |
| Quantity on a pallet | Pallets | Above zero, up to three decimals, in the unit the product is counted in; never more than the bin holds that is not already on another pallet |
| Bin code | Everywhere | The parts joined by the joining character, for example `DRY-03-B`. Unique in a location, capitals or small letters alike |
| Label code | Everywhere | `B` and seven digits, made by the system, never changes, even when the bin is renamed |
| Bin type code | Bin types | Capital letters, digits, underscores, up to 20; unique |

## 6. Step-by-Step User Actions (Down to the Last Click)

**Set up a location.** Open *Bins and layout*, choose the location, name the levels (or press one of the starting points), pick the joining character and the two choices, press *Save setup*. The unassigned bin appears.

**Follow a product by batch.** On the Batches and expiry tab, choose the product, how it is followed, how long it keeps (optional) and the near-expiry window (optional, 30 days if empty), and press *Save*. Stock the product already has in bins goes into one batch called OPENING, with no date, so nothing is lost; counting it in again by batch splits it. A product followed by expiry date cannot be set back to not followed while any stock sits in batches, and cannot be followed by date while a batch in stock has none.

**Receive a product that is followed by batch.** In a location that uses bins, a receipt of such a product needs the batch number, and the expiry date when the product is followed by date; if only the day it was made is given and the product has a shelf life, the expiry date is worked out. The same batch received again joins the stock already in that batch. A batch keeps its date: receiving it with a different date is refused. A batch received already past its date is marked expired and cannot be sold. In a location that does not use bins, batches are not asked for. The received goods note asks for the batch on each line that needs one (see [Guide 09](09-vendor-management-procurement-and-payables.md)); a stock count or adjustment that gives the batch also works.

**Hold, release or recall a batch.** On the Batches and expiry tab press *Hold*, *Release* or *Recall* on the batch, say why, and confirm. The stock of the batch in every location is held out of what can be sold, or put back, in the same step. A recalled batch cannot go straight back on sale: move it to hold first, then release it. Stock that sits in a bin that is not for sale stays unavailable when its batch is released.

**Write a put-away rule.** On the Put-away rules tab press *New rule*. Give it a name and an order, choose a location or leave it for every location, and choose how it picks a bin:

| Method | What it does |
|---|---|
| The product's pick face | Fills the product's pick face up to its maximum |
| The product's default or preferred bin | Uses the bin set for the product, if it has room |
| A bin already holding this batch | Keeps a batch together |
| A bin already holding this product | Keeps a product together |
| An empty bin | The best empty bin that suits the product |
| The bin that fits best | The smallest bin that holds it all, or the roomiest in turn |
| The bin nearest the dock | The earliest place in the walking order with room, for fast sellers |
| A bin named in the rule | Always that bin |

Then say when it applies (products that need a storage class, sales speed A, B or C, the kind of arrival such as goods from a supplier or goods returned by a customer; empty means everything) and where it looks (one aisle or part of the layout written like `A` or `A/03`, bins of one storage class). A tie between two bins is broken by ranking, then walking order, then code. The three safeguards are on by default: never put more in a bin than it holds, keep products that need cold or secure storage in the right bins, and keep to what each bin allows to be mixed. Switching one off needs a reason, which is kept and shown on the rule. The rule is saved as a draft and does nothing yet. The limit of a bin is its *Units* limit; limits by weight and volume are kept on the bin but not used by the rules.

**Try a rule.** *Try it on an example* asks: for this product, this many, with this batch, this kind of arrival, in this location, where would it go? It shows each part, which rule chose it and why, what no rule could place, and what each rule did. Tick *Include the draft* to see how a draft would change the answer in its place in the order. Nothing is moved.

**Publish, change and stop a rule.** *Publish* puts a draft to use. A rule in use cannot be edited: *Copy to a draft*, change the copy, and publish it, which stops the one it replaces in the same step. *Stop* asks why; a stopped rule is kept for the record. *Discard* does the same for a draft. Every step is recorded with who and when.

**Count the bins.** Under Stock counts press *New stock count*, choose the location and *Count by bin*, and if wanted one aisle or bin. Each line is a product in a bin, and a batch of it if it has batches, with what the bin ledger says it holds. Write what is found on each line and press *Save counted figures*; *Found something that is not on the list?* adds a product with its bin, and its batch and expiry date if it has them. A blind count hides what each bin should hold from those who count. Handing in, approving and posting work as for any count. Posting puts each difference in the bin and batch where it was found, so the bins and the location still add up. A sale or move made while counting is allowed for. A product followed by batch found with no batch cannot be posted. Bins blocked from counting are left out. Count a location that does not use bins by product, as before.

**Switch on bins for a location.** On the Layout tab, under the setup summary, press *Switch on bins*. The screen first says what stands in the way, in words, or what the switch will do. It needs: the levels named, at least one bin made, the location not allowed to go below zero, and no product showing less than zero. Pressing *Switch on* puts everything the location holds into the unassigned bin, in one step. No quantity or cost changes and nothing reaches the books. Then move each product to its place on the Stock in bins tab. This needs the permission to switch locations on for bins.

**How stock moves once bins are on.** Goods received go into the product's default bin, then its preferred bin, then a receiving bin, and otherwise the unassigned bin; goods returned by a customer go to a returns bin first if there is one. A sale or a transfer takes stock from the bins in this order: soonest expiry, then the earliest place in the walking order; it never takes from a bin that is not for sale, from a batch that is not good, or from a batch past its date, even in the hours before the batch is marked expired. A write-off or a return to a supplier may take from any bin. With the choice "A person chooses afterwards", a sale starts from the unassigned bin and a person corrects the bin on the Stock in bins tab. Every movement keeps a short note of why that bin was chosen.

**Move stock between bins.** On the Stock in bins tab press *Move* on a line, choose the bin, enter how much, press *Move*. The move is refused if the quantity is more than the bin holds (less any held for a pick), if either bin is blocked, if the bin it goes to is not one stock is put away in, or if putting stock into a bin that is not for sale would leave less to sell than orders have been promised. A move changes nothing in the books.

**Switch off bins.** *Switch off bins* asks why. The location goes back to one figure per product; the record of what was in each bin is kept; stock that was held in bins that are not for sale can be sold again, and the screen says how many products that is. This needs the same permission.

**Make bins from a pattern.** Press *Make bins*. For each level write its pattern, from the outside in; leave the deeper levels empty to make bins at the level you stop. Choose the bin type and storage class. For three or more levels, tick the box to walk every second aisle backwards if pickers should go up one aisle and down the next. Press *See what this makes*: the screen says how many bins, in how many places, how many already exist (they are left as they are) and shows the first codes. Press *Make N bins*. Running the same pattern again makes nothing new.

**Import bins from a file.** Press *Import bins*, then *Download the empty file* and fill it in with a spreadsheet: one bin per line, the code being the parts of the place joined by the location's joining character, for example `DRY-03-B`. The containers above each bin are made for you. Choose the file; the screen at once says how many bins and new containers it would make and how many already exist, or lists the problems with the line number of each (up to 25 are shown, the rest are counted). Choose the bin type for lines that have none, then press *Make these bins*. Nothing is made if any line has a problem. Bins that already exist are left as they are; the import never changes an existing bin. The walking order follows the order of the lines, after the bins already there.

**Read the map.** Press *Map*. Each bin is a tile with the last part of its code, in rows by the container it sits in. *Colour by What is in it* shows Empty, In use, Full, Blocked and Retired, each with its own mark as well as its colour, with a count of each in the key. *Colour by Storage class* shows Ambient, Chilled, Frozen, Secure cage and Hazardous. Press a tile to see its code, type, storage class, limits and, for a blocked bin, the reason. Up to 600 bins are drawn at a time; open a container to map the rest. Until stock is placed in bins, every bin that is open shows as Empty; a bin shows as Full when what is in it reaches one of its limits, and as In use when it has stock and no limit has been reached.

**Print labels.** Press *Print labels*. Choose the label size, check the sheets shown, press *Print labels* and print on ordinary A4 paper. Each label has a QR code, the bin code in large letters, the location and the short label code. The QR code holds the label code, not the bin code, so a printed label stays correct when a bin is renamed. Labels are in walking order. Up to 600 labels come at a time; for a larger layout open a container and print its labels. Retired bins and the unassigned bin get no label.

**Assign a product to a bin.** On the Pick faces tab press *Assign a product to a bin*. Choose the product (only products held in stock are offered) and what the bin is for it. For a pick face only bins of a type that orders are picked from are offered; enter the level at which it should be refilled and the level to fill it up to. Press *Assign*. A pick face is one product's slot: no second product can be put on the same bin. A product has at most one default bin in a location, and cannot be assigned to the same bin twice. To move a product to another bin, remove the line and assign it again. Nothing is moved and no stock is touched; these lines are what put-away and refilling will use in a later release, so the screen does not yet show how much is in a pick face.

**Change one bin.** *Edit* on the bin opens its settings. Save sends the version the person saw; if someone else saved first, the screen says so and nothing is overwritten.

**Block a bin.** In *Edit*, tick what is blocked and say why. Untick to open it again.

**Rename a container or bin.** *Rename* asks for the new code part only. Every code under a container changes with it; labels do not.

**Retire.** *Retire* asks why, then retires the place and everything inside it. *Keep it* cancels. Retired places are hidden unless asked for, keep their history and are never offered for stock.

**Bring back.** *Bring back* on a retired place brings back what was retired with it. It is refused while the container above it is still retired.

**Add a bin type.** *New bin type*: a code, a name, what it works like, and the six things it may allow, which start from the chosen type and can be changed.

**Write a removal rule.** Removal rules tab > *New rule*: a name, an order, which stock goes first, who it is for, and whether a line must come from one batch > *Save as a draft*. Check it reads as intended, then *Publish*. Only a draft can be changed; to change a rule in use, *Copy to a draft*, change that, and publish it, which stops the old one.

**Set a customer's shortest shelf life.** Open the customer > *Shortest shelf life accepted* > the share of life left and/or the days > *Save*. Orders and deliveries to that customer then skip batches with too little life left on the day of delivery; if only such batches could fill a line, the refusal says so.

**Give a category its own bin.** Pick faces tab > *Bin for a whole category* > the category and the bin > *Set the bin*. A receipt of a product with no bin of its own goes there; the product's own default bin still wins.

**Work from job lists.** Layout tab > the location > *Work from job lists* > a reason > *Yes, work from lists*. From then goods that arrive wait in the receiving bin (or the unassigned bin when there is no receiving bin). *Warehouse jobs* > choose the place > *Make a put-away list*; the same happens every five minutes by itself. *Give out* the list, or let the loader take it in the warehouse app. When every job is done the list shows *Done*; a job that found less shows *Done in part*.

**Run the day from the Warehouse jobs board.** Products & Inventory > Warehouse jobs. The buttons at the top narrow the lists by kind (all, put away, pick, refill, move) and by state (waiting or being done, done, done in part, cancelled). Open a list to see its jobs in walking order, each with the bin to go to, the product, batch, quantity and unit, and why that bin was chosen. *Give out* hands the list to one person; *Take back* returns it to the pool. *Do sooner* and *Do later* move its priority up or down one step (-9 to 9). *Set aside* on a job skips it with a reason; *Cancel the list* needs a reason and lets go of any stock it was holding. *Make a put-away list* and *Refill pick faces* work on the place chosen above them. A list that someone else changed while the screen was open says "Someone else changed this list. Reload to see their change." and nothing is overwritten.

**Do a list on the phone.** Open the warehouse app at the address `/warehouse` and add it to the home screen. *My lists* shows the lists given to the person; under *Nobody has these yet* are lists they can *Take*. Open a list: the bin is shown in large letters, then how many, which product and batch, and the unit. Scan the bin's label with the camera, or type the code. A scan of the wrong bin is refused and says which bin is wanted. *Done* confirms the job. When less than asked is found, choose why (not found, damaged, expired, other) and enter what was found; for a put-away in another bin, choose why (the bin is full, blocked, another is closer, does not suit, other). With no signal, confirmations are kept on the phone and sent in order when the signal returns; the list says how many are waiting to be sent, and a confirmation sent twice counts once.

**Make the pick list for one order.** Open the order (Orders, or Sales orders > the order), and in its *Stock* panel press *Make the pick list*. The button shows only for a person who may give out job lists, when part of the order's stock is still held at a place that works from job lists. The panel then lists the pick lists made, with their numbers. A line that asked for a batch is picked from that batch. An order that is delivered is better picked through its delivery, so each delivery has its own list.

**Make a pallet and put stock on it.** Bins and layout > Pallets > *New pallet* > pallet, case or cage > the bin it is in > *Make the pallet*. Open it, choose a line under *Put stock on the pallet* (stock in that bin that is not on a pallet), type how many (it starts at all of it) and *Put it on*. Repeat for other products or batches. A bin that holds more than one batch of a product asks for the batch, which the line you choose already names. *Print the label* gives a label to stick on the pallet.

**Move a pallet.** On the screen: open the pallet > *Move the whole pallet* > the bin > *Move it*. On the phone: Move a pallet > scan the pallet > scan the bin > *Yes, move it*. Every line moves together, batches kept; if any line cannot go (the bin is blocked or full of another product where it allows only one, or some of the stock is held for a pick) nothing moves and the reason is shown. The stock ledger and the books are unchanged: it is a move inside the location.

**Take stock off a pallet, or take it apart.** *Take off* on a line leaves that stock in the bin, loose. *Take the pallet apart* asks once; the pallet is closed, its code is not used again, and its stock stays in the bin, loose.

**Pick an order from a list.** Releasing a delivery for picking makes its pick list at once. A transfer's list is made with *Make the pick list* on the transfer. An order that is delivered is picked through its delivery, so there is one list for each delivery's lines. The list holds the stock in its bins, so no one else is sent for it. The loader confirms each job; when the order's stock is issued, it leaves from exactly those bins and the hold is let go. A loader who finds less says why: the shortfall is let go, the rest is looked for in other bins in the same step, and a blind count of that bin is opened.

**Refill pick faces.** Set each pick face's minimum and maximum on the Pick faces tab. A face whose level falls below its minimum is refilled from the reserve, soonest expiry first, up to its maximum, when a pick is made, every ten minutes, and when *Refill the faces below minimum* is pressed. A face with a refill already on its way is left alone.

**Schedule counts.** Counts > *Scheduled counts* > *New schedule* > a name, the place, optionally an aisle and a sales speed, how often, and whether it is blind or needs two people > *Save the schedule*. The morning job opens each count that is due; a schedule whose last count is still open is not opened again, and a part with nothing in it is skipped and tried again tomorrow.

**Count with two people.** Open the count by bin that needs two. The first person counts and saves; a different person opens it and counts as the second. Neither sees the other's figures. The count can be handed in only when the two agree line by line; otherwise one of them counts those lines again.

**Prove the bins.** Bins and layout > *Checks* > *Check now*. Findings are explained in words; nothing is changed by the check.

**Trace a batch.** Reports > Products and inventory > *Batch trace* > the batch number > *Show the report*: where it was received, every move, every issue with the order and customer, and where the rest is now.

## 7. Conditions, Business Rules & Edge Cases

- The level names and the joining character cannot change once the location has bins; the two choices can change at any time.
- A bin cannot be moved to another place in the layout. To change where something sits, retire it and make it again.
- Nothing can be put under a bin; the deepest level holds bins only; a level cannot be deeper than the location's names.
- One run of the pattern form makes at most 5,000 bins. An imported file may have up to 20,000 lines. Larger layouts are made in parts.
- An imported code may have no more parts than the location has levels; a bin cannot be the start of another bin's code; the same code cannot appear twice in a file.
- A pattern that would turn an existing container into a bin, or the other way round, is refused with the code named.
- A retired place with the same code as one in the pattern stops the run; bring it back or choose another code.
- The unassigned bin and the bin types that come with the system cannot be stopped, renamed or retired.
- A bin type in use by active bins cannot be stopped.
- Saving a location's setup, making bins, renaming, retiring and bringing back are recorded with who and when.
- A product and bin can be assigned only while the bin is in use and is not the unassigned bin. A bin with assignments can still be retired; its lines then show *Bin retired* and should be moved to another bin.
- Two people changing the same line: the second to save is told and nothing is overwritten.
- A batch is expired the day after its expiry date; on the date itself it can still be sold.
- A batch keeps its date and its product. Only its state changes.
- A location that uses bins cannot be allowed to go below zero. To allow it, switch bins off first.
- A bin that holds stock cannot be retired, and neither can a container with stock in any bin inside it. Move the stock out first.
- While a location is being switched on or off, stock movements at that location wait for a moment, then carry on.
- Capacity limits are used when goods are put away: a bin over its capacity is left out. Capacity is in units; weight and volume limits are kept but not yet used.
- Moving a batch needs the batch named when the source bin holds more than one batch of the product. Stock moved into a bin that is not for sale, or a batch that is on hold, recalled or expired, counts as not for sale.
- A location that works from job lists keeps arriving goods in the receiving bin; the put-away rules run when the list is made. A location in Track mode is unchanged.
- A confirmation sent twice changes nothing; two people confirming the same job at once: the second is told who did it.
- A list cancelled lets go of the stock held for its picks. A job already done stays done.
- Bins cannot be switched off, and job lists cannot be switched off, while a list is open.
- Stock held for a pick is not taken by any other pick or issue; it is taken by the issue of the order the pick was for.
- A removal rule or put-away rule in use is not edited; copy it to a draft.
- A sales line that names a batch is refused when the batch is not that item's, is not good, has expired, or has less that can be sold than was asked (the same batch on two lines is added up). When the order is issued, the named quantity leaves from that batch and the rest follows the removal rules; if the batch has less than named by then, the rest is taken by the rules and the shortfall is not hidden: the movement of each part is in the bin ledger with the batch. A pick list made for the order picks the named batch for its part.
- A sale that is issued with no pick list now applies the customer's shortest shelf life and the removal rules for the sales channel, the same as a pick list does.
- A pallet never claims more of a product and batch than its bin holds, counting every pallet in the bin together. When stock leaves a bin another way (a sale, a pick, a count, a loose move), the pallets in that bin are cut back, newest line first, until they claim no more than is there; a pallet that is moved whole is not cut back by its own move and does not disturb another pallet in the bin.
- A pallet is moved all or nothing, in one transaction, and two people moving the same pallet at once are served one after the other.
- The nightly check and the Checks tab list a pallet that claims more than its bin holds, or sits in a retired bin.
- Seeing pallets needs the permission to see the layout; making, loading, moving and taking apart needs the permission to move stock between bins.
- A purchase return that names a batch takes the stock from that batch only.
- A scheduled count is never opened twice for one open count.
- A reason is kept for every list cancelled, job set aside, bin overridden and rule stopped.
- Warehouse reports read the bin and location ledgers directly; stock by bin adds up to the stock the locations hold.
- The warehouse reports are listed in the Reports hub under Products and inventory, each with its own address under Reports and opening the Warehouse reports screen on that report; the screen has the spreadsheet download. Each report's tie-out is stated in the table in section 4; those proved against the stock ledger are checked in the automated tests on every release.
- Roles: a *Warehouse* role (floor staff) can see the layout, move stock, do put-away and pick jobs and count; supervisors also need *Make, give out, re-order and cancel the warehouse job lists*. The Warehouse role is made the first time the system starts after the update. The bins, batches and job-list permissions are also added once, at that start, to the built-in roles that already existed (Administrator, Manager): they are added where missing, a permission refused to a role stays refused, and one an administrator takes away later is never given back.

## 8. Implementor Checklist & Go-Live Verification

- [ ] The company's own words for the levels are agreed with the storekeeper before saving the setup.
- [ ] One test location is set up with a small pattern, for example one aisle of two shelves; the preview, the list, a rename and a retire and bring back all behave as described.
- [ ] A person with view-only access sees the layout and no buttons.
- [ ] The unassigned bin is present in each location with a layout.
- [ ] Common pitfalls: choosing the joining character after bins exist (it cannot change); using a slash while the warehouse also prints codes in a way that breaks at slashes; making thousands of bins by hand instead of by pattern.
- [ ] Print one sheet of labels and scan one with a phone camera before labelling the whole store. The scan should show `qsell:bin:` followed by the label code.
- [ ] Before switching on a real location: finish the layout, set default bins for the fast sellers, and do a stock count so no product shows less than zero.
- [ ] After switching on: move the stock out of the unassigned bin by aisle, then check on the Stock in bins tab that the unassigned bin is empty or nearly so.
- [ ] Test one sale, one receipt and one move, and read the Stock levels figures before and after: they must not change except by the sale and the receipt.
- [ ] Removal: one product with two batches of different dates; take stock out and confirm the soonest expiry leaves first; write a rule that changes it and confirm it follows the rule once published.
- [ ] Job lists on a test location: a receipt waits in the receiving bin, the put-away list sends it to the expected bin, the loader confirms it on a phone, and the Checks tab shows all agree.
- [ ] A pick list for a test order holds the stock; cancelling it lets the stock go; confirming and issuing takes it from the picked bins only.
- [ ] Switch the phone to aeroplane mode, confirm a job, switch it back, and see the confirmation arrive once.
- [ ] A pick face below its minimum is refilled and never runs dry through a test day of picks.
- [ ] A scheduled count opens once, and a two-person count cannot be handed in until the two agree.
- [ ] On a sales order, ask for the later of two batches of one item, place the order, issue it and confirm the later batch is the one that went (the Bin ledger report shows the batch on the movement).
- [ ] Open each of the fourteen warehouse reports from the Reports page and check a figure on three of them against the stock levels screen.
- [ ] Make a pallet, put two batches of one product on it, move it to another bin from the screen and from the phone, and confirm both batches arrived, the pallet shows the new bin and the Checks tab shows nothing.
- [ ] On a phone with a camera, scan a pallet label and a bin label with *Scan with the camera*; on one without, type the codes.
- [ ] Check that the Administrator and Manager roles show the bins, batches and job-list permissions in Roles & Permissions, and give the warehouse staff the Warehouse role, and supervisors the permission to manage the lists.
