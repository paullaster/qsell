# Guide 18: Bins and Layout (Products & Inventory > Bins and layout)

> **What a company can use today.** Switch a location on for bins, see what is in each bin, move stock between bins, and switch bins off again. Follow products by batch and expiry date, take the soonest expiry first, put a batch on hold or recall it, and see what is near its date. Write put-away rules that choose the bin arriving stock goes into, try them on an example before they are used, and publish them. Stock that sits in a bin that is not for sale (quarantine, damaged) is held out of what can be sold. Everything below about the layout comes first.
>
> **Layout.** Name the levels inside a location (for example Zone, Aisle, Rack, Shelf), lay out the bins with a pattern or import them from a file, print shelf labels, see the layout as a map, say which product belongs in which bin (pick faces, default bins and preferred bins), set each bin's type, storage class, limits and blocks, rename, retire and bring back places, and add bin types of the company's own. **Put-away rules, picking tasks, batches and expiry dates** follow in later releases. Switching a location on for bins changes no quantity, cost or figure in the books.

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
| Whether the location uses bins | Off, Track, Directed | Off (only Off is available in this release) |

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
| Label size | Print labels | Large: 12 on an A4 sheet; Small: 24 on an A4 sheet |
| Bin is the product's | Pick faces | Pick face, Default bin, Preferred bin |
| Refill when it falls below / Fill it up to | Pick faces | Pick face only. Numbers in the unit the product is counted in; the first is zero or more, the second above zero, and the first cannot be more than the second. Both are needed |
| Keep it assigned when it is empty | Pick faces | Pick face only; on by default |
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
- Capacity limits are recorded now and take effect when put-away rules arrive.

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
