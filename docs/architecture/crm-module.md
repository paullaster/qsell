# CRM module: design (draft for approval)

**Status:** DRAFT 2026-12-28. Nothing is built. This document is the contract for the slices in section 14; each slice adds an "as built" note when done. Open questions are in section 16 and need answers before slice C-0.

**Goal:** one place where a company finds, wins, serves and keeps its customers: leads and pipeline, customer service cases with real SLAs, assessments and surveys, a shared inbox across WhatsApp, SMS, email, web chat, Telegram, Facebook and Instagram, and a knowledge base. It sits on the customer card, the order, the quote and the ledger that already exist, so a person never re-types what the system knows.

---

## 1. What the mature products do, and what we take

| Product | Strength we keep | Where it falls short, and what we do |
|---|---|---|
| Dynamics 365 Sales and Customer Service | Lead to opportunity to quote to order as one guided process; queues; entitlements and SLA KPIs with pause, warn and breach; unified routing by skill and capacity; knowledge articles suggested on a case; the timeline on every record | Many licences, many apps, weeks of set-up, steep learning. We ship it working with sensible defaults (section 12), one app, one inbox |
| SAP Sales and Service Cloud | Account hierarchy, territories, service contracts, field service tie-in | Heavy, costly, slow to change. We keep customer groups and branches as the hierarchy and leave territories as a setting |
| Odoo CRM and Helpdesk | Kanban pipeline anyone understands, quick lead entry, lead scoring, simple SLA policies per team | SLA is shallow (no pause, no business calendar per customer tier), WhatsApp and live chat are paid add-ons, reports are thin. We do SLA properly and bring channels in as standard |
| ERPNext / Frappe CRM and Helpdesk | Lead, opportunity, customer and ticket in one data model; open, extensible | Dated screens, little automation, channels need custom work. We keep the single data model and add rules, routing and a modern inbox |
| HubSpot / Zoho / Salesforce (for ease) | Shared inbox, one-click reply from a template, sequences, lead assignment rules, customer satisfaction after closing | Closed data, per-seat cost. Ours reads the company's own orders, invoices, payments and stock |

What none of them has, and we do because we own the ERP: a case or lead opens with the customer's **real** open orders, unpaid invoices, credit position, last delivery and stock of what they ask about, on one screen. A complaint about a late order is linked to the order's stage timeline (rule 11), and a refund or credit it needs goes through the returns and credit-note flows and the approval workflow, not a side note.

## 2. Principles

1. **Customers are found by id (rule 30).** Every CRM record names a customer id. A lead is the only record that may exist before a customer; converting it creates the customer first (with the duplicate check on email and phone, the one place those are looked at) and the opportunity then names that id.
2. **Nothing is typed twice.** Contact details, addresses, credit limit, price list and tax come from the customer card. Products, prices, quotes and orders are the existing ones.
3. **One inbox, many channels, one thread per person per channel**, linked to the customer by id. Unknown senders become a lead or an unmatched conversation, never a guessed customer.
4. **Policy is data (rule 28).** Stages, sources, loss reasons, case types, priorities, SLA targets, business calendars, routing, escalation, scoring, survey questions, retention: all company settings with shipped defaults. No built-in amounts or days.
5. **Approvals go through the workflow (rule 26)**: discounts above a limit on an opportunity quote, goodwill credits, refunds, case closure that needs a manager, merging customers. Each is a registered trigger shown in the Approvals inbox.
6. **Every email is a template (rule 15)**, and every text and WhatsApp message to a customer is a **message template** in the same screen family (WhatsApp requires pre-approved templates outside the 24-hour window).
7. **Files go to the media module (rule 27)**: attachments, voice notes, images received on WhatsApp.
8. **No input is trusted (rule 17)**: webhook calls are signature-checked and de-duplicated; a customer's claim in a message ("I paid, code ABC") is a note, never a payment; amounts, refunds and credits are decided on the server from records.
9. **Built for volume (rules 22, 23)**: every list is `DataList` with keyset paging and figures over the whole filtered set; a company with 1,000,000 customers and 100,000 open cases keeps every screen fast; imports of 50,000 leads run in chunks with a row-by-row report; bulk assign, bulk close, bulk tag.
10. **Everything has a time and an actor.** All CRM changes write to the timeline of the record (newest first, rule 25), server time, with who, source and reason.

## 3. Navigation (rule 16: each parent opens its own hub)

**CRM** (new top-level module, hub `/admin/hub/crm`)

- **Inbox** (all conversations, mine, unassigned, mentions)
- **Leads** (list, board, import, web forms, duplicates)
- **Opportunities** (board by stage, list, forecast)
- **Cases** (queues, my cases, SLA at risk, breached)
- **Customers 360** (the customer card's CRM tab: timeline, orders, cases, opportunities, messages, notes; the card itself stays under Sales)
- **Activities** (tasks, calls, meetings, follow-ups: calendar and list)
- **Campaigns** (audiences from filters, WhatsApp/SMS/email broadcasts, results; builds on the newsletter module)
- **Surveys and assessments** (customer satisfaction, NPS, post-delivery, staff-led assessments such as site visits or product fit)
- **Knowledge** (articles, categories, public help centre, FAQs that already feed SEO)
- **Reports** (pipeline, win rate, response and resolution times, SLA compliance, agent load, channel mix, CSAT, source to revenue; registered with the Reports module)
- **Settings** under Settings and Configuration > CRM: Pipelines and stages, Lead sources and scoring, Case types and priorities, SLA policies and business calendars, Queues and routing, Channels, Message templates, Automations, Survey templates, Retention

Each module and sub module is registered in `src/config/seo/platform-modules.ts` and documented in `docs/implementor-guide/` (rules 10 and 12).

## 4. Leads and opportunities

**Lead** (a person or business that is not yet a customer): source, campaign, owner, status (new, contacted, qualified, disqualified with reason), score, tags, consent record for each channel. Sources: web form (storefront and a public embed), WhatsApp or SMS first message, phone, walk-in at a branch or van, import, referral, point-of-sale prompt ("capture this buyer"), shop checkout guests who did not complete.

**Capture is fast.** A lead is a name and one contact; everything else is optional. Duplicate check on email and phone with a "merge or link" answer before saving. Import from a spreadsheet (paste or file) with a report of rows taken and rows to fix, in chunks.

**Qualification and scoring.** Scoring rules are company data (source, location, product interest, replies, orders asked about), shown as a small bar with the reasons beside it, never a mystery number. Assignment by rules: round robin, by area, by product line, by workload.

**Convert** creates the customer (or links to one found by the duplicate check), carries the contact and consent across, and opens an **opportunity**.

**Opportunity:** customer id, owner, pipeline, stage, expected value and close date, products of interest (from the catalogue, with quantities and the unit as its own column, rule 18), competitor, loss or win reason. **Quote, proforma and sales order are created from it** with one click using the existing selling documents; the opportunity then follows their state (quote sent, accepted, order placed, delivered, paid) on its own. Won means an order exists; lost needs a reason.

**Pipelines** are data: several per company (retail, wholesale, tenders, B2B contracts), each with named stages, probability, required fields per stage and the checklist to leave a stage (the Dynamics business process flow, simpler). Board and list views; a forecast by month weighted by probability, from server totals.

**Idle deal watch:** a deal with no activity for a company-set number of days is flagged and the owner is nudged.

## 5. Cases (customer service and issue resolution)

A **case** is an issue raised by a customer: complaint, question, damaged goods, missing item, wrong price, late delivery, payment query, warranty claim, return request, feedback.

- **Raised from** any channel (inbox message "make a case"), the storefront account page, a phone call, a delivery driver's report, a staff member on a customer's order or invoice, or automatically (a delivery SLA breach, a refused payment, a return rejected).
- **Fields:** customer id, contact, channel, type, priority, subject, description, related order, invoice, delivery, product, serial or batch (for recalls and warranty), owner, queue, status, resolution code, customer satisfaction.
- **Status:** new, open, waiting on customer, waiting on us (internal), on hold with reason, resolved, closed, reopened. Only these are stored as stages and each change is a timeline event with its time and reason.
- **Resolution that touches money or stock is done by the system's own flows from the case:** "Create return request", "Issue credit note", "Re-deliver", "Refund", each opened already tied to the case and the order, each subject to its own permission and approval trigger. The case shows their state; nothing is settled by a note.
- **Related and duplicate cases** are linked; a customer with many open cases for one order is shown one thread. Parent and child cases for one incident hitting many customers (a bad batch) with bulk update and one customer message to all.
- **Internal notes, mentions, collaborators, handover** with a reason, and a "swarm" request to another team.
- **Suggested knowledge** appears as the agent types the subject; one click sends an article.
- **Time spent** is recorded for reports and, where the company sells support, for billing.

## 6. SLA management

The part most products do worst. Designed as policy data:

- **Business calendars:** working days and hours per branch or team, holidays, time zone (the business time zone setting, never hard-coded). Several calendars allowed; 24/7 is a calendar.
- **SLA policy:** applies by rule to a case or lead by customer tier or group, priority, type, channel, product. Each policy has **targets**: first response, next response, resolution, and for sales, time to first contact and time in stage. Each target has a time in business minutes, **warning thresholds**, **breach actions** and escalation steps.
- **Clock behaviour (what Odoo lacks and Dynamics does well):** the clock **pauses** in statuses the company marks as pausing (waiting on customer, on hold), resumes on change, restarts on reopen, and survives reassignment. Every start, pause, resume, stop and breach is an event with its server time.
- **Escalation ladder** as data: at 75 per cent warn the owner, at 100 per cent notify the team lead and raise priority, at 150 per cent notify the manager, with who, by which channel (in-app, email template, WhatsApp, SMS), and optional reassignment to another queue.
- **Entitlements** (contract-based support): a customer's service contract sets which SLA applies, how many cases or hours are included, and when it ends; usage is counted by the server. Optional; off until the company turns it on.
- **Visibility:** a live countdown on each case and in the queue, "at risk" and "breached" views, and an SLA compliance report by team, agent, customer, channel and period. Breaches keep their reason code and an owner.
- **Reuse:** the order SLA service (`src/server/domains/orders/sla-service.ts`) is the pattern and the notifier is reused; its breaches also appear as cases in the same queues.

## 7. The shared inbox and channels

**One thread view** per conversation: messages in, messages out, internal notes, attachments, the customer's context panel (orders, balance, open cases, opportunity), quick replies from message templates, assign, snooze, tag, "make case", "make lead", "attach to customer".

**Channel port** (`src/server/ports/channels.ts`, adapters in `src/server/adapters/channels/`), like the SMS and map ports: domain code never knows a provider. Each channel is connected by the company on screen under Settings > CRM > Channels with credentials sealed as the SMS accounts are (`DATA_ENCRYPTION_KEY`).

| Channel | How | Notes |
|---|---|---|
| **WhatsApp** | WhatsApp Business Platform (Cloud API), or a company's chosen BSP through the same port | Webhook with signature check and de-duplication by message id; 24-hour window enforced on the server (outside it only approved templates can be sent); read and delivered receipts; images, documents and voice notes stored through the media module; opt-in recorded; per-number quality and limits shown |
| **SMS** | existing SMS port (Africa's Talking, Twilio) | Inbound through the provider's callback; delivery receipts read (not built today) |
| **Email** | existing email routing; inbound by forwarding address or mailbox | Threads by message reference; replies use templates; signatures per team |
| **Web chat** | widget on the storefront, branded from company settings | Anonymous visitor becomes a lead or the signed-in customer, by id |
| **Telegram, Facebook Messenger, Instagram DMs** | Bot and Graph APIs behind the same port | One adapter each, after WhatsApp |
| **Phone** | call log (manual or from a click-to-call or telephony provider adapter); recording stored through media | Cloud telephony is a later adapter |
| **Customer account page** | "Contact us" and case history in the storefront account | Customer sees their cases and replies there |

**Consent and rules:** each customer and lead has a consent record per channel (when, how, where). Marketing sends respect it; a "stop" reply is honoured at once and recorded. Quiet hours per company. Rate limits per channel and per company protect the account's quality rating. Message content and recipient are logged, secrets never.

**Routing (unified routing, kept simple):** rules in order, each choosing a queue or team and an assignment method (round robin, least busy, by skill, by language, by product line, by customer's account owner), with agent capacity and presence (available, busy, away) and a fallback queue. A returning customer goes to their last agent when that agent is available.

## 8. Customer 360 and the timeline

On the customer card a CRM tab: contact people (one customer, many contacts, each with role and channel preference), the timeline of everything (messages, calls, cases, deals, orders, payments, deliveries, returns, surveys; newest first, filter by type, change the order), open items, lifetime value, average days to pay, last order, preferred products, satisfaction score and a **health** indicator whose reasons are listed. Customer groups and a parent-child customer link serve companies with branches.

Contact people are a new table keyed to the customer id; a contact's email or phone is for reaching them, never for finding the customer (rule 30).

## 9. Activities

Tasks, calls, meetings and follow-ups attached to a lead, opportunity, case or customer by id. Calendar and list; reminders by in-app, email template and WhatsApp; recurring follow-ups ("call every 30 days"); a daily "my day" list that is the first screen of a salesperson or agent. Created automatically by rules (a quote sent: follow up in 3 days, set by the company) and by van-sales and delivery events where the company wants it.

## 10. Surveys and assessments

- **Satisfaction surveys** (CSAT, NPS, effort) sent after case closure, delivery, or order completion, by the customer's preferred channel, with a one-tap answer and a free-text comment. The result attaches to the case, order or agent and feeds the reports; a poor score can open a follow-up case by rule.
- **Assessments:** staff-completed forms against a customer or lead: needs assessment, site visit, credit assessment, product fit, post-installation check. Question types, scoring and pass levels are data; results are stored with who and when, and a failed credit assessment can raise a credit-limit change through the approval workflow.
- One survey builder for both; a form that works on a phone offline for field staff (offline answers are claims and are checked when brought in, rule 17).

## 11. Knowledge base

Articles with categories, audience (staff only or public), versions, review dates, ratings ("did this help"), and which cases each article solved. Public articles form a help centre that feeds `FAQPage` structured data and the SEO rules (section 10 of project rules). Search is server-side. Agents insert an article into a reply in one click. Written by staff; nothing invented or placeholder.

## 12. Shipped defaults (so it works on day one)

One sales pipeline (New, Contacted, Quoted, Negotiation, Won, Lost), one case flow, three priorities, one working-hours calendar from the company's own hours, a first-response and a resolution target per priority **left empty until the company enters them** (rule 28: no figures of ours), one default queue, WhatsApp and SMS templates for the common messages, a post-closure satisfaction survey switched on, the two-person default for refunds and credits. A guided "set up your CRM" checklist replaces a consultant for a small business.

## 13. Data model (outline; final SQL is reviewed and hand-edited per rule 9)

All tables carry `company_id`, `created_at`, `updated_at`, `version` for optimistic edits, and are indexed on every query path.

- `crm_pipelines`, `crm_stages`, `crm_lead_sources`, `crm_loss_reasons`, `crm_case_types`, `crm_priorities`
- `crm_leads`, `crm_opportunities`, `crm_opportunity_lines`, `crm_contacts` (customer id), `crm_consents`
- `crm_cases`, `crm_case_links` (order, invoice, delivery, return, credit note ids), `crm_case_events`
- `crm_conversations`, `crm_messages` (partitioned by month, provider message id unique per channel), `crm_message_attachments` (media asset id)
- `crm_channel_accounts` (adapter, settings, sealed secrets, active, last test), `crm_message_templates` (+ provider approval state)
- `crm_calendars`, `crm_calendar_days`, `crm_sla_policies`, `crm_sla_targets`, `crm_sla_clocks`, `crm_sla_events`, `crm_entitlements`
- `crm_queues`, `crm_queue_members`, `crm_routing_rules`, `crm_agent_presence`
- `crm_activities`, `crm_timeline_events` (append-only, trigger-guarded as the order timeline is)
- `crm_surveys`, `crm_survey_questions`, `crm_survey_responses`, `crm_assessments`
- `crm_articles`, `crm_article_versions`, `crm_article_feedback`
- `crm_campaigns`, `crm_campaign_audience`, `crm_campaign_sends`

Constraints make wrong states unstorable: a case and an opportunity must name an existing customer of the company; a won opportunity needs an order; a closed case needs a resolution code; one SLA clock per target per case; message provider id unique per channel (replay-safe).

**Permissions** (server-checked, each action one): `crm_leads:*`, `crm_opportunities:*`, `crm_cases:*`, `crm_inbox:*`, `crm_activities:*`, `crm_campaigns:*`, `crm_surveys:*`, `crm_knowledge:*`, `crm_reports:view`, `crm_settings:manage`, `crm_channels:manage` (separate), `crm_sla:manage`, `crm_data:export`. Owners see their own by default, team leads their team, with the scope itself a setting.

**Background work** runs on the existing queue: SLA clock ticks and breach sweeps (batched like the order SLA), webhook processing, scheduled sends, survey sends, idle-deal checks, score refresh. All idempotent and retry-safe.

## 14. Slices (each ends tested and documented; none starts before the one before is green)

| Slice | Content |
|---|---|
| C-0 | Foundation: nav hub, permissions, settings shell, timeline table, contacts, consents, registration in SEO and implementor guide |
| C-1 | Leads: capture, import, duplicate check, scoring, assignment, convert to customer and opportunity |
| C-2 | Opportunities and pipelines: board, list, quote and order from the opportunity, forecast |
| C-3 | Cases without SLA: queues, types, priorities, links to order and returns and credit flows, notes, knowledge hook |
| C-4 | SLA engine: calendars, policies, clocks with pause, warnings, escalation, entitlements, reports |
| C-5 | Channel port and inbox, with SMS and email first (adapters that exist) |
| C-6 | WhatsApp adapter: webhook, templates, 24-hour window, media, receipts |
| C-7 | Web chat, storefront account contact page, Telegram, Messenger, Instagram |
| C-8 | Activities and the "my day" screen |
| C-9 | Surveys and assessments |
| C-10 | Knowledge base and public help centre |
| C-11 | Campaigns and broadcasts with consent |
| C-12 | CRM reports, customer health, 10,000-row and load tests |
| C-13 | Telephony adapter, field offline assessments, extras |

## 15. Tests and checks per slice

Unit (pure rules: SLA clock maths with pauses and holidays, scoring, routing), integration (database constraints, concurrency on assignment and clocks, company scoping, replayed webhooks), API (webhook signature refused when wrong, replayed id ignored), e2e at desktop and phone width on a clean database (rule 24), 1280 by 720 and 390 checks with no scrolling (rules 19, 20), message focus (rule 21), 10,000-lead import and 100,000-case list tests (rules 22, 23). Real WhatsApp, Telegram and Meta sends cannot be verified without accounts; they are held by tests against fake providers and said so in each hand-over.

## 16. Questions before C-0

1. **WhatsApp route:** Meta's Cloud API directly (you hold the Business account), or a provider such as a BSP? Direct is cheaper and what I recommend.
2. **Scope of first release:** build in the order of section 14, or do you want Cases and the inbox before Leads and Opportunities?
3. **Support contracts and entitlements** (paid support hours): needed now, or leave off until later?
4. **Telephony:** is call logging by hand enough for now?
5. **Who sees what:** own records only for agents and salespeople by default (my recommendation), or everything?
6. **Languages:** English only for customer templates and surveys, or English and Swahili from the start?
