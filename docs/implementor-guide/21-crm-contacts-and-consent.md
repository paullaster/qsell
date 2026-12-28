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
