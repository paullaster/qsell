# Guide 17: Returns (Sales Returns under Sales, Goods sent back under Vendor Management)

> **What a company can use.** Five lists for goods that come back from customers (cash sale returns, van returns, web shop returns, invoice returns and the customers' return requests), the Returns screen under Receivables where goods are counted in, and, under Vendor Management, goods sent back to suppliers with or without a received goods note. Sales returns and supplier returns are kept apart on purpose: different people, different money, different books.

## 1. Executive Overview & Commercial Value Proposition

### Operational Problems Solved
- **A return that cannot be found afterwards.** A supervisor takes goods back at the till, the customer is paid, and a week later nobody can say where the return is. Each kind of return now has its own list, searchable by credit note, order or customer, and narrowed by any dates the person chooses.
- **Damaged goods that disappear into the cost of sales.** Every return records whether the goods were good, damaged, expired or the wrong item, and what was done with them (back in stock, set aside, scrapped, back to the supplier). A cash or van return marked "not fit to sell again" is counted in as damaged and scrapped, so it is on record. The lists count the damaged ones apart.
- **Customers who cannot ask.** A shopper asks to send goods back from their own order page; the shop accepts or declines with a reason the customer reads.
- **Stock that cannot be sent back.** Stock that never came in on a received goods note here (opening stock, stock found at a count) can still go back to a supplier.
- **Purchase figures that ignore what went back.** The Purchases report shows gross purchases, goods sent back, supplier credit notes and net purchases for any period.
- **Refunds that stall.** A refund that needs approval shows as waiting on the return itself, so it is not forgotten.
- **Sales figures that ignore returns.** The Sales summary shows *Returns and credits* and *Net sales* beside *Sales* for any period, compared with the period before.

### Target Client Profiles
Any seller who takes goods back: shops with a counter, web shops, wholesalers and distributors invoicing on account.

### Commercial Sales Pitch & Talk Track
Ask: "When a customer brings something back, can you tell me today how many returns you had this month, how many were damaged, and whether every refund was paid?" Then open Sales Returns, set the month, and show the three numbers on the strip at the top.

### Measurable ROI & Safeguards
Refund leakage found early, damaged stock traced to its supplier, and net sales that match what the business really kept.

## 2. Prerequisites & Configuration Sequence

1. A chart of accounts and a *sales returns* account in the posting setup ([Guide 10](10-finance-general-ledger-and-accounts-receivable.md)).
2. Reasons for returns and refunds in the company's list of reasons ([Guide 12](12-approvals-and-internal-controls.md)).
3. Refund methods (cash, M-Pesa) set as usable for customer refunds ([Guide 11](11-banking-cash-and-payment-gateways.md)).
4. Permissions: *Sales returns: read* to see the lists; *Cash sales: return* to take goods back at the till; *Credit notes: create* to credit an invoice; *Return receipts: read* to open the goods-in screen.

## 3. Module & Sub-Module Architecture

A return of sales is always a **credit note** that corrects the tax invoice. Beside it may sit:
- a **return receipt**, when goods are expected back: it waits for a person to count what arrived;
- a **refund**, when money goes back to the customer (at the till, the counter return carries it from approval to payout).

| Screen | Where | Lists |
|---|---|---|
| Cash sale returns | Sales > Sales Returns | Credit notes against counter sales, not those taken on a van day |
| Van returns | Sales > Sales Returns | Goods a rep took back from a customer on the road |
| Return requests | Sales > Sales Returns | What customers asked to send back from their own order page, waiting ones first |
| Web shop returns | Sales > Sales Returns | Credit notes against web shop orders |
| Invoice returns | Sales > Sales Returns | Credit notes against direct sales, sales orders and credit sales |
| Returns (goods in) | Finance > Receivables | The goods expected back, to count and confirm |
| Goods sent back | Vendor Management > Goods sent back | Goods returned to suppliers: against a received goods note, and stock with no note ("Send stock back") |

## 4. Interface-by-Interface Walkthrough

**Sales Returns (any of the three).** A row of buttons moves between the three kinds. Above the list: *Find a return* (credit note number, order number or customer), *From* and *To* dates, and *All / Still open / Finished*. A strip shows what the whole filter adds up to: number of returns, value credited, how many were damaged, how many are still open. Each return shows the credit note, the sale it corrects (a link), the customer, the date, the reason, the amount, and chips for where the goods stand, the condition found, what was done with them and where the refund stands. *Open return* leads to the goods-in screen when goods were expected back. *Show more* loads the next page.

**Returns (goods in).** Opens on the returns still waiting for goods; *Finished* shows those settled. Opening one lets a person enter, for each line, how many arrived, their condition and what is done with them.

## 5. Granular Field-by-Field Reference

| Item | Meaning |
|---|---|
| Goods status | *No goods expected* (price or goodwill credit, or damaged goods not taken back), *Waiting for the goods*, *Part received*, *Goods received*, *Closed, goods not received* |
| Refund status | *Credited* (no money moved), *Refund waiting for approval*, *Refund approved, to be paid*, *Refunded* |
| Condition | Good, Damaged, Expired, Wrong item |
| What was done | Back in stock, Set aside, Scrapped, Back to the supplier. Only goods in good condition can go back in stock |
| Still open | The goods are not all counted in, or the refund is not yet paid |
| Dates | The day the credit note was issued, in the company's own time zone |

## 6. Step-by-Step User Actions

1. **Return at the till.** Cash sales > the sale > *Return*: choose lines and quantities, a reason, whether the goods are fit to sell again, and how the customer is paid back. The return appears at once under Sales Returns > Cash sale returns.
2. **Credit an invoice or web shop order.** Open the order, use *Credit notes*, choose the lines and reason. Tick *goods come back* when they do; the return appears under Invoice returns or Web shop returns.
3. **Count the goods in.** Finance > Receivables > Returns > open the return > enter what arrived with its condition and what is done with it. The return becomes *Goods received*.
4. **Find a return.** Sales > Sales Returns, pick the kind, set the dates, search.
5. **Answer a customer's request.** Sales > Sales Returns > Return requests: *Accept* issues the credit note; *Decline* asks for the reason.
6. **Send stock back with no goods note.** Vendor Management > Goods sent back > *Send stock back*: choose the vendor, the reason, the products with quantity and cost each, and save. Another person opens it and presses *Post the return*.
7. **Read the purchases.** Vendor Management > Reports > Purchases: set the dates; the four figures follow them.

## 7. Conditions, Business Rules & Edge Cases

- Returns are counted on the day the credit note was issued. A return in March against a February sale belongs to March.
- A return taken at the till with *fit to sell again* off creates no return receipt: stock does not change and the list shows *No goods expected* with the reason *Goods damaged*.
- A refund over the approval limit waits for approval; the return stays under *Still open* until it is paid.
- A sale cannot be returned beyond what was sold, and the same return cannot be made twice.
- Sales returns and supplier returns never share a list.
- Van returns taken on a van day have their own list and are left out of Cash sale returns.
- A customer can have one request waiting per order. They can withdraw it while it waits. Accepting issues the credit note with the goods expected back; a credit that needs approval waits for the approver and the screen says so. A declined request needs a reason, which the customer reads on their order page.
- A customer can only ask for what is still returnable on their own order, and only once the order is on its way and has an invoice.
- A stock return to a supplier is written by one person and posted by another. Posting takes the stock out (the books treat it as stock leaving, and the supplier's credit note settles the money) and refuses when the stock is no longer there. A posted return is never changed.
- The Sales summary shows Returns and credits and Net sales, and the item reports show Margin after returns: the credited value comes off the sales, and only goods that went back into stock give their cost back. The Purchases report shows gross purchases (invoices booked, by posting date), goods sent back at cost (by return date), supplier credit notes posted (by credit date) and net purchases, each against the period before.

## 8. Implementor Checklist & Go-Live Verification

| # | Check | Expected | Done |
|---|---|---|---|
| 1 | Give the people who need to see returns *Sales returns: read* | The Sales Returns entry shows in their menu | [ ] |
| 2 | Take a cash sale and return one line at the till | The return shows under Cash sale returns, finished | [ ] |
| 3 | Return another with *fit to sell again* off | It shows *Goods damaged*, and the Damaged count goes up | [ ] |
| 4 | Credit an invoice with goods coming back | It shows *Waiting for the goods* under Invoice returns until counted | [ ] |
| 5 | Open the Sales summary for the month | *Returns and credits* and *Net sales* are shown beside *Sales* | [ ] |
| 6 | Change the dates | The list and the strip follow the dates | [ ] |
| 7 | As a customer, open a delivered order and ask to send an item back | The request shows under Return requests; Accept issues the credit note and it shows under Invoice returns or Web shop returns | [ ] |
| 8 | Send stock back to a vendor with *Send stock back*, post it as another person | Stock goes down; the Purchases report shows it under goods sent back | [ ] |
| 9 | Open Purchases for a month | Gross, goods sent back, credit notes and net, with the period before | [ ] |

Common pitfalls: looking only at the *Returns* screen under Receivables, which lists goods expected back and opens on the unfinished ones; not giving the new permission to supervisors; a refund method that is not usable for customer refunds.
