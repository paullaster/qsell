# Stock adjustments

Status: built 2026-12-07. Extends `docs/architecture/stock-locations.md` (the ledger, bins, batches, counts).

## 1. What was missing

Stock could be corrected only by the quick -5, -1, +1, +5 buttons on the Stock levels list and the edit window's override: one product at a time, as a new total, at the default location, with a machine-written reason, no choice of bin or batch, no cost for a gain, and errors in a browser `alert()`. Write-offs and counts existed but a gain (stock found, a recount in the company's favour, liquid decanted in) had no proper home.

## 2. The document

A stock adjustment is a stock document of kind `adjustment` (table `stock_documents`, lines in `stock_document_lines`), numbered from the existing `stock_adjustment` series. It is made at one location, has one or many lines, and moves through:

`draft` -> `requested` (waiting for a second person) -> `approved` -> `posted`, and `cancelled` from any state before posted. Nothing moves stock until it is posted, in one transaction, once.

A line is one item, optionally in one bin and one batch, with:

* **How it is entered** (`mode`): *More* (stock in), *Less* (stock out), or *Set to* (what is really there; the difference is worked out when it posts, from the ledger as it stands then).
* **The quantity in any unit the item has** (a litre, a jerrycan of 20, a drum of 200). It is converted to the item's base unit with the unit's own size and checked against the decimals of both units, so 2.5 drums of oil is 500 litres and 0.25 litre is refused for a unit counted in whole pieces.
* **A reason** from the company's list (section 3), and a note when the reason asks for one.
* **A cost for a gain**, when the company's policy allows or requires it.
* **A bin and a batch** where the location uses bins or the item is followed by batch.

## 3. Reasons (configurable)

`stock_adjustment_reasons`, one list per company, edited in Settings. Each reason has a code, a name, a direction (gain, loss or either), and:

* **Needs a note**.
* **Always needs a second person**.
* **Allowance %**: a loss of this reason up to that share of what is on hand at the location is expected (evaporation of fuel, spillage while decanting) and does not count toward the value limit that asks for approval. 0 means no allowance.
* **Recorded as a write-off**: the movement is a `write_off` in the ledger and the journal, so reports of write-offs include it.
* Active or stopped, and its order in the list.

The first time a company opens the module it is given a starting list (found, recount, damaged, expired, spoiled, theft, lost, spillage, evaporation, leakage, decanting loss, own use or sample, other); every reason can be changed or stopped, none is hard-coded in a rule. A reason that has been used is stopped, never deleted.

## 4. Policy (configurable)

`stock_adjustment_settings`, one row per company, with these defaults:

| Setting | Default | Meaning |
|---|---|---|
| Every adjustment needs approval | off | Overrides the limits below. |
| Gains worth more than | 0 (no limit) | Total value of the gains that asks for a second person. |
| Losses worth more than | 0 (no limit) | Same for losses, not counting losses inside a reason's allowance. |
| The approver must be someone else | on | Whoever made the document cannot approve it. |
| Quantities in other units | on | Off: lines are entered in the item's base unit only. |
| "Set to" lines | on | Off: only More and Less. |
| Cost of a gain | item's cost | Or *entered* (must be typed) or *entered or the item's cost*. |
| A note is always required | off | |
| May leave less than is promised to customers | off | Off: a loss that would take a location below what is reserved there is refused. |
| Post as soon as it needs no approval | on | Off: a document stays approved until someone posts it. |

## 5. Approval

A document needs a second person when any of these is true: the company asks for approval on every adjustment; a line's reason always needs one; the value of its gains is over the gain limit; the value of its losses (outside allowances) is over the loss limit. The server decides this from the lines and the policy, never from what the browser says; the screen shows why. Approving needs the approve permission and, by default, someone other than the maker.

## 6. Posting

One transaction: lock the document, check it is approved (or needs no approval), then for each line in a fixed order (product, bin, batch, so two postings never wait on each other):

* Work out the signed change (*Set to* from the live balance at that moment).
* Refuse a loss that goes below zero where the location does not allow negative stock, or below what is reserved when the policy says so; a gain on an item followed by batch needs a batch code (its expiry follows the item's shelf life when none is typed); a loss that names a batch must find it.
* Post one ledger movement (`adjustment`, or `write_off` for a write-off reason) with the document and the line as its idempotency key, the reason code, the cost and the bin and batch; and the matching row in the old journal, which is what feeds the books (gains debit Inventory and credit the inventory adjustment account; losses the reverse).
* Freeze the cost and the change on the line.

On a company that has not switched to the per-location ledger yet, the same document works at the product level (no location, bin or batch): each line goes through the existing stock change, so nothing is blocked by the cut-over.

## 7. Liquids and other kinds of goods

* Decimals follow the unit: litres to three decimals; pieces whole.
* Any unit the item has can be used for a line, so a depot can say "3 drums" or "17.5 litres" for the same oil.
* *Set to* with a measured figure (a tank dip) gives the loss or gain against the book figure; with a reason such as evaporation and an allowance, a normal loss posts without waiting for approval, an abnormal one asks for it.
* Batch and expiry for goods that have them; bins where the location has them; whole pieces for countable goods; a cost for a gain for goods that come in at a different price.
* Not done: temperature or density correction of a volume, and a printed dip chart.

## 8. Screens and permissions

* **Inventory -> Stock adjustments**: the list (state, location, date, search, paged by keyset), **New adjustment** and the document: add lines by searching or scanning a code (a code of a unit enters that unit), or paste rows (`code, quantity, reason`); each line shows what is on hand, what it will be and what it is worth, and any problem in words; **Save draft**, **Submit**, **Approve**, **Post**, **Cancel**; the history of who did what and when.
* **Settings and Configuration -> Inventory -> Adjustment rules** (`/admin/settings/inventory/adjustments`, with its own hub at `/admin/settings/inventory`): the policy and the reasons.
* The quick buttons on the Stock levels list now open a new adjustment for that item.
* Permissions: `stock:adjust` (make and submit), `stock:adjust_approve` (approve, post what needs a second person), `stock:adjust_manage` (policy and reasons). Reading uses `stock:read`.

## 9. Tests

Unit (`src/lib/stock-adjustments.test.ts`), database (`adjustments.integration.test.ts`: both directions, units and decimals, set-to, batches, bins, approval by value, by reason and by allowance, the same-person rule, below reserved, refused states, idempotent posting, the legacy product-level path, other company) and browser (`e2e/stock-adjustments.spec.ts`, desktop and phone).
