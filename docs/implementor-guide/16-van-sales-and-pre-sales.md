# Guide 16: Van Sales & Pre-Sales (`/admin/settings/sales/van-sales`, and the Van sales screens under Sales)

> **What a company can use.** The whole module: the **Van sales settings** (which modes are on, the rules every van day follows, and working with no signal), **Vans**, **Sales reps** and **Routes**, **Van days** (planning, loading, sending out, running the visits), **selling, taking orders, deliveries, cash, collections and returns at a visit**, **the rep's phone app**, **working with no signal**, **coming back, unloading, settling and closing the day**, **From the phones** (what the office must look at) and **the van sales report** and **commission** (optional, off by default). A few report figures (listed in the report section) are not built. The full plan is in `docs/architecture/van-sales.md`. Nothing here is switched on for a company until its administrator switches it on.

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **Stock and cash that are away from the company all day.** A van leaves in the morning with stock worth hundreds of thousands of shillings and a rep who sells with no supervisor beside them. Van sales signs the stock and the float out in the morning, counts both back at night, and turns every difference into a named, approved, recorded item instead of an argument.
- **Two ways of selling, one system.** *Van sell* is the rep who sells from the van and hands the goods over on the spot. *Pre-sell* is the rep who takes an order and the goods follow later. Most distributors do both; the system runs either alone or both together on the same day.
- **Unplanned loading.** The load for tomorrow is worked out from the route's usual stock levels and the orders already taken for tomorrow's customers, so vans leave full of what will sell and what is owed.
- **Visits that cannot be seen.** Every call on a customer is recorded with its time, its result and, when no sale was made, the reason.
- **No signal on the road.** Reps keep selling and bringing orders in with no connection, and everything is taken in safely when the signal returns (its own switch and its own permission, off until a company turns it on).

### Target Client Profiles
Beverage, water, bread and dairy distributors; gas and fuel dealers; FMCG wholesalers selling to kiosks and shops; agro-input and feed suppliers; any company with outside reps who visit customers on a round.

### Commercial Sales Pitch & Talk Track
**Open with the problem, not the product.** Ask: "On a normal day, how do you know what is on each van, what cash each rep holds and which customers were really visited?" Most owners answer "at the end of the day, if the rep is honest". That is the opening.
**Then the three pictures.** (1) *Morning:* the van is loaded against a signed sheet and the float is counted into its till. (2) *Day:* the rep's phone shows the next customer with that customer's own prices; every sale goes through the same till and KRA-signed receipt as your counter; orders reserve stock the same minute; with no signal the phone keeps working and sends everything in order later. (3) *Evening:* the van and the cash are counted back, every difference has a name and a reason, and above your limit a second person decides.
**Answers to the usual questions.** *"Reps will not use an app."* It is a page on their phone, signed in with their own account, with one large button per step. *"We have dead zones."* Working with no signal is built in and off until you want it; what cannot be made when it arrives is kept for the office, never lost. *"Can a rep give any price?"* Only within the discount and credit limits you set for that rep. *"Can we pay them on what they sell?"* Yes, if you switch it on: a percent of sales or an amount for each unit, with a bonus for a good strike rate, worked out only for days that have been closed and counted. *"What about shortages?"* You choose: charge the rep or write off, with a manager above a value you set.
> "Your reps already sell outside the shop. What you cannot see today is what is on the van, what cash they hold, and which customers they actually visited. With van sales, the van is a stock location with its own till: you load it against a signed sheet, the rep sells with the customer's own prices and your discount rules, the system takes every shilling through the same till and receipts your counters use, and at the end of the day the van and the cash are counted back and any difference needs a reason and, above your limit, a second person. Orders taken on the road reserve stock the same moment, and tomorrow's load already includes them."

### Measurable ROI & Safeguards
Shrinkage visible per van, per rep and per day; fewer disputed shortages; cash differences found the same evening; more calls per day; fewer stock-outs on the van; orders delivered on the customer's next round without a separate delivery cost. Every sale on a van carries a KRA-signed receipt like any counter sale.

## 2. Prerequisites & Configuration Sequence

1. **Branches** and **stock locations** ([Guide 13](13-settings-branches-numbering-and-kra-etims.md), [Guide 05](05-products-catalog-and-inventory-control.md)).
2. **Registers** (tills) and **payment methods** that pay into a cash or bank account ([Guide 11](11-banking-cash-and-payment-gateways.md)); a van's till is one of them.
3. **Customers** with their price lists, credit limits and blocks ([Guide 03](03-sales-quotes-and-customer-orders.md), [Guide 04](04-pricing-engine-promotions-and-margins.md)).
4. **Delivery vehicles** if the company uses the vehicle register ([Guide 06](06-delivery-logistics-and-field-dispatch.md)).
5. **Van sales settings** (this guide, section 4): switch on the modes the company uses.
6. **Vans**, then **Sales reps**, then **Routes**, then **Van days** and loading (this guide, sections 4 to 6); loading also needs **stock by location** switched on under Inventory, and a warehouse or store to load from: a route needs a branch, and may name a van and a rep, so make those first. A route's customers must already be on the customer list, and the products of its usual stock must be kept in stock. Permissions: see section 5.

**Required permission to open the settings:** *Van sales: settings*. Working with no signal has its own permission, *Van sales: offline*, held by no other role; the report needs *Van sales: report*; commission has its own permission, *Van sales: commission*, held by no other role; *From the phones* needs the right to settle van days. Held by Super Admin and Administrator by default.

## 3. Module & Sub-Module Architecture

**Mental model.** A **van** is a stock location with its own till. A **rep** sells from it. A **route** is the round of customers. A **van day** is one rep's one outing: loaded in the morning, out, back, counted, closed. A **visit** is one call on one customer. **Pre-sold orders** are taken on visits and handed over from a van day or a normal delivery run.

**Upstream:** products and prices, customers and credit, stock locations, registers and payment methods. **Downstream:** the till's shifts and Z reports, the sales ledger and receipts with KRA signing, stock movements and the books' stock value, delivery runs for pre-sold orders, and customer statements for credit sold and money collected.

**Sub-modules:** Settings, Vans, Sales reps, Routes, Van days (planning, loading, running, selling, orders, deliveries, cash, collections, returns), the rep's phone app, coming back and settling the day, working with no signal with its review screen (*From the phones*), and the van sales report.

## 4. Interface-by-Interface Walkthrough

### Settings › Sales › Van sales (`/admin/settings/sales/van-sales`)
A single card with these parts, top to bottom:

1. **Status line and chips.** Who last changed it and when ("Never changed: both are off by default" for a new company), and two chips: *Van sell on/off* and *Pre-sell on/off*.
2. **What your reps do.** Two switches, *Van sell* and *Pre-sell*, each with a plain explanation. A company may switch on one or both.
3. **Customers not on the route.** Two choices: a rep **may** sell to a customer who is not on the route (recorded as off-route), or **may sell only** to the route's customers.
4. **Stock that is missing from a van.** Two choices: **charge the rep** for what is missing, or **write it off** as a stock loss.
5. **A second person must decide a shortage worth more than (KES, at cost).** An amount. 0 means every shortage must be decided by a second person.
6. **Stock may stay on the van overnight.** A switch. Off: every van is unloaded and counted every day. On: the rest stays, signed for by the rep, and is counted when the day closes.
7. **Where the rep is when visiting.** Two choices: **record** how far the rep was from the customer and never stop the sale, or **require** the rep to be near the customer to start a visit. When *require* is chosen, a field appears: **how near counts as at the customer (metres)**.
8. **Cash of more than the customer owes.** A switch, on by default. On: a rep collecting cash takes all of it, the extra is held on the customer's account and the day's history says how much was more than owed. Off: a rep who is online cannot collect more cash than the customer owes, and gives change. Money already received (M-Pesa, card) and anything written with no signal is never refused for being too much: it pays what is owed and the rest follows the company's overpayment policy (Finance › Wallet policy).
9. **When a van holds more cash than its limit.** Two choices: **warn** the rep and the office and let selling go on (the default), or **stop** cash sales and cash collections until cash is taken off the van with a cash drop. The limit itself is set on each van under Vans, *Cash limit*; a van with no limit is never stopped. A sale written with no signal is never refused for this, because it has already happened; the cash shows over the limit.
10. **Reason** (a list the company controls) and **Save**; **Undo** appears once something changed.

### Sales › Van sales (`/admin/van-sales`)
The home of the module (needs *Van sales: read*). It shows, when van sales is **switched off** for the company, a card saying so with a button to switch it on in Settings (for people who hold *Van sales: settings*; others are told to ask an administrator); when it is on, two chips (*Van sell on/off*, *Pre-sell on/off*) and a **Change these** link. Below are four cards, **Van days**, **Routes**, **Vans** and **Sales reps**, each with its counts (in use, stopped; selling, paused, ended) and a button that opens its list. Vans and reps can be set up while the modes are still off.

### Sales › Van sales › Vans (`/admin/van-sales/vans`)
A list of the company's vans, a page at a time, by name.
1. **Search box** (name or stock code) and the **In use / Stopped / All** buttons (In use is shown first).
2. **Add a van** button (needs *Van sales: manage*) opens the **New van** form.
3. **Each van** shows its name, a status chip (*In use* or *Stopped*), *Till open* when a shift is open on its till, its branch, its **stock place** code (such as `VAN-KDA-123X`), its vehicle, the account its till cash is kept in, its cash limit, and how many products are on the van. A stopped van also shows **Stopped because:** and the reason typed.
4. **Buttons on a van:** **Change**, **Stop this van** (for a van in use); **Use again** (for a stopped one).
5. **Show more** loads the next page. An empty list says so and, for a new company, says to add the first van.

### Sales › Van sales › Sales reps (`/admin/van-sales/reps`)
A list of the people who sell outside, a page at a time, by name.
1. **Search box** (name, email or phone) and the **Selling / Paused / Ended / All** buttons.
2. **Add a sales rep** button (needs *Van sales: manage*) opens the **New sales rep** form.
3. **Each rep** shows their name, a status chip (*Selling*, *Paused* or *Ended*), what they do (*Van sell*, *Pre-sell*), email, phone, home branch, the most discount they may give, the credit they may give in a day, whether they may change a price, and, for a paused or ended rep, **Paused because:** or **Ended because:** with the reason typed.
4. **Buttons on a rep:** **Change** (not for an ended rep), **Pause** (selling reps), **End work as a rep** (selling or paused reps), **Put back to work** (paused or ended reps).

### Sales › Van sales › Routes (`/admin/van-sales/routes`)
A list of the company's routes, a page at a time, by name.
1. **Search box** (name or code) and the **In use / Stopped / All** buttons.
2. **Add a route** button (needs *Van sales: manage*, and at least one mode switched on) opens the **New route** form. When both modes are off, a notice says so and the button is not offered.
3. **Each route** shows its name and code, a chip for *In use* or *Stopped* and one for what it is for (*Van sell*, *Pre-sell*, *Van sell and pre-sell*), its branch, how many customers it has, how many products are in its usual stock, and its usual van and rep. A stopped route also shows **Stopped because:**.
4. **Open route** opens the route's own page.

### A route's page (`/admin/van-sales/routes/<route>`)
Four parts, top to bottom. A route that does not exist shows the not-found page.
1. **The route.** Its status and mode, its usual van and rep, and the buttons **Change the route**, **Stop this route** (asks why) or **Use again**.
2. **Customers on this route.** The round, in order, each with its place number, name, town and phone, the days it is visited and how often, any note, and a warning chip if the customer is blocked or no longer in use. Buttons: **Add a customer**; on each customer **Up**, **Down**, **Change days** and **Take off route** (asks once). An empty route says so.
3. **Usual stock of the van.** The products the van should start the day with, each with its quantity and unit, a product search with quantity and **Add to the list**, **Take off** on each line, and **Save the usual stock** (with **Undo** while there are unsaved changes).
4. **Who is due on a day.** A date box, and the customers a rep would visit that day, in the order of the round, with a count such as *Monday: 3 customers due* or *nobody is due*.

### Sales › Van sales › Van days (`/admin/van-sales/days`)
A list of van days, the latest date first, a page at a time.
1. **Search box** (day number, route or rep) and the **Open / Closed / Cancelled / All** buttons (Open is shown first: a day is open until it is closed or cancelled).
2. **Plan a day** button (needs *Van sales: plan* and at least one mode switched on) opens the **Plan a day** form.
3. **Each day** shows its date and number (such as `VDY-26-00000012`), a chip for where it is (*Planned*, *Being loaded*, *Out on the route*, *Back at the depot*, *Being counted*, *Closed*, *Cancelled*) and one for what it is for, the route, the rep, the van, and how many of its visits are done. A cancelled day shows **Cancelled because:**.
4. **Open day** opens the day's own page.

### A van day's page (`/admin/van-sales/days/<day>`)
1. **The day.** Its state, what it is for, the rep and van, a link **Open the route**, and **Cancel this day** (asks why) while the day has not gone out.
2. **Visits.** The customers to visit, in order, each with its place number, name, town and phone, the route's note, a state chip (*To visit*, *At the customer*, *Done*, *Skipped*, *Shop closed*), a warning chip if the customer is blocked or no longer in use, and *Added to this day by hand* where it did not come from the route. While the day is planned or being loaded: **Add a customer**, and on each customer who has not been visited **Up**, **Down** and **Take off the day**.
3. **History.** Everything that has happened to the day, oldest first, each with the time, who did it and, where one was given, the reason.

### Loading, on a van day's page
Below the visits, for a day that has a van (a day that only takes orders has none of this):
1. **Make up the load** (or **Make up a top-up** once the day is out). Shown to people with *Van sales: plan* while the day has no load that is still wanted. **Load from** chooses the warehouse or store (the day's own branch first). The list below is what the route's usual stock suggests: for each product the usual quantity, what is already on the van, what the warehouse has that is not promised to a customer, and how much is **short** when the warehouse cannot give it all. Each line has a quantity to change and **Take off**; **Add a product** adds one that is not in the usual stock. **Ask for the load** makes it up.
2. **Loads.** Each load or top-up shows its number, where it has got to (*Asked for*, *Approved*, *On its way to the van*, *Partly signed for*, *Signed for*, *Cancelled*), where it is from, what was asked, sent and signed for on each line, and who signed and when. The buttons offered are only the next step: **Approve** (where the company wants a second person to), **Send it**, **Sign for the load**, **Call it off**.
3. **On the van now.** What the van holds, from the stock records, with anything already promised.

### Running the day, on a van day's page (the rep's own)
1. **Send the day out.** Shown while the day is planned or being loaded. It says **Ready to go** or **Not ready** and why (for a day with a van: *The van has no stock yet. Make up the load, send it and sign for it before the day goes out.*). The rep counts the **cash into the van's till** (the float, nothing is allowed) and presses **Send the day out**. Anyone else sees where it stands and who sends it out.
2. **Visits, once the day is out.** For each customer the rep has **Arrive** (the phone says where it is), then **Finish: no sale** (asks why), or **Skip** (asks why) for a customer not to be visited today, or **Shop closed** (asks once) if the shop is found shut. A customer can be added on the road (**Add a customer**) where the company allows it. Each visit shows when the rep arrived and how far from the shop, how it ended and why.

### Selling at a visit, on a van day's page (the rep's own)
1. **Sell.** On a visit the rep has arrived at, in a day that sells from a van. The rep adds products from what is **on the van** (search by name or code; only products with stock on the van are offered), types the quantity, and sees the **total** worked out by the system at the customer's own prices. A rep allowed to change prices sees **Price for one**; a rep allowed discounts sees **Discount %** with their limit.
2. **Paid now.** **Take payment** opens the same payment screen as the counter till: the ways of paying as buttons, a keypad, cash with the change worked out, and a split across ways. For M-Pesa the rep **sends a prompt** to the customer's phone (the sale is rung up from the van's stock first and waits for the customer's PIN), or picks the payment the customer made straight to the till from the list of payments received for exactly this amount, or types the code from the customer's message to be checked. A typed code is never believed on its own: it must be a payment Safaricom confirmed, to this till's number, for exactly this amount, and never used anywhere before. Someone with the permission *Close a cash sale on an M-Pesa code that could not be confirmed* can close on a code nothing confirms; the payment is then unverified, the van day and the till cannot close until the till's bank statement settles it, and if it cannot be verified its value is charged to the rep through their staff posting group (Finance › Staff debtors).
3. **On account.** A rep allowed to sell on credit also has **On account**: the sale goes on the customer's account within their credit terms and the rep's credit allowance for the day.
4. **Sales** shows what the day has sold, the total, and how it was taken (cash, mobile money, card, on account).
5. **Finish the visit.** A visit with a sale is finished as sold; a visit with no sale is finished with a reason. The two cannot be mixed.

### Taking an order at a visit, on a van day's page (the rep's own)
1. **Take an order.** On a visit the rep has arrived at, in a day whose route takes orders (pre-sell or both) while Pre-sell is switched on. The rep searches any product (not only what is on the van, since the goods come later), types the quantity and, if the customer wants it by a day, **Needed on**. The system works out the total at the customer's own prices; the rep cannot type a price or a discount on an order.
2. **Take the order.** Nothing is paid and nothing leaves the van. The order is an ordinary sales order: it appears under Sales Orders, its stock is held at the warehouse, and it follows the company's normal approval and credit rules.
3. **Sales** on the day lists the order marked *Order* and shows **Orders for later** apart from the money taken, so the day's takings are not overstated.
4. **Finish the visit.** A visit with an order is recorded as *Order taken*; with a sale as well, *Sold and order taken*. A visit with either cannot be finished as no sale.

### Deliveries, on a van day's page
1. **Add an order** (the planner, before the day goes out). On a day with a van on a route that sells from the van and takes orders, the planner adds an open sales order of a customer who is on the day's visits. If the order has no delivery yet, one is planned: our own riders, from the order's branch, to the customer's address (county, town and street on the customer card). An order that is waiting for approval, closed, already on a delivery, set to another delivery method, or whose stock was already issued is refused with the reason.
2. **The load counts it.** The load planner adds the order's lines to what the van needs, and treats the stock the order is holding at the warehouse as available to load.
3. **Where the stock is** is shown on each delivery: *At the warehouse, not loaded yet*, *On its way to the van*, *On the van*, or *Not on the van: the load came short*. A delivery can be taken off the day only while its stock is still at the warehouse.
4. **Deliver** (the rep, at the customer). When the rep has arrived at the customer, each of that customer's deliveries shows **Deliver**, **Refused** and **Could not deliver**. **Deliver** asks who received the goods and carries the delivery through its steps in one go; the stock is issued from the van and the order shows delivered. **Refused** and **Could not deliver** ask why; the stock stays held on the van until it is unloaded.
5. **Finish the visit.** A visit cannot be finished while it has a delivery that is not dealt with. A visit with only a delivery is recorded as *Delivered*.

### Cash on the van, on a van day's page
1. **Cash on the van** shows what the van's till should hold now (the float, plus cash sales, less cash refunds and cash taken off) against the van's limit (set on the van under Vans, *Cash limit*). It says *Within the limit*, *Near the limit* (from nine tenths of it) or *Over the limit*, and when near or over it tells the rep how much to take off. Where the company's rule is to warn, a limit only warns; where it is to stop, a cash sale or cash collection that would take the van over its limit is refused until cash is taken off.
2. **Take cash off the van** (the rep, while the day is out or coming back). The rep types the amount, chooses where it goes (*The safe*, *A bank run* or *The office*) and may add a note. The amount cannot be more than the van holds. The list below shows each drop with its time and note, and whether it has been counted in.
3. **Count a drop in.** Someone with the permission *Count in van cash drops* (`van_sales:cash_drops`, held by no role until it is given) sees **Count it in** on each drop and presses it once the cash has reached the safe, the bank run or the office. The rep who took the cash off the van can never count their own drop in. The day's history records who counted it in and when.

### Collecting money at a visit, on a van day's page
1. **Collect.** On a visit the rep has arrived at, a customer who owes money has a **Collect** button. The form shows what the customer owes in total and the open invoices, oldest first.
2. **Take the payment.** The rep chooses how the customer paid (cash, M-Pesa or card as set up for the branch) and types the amount. For M-Pesa the rep picks the payment the customer made from the list of payments received for that amount or more, or types the code to be checked; a payment of more than the amount typed is received in full; a code that cannot be confirmed can be taken only by someone with the permission to close on an unconfirmed code, and is then unverified. Cash cannot be more than the customer owes unless the company's setting takes cash of more than is owed (the default); an M-Pesa payment of more is always received.
3. **What happens.** The payment is recorded as an ordinary customer receipt and applied to the customer's open invoices, oldest first. Cash is also put into the van's till shift, so the cash the van should hold goes up by the same amount; M-Pesa and card go straight to the company's account and do not change the van's cash.
   When a collection taken on an unconfirmed code is later settled from the till's bank statement and the statement shows the customer paid more than the rep wrote down, a second receipt is made for the difference, backed by the statement line, so the receipts add up to what the bank received and the extra follows the overpayment policy. If that second receipt cannot be made, the payment is still verified and the difference is left for finance to receipt from the statement line.
4. **Money collected** lists each payment under the day's Sales, with the receipt number. A visit where only money was collected is recorded as *Collected*, and cannot be finished as no sale.

### Taking goods back at a visit, on a van day's page
1. **Return.** On a visit the rep has arrived at, where the customer bought goods for cash from this same van earlier (today or on an earlier day), the rep has a **Return** button. The form lists those sales and, for the one chosen, what can still be returned and at what price.
2. **Fill it in.** The rep types how many of each product are coming back, chooses a reason from the company's list, adds a note if useful, says whether the goods are **Fit to sell again** or **Damaged**, and chooses how the customer is paid back (cash, or M-Pesa to a number). The amount to pay back is worked out from what the customer paid.
3. **What happens.** A credit note corrects the customer's tax invoice, goods that are fit to sell again are counted back **onto the van** they were sold from (damaged goods are not counted back into stock), and a cash refund is handed over out of the van's till shift, so the van's cash goes down by the same amount. Refunds follow the company's refund approvals and limits.
4. **Goods returned** lists each return under the day's Sales. A visit where goods were taken back is finished as done, never as no sale.

### The rep app (`/rep`, on the rep's phone)
The same day, built for a thumb in sunlight. A rep signs in with their own account on the usual sign-in page and is brought back to the app; on a phone they can add it to the home screen (it is named after the company). It is never listed by search engines.
1. **My days** (the home). The days that are the rep's own to run, from yesterday to a fortnight ahead, each a large tap target: the day (*Today*, *Tomorrow* or the date), the route, its state, the van, how many visits are done of the total with a bar, and *Next:* the customer to see. A person who is not set up as a sales rep is told to ask the office.
2. **A day** (tap it). The day's state, progress and the cash on the van. Before it goes out, the *Send the day out* and loading panels (the rep signs for the load here). Once it is out:
   - **Next stop** puts the customer to see in front: who and where, **Call**, **WhatsApp** and **Directions** (to the customer's map pin where there is one, otherwise to the place on the card), and one large **I am here** button, which records the arrival.
   - Below it the same panels as the office screen, in the order a rep needs them: the visits (with *Sell*, *Take an order*, *Collect*, *Return*, *Finish*, *Skip* and *Shop closed*), the sales, collections and returns of the day, the deliveries, the cash and cash drops, the stock on the van, and the day's history.
3. **Same as last time.** At a customer the rep has arrived at, if the customer has bought through a van before, *Sell* and *Take an order* offer **Same as last time (the order number)**, which fills in what they last bought; the rep changes the quantities and the system prices it as always.

### Working with no signal (`/rep/offline`, on the rep's phone)
Only where the company has switched on *Working with no signal* (Settings › Sales › Van sales, last card; off by default, for people given its own permission).
1. **Getting ready.** While the day is out and there is signal, the rep's day shows a **No signal** panel with **Get ready for no signal**. It keeps the day on the phone: each visit with the customer's pin and phone, their credit position, the price for every product on the van, what is left on the van, the ways of paying, what may still be put on accounts today, and a secret kept with the day. The panel then says when it was kept, and **Get ready again** refreshes it. A browser that blocks stored data says so in words.
2. **Working.** **Work with no signal** opens a page kept on the phone. It says *Connected* or *No signal* and how many things are waiting to be sent. For each visit: **I am here**, **Sell** (paid now with cash, M-Pesa or card, or on the customer's account where allowed), **Take an order**, **Take a payment** (shown while the customer owes something), **Take goods back** (shown while the phone holds a recent cash sale from this van to that customer with something left to return), **Finish the visit**, **Skip** and **Shop closed**, with Call, WhatsApp and Directions as usual. Only one visit is under way at a time; a visit where nothing was sold, ordered, paid or taken back needs its reason.
3. **The slip.** Each sale, order, payment and return is written down with its own reference (VAN, the phone's short name and a running number) and shown to the rep to give the customer: the tax receipt, the receipt or the credit note follows when it is sent.
   - **A payment** takes the amount, how the customer paid and the reference where that way of paying asks for one. The phone shows what the customer owes as it knew it, less payments already written and plus anything put on their account at this visit. When it is sent it is the same receipt as when online, applied to what the customer owes oldest first, and cash goes into the van's till. The money is already in the rep's hand, so a payment is taken in even if the customer owes less by then (they paid elsewhere in the meantime): the receipt is made, the extra stays on the customer's account, and the office sees it under *From the phones* as *paid more than owed*.
   - **Every M-Pesa payment written with no signal is checked when it is brought in**, including a payment collected against an account, which has no sale and no till shift. If the code is a payment that came in for exactly that amount, to that till, and nothing has used it, it is counted. Otherwise the sale or receipt stands, the payment is marked unverified, and the day cannot close until the till's bank statement settles it; if it cannot be verified, its value is charged to the rep.
   - **Goods taken back** are from one of the recent cash sales the phone carries for that customer (up to three for each customer and sixty for the day, from this van, as they stood when the phone was made ready). The rep types how many of each, picks a reason, says whether the goods can be sold again, and the customer is paid back **in cash** from the van's till at the prices of the sale. When it is sent it is the same return as when online: a credit note, the goods counted back onto the van if they can be sold again, and the cash handed back from the till. A mobile-money refund needs a connection and is not offered. A sale written on the phone the same day cannot be returned until the phone is made ready again. If the amount paid back is not the amount the phone showed, the office sees *the amount differs*. If the same amount was already paid back to that customer in the last day, the return is kept for the office to finish, so nothing is paid twice.
4. **Sending.** When the signal returns, what was written is sent in the order it was written, without being asked, and the page says what became of each. The page also has **Send now**. The rep's own day screen shows what is still on the phone, and **I am back at the depot** stays disabled until it is sent.
5. **What the office sees.** A document that could not be made when it arrived, such as stock that is not on the van, is kept for a person and shown under the day's attention list. The day cannot come back or be closed until it is dealt with.

### Sales › Van sales › From the phones (`/admin/van-sales/attention`)
For people allowed to reconcile van days. It lists what reps wrote with no signal that needs a person, newest first: what it was (sale, order, arrival and so on), the customer, the rep, the day (a link), the phone's reference and when it was written.
1. **Waiting for the office.** The server could not make it when it arrived, usually because the stock was not on the van. The card says why. **Try again** makes it from what was received once the stock has been put right; if it still cannot be made, the card says so and keeps it. What follows it at the same visit waits behind it.
2. **Refused.** The rules did not allow it (for example the day was no longer out). Nothing was made. It can only be given up.
3. **Taken in with a difference.** It was made, and the card lists the differences (price changed since, customer stopped, credit passed a limit). **Looked at** removes it from the list.
4. **Give up** asks for a reason of 3 to 200 characters in place, and **Keep it** puts everything back. A document given up is not in the books, is kept with its reason and who gave it up, and what it was about has to be put right another way.
A day cannot come back, and cannot be closed, while anything is waiting or refused. An empty list says nothing is waiting.

### The van sales report (Reports › Van sales, `/admin/reports/van-sales`)
For people given the van sales report permission. It opens on the last thirty days. Choose the first and last day (at most 366 days) and group by **Sales rep**, **Route**, **Van** or **Date**, then press **Show**. It counts days that went out (out, back, being settled or closed); planned and cancelled days have sold nothing.
- **Visits made** of visits planned, and **Strike rate**: visits that ended with a sale or an order, of visits made.
- **Cash and M-Pesa** and **On account** sales, **Orders taken** with their value, and **Total** (sales and orders together).
- **Average drop**: the total over the visits that sold or took an order. **Lines per call**: product lines on those sales and orders over the same visits.
- **Collected** at visits, **Taken back** (returns), **Stock short** (the cost of what was missing when the van was unloaded) and **Till difference** (the van till's counted difference, for days whose till was closed; *none* when no day's was).
Not in the report yet: time at customers, pre-sell fill rate and order-to-delivery time, aged debt per route, and the delivery module's running costs. Each row's ratios come from the group's own totals, never an average of averages. A phone shows each row as a card; a tablet or larger shows a table with a totals row. **Download as CSV** gives the same figures, with the company, the period and what is counted at the foot.

### Sales › Van sales › Commission (`/admin/van-sales/commission`)
For people given *Van sales: commission*. Off until switched on. From top to bottom:
1. **Pay reps commission.** One switch with a reason. While it is off nothing is worked out, and the rules below can still be prepared.
2. **How reps are paid.** One rule for a rep, and one for every rep without a rule of their own (leave the rep empty). A rule is either **a percent of what the rep sold** or **an amount for each unit the rep sold**, and may add a **bonus** (an amount for the day) when the day's strike rate reaches a percent you choose; the strike rate and the bonus are given together or not at all. *Sold* is cash and M-Pesa, on account and orders taken, less what customers gave back that day; a day that took back more than it sold earns nothing. *Change* puts a rule in the form; saving a rule for the same rep replaces it. *Remove* asks once, in place, and needs a reason. Saving or removing a rule needs a reason too.
3. **Work out commission.** Choose the first and last day (up to 93 days) and press **Work it out**. Every **closed** day in the period that has no commission yet is worked out, once, by the rule that applies at that moment and the day's own records; a day with no rule is left until there is one. Sending it again changes nothing, and changing a rule later does not change days already worked out; each line keeps the rule in words. The screen says how many days were worked out and for how much.
4. **What reps have earned.** Filter by stage (earned, approved, paid, set aside) and by rep. Each rep has a card with what is waiting to be approved, what is approved and waiting to be paid, and what was paid, then their days newest first, each with what it sold, the rule it was worked out by, its amount and its stage.
   - **Approve** moves all the rep's earned days shown to approved.
   - **Record payment** takes the reference of the payment (an M-Pesa code or a payroll number, up to 80 characters) and marks all the rep's approved days shown as paid. One rep and one reference at a time.
   - **Set aside** on a day that is earned or approved asks for a reason in place; the day then counts for nothing and is not worked out again.
The system records what was earned and what was paid; it does not send the money. The company pays through payroll or M-Pesa as it does for other staff, then records the payment here.

### Coming back and unloading, on a van day's page
1. **I am back at the depot** (the rep, from the day's **End of the day** panel). Available once every visit is finished or skipped and every delivery has its result (delivered, refused or not delivered); until then the panel says what is in the way, by name. The day moves to *Back at the depot*, and selling, orders, collections and returns stop.
2. **Unload the van** (the rep, on a day with a van). Everything the system says is on the van goes back to the warehouse as a transfer, which leaves the van at once (or after approval, where the company asks for transfers to be approved). It appears among the day's loads as *Unload*, *On its way to the warehouse*. Stock held on the van for a delivery that was refused is let go so it can leave.
3. **Receive at the warehouse** (the warehouse, with the permission to settle van days). On the unload card, the warehouse counts what came off the van. Everything that was sent is filled in; if something is missing, the count is changed and what was not counted stays on its way as a shortage to be decided when the day is settled. Stock held for a refused delivery is held again at the warehouse for its order.
4. **Start settling the day** (the office). Available once the unload is received (or the van was empty, or the day takes orders only). The day moves to *Being counted*.

### Settling and closing the day, on a van day's page
Once the office starts settling (*Being counted*), the **Settling the day** panel appears.
1. **Shortages.** Each product the warehouse did not count at the unload is listed with how many are missing and what they are worth at cost. **Decide** (the office) asks why the stock is missing; the missing stock is then written off, and where the company's rule is to charge the rep, its value is also charged to the rep. A shortage worth more than the company's limit is decided by a manager, and says so; the rep whose van it was never decides it.
2. **The van's till.** The cash in the till is counted (**Cash counted in the till**, with a reason if the count differs from what the till should hold) and the shift is closed through the till's own close, with its report number and difference. A difference beyond the company's allowance needs a supervisor or the approval queue, as at the counter. The rep may close their own till; anyone else must be a supervisor.
3. **Close the day** (the office). Available once every shortage is decided, every M-Pesa payment of the day is confirmed or settled from the till's bank statement, and the till is closed; until then the panel says which is in the way. The day is *Closed*, and its rep, van and route are free for another day.

## 5. Granular Field-by-Field Reference

| Field | Type | Allowed | Default | Required |
|---|---|---|---|---|
| Van sell | on/off | on, off | off | yes |
| Pre-sell | on/off | on, off | off | yes |
| Customers not on the route | choice | allow, refuse | allow | yes |
| Stock missing from a van | choice | charge the rep, write off | charge the rep | yes |
| Shortage a second person must decide | amount (KES) | 0 to 100,000,000 (two decimals) | 1,000 | yes |
| Stock may stay on the van overnight | on/off | on, off | off | yes |
| Where the rep is | choice | record, require | record | yes |
| How near counts as at the customer | whole metres | 20 to 5,000 | 200 | only when *require* |
| Reason | list + comment | an active reason the company has | none | yes, to save |

**Van form** (*Add a van*, *Change*):

| Field | Type | Rules | Required |
|---|---|---|---|
| Name or plate | text | 2 to 60 characters; no other van may have the same name, whatever the letter case | yes |
| Branch | choice from the company's branches in use | fixed once the van is made | yes, when adding |
| Vehicle | choice from vehicles in use that are not behind another van in use | a vehicle is behind one van at a time | no |
| Cash account for the till | choice from the company's cash accounts | cannot be changed while a shift is open on the van's till | no |
| Most cash the van should hold (KES) | amount | more than nothing, or empty for no limit | no |

**Sales rep form** (*Add a sales rep*, *Change*):

| Field | Type | Rules | Required |
|---|---|---|---|
| Member of staff | choice from staff whose account is in use and who are not reps yet | fixed once the rep is made | yes, when adding |
| Phone | text | a number that can be called, such as +254 711 000 222 | no |
| Home branch | choice from branches in use | | no |
| What the rep does | Van sell, Pre-sell | at least one | yes |
| Most discount the rep may give (%) | number | 0 to 100; 0 means none | yes |
| Most credit in one day (KES) | amount | 0 or more; 0 means no limit while they may sell on credit | yes |
| May sell on credit | tick | | no |
| May change a price | tick | | no |

**Reason** (stopping a van; pausing or ending a rep): typed in the rep's or manager's own words, 3 to 300 characters, kept with the change.

**Route form** (*Add a route*, *Change the route*):

| Field | Type | Rules | Required |
|---|---|---|---|
| Route code | text | up to 20 letters, digits, spaces or dashes; shown in capitals; no other route may have the same code, whatever the letter case | yes |
| Route name | text | 2 to 60 characters; no other route may have the same name | yes |
| Branch the route starts from | choice from branches in use | fixed once the route is made | yes, when adding |
| What the route is for | Van sell, Pre-sell, or both | a mode is offered only while the company has it switched on | yes |
| Usual van | choice from vans in use in the route's branch | none for a pre-sell route | no |
| Usual sales rep | choice from reps who are selling | must do what the route is for | no |

**Customer on a route** (*Add a customer*, *Change days*):

| Field | Type | Rules | Required |
|---|---|---|---|
| Customer | choice from customers in use, not the walk-in customer, not already on this route | fixed once added | yes, when adding |
| Days of the week | seven ticks, Monday to Sunday | at least one | yes |
| How often | every week, every 2 weeks, every 4 weeks | counted from the week of the start date | yes |
| Visits start from | a date | a real date in the first week of visits | yes |
| Note for the rep | text | up to 300 characters | no |

**Usual stock** (one line for each product): **Product** (kept in stock, once on the list) and **Quantity** (more than nothing, in the product's own unit: whole numbers for a product counted in pieces).

**Plan a day form:**

| Field | Type | Rules | Required |
|---|---|---|---|
| Route | choice from routes in use | the route's mode must be switched on | yes |
| Date | a date | today or later: a day cannot be planned for a date that has passed | yes |
| Sales rep | choice from reps who are selling | empty uses the route's usual rep; must do what the route needs | no |
| Van | choice from vans in use | empty uses the route's usual van; none for a route that only takes orders; must be in the route's branch | no |

**Add a customer to a day:** one customer, in use, not the walk-in customer and not already on the day.

**Reason for cancelling a day:** 3 to 300 characters, kept with the day's history.

**Make up the load:** *Load from* (a warehouse or store in use), then one line for each product with a **quantity to load** (more than nothing, in the product's own unit) and, if wanted, products added by hand. **Call it off** and **Sign for the load** each take what is described in the steps below.

**Send the day out:** *Cash counted into the van's till (KES)*: nothing or more, to two decimals. A day that only takes orders has no till and no float.

**Reasons** for finishing a visit with no sale and for skipping a customer: 3 to 300 characters, kept with the visit and in the day's history.

**Permissions for the whole module** (granted in Users & Roles, [Guide 07](07-users-roles-and-access-governance.md)):

| Permission | Allows | Held by default |
|---|---|---|
| Van sales: read | See vans, reps, routes, van days and figures | Administrator |
| Van sales: manage | Set up vans, reps and routes, and put customers and usual stock on a route | Administrator |
| Van sales: plan | Plan days and loads; answer a rep's request for stock | Administrator |
| Van sales: sell | Sell, take orders and collect as a rep, for their own day only | Reps only (given by hand) |
| Van sales: reconcile | Count a van in; decide stock and cash differences | Administrator |
| Van sales: settings | This settings screen | Administrator |
| Van sales: report | Van sales reports | Administrator |
| Van sales: offline | Selling with no connection and its limits | Administrator; no other role |
| Van sales: cash drops | Count a cash drop in at the other end, never one you took off the van yourself | Given by hand; no role by default |
| Cash sales: close on an unconfirmed M-Pesa code | Close a sale or a collection on an M-Pesa code nothing could confirm (it stays unverified and waits for the till's bank statement) | Given by hand; no role by default |

## 6. Step-by-Step User Actions

**Switch van selling or pre-selling on.**
1. Open *Settings › Sales › Van sales* (needs *Van sales: settings*).
2. Tick *Van sell*, *Pre-sell* or both.
3. Set the rules if the built-in ones do not suit the company (section 5).
4. Choose a **Reason** and press **Save**. The screen says *Saved. Van sales now follows these rules.*

**Change a rule later.** Open the screen, change it, choose a reason, **Save**. **Undo** puts the screen back to what is saved.

**Two people at once.** If a colleague saved while you were editing, **Save** is refused with *Someone else changed these settings while you were looking at them. Reload the page to see the latest and make your change again.* Nothing is overwritten.

**Add a van.** *Sales › Van sales › Vans*, **Add a van**; type the name or plate; choose the branch; optionally the vehicle, the till's cash account and a cash limit; **Add the van**. The screen says *`name` added. Its stock place is `code` and its till is ready.* Three things are made together: the van, its stock place (so stock can be loaded onto it) and its till (so cash can be taken). If anything fails, none is made.

**Change a van.** **Change** on the van; edit the name, vehicle, cash account or cash limit (the branch is shown but cannot be changed: to move a van to another branch, add a new van there and stop this one); **Save**. The name follows into its stock place and its till.

**Stop a van.** **Stop this van**; type why; **Stop the van**. It is refused, in words, while the van still holds or has promised stock (*unload it to the warehouse first*) or has a shift open on its till (*close it first*). A stopped van's stock place and till are stopped with it.

**Use a van again.** In the *Stopped* list, **Use again**. It is refused if its vehicle is now behind another van in use.

**Add a sales rep.** *Sales › Van sales › Sales reps*, **Add a sales rep**; search and choose the member of staff; phone, home branch; tick what they do; set their discount, credit and price rights; **Add the sales rep**. The person is no longer offered in the staff list.

**Change a sales rep.** **Change**; edit the phone, branch, what they do and their limits; **Save**.

**Pause, end or put back to work.** **Pause** or **End work as a rep**; type why; confirm. **Put back to work** needs no reason; it is refused while the person's account is switched off in Users.

**Add a route.** *Sales › Van sales › Routes*, **Add a route**; type the code and name; choose the branch; choose what the route is for; optionally its usual van and rep; **Add the route**. Open it to put customers on it.

**Put a customer on a route.** On the route's page, **Add a customer**; search and choose the customer; tick the days; choose how often; set the date visits start from; add a note if useful; **Put on the route**. The customer goes to the end of the round. Without a day, the screen says *Choose at least one day of the week to visit.*

**Arrange the round.** **Up** or **Down** on a customer moves it one place; the places renumber. The first customer cannot go up and the last cannot go down.

**Change a customer's days.** **Change days** on the customer; edit the days, how often, start date or note; **Save**. The customer stays the same: to visit another customer, add them as a new stop.

**Take a customer off.** **Take off route**, then the confirmation. The customers after it move up a place. The customer can be put back later.

**Set the usual stock.** Search a product, give a quantity, **Add to the list**; change a quantity on its line, or **Take off** a line; then **Save the usual stock**. What is saved replaces the list as a whole, so it is exactly what was on screen. A quantity that does not fit the product's unit, such as 24.5 of something counted in pieces, is refused in words.

**See who is due.** Choose a date in *Who is due on a day*. The list follows the days and the every-2-or-4-weeks rule, and changes when the round is changed.

**Change, stop or use a route again.** **Change the route** edits its code, name, mode, van and rep (not its branch). **Stop this route** asks why; a stopped route cannot be changed, and its customers and usual stock cannot be edited, until it is used again.

**Plan a day.** *Sales › Van sales › Van days*, **Plan a day**; choose the route; choose the date; choose another rep or van only if the route's usual ones are not going; **Plan the day**. The day opens with its number. The customers due that date, by their days and how often they are visited, are put on it in the order of the round. If no customer is due, the screen says so and suggests another date.

**Arrange the visits.** On the day's page, **Add a customer** (a customer who is not due that date, for a one-off call), **Up** or **Down** to change the order, **Take off the day** to remove a customer who has not been visited. The route itself is not changed.

**Cancel a day.** **Cancel this day**, type why, **Cancel the day**. The rep, the van and the route are free to be planned again for that date. A day that has gone out cannot be cancelled: it runs its course.

**Read the history.** The *History* list on the day's page shows each step with the server's time and who did it.

**Make up a load.** On the day's page, choose where to load from, check the suggested quantities, change or add as needed, **Ask for the load**. The day moves to *Being loaded* and a stock transfer from the warehouse to the van is asked for. Nothing has left the warehouse yet.

**Approve.** Only where Inventory settings ask for a second person to approve transfers: someone other than the person who asked approves it.

**Send it.** The stock leaves the warehouse and is on its way to the van. It is refused, naming the product, if the warehouse does not have that much that is not promised to a customer.

**Sign for the load.** The rep counts what arrived on the van: everything that was sent, unless the count is changed. If something did not arrive, put what was counted; the rest stays on its way and is settled under **Stock › Transfers** (written off or sent back). **The rep signs for their own load.** The office may sign for a rep who is on the road or signed the paper copy, but must give a reason, and the load shows that it was signed on the rep's behalf, by whom, and why. Once signed, the stock is on the van.

**Call it off.** Before the stock has left the warehouse, **Call it off** with a reason; the day may then make another load. A load that has left cannot be called off.

**A top-up.** While the day is out on the route, the planner makes up a top-up in the same way (**Make up a top-up**), and it is sent and signed for like a load. A day may have several.

**Send the day out (the rep).** Once the load is signed for, count the cash into the till and **Send the day out**. This opens a shift on the van's till with that float, ties it to the day, and moves the day to *Out on the route*. A day that only takes orders goes out with no float.

**Arrive.** At a customer, **Arrive**. The phone is asked where it is; the time, the position and how far it is from the customer's map pin (where the customer has one) are kept. Depending on the company's setting the distance is only recorded, or the rep must be within the set distance to start the visit (*You are 340 m from the shop. Get within 200 m to start the visit.*). One visit is under way at a time.

**Finish with no sale.** **Finish: no sale**, type why, **Finish the visit**.

**Skip or shop closed.** **Skip** a customer who will not be visited today, with a reason. **Shop closed** (confirmed once) ends a visit where the shop was found shut, whether or not the rep had arrived.

**Add a customer on the road.** **Add a customer**, search, **Add to the visits**. Refused when the company lets reps visit only the customers on the route.

**Two people at once.** Every change is checked against the version on screen; if someone else saved first the change is refused with *Someone else changed this van (or sales rep)… Reload the page to see the latest.*

**Every change** is in the decision log with the old and new values, the person, the time and the reason.

## 7. Conditions, Business Rules & Edge Cases

- **Commission** is worked out only for closed days, once for each day, and its figures never change afterwards; the database refuses a change to the figures, a delete, and any stage that skips a step (earned, then approved, then paid; earned or approved may be set aside; paid and set aside are final). Approving or paying a day that someone else just moved stops the whole step and asks the person to reload. A day is paid under one rep and one reference.

- **Both modes are off for every company until switched on**; with both off, the van sales screens are not shown to anyone (the screens are added slice by slice; today only this settings screen exists).
- A route can be in a mode only while the company has that mode switched on, and a mode cannot be switched off while a route in use needs it (see the route rules below).
- **The database enforces the allowed values too**: a wrong choice, a negative limit or a distance outside 20 to 5,000 metres cannot be stored, whichever way it arrives.
- The settings are company-wide and apply from the next action. As each later slice is built, this guide says which rules a van day already out keeps.
- **A van is one stock place and one till, made together** and kept together: its stock place sells only to van sales, so **no shop, quote, warehouse order or counter sale can take van stock**, and the shop never promises it. Its stock place cannot be changed or stopped from *Stock › Locations*, and its till cannot be moved or switched off from *Registers*: both say so and point to Van sales.
- **A van is never deleted**, only stopped, so past days keep it. It is stopped only when it holds no stock and has no shift open.
- **A van name is unique** whatever the letter case. **A vehicle is behind one van in use at a time.**
- **A sales rep is never deleted**, only ended, so past days keep their name. Their account must be in use to put them back to work. Only staff can be reps, and a person is a rep once.
- **A route is for van sell, pre-sell or both**, and only while the company has those modes switched on. **A mode cannot be switched off while a route in use needs it**: the screen names the routes (*Pre-selling cannot be switched off while routes in use need it (Kiambu Monday)*) and they are changed or stopped first.
- **A pre-sell route has no van** (it sells nothing from one). A usual van must be in use and in the route's own branch. A usual rep must be selling and must do what the route needs (a route for both needs a rep who does both).
- **A van that is the usual van of a route in use cannot be stopped, and a rep who is the usual rep of one cannot be ended**, until another is chosen for that route. A rep may be paused.
- **A customer is on a route once at a time**; the walk-in customer and customers no longer in use cannot be put on a route. A **blocked** customer can be on the route but is shown with a warning, so the office sees it before the rep does.
- **Two people adding customers at the same moment each get their own place**: the places in the round are never doubled.
- **Taking a customer off keeps the record** (a past visit will still point to it) and the round closes up. A route is stopped, never deleted.
- **The usual stock holds each product once**, only products kept in stock, with a quantity that fits the product's unit.
- **A stopped route cannot be changed**, and cannot be used again while its van or rep is no longer in use or its mode has been switched off.
- **A day belongs to a route, a rep and a van on a date.** A rep, a van and a route each have one day on a date; planning a second is refused in words. A cancelled day gives them back. A day for a route that only takes orders has no van.
- **The customers on a day are copied from the route when it is planned.** Changing the route afterwards does not change days already planned; the day's visits can be arranged on the day itself.
- **A day moves in one direction:** planned, being loaded, out on the route, back at the depot, being counted, closed. It is cancelled only before it goes out. The steps after *planned* are added by the parts of van sales that own them (loading, selling, the count at the end).
- **A route, van or rep with a day that is not finished (not closed or cancelled) cannot be stopped, paused or ended**; the screen names the day and says to cancel or close it first.
- **The visits can be arranged only while the day is planned or being loaded**, and a visit that has started cannot be taken off.
- **The history of a day is append-only.** The database refuses any change or removal of an entry. Each entry has the server's time (never the phone's), who did it, and the reason where one is needed.
- **Days are numbered from their own series** (`VDY-{YY}-…`, set under Settings › Number series), with no gaps within a year.
- **A load is a stock transfer** from a warehouse or store to the van's own stock place, so it follows the company's transfer rules (approval, stock not promised to customers) and appears under *Stock › Transfers* with its number. Stock-by-location must be switched on; if it is not, the screen says so.
- **The stock moves twice:** it leaves the warehouse when the load is **sent**, and arrives on the van when the rep **signs**. In between it is in transit and belongs to neither place.
- **The suggestion is the route's usual stock less what is on the van** (never below nothing), limited by what the warehouse has that is not promised to a customer. Orders already taken for the day's customers will be added to it when pre-selling is built.
- **One load a day**, plus top-ups once the day is out. A second load is refused while one is still wanted.
- **Signing is the rep's.** Anyone else needs *Van sales: plan* and a typed reason, and it is recorded as signed on the rep's behalf.
- **A day with stock loaded cannot be cancelled** while a load has not left the warehouse (call it off first), while one is on its way (sign for it or settle it), or while its stock is on the van (bring it back to the warehouse with a transfer from the van under *Stock › Transfers*).
- **Van stock is for the van's reps.** No shop, quote or warehouse order can take it.
- **A rep runs only their own day.** Sending out and every visit step are refused for anyone else, in words, because the stock and the cash are in the rep's care. The office plans and loads; the rep runs.
- **A day goes out only after its load is signed for** (a day that only takes orders needs none), while its mode is switched on, and for a rep who is selling.
- **The float opens the van's till shift.** A shift the rep already opened on the van's till for this day is used again (so a retry never opens a second); another person's shift on that till, or a shift of the rep's own elsewhere, is refused in words.
- **Once the day is out the office cannot rearrange the visits**, and the day cannot be cancelled: it runs its course.
- **A visit moves one way:** to visit, at the customer, done, with *skipped* and *shop closed* as other ends. A visit with no sale always has its reason.
- **The phone's own time is kept beside the server's** and never used to order anything.
- **Stock comes from the van and nowhere else.** A van sale is taken from the van's own stock, whatever the channel; if the van does not hold enough, the sale is refused. The warehouse is never drawn on quietly.
- **Prices are the system's.** The rep cannot type a price or a discount unless their profile allows it, and never beyond their discount limit (percentages only). The customer's own price list applies.
- **Credit is limited twice:** by the customer's own credit terms and by what the rep may give in a day. The refusal says how much is left.
- **A retry never sells twice.** If the connection drops and the rep presses again, the same sale is found, not made again.
- **Blocked or stopped customers** cannot be sold to. Selling needs a visit under way, a day that is out, and a mode that sells from a van; a day that only takes orders sells nothing from the van.
- **Cash goes into the day's till shift** opened when the day was sent out; the shift's count at the end of the day is the cash the rep must hand over.
- **An order is priced by the system.** The rep's own price and discount rights do not apply to an order; the customer's own price list does.
- **An order holds stock at the warehouse**, as any sales order does, and is refused if the warehouse cannot cover it. The van's stock is not touched; delivering it is done later (a delivery run, or a drop on a van day).
- **A route that only sells from the van takes no orders**, and a route that only takes orders sells nothing from a van.
- **A retry never takes an order twice.**
- **A delivery is an ordinary delivery document.** It appears under Deliveries with its number, goes through release, picking, packing, sending and delivered, has its customer messages and its place on the order's timeline, and is delivered from the van's stock.
- **The order's stock moves with the load.** A load cannot ship stock that an order is holding, so when a load ships, the hold of each delivery the load covers in full is set aside (no cancellation is recorded), and when the rep signs for the load the hold is made again on the van. If the load cannot ship, the hold is made again at the warehouse. If the rep signs for less than was sent, the delivery shows as short and cannot be delivered.
- **Set the shop to issue stock at delivery** (Stock settings) for orders that go on a van. An order whose stock was already issued when it was paid cannot be carried on the van, and is refused when it is added.
- **An order must be paid for, or paid at the door, to be handed over.** If it is not, **Deliver** is refused with the usual reason and the delivery stays where it got to; it carries on once the order is paid. Taking payment at the customer is part of the collections that follow.
- **A refused or failed delivery keeps its stock on the van** for the unload at the end of the day, and the order can be added to a later day.
- **A cash drop is a paid-out of the van's till shift.** The till's expected cash falls by the same amount, the shift's report shows the movement with its reason, and the drop is recorded in the same step, so one cannot exist without the other.
- **Only the day's own rep takes cash off the van**, as with the rest of the day. A supervisor sees the cash and the drops live on the day's page.
- **A drop is counted in at the other end later.** Each drop has room for the person who counted it in and when; this is filled when the day is reconciled.
- **Only what is owed is collected.** A customer who owes nothing cannot be collected from, and no more than they owe is taken. Advance payments are not taken at a visit.
- **A payment is applied oldest invoice first**, as any receipt is, and an order that follows those invoices becomes paid when they are. A delivery that was refused because its order had not been paid for can go ahead once the order's invoice is settled this way.
- **A retry never takes the money twice.** If the connection drops and the rep presses again, the same payment is found.
- **A reference is needed** where the way of paying asks for one, and a reference already used on another receipt is refused.
- **Cash collected is part of the till count** at the end of the day, with the sales and the float.
- **Only a cash sale made from this same van, to this customer, can be returned at a visit.** A credit sale, an order, or a sale from another van or the shop is returned in the usual way (the till, or the office), so the goods are never counted back onto a van they did not come from.
- **No more than was sold, and nothing twice.** What has already been returned is taken off what can still be returned, and a repeated press finds the return already made.
- **Goods fit to sell again go back onto the van**; damaged goods are not counted back into stock.
- **The refund method must be set up to pay customers back** (Payment methods: usable for customer refunds, with a refund destination). Without one the Return button is not offered.
- **The app does nothing the office screens do not.** Every step is the same action with the same permission, the same checks and the same history; the app only presents the day for a phone. A rep needs permission to see van sales and to sell from a van.
- **The app shows only the rep's own days.** A person who is not set up as a rep, or whose rep profile is for someone else, sees none.
- **Call, WhatsApp and Directions need what is on the customer card:** a Kenyan mobile number for the first two, and a map pin or a place for directions. A button is not shown when there is nothing to make it from.
- **Working with no signal** needs the phone to have been made ready while online, and covers visits, sales, orders, payments and goods taken back for cash. The phone's secret for the day is kept only for that day.
- **A day cannot come back with a visit unfinished or a delivery without a result.** Finish or skip each visit (with a reason); deliver each order or say why it was refused or could not be made.
- **The whole van is unloaded.** What the system says is on the van is sent back; what the warehouse counts is what arrives. The difference is a shortage, left in transit until it is decided. An unload is not called off: it is received, or its shortage decided.
- **A refused delivery's stock goes back to its order.** It is held at the warehouse again for the order when the unload is received, so the order can be delivered another day.
- **Only the day's own rep says the day is back and unloads the van**; receiving the unload and starting the settling need the permission to settle van days.
- **A shortage is written off, not left.** What did not come off the van leaves the stock with the reason given, and cannot be decided twice. Where the company's rule is to charge the rep, the value at cost is recorded against the rep on the day and in its history; it is not yet posted to the books as a receivable on the rep.
- **The limit for a manager** is the amount in the Van sales settings: above it, only a person with the right to manage van sales decides the shortage. A limit of nothing sends every shortage to a manager.
- **The till is closed through the till's own rules**: the count, the reason for a difference, the allowance, the supervisor or approval, and the report number are all the shift close's. The day cannot be closed while the till is open or waiting for approval.
- **A day that only takes orders has no till and no shortages**: it closes as soon as it is being counted.
- Every add, change, stop, pause, end and resume is in the decision log with the person, the time and the reason typed.
- The database itself refuses a stopped van, route, or a paused or ended rep with no reason, a pre-sell route with a van, a visit with no day or one visited every 3 weeks, a discount over 100%, a negative credit or cash limit, and a mode other than van sell or pre-sell.
- A reason is required for every change, so an auditor can see why a rule was relaxed.

## 8. Implementor Checklist & Go-Live Verification

- [ ] Decide with the client which mode(s) they use and switch them on with a reason.
- [ ] Decide the shortage rule with the owner: charge the rep, or write off. Record the owner's decision in the reason comment.
- [ ] Set the approval limit with finance (a limit that is too high lets large shortages through without a second person).
- [ ] Decide whether stock may stay on vans overnight (most companies: no).
- [ ] Decide whether position is only recorded or required, and, if required, test the distance at a real customer before go-live (phone GPS can be 50 to 100 metres out in built-up areas; 200 metres is a safe start).
- [ ] Verify: reload the screen and confirm each value kept; check the decision log shows the change.
- [ ] Decide with the owner whether reps earn commission. If yes, give one administrator *Van sales: commission*, switch it on, set a rule for everyone and any rule for a particular rep, and work out one closed day to check the amount by hand against the day's sales in the van sales report.
- [ ] Add one van for each vehicle that sells; name it by plate. Give it the cash account its money is banked from.
- [ ] Add every rep, with the modes they do. Start with a low discount and credit limit and raise them as trust is earned.
- [ ] Verify: a van's stock place appears in *Stock › Locations* with *Sells: Van sales*, its till in *Registers*, and neither can be stopped from there.
- [ ] Verify: stopping a van that still has stock is refused.
- [ ] Add each route with its code, name, branch, what it is for, and the usual van and rep.
- [ ] Put the customers on each route in the order a rep would drive, with the days and how often. Use the notes for gates and contacts.
- [ ] Set the usual stock for each route's van from what it sells on a normal day.
- [ ] Verify: choose a date in *Who is due on a day* for a Monday, a fortnightly week and a week off, and compare with what the sales manager expects.
- [ ] Verify: a customer already on the route is not offered again, and stopping a route's usual van is refused.
- [ ] Plan a day for each route for the coming week, and read the visits against what the sales manager expects.
- [ ] Verify: a second day for the same route, rep or van on the same date is refused; cancelling the first frees them.
- [ ] Verify: a route with a day planned cannot be stopped; cancel the day, then it can.
- [ ] Verify: the history shows who planned and who cancelled, with the time.
- [ ] Switch on stock by location (Inventory) and make sure each warehouse or store a van loads from exists.
- [ ] Set the usual stock on each route, then plan a day and read the suggested load against what the warehouse has.
- [ ] Verify: ask for, send and sign for a load; the warehouse falls when it is sent and the van's stock rises when it is signed for.
- [ ] Verify: the office signing for a rep is refused without a reason and shows as signed on their behalf.
- [ ] Verify: a day with stock on its van cannot be cancelled until the stock is brought back.
- [ ] Verify: the rep (not the office) can send the day out, and the office is refused with the rep's name.
- [ ] Verify: sending out opens a shift on the van's till with the counted float (see *Shifts*).
- [ ] Verify: a visit with no sale cannot be finished without a reason; one visit is under way at a time.
- [ ] Decide with the owner whether reps must be near a customer to start a visit (Settings › Sales › Van sales), and set customers' map pins if so.
- [ ] Verify: a sale made at a visit takes stock from the van only (Stock by location) and appears on the till's shift.
- [ ] Verify: a rep without the right to change prices or give discounts is refused; credit is refused past the rep's daily allowance.
- [ ] Test sale: sell 2 of a product for cash with more than the total handed over and check the change shown.
- [ ] Verify: an order taken at a visit appears under Sales Orders for the right customer, with its stock held at the warehouse.
- [ ] Verify: a van-only route offers no *Take an order* button, and an order-only day offers no *Sell*.
- [ ] Verify: the shop issues stock at delivery (Stock settings) before orders go on a van.
- [ ] Verify: an order added to a day's deliveries shows under the load planner, ships with the load, and shows *On the van* after the rep signs.
- [ ] Test delivery: deliver a paid order at a customer and check the delivery under Deliveries, the order's timeline, and the van's stock.
- [ ] Verify: each van has a cash limit that suits the route, set under Vans.
- [ ] Test: with the van near its limit, make a cash drop and check the till's expected cash on the Shifts screen falls by the same amount.
- [ ] Verify: the ways of paying a rep may use (cash, M-Pesa, card) are set up for the branch and are usable for customer receipts.
- [ ] Test: collect part of an open invoice in cash at a visit and check the receipt under Receipts, the invoice's remaining amount, and the van's cash.
- [ ] Verify: cash (and M-Pesa if wanted) is set up to pay customers back, and a reason list is set up for returns.
- [ ] Test: sell for cash at a visit, take one back as fit to sell again, and check the van's stock, the van's cash and the credit note.
- [ ] Verify: each rep has an account and the permissions to see van sales and sell from a van, and can open the rep app on their phone and add it to the home screen.
- [ ] Verify: the customers on a route have a mobile number and, for directions, a map pin or a town on their card.
- [ ] Verify: a person at the warehouse has the permission to settle van days, so they can receive unloads.
- [ ] Test: finish a day, unload the van and receive it with one product short, and check the shortage is left in transit and the stock on the van is nil.
- [ ] Verify: the Van sales settings say what happens to a shortage (charge the rep or write it off) and the value above which a manager decides it, and a manager has the right to manage van sales.
- [ ] Test: unload a van one short, decide the shortage, count the till, close the day, and check the stock, the shift report and the day's history.
- **Common pitfalls:** asking the office to send a day out for the rep (refused: the rep does it); requiring the rep to be near a customer who has no map pin (the visit starts and the distance is not known); loading before stock by location is switched on (the screen says so); signing a load that was never sent; expecting stock to be on the van when the load was only asked for; planning a day before the route has customers due that date (the screen says none is due); planning a day for the usual rep who is already on another route that date (refused); giving two routes the same code or name (refused); starting a fortnightly customer's visits in the wrong week (the date sets which weeks count); naming two vans alike (refused); putting a vehicle behind two vans (refused); switching on *require* with a very small distance, which blocks reps in town centres; leaving the approval limit at 0, which sends every small shortage to a second person.
- [ ] Decide with the owner whether reps may work with no signal. If yes, give one administrator the *Van sales: offline* permission, switch it on with a reason, and set the most a rep may put on accounts with no signal in a day and the longest a document may wait on the phone.
- [ ] Test: on a rep's phone press *Get ready for no signal*, switch the phone to flight mode, arrive at a customer, sell for cash, finish the visit, then switch the signal back on and check the sale appears on the day, the receipt exists and the phone says nothing is waiting. Repeat with a customer who owes (take a payment) and a customer who bought earlier from the same van (take goods back), and check the receipt, the credit note, the van's till and the stock.
- [ ] Verify: a sale for more stock than the van holds is kept under *From the phones* as waiting, the day cannot come back until it is dealt with, and *Give up* asks for a reason.
- [ ] Verify: a person who settles van days can open *From the phones*; a rep who is not that person cannot.
- [ ] Verify: the van sales report for a week with a known day matches the day's own screen (sales, visits made, collected, taken back), and the CSV opens in a spreadsheet with the figures as numbers.

## Appendix: one day from plan to close (the trace to check a deployment against)
1. **Plan.** Van days › *Plan a day* for a route and a date. The visits are copied from the route's due stops.
2. **Load.** The load planner suggests the route's usual stock and what the day's pre-sold orders need. *Ask for the load*, *Send it* (the warehouse falls), the rep *signs for it* (the van's stock rises).
3. **Send out.** The rep sends the day out with the float counted into the van's till; a shift opens on that till.
4. **Visits.** At each customer the rep presses *I am here* (position is recorded or required, as set), then sells (cash, M-Pesa, card or on account), takes an order, delivers a pre-sold order, collects on an open invoice, takes goods back, and finishes the visit (a visit with nothing sold needs its reason). Cash can be dropped at the depot during the day.
5. **No signal (if switched on).** The phone keeps the same steps and sends them in order when the signal returns; what cannot be made waits under *From the phones*.
6. **Back.** The rep says they are back once every visit is finished or skipped, every delivery has its result and nothing from the phone is waiting.
7. **Unload.** The van is unloaded to the warehouse; what the warehouse counts is what arrives; a difference is a shortage.
8. **Settle.** The office decides each shortage (charge the rep or write off), the till is counted through the shift close, and the day is closed. Every step is in the day's history with its time, person and reason.
9. **Report.** The day now counts in the van sales report.
10. **Commission (if switched on).** Work out the period, approve each rep's days and record the payment with its reference; the closed day shows its amount and its stage.
