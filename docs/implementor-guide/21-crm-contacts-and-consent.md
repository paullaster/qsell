# Guide 21: CRM, Contacts and Consent

## 1. Executive overview and commercial value

**What it is.** CRM is where a business keeps the relationship with its customers: who the people are at each customer, how to reach them, and what each of them has agreed to receive. This first part holds three things the rest of CRM stands on: the contacts of each customer, a record of what each contact agreed to on WhatsApp, SMS, email and phone, and a timeline that notes every change in order. Leads, deals, cases, the shared inbox and service levels are built on top of these in later parts.

**Problems it solves.**
- Only one phone number or email on a customer card, when a company has a buyer, an accountant and a driver to deal with.
- Messages sent to people who never agreed to them, and no proof either way when a customer complains.
- Nobody knowing which of several people to call first, or which channel they answer on.
- Contact details kept in personal phones and lost when a salesperson leaves.

**Who buys it.** Distributors, wholesalers and any business that sells to other businesses and talks to its customers on WhatsApp.

**Talk track for the demo.** Open a customer who buys for a shop, add the owner and the shop manager as contacts, mark the owner as the main contact and WhatsApp as the manager's preferred channel. Record that the manager agreed to WhatsApp messages, with what they said. Then withdraw it and show the history keeps both answers, with who recorded each and when.

**Measurable gains.** Every message has a person and a recorded agreement behind it. A salesperson leaving takes no contact with them. The business can show a customer, or a regulator, exactly what was agreed and when.

## 2. Prerequisites and set-up sequence

1. **Customers exist.** A contact always belongs to a customer card, found by its id. Create the customer first (Sales > Customers).
2. **Permissions** (Users & Access): *Crm contacts: read, create, update*; *Crm consents: record*; *Crm settings: manage*. The Administrator role has them; give *read* to everyone who should see contacts.
3. **CRM settings** (Settings and Configuration > CRM): choose whose records people see and, if wanted, the quiet hours.

## 3. Module architecture

- **CRM** (a hub, `/admin/hub/crm`): *Contacts* today; Leads, Opportunities, Cases, Inbox and the rest follow.
- **Settings and Configuration > CRM**: the settings of the whole CRM module.
- Contacts hang off customers. The CRM timeline and the consent history are written in the same step as the change they describe, and are never edited or deleted.
- Later parts read consent before any message is sent, and hold messages back in the quiet hours.

## 4. Interface-by-interface walkthrough

**Contacts** (`/admin/crm/contacts`)
- Three figures over everything the search matches: contacts, customers covered, and how many prefer WhatsApp.
- Search by name, job title, phone or email; narrow by customer, preferred channel and whether the person is still used; sort newest first (the default), oldest first or by name.
- The list is a table on a wide screen and cards on a phone. Each row has Edit, Messages, Make main and Stop using or Use again, shown only to people who may do them.
- **Add a contact** and **Edit** open a dialog with the customer, name, job title, phone, email, preferred channel and notes side by side.
- **Messages** opens a dialog with what the person allows on each of the four channels now, a form to record a new answer, and the history.

**CRM settings** (`/admin/settings/crm`): who sees which records, and the quiet hours.

## 5. Field-by-field reference

| Field | Format | Rule |
|---|---|---|
| Customer | chosen from the customer list | Required when adding; cannot be changed afterwards |
| Name | text up to 120 | Required |
| Job title | text up to 120 | Optional |
| Phone or WhatsApp number | Kenyan number such as 0712 345 678, or another country's starting with + | Saved as +254712345678. Needed unless an email is given |
| Email | one address | Saved in lower case. Needed unless a phone is given |
| Prefers | WhatsApp, SMS, Email, Phone call | Optional. WhatsApp, SMS and Phone call need a phone number; Email needs an email address |
| Notes | text up to 1,000 | Optional |
| Channel (consent) | the four channels | Required |
| Answer | Agreed or Withdrew | Required |
| How they told us | Said in person, Signed or filled in a form, Agreed by message, Agreed on a call, Replied to us, Brought in from another system | Required |
| What they said | text up to 500 | Required when the answer is Agreed |
| People see (setting) | Their own records, Their team's records, Every record | Default: their own records |
| Quiet hours start and end (setting) | times such as 21:00 and 07:00 | Both or neither. May cross midnight. Default: none |

## 6. Step-by-step user actions

1. **Add a contact**: Contacts, Add a contact, choose the customer, fill in the name and one way to reach them, Save. The first contact of a customer becomes its main contact.
2. **Edit a contact**: Edit on the row, change, Save. If someone else saved first, the screen says so and nothing is overwritten.
3. **Make a contact main**: Make main on the row. The one before stops being main. A customer has one main contact.
4. **Stop using a contact**: Stop using on the row. The person stays in the history and can be used again. A contact who stops being used is no longer main.
5. **Record what a person agreed to**: Messages on the row, choose the channel, how they told you and the answer, write what they said, Record.
6. **Change the CRM settings**: Settings and Configuration, CRM, change, Save. The change is written to the decision log with who made it.

## 7. Conditions, business rules and edge cases

- A contact is never deleted, because later messages and cases name them. Stop using them instead.
- A customer is found by its id only. An id that is not this company's is refused; nobody is searched for by email or phone.
- A customer's contacts cannot be removed by deleting the customer: a customer with contacts cannot be deleted.
- The record of agreements is only added to. A withdrawal is a new row, and the latest row on a channel is the answer. An agreement for a contact of a different customer is refused.
- A phone that cannot be a real number, or an email that does not look like one, is refused with a plain message.
- Quiet hours with only one end filled in, or the same time at both ends, are refused.
- The settings are checked on the server whatever the screen sent. Two people saving settings at once: the second is told to look again.
- Defaults ship with no figures of ours: no quiet hours, and people see their own records.

## 8. Implementor checklist and go-live verification

- [ ] Customers are loaded before contacts are added.
- [ ] Roles reviewed: who may add, change and record consent.
- [ ] CRM settings reviewed; record scope chosen.
- [ ] Add two contacts to one customer; the first is main; make the second main and confirm the first is no longer.
- [ ] Record an agreement and a withdrawal on the same channel; the history shows both, newest first.
- [ ] Try a phone such as 12345 and see the plain refusal.
- [ ] Check the screen at 1280 by 720 and at 390 wide.

**Common pitfalls.** Typing a customer's phone onto the contact and expecting it to find the customer; the customer must be chosen. Treating a salesperson's wish to message as agreement: the record needs what the customer said.

---

## Part 2. Leads

### 1. What a lead is and why it matters commercially

A lead is a person or business that may buy but has no customer card yet. Leads come from the web shop, a phone call, WhatsApp, a walk-in, a referral or a pasted list. Keeping them apart from customers means the customer list holds only people the business really sells to, while no enquiry is lost. **Talk track:** add a lead from a call in under a minute, show the score and the reasons behind it, set another aside with a reason, then turn one into a customer and show that the person is now the main contact on the new card and that the history says where the customer started.

### 2. Prerequisites

- Permissions: *Crm leads: read, create, update, convert, import* and *read all*. The Administrator role has them.
- Lead sources and scoring rules (Settings and Configuration > CRM). The first time the list is opened a starting set of sources is made (Web shop, Phone call, WhatsApp, Walk-in, Referral, Imported list). They belong to the company from then on.
- To make a new customer a person also needs *Customers: create*; without it they can only link a lead to an existing customer.

### 3. Screens

**Leads** (`/admin/crm/leads`): figures over the whole list (all, new, qualified, nobody has taken), one-tap views (All, Mine, Nobody has taken, New, Qualified), search by name, business, phone, email or what they want, narrowing by state, source and owner, and a sort (newest first by default). Each row shows the person, how to reach them, source, what they want, the score and the state with the owner. Ticking leads shows *Take them* and *Leave with nobody*.

**CRM settings > Lead sources and Lead scoring** (`/admin/settings/crm`): add a source, stop using one (it is no longer offered but old leads keep it), add a scoring rule, remove a rule.

### 4. Fields

| Field | Rule |
|---|---|
| Name | Required, up to 120 characters |
| Business | Optional. When the lead becomes a customer, the business name is the customer's name; without it the person's name is |
| Phone or WhatsApp number | Kenyan number or another country's starting with +; saved as +254... |
| Email | Saved in lower case |
| Source | One of the company's sources |
| What they want | Up to 300 characters |
| Notes | Up to 1,000 characters |
| Why not (setting aside) | Required |

A lead needs a phone number or an email address. A lead is refused when its phone or email is already held by another lead or by a customer, and the message names who holds it.

### 5. Actions

1. **Add a lead**: Leads, Add a lead. *I will follow this one up* makes the person the owner at once.
2. **Edit**: changes the details and recalculates the score. If someone else saved first the screen says so.
3. **Contacted, Qualified**: move the lead along. **Not a fit** needs a reason. **Reopen** makes it new again.
4. **Take them / Leave with nobody**: tick leads and take them, or free them for anyone.
5. **Paste a list**: copy rows from a spreadsheet, one lead a line: name, phone, email, business, source, what they want. A first line naming the columns sets the order. The screen shows how many lines look right before anything is sent. The server reads the list again, takes what is good in chunks, and reports each line it could not take with the line number and the reason (a duplicate, an unknown source, no way to reach the person). One paste holds at most 5,000 leads.
6. **Make a customer**: choose *Make a new customer* or link to an existing customer. The customer is made first, then the lead names it. The lead's person is added as the customer's main contact and both the lead's and the customer's history record the step.

### 6. Rules

- A lead converts once. A converted lead cannot be edited, set aside or reassigned; change the customer card instead.
- A converted lead is never matched to a customer by email or phone; the customer is chosen by id or created.
- If creating the customer is refused because its email is already a customer's, the message says so and offers linking to that customer.
- Scoring rules apply when a lead is added or changed. Changing a rule does not rescore leads that already exist.
- Under the *their own records* setting a person sees leads they own and leads nobody has taken. People with *Crm leads: read all* see every lead. *Their team's records* behaves like *every record* until teams are set up.

### 7. Checklist

- [ ] Sources reviewed and renamed to the company's own words.
- [ ] Scoring rules entered, or left empty on purpose.
- [ ] Add a lead, add the same phone again and see the refusal naming the first lead.
- [ ] Paste five lines with one wrong; the report names the line.
- [ ] Convert a lead; open the customer and see the contact and the history.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 3. Deals, pipelines and the forecast

### 1. What a deal is and why it matters commercially

A deal is something the business is trying to sell to a customer: a supply contract, a bulk order, a tender. It sits in a pipeline of steps the company defines (for example New, Contacted, Quoted, Negotiation), carries what the customer wants, and is won when an order exists or lost for a stated reason. This gives sales managers one honest list of what is coming, what it is worth, what has gone quiet and why deals are lost. **Talk track:** open a deal for a hotel with three products, raise a quote from it in one click, show the quote is the real quote of the Quotes module, then show that the deal cannot be marked won until that quote becomes an order, and that a lost deal cannot be closed without a reason.

### 2. Prerequisites

- Permissions: *Crm opportunities: read, read all, create, update, close*; *Crm pipelines: manage* for setting up pipelines. Raising a quote also needs *Quotes: create*.
- The customer exists. A deal always names a customer card by id. A lead becomes a customer first (Part 2) and can open its deal in the same step.
- Pipelines (Settings and Configuration > CRM). A starting pipeline called Sales is made the first time deals or settings are opened: New, Contacted, Quoted, Negotiation, then Won and Lost. Everything about it can be changed.

### 3. Screens

**Deals** (`/admin/crm/opportunities`): figures (deals, expected value, gone quiet), a tile for every step of the chosen pipeline with its count and value (tap one to see those deals), a forecast of expected value by month, one-tap views (Open, Mine, Gone quiet, Won, Lost, Everything), search by deal or customer name, narrowing by pipeline, step and owner, and a sort. A row shows the deal and its customer, the step with its chance, expected value, expected close date, the quote with its state, and the owner. Ticking open deals shows *Take them* and *Leave with nobody*.

**CRM settings > Pipelines and Reasons a deal is lost**: add a pipeline, make one the default, stop using one; add, rename, reorder and remove open steps; set the chance of each open step; add or stop using loss reasons.

### 4. Fields

| Field | Rule |
|---|---|
| Customer | Chosen from the customer list; cannot be changed after the deal is opened |
| Deal name | Required, up to 160 characters |
| Pipeline | The default pipeline unless another is chosen; cannot be changed afterwards |
| Expected value | An amount of 0 or more, optional |
| Expected to close | A real date, optional |
| Source, Competitor, Notes | Optional |
| Products | Up to 500; each a product, its own unit (blank means the unit stock is counted in) and a quantity above 0; a product appears once |
| Chance of a step (setting) | A whole number 0 to 100, or empty |
| Flag deals with no change for (setting) | A whole number of days, or empty for never |

### 5. Actions

1. **Open a deal**: Deals, Open a deal. *I will work on this deal* makes the person its owner.
2. **Edit**: changes the name, value, date, source, competitor, notes and products. A won or lost deal is not edited.
3. **Move**: to another open step of the deal's own pipeline. Winning and losing are not moves.
4. **Raise a quote**: needs at least one product and *Quotes: create*. The quote is made by the Quotes module, priced from the catalogue, and the deal then points to it. A deal has one live quote; a cancelled quote can be replaced.
5. **Mark won**: offered once the deal's quote has become an order. The deal names that order and moves to the pipeline's won step.
6. **Mark lost**: needs one of the company's reasons and may carry a note.
7. **Reopen**: a lost deal goes back to the pipeline's first open step. A won deal stays won.
8. **Take them / Leave with nobody**: on ticked open deals.

### 6. Rules

- A deal is won only when an order exists, and lost only with a reason; the database refuses anything else.
- Steps have no chances of ours. Until the company enters a chance for a step, the forecast shows the value of deals in that step as *not weighted*; only steps with a chance contribute to the weighted figure. Won counts as 100 and lost as 0.
- A step cannot be removed while deals are in it, and a pipeline always keeps at least one open step, a won step and a lost step.
- A deal is flagged *gone quiet* when it is open and has not changed for the company's number of days. With no number set nothing is flagged.
- The forecast counts open deals that have both a value and an expected close date.
- Under the *their own records* setting a person sees deals they own and deals nobody has taken; people with *Crm opportunities: read all* see every deal.

### 7. Checklist

- [ ] Pipelines and steps renamed to the company's words; chances entered if the company wants a weighted forecast.
- [ ] Loss reasons reviewed.
- [ ] Open a deal with two products, raise its quote, and open the quote in Quotes.
- [ ] Convert that quote to an order, then mark the deal won.
- [ ] Mark another deal lost without a reason and see the refusal.
- [ ] Decide the number of days after which a quiet deal is flagged, or leave it empty on purpose.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 4. Cases

### 1. What a case is and why it matters commercially

A case is something a customer has raised with the business: a complaint, a question, damaged or missing goods, a wrong price, a late delivery, a payment query, a warranty claim. Each has a number, an owner, a queue, a priority and a state, and everything said about it is kept in order. Because the system is also the ERP, a case names the customer and the order it is about, and the return requests and credit notes that settle it are tied to it by id, so a complaint is never closed on a promise nobody can find. **Talk track:** open a case from a phone call about torn bags on an order, write what the driver said, put it on hold with a reason, resolve it as *Replaced*, close it, and open it again when the customer calls back to show the count of times it came back.

### 2. Prerequisites

- Permissions: *Crm cases: read, read all, create, update, resolve*. Setting up types, priorities, resolutions and queues needs *Crm settings: manage*.
- The customer exists. A case always names the customer card by id. The order, if any, must be one of that customer's own.
- Numbering: cases take their numbers from a *Customer case* series (Settings and Configuration > Numbering). It starts as CAS-YY- followed by eight digits and restarts each year; change it there.

### 3. Screens

**Cases** (`/admin/crm/cases`): figures (all, nobody has taken, waiting for the customer, resolved but not closed), one-tap views (Being worked, Mine, Nobody has taken, Waiting for the customer, Resolved, Everything), search by number, subject or customer name, narrowing by state, type, queue, priority, customer and owner, and a sort (newest first by default, or most urgent first). Cases of high priority that are still being worked are marked. Clicking a case's subject opens its panel: details, what was said (newest first, with a switch to oldest first), a box to write, the steps (move, hand to another queue) and the returns and credit notes tied to it.

**CRM settings > What cases are about, How cases end, Priorities, Queues**: add, stop using or bring back each, choose the usual priority and queue, and name the staff who work a queue.

### 4. Fields

| Field | Rule |
|---|---|
| Customer | Chosen from the customer list; cannot be changed afterwards |
| Contact | One of that customer's contacts, optional |
| Order it is about | One of that customer's orders, optional; needed to tie returns and credit notes |
| How they got in touch | Phone call, WhatsApp, SMS, Email, Web shop, Walk-in, Raised by staff, Raised by the system |
| About | A case type in use |
| Priority | In use; the company's usual priority when left empty |
| Queue | In use; the company's usual queue when left empty |
| Subject | Required, up to 200 characters |
| What happened | Up to 4,000 characters |
| Why on hold | Required to put a case on hold |
| How it was resolved | A resolution in use; required to resolve |

### 5. Actions

1. **Open a case**: Cases, Open a case. *I will deal with this one* opens it already taken.
2. **Write on the case**: choose whether it is from the customer, to the customer or a note for staff, add the words. A message from the customer on a case that waits for the customer puts it back to open.
3. **Move the case**: new, open, waiting for the customer, waiting for us, on hold, resolved, closed. Only the moves the panel shows are allowed.
4. **Resolve, close, open again**: need *Crm cases: resolve*. A case is closed only after it is resolved. Opening a resolved or closed case again clears how it ended and adds one to the count shown on the list.
5. **Take them / Leave with nobody**: tick cases. When a queue has named people, only they can take its cases.
6. **Hand to a queue**: the owner is kept only if they work in the new queue (or it has no named people).
7. **Tie to this case**: the return requests and credit notes on the case's order are listed; tying one records it on the case and its history.

### 6. Rules

- A case is never deleted. Resolved needs a resolution, on hold needs a reason, closed needs the time it closed; the database refuses anything else.
- What was said on a case is only added to; it cannot be edited or removed.
- A case about an order must be about that customer's own order, whatever number was typed.
- Returns and credit notes are started from the order, as before, and tied here by id. Money and goods are never settled by a note.
- Starting lists (types, resolutions, priorities Low, Normal and High, and a General queue) are made the first time they are read and belong to the company from then on. There are no response or resolution times yet; those arrive with the SLA module.
- Under the *their own records* setting a person sees cases they own and cases nobody has taken; people with *Crm cases: read all* see every case.
- Not yet built: requiring a manager's approval to close a case, and replies sent to the customer from the case; both arrive with the approval and inbox work.

### 7. Checklist

- [ ] Case types, resolutions, priorities and queues renamed to the company's words.
- [ ] Named people added to any queue that should be worked only by them.
- [ ] Open a case with an order, tie a return request to it from the panel.
- [ ] Try to resolve without a resolution and to hold without a reason; see the refusals.
- [ ] Close, open again, and see the count on the list.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 5. Service times

### 1. What it is and why it matters commercially

A service time is a promise about a case: the customer is answered within so many working minutes, and the case is resolved within so many. The system counts those minutes against the company's own working calendar, stops the count when the case is waiting for the customer, warns before time runs out, records the breach with its time, and escalates in steps the company chose. Managers see how often promises were kept. **Talk track:** set a calendar of weekday office hours with Christmas as a holiday, give High priority a 15-minute first reply and a 4-hour resolution, open a High case on Friday afternoon, and show that the count carries over the weekend; put it waiting for the customer and show the clock stops; show the report.

### 2. Prerequisites

- Permission *Crm sla: manage* for the set-up; *Crm cases: read all* for the report (Cases > Service times).
- No hours or times of ours ship. Until a calendar, a policy and at least one time are entered, cases carry no service clock and nothing is counted or escalated.
- The working hours are counted in the business time zone (Settings and Configuration > Business time).

### 3. Set-up (Settings and Configuration > CRM > Service times)

1. **Calendars**: add one; the first becomes the usual. For each weekday open or close it and give the hours; mark a team that never closes as *every hour counts*; add holidays.
2. **CRM settings**: choose which states stop the clock: waiting for the customer (on), on hold (on), waiting for us (off).
3. **Policies**: a name, the calendar its times are counted in, and optionally a priority and a case type it is only for. A policy that names more wins over one that names fewer; then the lower order number.
4. **Times**: on each policy set *First reply to the customer* and/or *Resolution* in working minutes, and optionally the percentage at which to warn.
5. **When a time is missed**: add steps at 100 per cent or more of a time: mark the case as escalated, raise its priority (never lowers it), or hand it to another queue.

### 4. How the clocks behave

- A case gets its clocks when it is opened, from the policy that matches it then. A later change to a policy, or to the case's priority, does not move a promise already made.
- *First reply* ends when something is written *to the customer* on the case. Resolving a case ends both clocks.
- A clock stops in the states chosen above and starts again when the case moves out of them. The customer replying on a case waiting for them puts it back to work and restarts the clock.
- Opening a resolved or closed case again starts the resolution clock over (the first reply stays met). The case panel shows how many times.
- A sweep runs every minute. It warns once, records the breach once, and applies each escalation step once, in order. Everything is written to an append-only record of the case's clocks with its time, and to the customer's history.
- The case list shows each clock as a mark (running, nearly up, up, stopped, met); two quick views show cases whose time is nearly used or up. The case panel shows minutes used, the due time and any escalation.

### 5. Report

*Cases > Service times* shows, for clocks begun in a chosen period (the last 30 days by default): how many were promised, kept in time, met late, up and not met, still running, and the average working minutes taken, by kind of time and by queue.

### 6. Rules and not yet built

- A policy cannot use a calendar that is stopped, and a calendar a policy in use counts on cannot be stopped.
- Escalation steps can only hang on a time the policy has set; removing a time removes its steps.
- Not built yet: emailed or texted alerts when a time is nearly up or missed (they will be editable email templates), customer service contracts with included hours (entitlements), and re-matching a policy when a case's priority changes.

### 7. Checklist

- [ ] Calendar hours entered and holidays added.
- [ ] Policies and times entered, with warning shares.
- [ ] Escalation steps reviewed; the queue named in a step has people who work it.
- [ ] Open a case under a policy; see its marks; put it waiting for the customer and see the clock stop.
- [ ] Check the report and the screens at 1280 by 720 and 390 wide.

---

## Part 6. The shared inbox (texts and email)

### 1. What it is and why it matters commercially

Customers write by text and email, and the business answers from one place. Each person on each channel is one thread; a thread can be attached to a customer, turned into a case or a lead, and answered without leaving the screen. What the customer wrote and what was sent back are kept in order. The team never needs a second phone or a shared mailbox. **Talk track:** a customer texts "are my bags ready?"; it appears in the inbox; the agent attaches it to the customer, opens a case from it, replies, and the case's first-reply clock is met by that reply.

### 2. Prerequisites

- Permissions: *Crm inbox: read, read all, reply*; *Crm channels: manage* to make the incoming addresses. Opening a case or a lead from a thread also needs *Crm cases: create* or *Crm leads: create*.
- **Texts out** go through the default connection in Settings and Configuration > SMS Providers. Without one, a reply is refused with that message and kept as not sent.
- **Mail out** goes through the system's mail server, in the wording of the editable template *A reply from the inbox* (Settings and Configuration > Email > Templates, group *Customer service*).
- **Incoming**: in Settings and Configuration > CRM, *Where incoming messages are posted*, make an address for SMS and one for email. The address holds a secret and is shown once; give it to the provider as the place incoming messages are posted. Making a new address stops the old one; an address can be stopped and used again.

### 3. How a message is taken in

- The provider posts the message to the secret address. The post is written down as it came, with the secret replaced. A wrong or stopped secret gets the same plain "not found" as an unknown address.
- A message with a provider id that was already taken is kept once, however often it is posted.
- The thread is found or made by channel and address (a phone number in international form, an email in lower case). **A thread is never attached to a customer by guessing from a number or address.** A person attaches it, choosing the customer.
- A thread with a case writes what the customer says onto the case too, so the case's history and service clock see it; a closed case does not take new words.

### 4. Screens and actions

**Inbox** (`/admin/crm/inbox`): figures (conversations, unread, nobody has taken, not attached), one-tap views (Open, Unread, Mine, Nobody has taken, Not attached to a customer, Closed), search by name, number, address or subject, and narrowing by channel and state. Opening a thread marks it read.

In a thread: the messages (newest first, with a switch to oldest first), a reply box, *Attach to* a customer, *Take it* or leave it with nobody, *Close it* or open it again, *Make a lead* (a thread not attached to a customer), and *Open a case* (a thread attached to one). Ticking threads in the list allows taking or releasing several at once.

### 5. Rules

- **Answering someone who wrote to you is always allowed**, unless they asked you to stop.
- **Writing first** (a thread started from a contact) needs the customer's recorded agreement on that channel and keeps out of the company's quiet hours; otherwise it is refused with the reason.
- A text that is only STOP (or UNSUBSCRIBE, CANCEL, END, QUIT) shuts the thread: nothing is sent to it, and the attached customer's agreement is withdrawn in the history. START, UNSTOP or YES opens it again and records the agreement.
- A send that fails is kept as *not sent* with a plain reason; the provider's own words and keys are never shown.
- A lead made from a thread refuses a phone number or email that a lead or customer already holds, and names who holds it.
- Messages are only added to; the words of a message are never changed. Only the delivery state of a message we sent is updated.
- Not built yet: WhatsApp, web chat, Telegram, Messenger and Instagram (next parts), delivery receipts from the SMS provider, attachments, and snoozing a thread.

### 6. Checklist

- [ ] An SMS provider is connected and tested; incoming addresses are made and given to the provider.
- [ ] The email template *A reply from the inbox* is read and edited if wanted.
- [ ] Post a test message to the address; see it arrive; post it again and see it kept once.
- [ ] Attach it, open a case, reply, and see the first-reply clock met.
- [ ] Send STOP from a test number and see replies refused.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 7. WhatsApp

### 1. What it is and why it matters commercially

Customers in Kenya already talk to businesses on WhatsApp. This connects the business's own WhatsApp Business number, through Meta's WhatsApp Cloud API, to the shared inbox (Part 6): customers' messages arrive in the same list as texts and emails, replies go from the same box, and what is said is written onto the customer's case. **Talk track:** a customer sends a photo of torn bags on WhatsApp; it lands in the inbox with the picture; the agent attaches the customer, opens a case, and replies within the day with free words; two days later the agent follows up with an approved template.

### 2. Prerequisites and set-up (once, with Meta)

1. A Meta Business account with a WhatsApp Business Account and a phone number added to it (Meta's own WhatsApp Manager). Meta decides whether a number is verified and what it may send; the business owns that relationship.
2. In Meta for Developers: an app with the WhatsApp product, a **permanent access token** (a system user's token) with permission to send messages and manage templates, and the app's **app secret**.
3. In Settings and Configuration > CRM > WhatsApp: enter a name, the **phone number id**, the **business account id**, the API version (v21.0 unless told otherwise), the access token and the app secret, and save. The screen then shows a **verification token once**; copy it.
4. In Meta, set the webhook callback address to the address shown under WhatsApp (it ends `/api/crm/whatsapp/` and an id) with that verification token, and subscribe to the *messages* field. Meta checks the address; the system answers only to the right token.
5. Press **Test the connection**: it asks Meta who the number is and sends nothing.
6. Write message templates in Meta; press **Fetch from WhatsApp** to bring them across with their approval state.
- Permission: *Crm channels: manage* for the set-up; *Crm inbox: reply* to answer.

### 3. How it behaves

- **Incoming**: Meta posts each message signed with the app secret. A post whose signature does not match, or for another number, or for a stopped connection, is refused with a plain 404. A message posted twice is kept once. Text, button replies and picture captions arrive as words; a picture is fetched from Meta (from Meta's own addresses only), kept through the media module as a private file, and the message is marked with how many pictures are kept (showing the picture itself in the thread arrives with the media viewer); voice notes, documents, videos and the like arrive as a line saying what was sent (the media module takes pictures only today).
- **Delivery reports** move a message we sent from sent to delivered to read, or to failed with the reason in plain words. A late report never takes a message back.
- **Outgoing within 24 hours of the customer's last message**: free words. This is Meta's rule, not ours.
- **Outside 24 hours, or to someone who has never written**: only an **approved template**. The reply box then asks for the template and its values, shows the words as they will read, and refuses a template that is not approved or has a value missing. A template message is saved as the words that went.
- STOP (and START) work as on text messages: the thread closes, and the customer's agreement is withdrawn or recorded.
- A refusal from Meta (a wrong token, a number not allowed in test mode, a template that does not exist, too fast) becomes a sentence the agent can act on; Meta's own wording, the token and the secret are never shown or logged.

### 4. Security

- The access token, the app secret and the verification token are sealed with the same key as every other credential, opened only where a call is made, and never returned by a screen, a view or a log. Changing a credential clears the last test.
- Only Meta's fixed address is called, with a time limit and no redirects. A picture's address must be one of Meta's own hosts over https, and is size-limited.
- Making a new verification token stops the old one.

### 5. Not built yet

- Voice notes, documents, videos and locations are not kept (they are shown as a line); the media module takes pictures only and would be extended first.
- Sending pictures or documents to customers, interactive buttons and lists, and a number-quality display.
- A live exercise against Meta: the behaviour is checked against a fake of Meta's API that follows its documentation; the first real send should be made to a number the business owns.

### 6. Checklist

- [ ] Meta set-up done; the connection saved; the verification token copied and used; the address verified by Meta.
- [ ] Test the connection; fetch the templates.
- [ ] Send a message to the number from a phone; see it in the Inbox.
- [ ] Reply inside 24 hours; see it delivered and read on the phone.
- [ ] Reply to an old thread: the box asks for an approved message.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 8. Telegram, Messenger, Instagram and the chat box on the shop

### 1. What it is

The same shared inbox (Part 6) takes four more channels, so customers can reach the business where they already are: **Telegram** (a bot), **Facebook Messenger** (the business's Page), **Instagram** direct messages (the professional account) and a **chat box on the web shop**. Each message becomes a thread; threads are attached to customers, turned into cases or leads, and answered from the same reply box. **Talk track:** a shopper asks about rice in the chat box on the shop; the agent sees it in the Inbox within seconds and answers; the shopper's box shows the answer without reloading.

### 2. Set-up (Settings and Configuration > CRM)

- Permission *Crm channels: manage*.
- **Telegram**: make a bot with BotFather and paste its token. Save; a secret is shown once. Press *Tell Telegram where to post*: it registers the shop's public web address (Company set-up) with that secret. The address must be https.
- **Messenger** and **Instagram**: enter the Page id (or Instagram account id), the API version, an access token and the app secret from Meta; save; copy the verification token shown once; in Meta, set the webhook to the address shown and subscribe to messages; press *Test*.
- **Chat box**: in the CRM settings tick *Show visitors a chat box* and optionally write the words above it. It is off until switched on.
- Each connection can be tested (nothing is sent), stopped and started, and given a new token (the old stops working). Tokens and secrets are sealed and never shown again.

### 3. Rules

- Messages are trusted only with the provider's proof: Telegram's secret header, or Meta's signature made with the app secret. Anything else, for an unknown or stopped connection, gets the same plain 404. A message posted twice is kept once.
- **The person writes first** on these channels; the business can only answer. Telegram has no time limit. **Messenger and Instagram** allow a reply for 24 hours after the customer's last message (Meta's rule); after that the reply box says so.
- Telegram groups and channels are ignored; only private chats are customers.
- A provider's refusal becomes a plain sentence (a blocked bot, a bad token, too fast); the provider's own words and tokens are never shown.
- **Chat box**: a visitor holds a token only the server can make, so nobody can read another visitor's thread. It is limited by address and size, ignores a post that fills the hidden field, and shows only the visitor's own thread. A visitor is **not** attached to a customer by the box; an agent attaches the thread by choosing the customer.
- Pictures and files on Telegram, Messenger and Instagram arrive as a line saying what was sent; they are not kept yet.

### 4. Not built yet

- Telegram, Messenger and Instagram pictures kept through the media module; Messenger's one-time notification and Meta's human-agent tag for replies after 24 hours.
- Attaching a signed-in shopper's chat to their customer card automatically.
- A live exercise against each provider; behaviour is checked against fakes that follow their documentation.

### 5. Checklist

- [ ] Each channel the business uses is connected and tested.
- [ ] Send a message from a phone to each; see it in the Inbox; answer it.
- [ ] Switch on the chat box; write from the shop on a phone and a computer; answer from the Inbox.
- [ ] Try Messenger after 24 hours and see the plain refusal.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 9. Activities and My day

### 1. What it is

An activity is something a person has to do: a task, a call, a meeting or a follow-up, for a customer or about a lead, a deal or a case. **My day** lists a person's activities soonest first, with what is overdue called out, so nothing promised to a customer is forgotten. Companies can have follow-ups made automatically when something happens, such as three days after a quote is raised. **Talk track:** raise a quote for a hotel; three days later a follow-up call appears in the salesperson's My day; they do it, write what came of it, and a monthly check-in call makes the next one by itself.

### 2. Prerequisites and set-up

- Permissions: *Crm activities: read, create, update*. *Crm activities: read all* lets a manager see everyone's activities, give work to other people (staff accounts only) and finish or move anyone's. Without it a person sees and changes only their own.
- Optional: in Settings and Configuration > CRM > *Follow-ups made for you*, add rules. Each names when it happens (a quote is raised for a deal, a lead becomes a customer, a case is resolved), the kind of activity, what it says and how many days after it is due. **No rule ships.** The activity is made for the person who owns the deal, lead or case, or for whoever did it.

### 3. Screens and actions

**My day** (`/admin/crm/my-day`): figures for overdue, today, the next seven days and no day; the next seven days one by one; one-tap views (Everything open, Overdue, Today, Next 7 days, No day, Finished); search; narrowing by kind and customer (and whose, for managers).

- **Add an activity**: kind, what to do, day, an optional time, how long it takes, optional repeat in days and notes. From a lead, a deal or a case, *Follow up* (*Add a follow-up* on a case) opens the same form already tied to it.
- **Done**: with what came of it (optional). If it repeats, the next one is made at once, the chosen number of days after the day it was due, and never in the past.
- **Move**: a new day and time. **Change**: the details. **Cancel**: an activity no longer needed.

### 4. Rules

- An activity is about at most one lead, one deal or one case, and the customer is taken from it. A lead, deal, case or customer of another company is refused.
- A time needs a day; a repeat needs a day to count from; a finished activity is not changed.
- Days and times are in the business time zone. An activity with a time earlier today than now counts as overdue.
- Creating an activity for a customer, and finishing one, are written to that customer's history.
- If a follow-up rule cannot be applied it is written to the log and what happened (the quote, the conversion, the resolution) goes ahead.
- Not built yet: reminders sent by email, text or WhatsApp before an activity falls due (they would be editable templates), a calendar grid, and importing activities.

### 5. Checklist

- [ ] Roles reviewed: who may see everyone's activities.
- [ ] Any follow-up rules entered in the words the business uses.
- [ ] Add a call with a repeat; finish it; see the next one.
- [ ] Raise a quote under a rule and find the follow-up in My day.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 10. Surveys and assessments

### 1. What it is

Two kinds of question sets, written by the company: a **survey** a customer answers on a page of their own (satisfaction, net promoter), and an **assessment** a staff member fills in about a customer or a lead (a needs check, a site visit, a credit review). Scores are worked out from the company's own points. A poor survey answer can open a case by itself. **Talk track:** a case is resolved and the customer gets a text with a short survey; they answer on their phone with no sign-in; a score of 2 out of 5 opens a "Feedback" case so someone calls back the same day; the manager reads the net promoter score and the share of surveys answered.

### 2. Set-up (Settings and Configuration > CRM > Surveys and assessments)

- Permission *Crm surveys: manage* to write sets of questions; *send* to send a survey; *assess* to fill in an assessment; *read* to see the answers (Cases > Feedback). **No question set ships.**
- Each set has a **kind** (fixed once saved), a name, words before the questions, and its questions. A question is a rating from 1 to 5, a score from 0 to 10, yes or no, one of a list, or written words. Each question can be required and says how much it counts (0 for a question that is not scored). A choice lists its options with the share of the points each is worth (for example Great=100, Fine=50, Poor=0).
- A **survey** also has: the words sent with the link (they must contain `{link}`), how many days a link lasts (empty for always), the score at or below which a case is opened (empty for never), and whether it is sent by itself when a case is resolved. An **assessment** has an optional **pass mark**.
- For texts and emails, the business's public web address (Company set-up) must be an https address, so the link works. A text goes through the default connection in SMS Providers. An email uses the editable template *A survey for a customer* (Settings and Configuration > Email > Templates, group *Customer service*).

### 3. How it behaves

- **Send a survey** (Feedback > Send a survey): choose the survey, the customer, optionally one of their contacts, and how: a text, an email, or *Give the link myself* (the link is shown once, for handing over by other means). A text or email goes only to a customer who has agreed to that channel, to the number or address on their own record (or the chosen contact's), outside the quiet hours, and never to someone who said STOP. Otherwise the screen says why.
- The questions are **copied into the invitation**, so changing the set later never changes what a customer was asked.
- The customer opens the link, answers, and sees a plain thank-you. The link works once. A wrong, answered or stale link says so in a sentence. Points and weights are never sent to the customer's browser.
- Answers are checked on the server against the questions that were sent: a required question must be answered, a rating must be 1 to 5, a choice must be one of its options.
- **Score**: the share of the points earned, weighted by what each question counts. The first 0-to-10 answer is the net promoter answer. A score at or below the set's alert level opens a case for the customer (type *Feedback* when the company has one, with the customer's words) and writes to the customer's history.
- **Assessments** (Feedback > Fill in an assessment): about a customer or a lead; the score and the pass or not-pass are kept with the answers.
- Answers are only added to; they cannot be edited or deleted.
- **Figures** over everything the filters match: answers, average score, net promoter score (promoters 9 to 10 less detractors 0 to 6, from -100 to 100), the share of surveys sent that were answered, and low scores.

### 4. Not built yet

- Reminders to customers who have not answered, and a survey after an order is delivered (only *a case is resolved* triggers one today).
- Assessments filled in offline on a phone in the field, and attaching documents or photographs to an assessment.
- Reports by agent or by queue.

### 5. Checklist

- [ ] Public web address set; SMS provider connected; the survey email template read.
- [ ] A satisfaction survey written, with the link words, alert level and link life chosen on purpose.
- [ ] Send one to a customer who agreed to texts; answer it on a phone; see it listed and in the customer's history.
- [ ] Answer with a score under the alert level and find the case it opened.
- [ ] Fill in an assessment for a lead and see the pass mark applied.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 11. The knowledge base and the public help articles

### 1. What it is

A library of help the company writes once and uses everywhere: staff-only answers that agents find while handling a case or an inbox message, and public articles on the shop's help pages that customers and search engines can read. Every change is kept as a version. The business sees which articles are read again and again, which help, and which solve cases. **Talk track:** an agent opens a case about torn bags; the system offers the article "What to do when bags arrive torn"; the agent notes it on the case and puts its words in the reply; the same article, published for customers, ranks for the question on search engines.

### 2. Set-up

- Permissions: *Crm knowledge: read* (see articles), *write* (write, change and use them), *publish* (publish, take down, archive), *manage* (categories). Categories are added in Settings and Configuration > CRM > *Help article categories*. Nothing ships; no article is invented.
- Public articles live at `/help/articles` and `/help/articles/<address>`. The address is made from the title when the article is first saved and never changes after.

### 3. Writing

- Title (up to 160), the article, who it is for (staff only, or everyone), a category, an optional day to read it again, and a summary. The article is plain words: a blank line starts a paragraph, a line starting `## ` is a heading, lines starting `- ` make a list. Nothing else is interpreted, so an article can never contain markup or scripts.
- **A public article needs a summary of 70 to 160 characters** before it can be published: it is what search results and shared links show. A published public article must keep passing this when it is edited.
- Every save is kept as a version (who and when). *Use this one* on an earlier version makes it the article again as a new version; nothing is lost. Versions cannot be changed.
- A draft, a staff article and an archived one are never shown to the public. Taking an article down returns it to a draft; archiving keeps it out of the way; bringing it back makes it a draft.

### 4. Using articles

- **In a case**: the case panel suggests the articles nearest the case's subject; *Used on this case* notes the article on the case (once) and in the customer's history, so the Knowledge list shows how many cases each article was used on and how many of those were solved.
- **In the inbox**: *Put an article in the reply* adds its words (a public article adds its title and its address) to the reply box for the agent to read and send.
- **Voting**: a staff member or a visitor says whether an article helped. One answer from each person for each article; changing it moves the count, never doubles it. Visitors are told apart by a fingerprint of their address; no address is kept.

### 5. Search engines and sharing

- Each public article has a canonical address, a title and description from its summary, share-card tags, and `Article` and `BreadcrumbList` structured data. The articles appear in the sitemap with their last-changed dates. The list page is indexable only without a search typed into it.
- Articles that help are not claimed by the business as something they are not: nothing is added to structured data that the page does not show.

### 6. Not built yet

- Pictures inside articles (through the media module), translated articles, and a public search that ranks by meaning rather than words.
- A review reminder sent to the writer when the *read again by* day arrives (today the list shows what is due).

### 7. Checklist

- [ ] Categories entered; first articles written, staff ones first.
- [ ] A public article published with a summary of the right length; read on the help page signed out; found in the sitemap.
- [ ] A case's suggested article noted on the case; the count appears in Knowledge.
- [ ] An article edited, then an earlier version used again.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 12. Campaigns

### 1. What it is

A message the company sends to many customers at once by text, email or WhatsApp, to the customers who agreed to hear from it. **Talk track:** the shop has new stock; the manager picks the credit customers in Nakuru, sees "212 people would get it" with how many fell away and why, sends it, and watches the count of sent, still to go and not reached; nobody who said STOP is ever messaged.

### 2. Set-up

- Permissions: *Crm campaigns: read*, *write* (write a campaign, see who it would reach) and *launch* (send, stop). Pace is set in Settings and Configuration > CRM as *Campaign messages a minute* (empty means 100 a minute). Quiet hours are the company's quiet hours from the same screen.
- Text needs a connected SMS provider; email goes by the company's mail server in the wording of the *A campaign email* template (Settings and Configuration > Email > Templates > Customer service); WhatsApp needs a connected number and an **approved** message (a campaign cannot send free words on WhatsApp).
- **Approval:** *Campaign sent to many customers* is an approval workflow trigger (Customer relationships). With no workflow set up, a campaign sends when the person with *launch* presses Send; with one, it waits as "Waiting for approval", shows in the Approvals inbox, and is launched when the last approval is given. A refusal returns it to a draft. The people it goes to count as the amount, so a rule can ask for a second person from, say, 500 people.

### 3. Who it goes to

The audience is counted in one place: active contacts of active customers (not the walk-in card, not blocked), with an address on the channel (a phone for text and WhatsApp, an email for email), whose newest agreement on that channel is "agreed", who have not asked to stop, one message per address. The filters (credit or cash, group, profile, town) only narrow it. The screen shows how many contacts there were and where the rest fell away. The list is fixed at the moment of sending; each message is checked again just before it goes, so someone who stops or takes back their agreement in between is skipped, with the reason.

### 4. Sending

- Write the message (`{name}` becomes the person's first name), choose the day and time (empty means when Send is pressed; a time without a day is refused), save as a draft, press **Send**. A launched campaign is never edited.
- Texts are limited to 480 characters including the closing words so a mistake does not cost a fortune. Put how to stop in the closing words.
- Messages go out each minute at the company's pace, never inside quiet hours. A campaign waiting for its day starts when the day comes.
- A message is claimed before it is sent and never sent twice: one found stuck on its way after ten minutes is marked failed ("check before sending to this person again"), never retried. A refused number is marked failed with the provider's reason and the rest go on.
- **Stop** (with a confirm) skips what has not gone; what has gone stays sent. Each message sent is written to the customer's history.
- The counts (people, sent, still to go, not reached) are on the list; *Not reached* opens the people and the reasons.

### 5. Not built yet

- Open and click counts, reply tracking beyond the inbox, A/B variants, per-customer unsubscribe links for email, and pictures in a campaign.
- Choosing an audience by what customers bought or by a saved segment.

### 6. Checklist

- [ ] SMS provider, mail server and (for WhatsApp) an approved message are connected.
- [ ] The pace and quiet hours are set; an approval workflow for large campaigns is configured if wanted.
- [ ] A small test campaign to a group of staff who agreed; the count matches; a person who stopped is skipped.
- [ ] A campaign is stopped part-way; the rest are skipped.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 13. Reports, the customer relationship section, and size

### 1. The CRM report

CRM > Reports (permission *Crm reports: view*) reads one period of days (the last 30 up to today unless you choose; at most 400 days) in the business time zone and shows: new leads, how many became customers and the share, by source; deals opened, won and lost with their values, what is open now and by stage, and the share won of those closed; cases opened, resolved, open now, the average hours to resolve, how many went past a service time, and by type; messages received and sent; campaigns sent and how many were not reached; follow-ups done and overdue; survey answers and their average. Every figure is counted in the database; the screen does not add rows up.

### 2. The relationship section on a customer card

Anyone with *Crm contacts: read* sees a **Relationship** section on the customer card, found from the customer's id only: a health word with its reasons, open cases, open deals and their value, follow-ups to do, orders, what the customer has been worth so far, last order, last survey score, contacts, and the history (newest first, the order can be turned round, *Show more* for older entries).

**Health:** *At risk* when a case is past its service time or the latest survey answer is at or below the alert level of its survey; *Worth a look* when cases are open, follow-ups are overdue, or the customer has been quiet; otherwise *Doing well*, with nothing said. **Days before a customer shows as quiet** is a company setting (Settings and Configuration > CRM) with no shipped value: until it is set, quiet is not judged.

### 3. Built for size

The tests load 10,000 customers with their contacts and agreements, build the audience, launch a campaign to all of them, send them at 5,000 a minute, and open a company with 10,000 cases: the first page, the next page, the search and the figures each come back in a few seconds, and the report reads the whole company in seconds. Launching and the audience are single statements; nothing loops over people in the application.

### 4. Checklist

- [ ] Set *Days before a customer shows as quiet* if the company wants it.
- [ ] Open a customer with a late case: the card says *At risk* and why.
- [ ] Run the report for last month; compare the cases opened with the Cases list for the same days.
- [ ] Check the screens at 1280 by 720 and 390 wide.

---

## Part 14. Calls, and assessments filled in without a signal

### 1. The call log

CRM > Calls (permissions *Crm calls: read* and *log*) is the record of phone calls the team had with customers and leads. **Log a call** asks: a customer or a lead (chosen from the lists, never typed), the person spoken to (for a customer), who called whom, how it went (spoke to them, no answer, left a message, line busy, wrong number), when it started, the minutes, the number spoken to, and what was said. A call with a customer is also written to the customer's history. A call belongs to one case at most, and only a case of the same customer. A call cannot start in the future or more than a year ago, and lasts at most 1,440 minutes.

A logged call is a record and is **not edited or removed**. A wrong entry is answered by logging the correct call and saying so in its words. The list is newest first, with figures for the whole filtered set (calls, how many reached someone, minutes on the phone), and searches the customer's name, the number and the words.

The number is shown for the reader; it is never used to find the customer (rule 30). **Not built yet:** calls made and received through a telephony provider recorded by themselves, click-to-call, and call recordings (the media module takes pictures and documents but not audio yet); each needs its own adapter and, for recordings, the media module extended.

### 2. Assessments brought in from a phone

Staff in the field can fill in an assessment with no signal and bring it in later. The server treats each as a claim: the assessment must still be in use, the customer or lead must be the company's, the answers are read and **scored again on the server** (a score sent by the phone is ignored), and the phone's own time is kept beside the record and never used to order or judge. The phone gives each assessment a key; bringing the same one in twice, even at the same moment, makes one record. One request takes at most 200; each item is answered on its own, with its own reason, so one fault never loses the others. Items that came this way are marked as received offline.

**Not built yet:** the screen's own queue that keeps assessments on the phone until there is a signal. The server side is ready for it.

### 3. Checklist

- [ ] Give call-log permissions to the people who phone customers.
- [ ] Log a call with a customer; it appears in Calls and on the customer's history.
- [ ] Try to log a call dated tomorrow; it is refused.
- [ ] Check the screens at 1280 by 720 and 390 wide.
