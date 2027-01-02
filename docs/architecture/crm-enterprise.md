# CRM enterprise programme: design (draft for approval)

**Status:** APPROVED 2027-01-02 on the defaults in section 12, with the two changes of the owner in section 12 (AI providers, search switch). Building has started with P4-0. It extends [`crm-module.md`](crm-module.md) (slices C-0 to C-13, built) with the five programmes that take the CRM from a sound mid-market product to one a very large company can run its whole customer side on. Each programme ends with an "as built" note in this file. Open decisions are in section 12 and each carries the default I will build on if no other answer is given.

**Goal, stated so it can be tested.** The owner's target is a team that makes a sale of a trillion in four months, a support desk that leaves every customer content, and managers who can read the whole company's standing with customers at any moment. No software makes a sale; it removes the reasons a sale is lost or late. So each goal is turned into something that can be measured:

| Goal | What the system must do, measurably |
|---|---|
| A sale of that size in four months | Hold and add up amounts of that size without overflow or rounding loss; show, from the first day, the pipeline needed to reach a target (coverage), how many sellers and how much ramp time it takes (capacity) and how fast deals move (velocity); warn early of deals that are stalling, single-threaded or past their date; route every lead to a named person within a set time |
| Every customer happy | Every message answered inside a promised time on any channel, the customer never asked the same thing twice, the next best step shown to the agent, satisfaction measured after every closed case and trended, a customer portal to see and raise their own cases |
| Management sees everything | One set of figures from the company's own orders, invoices, payments and cases, drillable from a group total to one customer, at any level of the company, with forecast and target beside actual |
| Billions to trillions of rows | Every screen and every job stays inside stated time limits at the volumes in section 7, proved by tests at those volumes |

---

## 1. Where we stand, and what the best have

Measured against Dynamics 365, Salesforce and SAP (top), HubSpot and Zoho (breadth and ease), Odoo and NetSuite (ERP-linked). Our single advantage is that quote, order, invoice, stock and ledger are the same system. The gaps, each of which one of the five programmes closes:

| Gap | Best in class | Programme |
|---|---|---|
| Forecasting, quotas, territories, lead routing, manager views | Dynamics forecasting and Sales Insights, Salesforce Collaborative Forecasts and Territory Management, SAP Sales Planning | P1 |
| Automation builder, custom fields and objects, webhooks, public API, sandbox | Salesforce Flow and custom objects, Dynamics Power Automate and Dataverse, HubSpot workflows and custom objects, Zoho Blueprint and Deluge | P2 |
| Account hierarchy, buying committees, partners, email and calendar sync, sequences, telephony, mobile, price books with discount approval, contracts, renewals | Salesforce Account Hierarchy, CPQ and Revenue Cloud, HubSpot Sequences, Dynamics Relationship Analytics, SAP CPQ | P3 |
| Partitioning, search, read replicas, queues, rollups, archive, load proof | Salesforce Big Objects and Data Cloud, Dynamics Dataverse long-term retention | P4 |
| Predictive scoring, next best action, summaries, segments, journeys, forms, attribution, portal, satisfaction trends, field security, dedupe and merge, privacy | Einstein and Agentforce, Copilot for Sales and Service, HubSpot Breeze and Marketing Hub, Zoho Zia | P5 |

---

## 2. Principles (all of `PROJECT_RULES.md` binds; these are the ones this work leans on)

1. **Policy is data (rule 28).** Every quota period, forecast category, weight, routing rule, threshold, retention period and AI choice is a company setting with a shipped default, changeable with its own permission and recorded when changed.
2. **Customers are found by id (rule 30).** Accounts, hierarchies, partners, portal users and merges all act on ids.
3. **Approvals use the workflow (rule 26).** Discounts beyond a limit, contract terms that differ from the template, a forecast override, a customer merge, a bulk erase and a quota change are registered triggers and appear in the Approvals inbox.
4. **Files use the media module (rule 27)**: contract PDFs, signatures, call recordings, landing-page images, attachments. The media module must take audio and PDF; extending it is part of P3.
5. **No input is trusted (rule 17)**: every inbound webhook, email, calendar event and API call is signature-checked, de-duplicated and validated; a customer's claim in a message is a note. AI output is a suggestion, checked like any other input before it changes a record.
6. **Lists, documents and history follow rules 22, 23, 25 and 32**; the new screens use `DataList`, `RowActions`, `ActivityDisclosure`, the feedback system and the loading system.
7. **Money never passes through floating point.** Amounts are decimal on the server and strings in transit; sums are done in the database. A test holds a deal of one trillion in a second currency, summed with a thousand others, and checks every cent.
8. **Everything has a time and an actor** and is newest first.
9. **Nothing is built for one company.** Names of teams, stages, regions and products come from the company's own data. No currency is defaulted (rule 29).

---

## 3. P1. Sales management: target, forecast, territory, route, coach

**What it is.** The numbers and controls a sales director runs a team by. Today a deal can be made and moved; nobody can say whether the quarter will be met.

### 3.1 Structure
- **Sales teams** in a tree (company, region, team, seller), built on the branch and user records that exist. A seller can sit in more than one team with a share (overlay roles).
- **Territories**: rules over customer attributes (country, county, town, customer group, size, industry, product line) that put an account in a territory; a territory has an owner and members. Rules are data, ordered, tested against a sample before they are saved, and a change shows how many accounts would move.
- **Quotas and targets** per seller, team or territory, per period (month, quarter, year, or a period the company defines), for amount, deals won, new customers, or a product group. Set top-down with a split, or bottom-up; the sum of children is checked against the parent and the gap is shown. A quota change goes through the approval workflow.

### 3.2 Forecast
- **Forecast categories** (company setting, shipped: Pipeline, Best case, Commit, Closed) and a stage-to-category map; a weight per stage already exists and is used for the weighted view.
- **Three numbers, always side by side**: actual (won), committed (the seller's call), and weighted pipeline; plus the target. Roll-up by team and territory.
- **Seller call and manager override**, each with a reason, both kept as history; the override is an approval trigger when the company turns that on.
- **Snapshots** taken on a schedule (default weekly, and at period close) so "what did we think on the first of the month" is answerable, and the forecast accuracy of each seller and manager is reported.
- **Coverage and capacity planner**: given a target and a period, shows pipeline needed at the current win rate and cycle length, pipeline on hand, the gap, and the sellers and ramp time needed to close it. The inputs are the company's own history and editable assumptions. This is the tool that answers "can we reach it in four months".
- **Sales velocity** (deals, value, win rate, cycle length) per seller, team, product and source, with the trend.

### 3.3 Routing
- **Assignment rules** for leads and cases: round-robin, weighted by capacity, by territory, by language, by product, by account owner, with working hours and absence. Shown as an ordered list with a test box. A lead with no taker waits in a named queue and breaches a "first touch" clock (built on the SLA engine of C-4, not a second engine).
- **Speed to lead**: a company setting for the time to first contact; missing it raises an escalation to the manager; the report shows it per source.
- **Reassignment on leave or exit**: a person leaving hands their open records to a chosen person or a queue in one step, with a report.

### 3.4 Deal health and coaching
- **Deal inspection panel** on every open deal: days in stage against the company's norm, last contact, next step present or not, number of people involved (single-threaded is flagged), quote sent or not, competitor noted, close date moved how many times. Shown as a few quiet flags, each explained, never a score without reasons.
- **Stalling rules** (idle days per stage, setting) raise an activity for the owner and a line in the manager's view.
- **Manager views**: a team board of deals by stage with owner, drag-and-drop between stages (the pipeline today is a tile strip), a one-to-one view for a seller (pipeline, activity, forecast accuracy, open follow-ups, lost deals with reasons), and a company view by team, territory, product, source and customer group with drill to the record.
- **Win and loss analysis**: reasons, competitors (a company list, replacing the free-text field), stage of loss, by source and by seller.
- **Sales playbooks**: per stage, the questions to answer and documents to attach before moving on; a stage can require them (setting), so a deal cannot reach "Quoted" without a quote (answers the question raised on the deal screen).

### 3.5 Data (outline)
`crm_sales_teams`, `crm_team_members` (share), `crm_territories`, `crm_territory_rules`, `crm_territory_accounts`, `crm_quotas`, `crm_quota_splits`, `crm_forecast_categories`, `crm_forecast_calls`, `crm_forecast_overrides`, `crm_forecast_snapshots` (+ lines), `crm_routing_rules`, `crm_routing_state`, `crm_playbooks`, `crm_playbook_steps`, `crm_deal_checks`. `crm_competitors` replaces the free-text column on `crm_opportunities`, with a backfill that turns each distinct typed name into a list entry.

### 3.6 Slices
| Slice | Content |
|---|---|
| P1-0 | Teams, members, hierarchy; permissions `crm_teams:*`; visibility scope by team as a setting |
| P1-1 | Quotas and targets with split and roll-up check; approval trigger |
| P1-2 | Forecast categories, seller call, manager override, roll-up, snapshots |
| P1-3 | Territories: rules, test before save, account assignment, owner |
| P1-4 | Routing rules, capacity, queues, speed-to-lead clock and escalation, leave hand-over |
| P1-5 | Deal inspection, stalling rules, playbooks and required steps, competitors list |
| P1-6 | Board with drag-and-drop, manager and seller views, win and loss analysis |
| P1-7 | Coverage and capacity planner, velocity, forecast accuracy; a deal of one trillion held end to end |

---

## 4. P2. Automation and extensibility

**What it is.** The difference between a product and a platform. A company shapes the CRM without a developer, and connects it to everything else.

### 4.1 Custom fields and objects
- **Custom fields** on lead, contact, account (customer), deal, case, activity and campaign: text, number, money, date, choice (company list), multi-choice, yes or no, lookup to another record, and calculated. Each has a label, help text, rule for when it is required (for example at a stage), who may see and who may edit it (P5 field security), and whether it is searchable, filterable, shown in the list, in the card and in the exports. Stored in a typed side table with indexes for filterable fields, not a single text blob, so a filter on a custom field stays fast at 100 million rows.
- **Custom objects**: a company defines a record type (a site visit, a tender, a warranty claim), its fields, its relation to a customer by id, its list screen (built from the shared `DataList`), its permissions and its timeline. Limits are stated and tested.
- **Layouts**: which fields show where, in columns, with sections, per team or role; form rules (show this when that). Designed to never push a form past one screen at 1280 by 720.

### 4.2 Automation engine
- **Rules in the form "when, if, then"**, built on screen: triggers (a record is created or changed, a stage is reached, a time passes, a message arrives, an SLA is near breach, a date field is reached, a webhook arrives, a schedule), conditions (fields, related records, time, team), actions (set a field, assign, create an activity, send an email or message template, create a case or deal, call a webhook, wait, branch, ask for approval, add to a campaign, post to the timeline).
- **Safe by construction**: a rule runs as a named system actor, under limits of its own; loops are detected (a rule cannot re-trigger itself beyond a set depth); every run is recorded (which rule, which record, what it did, how long, any error) and shown in a run history that is itself an `ActivityDisclosure`; a dry-run mode tests a rule on a record without changing it; versions are kept and a rule can be restored.
- **Runs on graphile-worker** with an outbox: the change and the event that triggers rules are committed together, so no event is lost and none runs twice (idempotency key per rule, record and version).
- **Existing rules** (activity follow-up rules, lead scoring rules, SLA escalations, case routing) are shown in the same screen and re-expressed on the engine, with no change in behaviour, so a company has one place for all of them.
- **Approval is one of the actions**, using the workflow module; it is not a second approval system.

### 4.3 Public API and webhooks
- **API keys** per company, created by a person with `crm_api:manage`, scoped to named permissions and resources, shown once, stored hashed, revocable, rate-limited (the kernel rate limiter), with a last-used time and an audit trail. Keys belong to a service user, never to a person.
- **REST API** under `/api/v1/` for the CRM records and custom objects: list with keyset paging and filters, read, create, update, delete where allowed, bulk endpoints of fixed maximum size, optimistic `version` checks, idempotency keys on writes, and an OpenAPI description produced from the same schemas the server validates with, published on a docs page.
- **Outbound webhooks**: a company registers an address and the events it wants; each delivery is signed (HMAC with a per-endpoint secret and a timestamp), retried with back-off, de-duplicated by event id, paused after repeated failure with a notice to the owner, and listed in a delivery log with the response and a "send again" action. Addresses are checked against private ranges so a webhook cannot be aimed at the company's own network.
- **Inbound webhooks and import** feed the same automation triggers.
- **Sandbox**: a copy of configuration (fields, rules, teams, forecast setup) that can be tried and then promoted; data is not copied unless chosen. Configuration export and import as a versioned file, so a tested setup moves between deployments.

### 4.4 Data (outline)
`crm_custom_field_defs`, `crm_custom_field_values` (typed columns per kind, partitioned with the record family), `crm_object_defs`, `crm_object_records`, `crm_layouts`, `crm_rules`, `crm_rule_versions`, `crm_rule_runs` (partitioned by month), `crm_outbox`, `crm_api_keys`, `crm_api_calls` (partitioned, sampled), `crm_webhook_endpoints`, `crm_webhook_deliveries` (partitioned), `crm_config_bundles`.

### 4.5 Slices
| Slice | Content |
|---|---|
| P2-0 | Outbox and event bus on graphile-worker; event catalogue; idempotent handlers (also used by P4) |
| P2-1 | Custom fields on the main records with filter, sort, list, export and field rules |
| P2-2 | Automation engine core: triggers, conditions, actions, run history, dry run, loop guard |
| P2-3 | Move activity rules, scoring, escalation onto the engine; one rules screen |
| P2-4 | API keys, REST API, OpenAPI page, rate limits, idempotency |
| P2-5 | Outbound webhooks with signing, retries, log and replay |
| P2-6 | Custom objects with list, card, timeline and permissions |
| P2-7 | Layouts and form rules; configuration export, import and sandbox |

---

## 5. P3. Accounts, selling tools, pricing and contracts

### 5.1 Accounts and relationships
- **Account hierarchy**: a customer may have a parent customer (group, head office, branch of a chain). Both are customer ids (rule 30); a cycle is refused by the database; roll-up of orders, balance, open deals and open cases to the parent; credit and price list may be inherited or set on the child (company setting).
- **Buying committee**: contacts on a deal with a role (decision maker, influencer, user, finance, blocker, champion), a stance, and a map. A deal with one contact is flagged (P1). Roles are a company list.
- **Partners and resellers**: partner records, referral and co-sell on a deal, partner-owned leads with a protection period, commission rules handed to the existing payments and van-sales commission code, partner statements.
- **Relationship strength**: last contact, frequency and response time per contact, taken from the timeline and the inbox; shown as facts, not as a made-up score.

### 5.2 Selling tools
- **Email sync** with Google and Microsoft over OAuth (the seller's own mailbox): messages with a known customer contact appear on the timeline, and a seller can send from the record in their own name. Private mail is never read: only messages to or from contacts of the company's customers and leads are kept, the seller chooses what is shared, and the company decides the default. Tokens are stored sealed and refreshed; revocation deletes them.
- **Calendar sync** and a **meeting link** page (a seller's public availability, a buyer picks a time, the meeting lands in both calendars and on the deal). Meetings create activities.
- **Sequences**: a series of timed steps (email, task, call, message) enrolled on leads or contacts; stops itself on reply, meeting, unsubscribe or a won deal; respects consent (C-0) and quiet hours; daily limit per seller; open and click tracking only where the customer has agreed.
- **Email templates and snippets** for sellers, with merge fields, shared by team, using the rule-15 template registry (a seller's own snippet is a personal template, not a system email).
- **Telephony** through a port: click to call and receive, screen pop on an incoming call with the customer's card, automatic call log, recording stored on the media module, optional transcript (P5). Adapters for Africa's Talking first (the company is in Kenya), then Twilio, with a fake provider for tests. Consent to record is a setting and is announced where the law needs it.
- **Mobile**: the field seller's app (installable web app, offline-capable, built on the offline pattern already used for offline selling): my day, my deals, the customer card, log a call or visit, take a photo, capture a lead (business card, QR), a quote in the field. Offline work is a claim and is re-checked on sync (rule 17).

### 5.3 Pricing, quotes and discount control (CPQ)
- **Price books** build on the existing price lists: by customer group, territory, currency and period; product bundles and kits (already built) quoted as one line; volume breaks.
- **Discount matrix**: allowed discount by seller role, product group and margin, as a setting; a request beyond it is an approval-workflow trigger with the margin shown to the approver. A quote cannot be sent below the company's margin floor without approval.
- **Quote versions** and comparison, a quote template per company (PDF through the existing PDF adapter, stored on the media module), an online quote page with accept, decline with a reason, and a signature.
- **Guided selling**: required products and add-ons, alternatives, and "customers who bought this also bought" from the company's own orders.

### 5.4 Contracts, renewals and subscriptions
- **Contracts** with start, end, term, value, renewal terms, notice period and owner; clause library and a template; version and redline history; e-signature by a provider port (built-in simple signature, with a port for DocuSign and similar); signed copy on the media module.
- **Renewals**: a renewal opportunity is made automatically a set number of days before end, with the prior contract's lines; uplift rules are settings; churn risk flags come from health and case volume.
- **Subscriptions and recurring billing**: a contract line may recur; invoices are raised on schedule by the existing invoicing; proration, pause and cancellation; MRR, ARR, churn and expansion reports.
- **Service contracts and entitlements** (paid support hours, response times by tier) on the SLA engine's existing entitlement switch (off by default, turned on here).

### 5.5 Slices
| Slice | Content |
|---|---|
| P3-0 | Account hierarchy, roll-ups, cycle guard; buying committee and roles |
| P3-1 | Price books, discount matrix, margin floor, approval trigger, quote versions |
| P3-2 | Online quote page with accept, decline and signature; quote PDF template |
| P3-3 | Contracts, templates, e-signature port, signed copy on media; media takes audio and PDF |
| P3-4 | Renewals, subscriptions, recurring invoices, MRR and churn reports, paid entitlements |
| P3-5 | Email sync (Google, Microsoft) with consent and privacy controls |
| P3-6 | Calendar sync, meeting links, sequences with consent and stop rules |
| P3-7 | Telephony port: click to call, screen pop, recording, Africa's Talking adapter, fake for tests |
| P3-8 | Partners, referrals, protection period, commission and statements |
| P3-9 | Field seller's app: offline my day, customer card, capture, quote in the field |

---

## 6. P5. Intelligence, marketing, service excellence and trust

(P4, scale, is section 7 because it runs first and under the others.)

### 6.1 AI, as a port the company controls
- **A provider port** (`AiPort`) with seven named providers and one open door, and a fake for tests: **Anthropic (Claude)**, **OpenAI**, **Google Gemini**, **DeepSeek**, **Meta Llama** (Meta's Llama API or any host of the model), **Mistral** and **Qwen** (Alibaba), plus **any OpenAI-compatible address** so a company can run an open model of its own (Llama, Mistral, Qwen, DeepSeek, Gemma and others through Ollama, vLLM or a hosted service) on its own hardware. Anthropic, OpenAI and Gemini have native adapters; DeepSeek, Mistral, Qwen, Llama and the self-hosted door share one OpenAI-compatible adapter that carries each provider's base address, model list and limits as data. A company may pick one provider per feature, set a fallback order for when one is down or over budget, and switch any of them off. The company chooses provider and model in settings, may switch AI off entirely, sets what data may be sent (by field and record type), and can require that personal data be masked first. Keys are stored sealed. Every call is recorded (purpose, record, tokens, cost, time) and shown against a company budget with a stop when it is reached. Nothing is sent to an outside service for a company that has not turned it on.
- **What it does**, each a separate switch:
  - **Summaries**: a customer's history in five lines; a long thread; a call transcript; what changed on a deal since the last review.
  - **Suggested reply** in the agent's words, with the knowledge articles it used; the agent edits and sends, nothing is sent by itself unless a company rule allows it for a named, low-risk kind.
  - **Next best action** on a deal, lead and case, with the reason shown in plain words.
  - **Predictive lead and deal scoring** trained on the company's own won and lost history, inside the database (a simple, explainable model such as logistic regression refreshed by a worker), with the top reasons shown. A model that cannot explain itself is not used to rank work.
  - **Sentiment and intent** on messages and calls to raise an upset customer in a queue.
  - **Data entry help**: extract a lead from an email or business card, suggest the category, language and priority of a case.
  - **Forecast risk**: which committed deals look weak and why.
- **Tested against a fake provider**; the prompts and the limits are unit tested; real calls cannot be verified here without keys and the hand-over says so.

### 6.2 Marketing automation
- **Segments**: saved, dynamic audiences over customers, leads and contacts, including custom fields, orders, products bought, cases, engagement and consent; counted before use on the server; refreshed on a schedule, with the count of 10 million handled by set-based queries.
- **Journeys**: multi-step flows (wait, branch on behaviour, send, update, hand to a seller) built on the P2 automation engine, with entry and exit rules and a frequency cap per person.
- **Forms and landing pages**: a company builds a form (custom fields, consent wording, spam guard, duplicate check on create only, rule 30), embeds it or uses a hosted page with the company's own look; a submission makes a lead with its source and campaign.
- **Email and message performance**: delivery, open and click counts (open only with the person's agreement), unsubscribe, bounce handling, and a sender reputation guard that slows a send when bounces rise.
- **Attribution**: first touch, last touch and an even split, from source, campaign and the customer's journey to the won deal, with cost entered on the campaign, so return on spend is a number.
- **Events and webinars**: registrations, attendance, follow-up.

### 6.3 Service excellence
- **Customer portal** (the existing account area): a customer sees and raises their own cases, follows their orders, quotes, invoices and contracts, reads the help centre, and rates an answer. Every read is scoped by the signed-in customer's id on the server.
- **Satisfaction**: a short survey after every closed case and a periodic relationship survey; CSAT, NPS and effort scores by team, agent, product, channel and customer group, with a trend, low scores reopening or raising the case, and a "close the loop" task for detractors.
- **Omnichannel routing with presence and capacity**: an agent's status, a limit of open conversations, skills and language, and a routing rule that respects them, working with P1 routing.
- **Service contract tiers** from P3 drive response times.
- **SLA and survey emails** and the case-closure approval trigger (named as missing in the C-module guides) are finished here.
- **Customer health** moves from a view to a scored, explained measure (orders, payments, open cases, sentiment, engagement, renewal date) with a list of accounts at risk and a playbook.
- **Field service** as a custom-object pattern tied to delivery and bins: visit, technician, parts, sign-off.

### 6.4 Trust, control and compliance
- **Field-level security**: who may see and who may edit a field, by role and team, enforced on the server in every list, card, export, API response and AI prompt.
- **Duplicate detection, merge and cleanup**: a scheduled and an on-demand finder for leads, contacts and customers (name, phone, email and address closeness; a threshold setting); a side-by-side merge that keeps the survivor's id, repoints every record that named the other (orders and quotes by id, rule 30), keeps a log that allows a reversal within a window, and goes through the approval workflow for customers. This also delivers the approval hold for duplicate customers and the phone clean-up plan that are open in rule 30.
- **Privacy tools**: export everything held about a person; erase or anonymise on request while keeping what the law requires (invoices, tax records); consent history; retention periods per record type, as settings, with a purge job that writes what it removed.
- **Audit**: who viewed, exported or changed sensitive records; export and bulk actions need `crm_data:export` and are logged; an unusual volume of exports raises a notice to the owner.
- **Data quality**: a company view of missing owners, stale records, duplicates and empty required fields, each with a fix action.
- **Dashboards and reports builder**: a company builds charts and tables from CRM records (custom fields included) using the shared figure and chart parts, schedules them by email, shares them by role, and opens any figure to its records. Executive pages ship ready: sales, service, marketing and customer health.

### 6.5 Slices
| Slice | Content |
|---|---|
| P5-0 | `AiPort`, settings, budget, masking, call log, fake provider; summaries first |
| P5-1 | Suggested reply, next best action, intent and sentiment, data-entry help |
| P5-2 | Explainable predictive scoring and forecast risk on the company's own history |
| P5-3 | Field-level security across lists, cards, exports, API and AI |
| P5-4 | Duplicate finder, merge with reversal, approval trigger; phone clean-up |
| P5-5 | Privacy tools: export, erase, retention, audit of sensitive access |
| P5-6 | Segments and forms and hosted landing pages |
| P5-7 | Journeys, performance tracking, attribution, events |
| P5-8 | Customer portal for cases and documents; CSAT and NPS with trends and loop closing |
| P5-9 | Presence, capacity and skills routing; SLA and survey emails; case-closure approval |
| P5-10 | Customer health scoring with playbooks; dashboards and reports builder; executive pages |
| P5-11 | Field service pattern on custom objects |

---

## 7. P4. Scale foundation (runs first and alongside P1)

**Why first.** Every new table in P1, P2, P3 and P5 is large at this scale. Adding partitions, rollups and an event bus after the tables hold a billion rows means a migration that locks the company out. Before them it is a design choice.

### 7.1 Targets (the tests hold these)
Per company, on one database server of ordinary production size, unless a line says otherwise:

| Measure | Target |
|---|---|
| Customers / leads / contacts | 100 million / 100 million / 300 million |
| Timeline events, messages, activities | 5 billion rows each, growing 1 to 3 billion a year |
| Deals and cases | 500 million, 50 million open |
| Open a customer card | under 300 ms to first content, history closed and fetched on open (rule 32) |
| A list page (any filter, any sort offered) | under 400 ms at the 95th percentile |
| Figures over the whole filtered set | under 1 s from rollups; never a count over the full table |
| Global search | under 500 ms at the 95th percentile, on Postgres or on OpenSearch |
| Inbound messages | 2,000 a second sustained burst absorbed by the queue, each processed once |
| Rule and webhook fan-out | 5,000 deliveries a second across workers, with back-pressure and no loss |
| Import | 10 million rows in chunks, resumable, with a row-by-row report |
| Amount range | one deal up to 10^15 in the smallest unit; sums across a billion deals without overflow |

These are design targets and are stated so they can be tested, not promises made before the tests exist. What a test at a smaller size can show, it is said to show; a test at a billion rows needs a large database and is run on one, with the result written in this file.

### 7.2 Design
1. **Partitioning.** Append-heavy tables (timeline events, messages, activities, rule runs, webhook deliveries, API calls, AI calls, audit) are range-partitioned by month on a time column, as `gl_entries` already is, with a default partition, automatic creation of the next months, and detach and archive of old ones (a setting per table). Primary keys include the partition key. Record tables that reach hundreds of millions (customers, leads, contacts, deals, cases) are hash-partitioned by company and id only when a company crosses a stated size, through a tested online path (`pg_partman` style, with a copy-and-swap that never locks writes for long), not at first install.
2. **Keyset paging everywhere** (exists) and indexes reviewed for each new query path; partial indexes for "open" states; covering indexes for list columns; an index test that runs `EXPLAIN` on each list query at size and fails on a sequential scan.
3. **Rollups for figures.** Counts and sums shown on screens come from summary tables kept current by the outbox (per company, day, owner, team, stage, source, product and status), updated incrementally and repaired by a nightly check against the source; reports that need raw rows read from a read replica. No screen counts a billion rows.
4. **Search.** Postgres full text and trigram (already used) is always there. **OpenSearch is a switch any company may turn on or off at any time, big or small**, in Settings and Configuration > Search (permission `search:manage`, change recorded). The screens ask one `SearchPort`; both engines answer the same query shape, so nothing on a screen changes. *Turning on:* the company gives the address and credentials (sealed), a connection test runs, then the index is built from the database in chunks with a visible count and a way to pause; until it has caught up the screens keep using Postgres, and the switch to OpenSearch happens by itself at the moment it is complete, with changes made meanwhile caught through the outbox. *Turning off:* searches return to Postgres at once, feeding stops, and the company chooses whether to keep or delete the index. If OpenSearch fails or is slow, searches fall back to Postgres by themselves and a notice is raised. Turning it on again resumes from where it is, or rebuilds if asked.
5. **Events.** The outbox from P2-0 is the one way work leaves a transaction: rules, webhooks, rollups, search indexing, AI jobs and sends all read it. Workers are partitioned by company and record so one record's events are handled in order, and a slow company cannot starve the rest (per-company concurrency limits and a fair queue). Dead events are kept and shown, never dropped.
6. **Read replicas** by a second connection setting used by reports, exports, search feeds and the API's heavy lists, with a lag check that falls back to the primary when the replica is behind.
7. **Hot and cold.** Closed records older than a setting (default two years for messages and events) are moved to archive partitions on cheaper storage and stay readable by id and by search on the archive's own index; restoring is supported; the customer card shows that older history exists and opens it on request (rule 32).
8. **Backpressure and limits.** Per-company and per-user rate limits (the kernel limiter), bounded payload sizes, bounded bulk sizes, bounded rule depth, bounded export size with a streamed file on the media module, statement timeouts on every request path, and a circuit breaker on outside providers so a slow provider cannot hold workers.
9. **Observability.** Every request, job and rule has a correlation id; slow-query and queue-depth figures are shown on an operations page and raise a notice above thresholds the company or the operator sets; the SLA sweep and rule engine report lag.
10. **Money and numbers.** Amount columns are decimal with enough precision for the target range; the server sums in the database; the wire carries strings; the screen formats compactly (K, M, B, T, already built) and shows the full figure on hover and in exports. A test sends a deal of one trillion in three currencies through quote, order, invoice, forecast, report and export.
11. **Capacity model document.** For each table: row size, rows per year, index size, partition size and the monthly growth, and the runbook to add a replica, a partition strategy or a search node. Kept in `docs/architecture/crm-capacity.md`.

### 7.3 Slices
| Slice | Content |
|---|---|
| P4-0 | Partition helper (create next months, default partition, detach and archive), applied first to the CRM timeline, messages and activities with a zero-downtime move of the existing rows |
| P4-1 | Outbox and per-company fair queue (shared with P2-0), dead-event view, operations page |
| P4-2 | Rollup tables for the figures on leads, deals, cases and the inbox; nightly repair check |
| P4-3 | Index review and the `EXPLAIN` test that fails on a sequential scan; statement timeouts |
| P4-4 | Read-replica connection and lag fallback for reports, exports and search |
| P4-5 | `SearchPort`, Postgres adapter tuned, OpenSearch adapter fed by the outbox, the on and off switch with build progress, automatic fallback and a company setting |
| P4-6 | Archive tier and restore; retention settings |
| P4-7 | Load and volume tests at stated sizes, results recorded here; capacity document; the one-trillion amount test |


**As built, P4-0 (2027-01-03).** Migration 0337 makes `kernel_ensure_month_partitions(table, from, to)` (safe to repeat, refuses a table that is not partitioned, skips a month a wider piece already holds) and cuts `crm_timeline_events` by month of `occurred_at`. No row is copied and nothing is locked for long: the existing table becomes the piece `crm_timeline_events_legacy` holding everything up to the end of the month of the migration, each later month has a piece of its own (24 made ahead), and a catch-all piece takes anything outside them. The sequence and the key (`seq`, `occurred_at`) follow `gl_entries`; the append-only trigger is on the parent and so on every piece. The daily worker job `kernel-ensure-partitions` keeps the months ahead for every table in `MONTHLY_TABLES` (`src/server/kernel/partitions/service.ts`); a table is added there when it is partitioned. Proved on an empty database and on one already holding 40 events spread over 40 months (all kept, numbering continued at 41, a change refused); tests in `src/server/kernel/partitions/partitions.integration.test.ts`. Not yet done: detaching and archiving old pieces (P4-6) and the same cut for messages and activities, which are made partitioned when P4-1 and P5 add them or when their own slices touch them.

**As built, P2-0 and P4-1 (2027-01-03).** Migration 0338 adds `kernel_outbox` (an event written in the same transaction as the change; a caller's key makes a repeat harmless; pending, done or dead, with attempts, the next time to try and the last error) and `kernel_outbox_deliveries` (which reader has finished, so a retry runs only the rest). `src/server/kernel/events/outbox.ts`: `emitEvent(tx, ...)`, `registerEventHandler(name, 'type' | 'prefix.*', fn)`, `dispatchOutbox` (a fair round: at most a set number from each company, oldest first, each event its own transaction locked with SKIP LOCKED so workers run side by side; a failing reader waits twice as long each time and after the limit the event is dead and kept), `outboxFigures`, `deadEvents`, `retryDeadEvent`. The worker runs `kernel-outbox-dispatch` every minute and loads the readers from `src/server/kernel/events/handlers.ts`, where each domain adds its own. Tests in `outbox.integration.test.ts` (kept and lost with the change, key taken once, each reader once, retry with growing wait and death, fairness between companies, figures). Not yet done: the operations screen that shows the figures and the dead events (it is built with the other CRM operations screens), and a purge of old done events (a company retention setting, with P4-6).
---

## 8. Order of work

```
P4-0, P4-1 ──┬─► P2-0 ──► P2-1..P2-3 ──► P2-4..P2-7
             │
             ├─► P1-0..P1-7 (uses P4 rollups from P4-2)
             │
             ├─► P3-0..P3-4 (pricing, contracts) ─► P3-5..P3-9 (tools, mobile)
             │
             └─► P5-0..P5-11 (after P2 engine and P4 search and rollups)
P4-2..P4-7 continue alongside and finish last with the volume proof.
```

The first three slices to build, in order: **P4-0** (partition helper and move the timeline), **P2-0** and **P4-1** (outbox and fair queue, one piece of work), then **P1-0** and **P1-1** (teams, quotas). Each slice is its own migration, its own tests at every level of rule 24, its own guide part (rule 12) and its own hand-over saying what was verified and what was not. No slice starts before the one before it is green.

## 9. Definition of done for every slice

Schema and migration reviewed and hand-edited (rule 9); server actions with one permission each; every list on `DataList` with `RowActions`; history closed and lazy (rule 32); feedback and loading on the shared systems (rule 31); settings with defaults and a test that a different value changes behaviour (rule 28); approvals registered where a person asks and another decides (rule 26); unit, integration, API and browser tests run at desktop and phone width on a fresh database, and a volume test where the slice holds a large table (rules 23, 24); screens checked at 1280 by 720 and 390 wide (rules 19, 20); implementor guide and sales enablement text updated (rule 12); SEO registration for any public page (rule 10); all words read as written by a person (rule 14).

## 10. What cannot be proved here

Calls to Google, Microsoft, Africa's Talking, Twilio, Meta, e-signature providers, OpenSearch and the AI providers need accounts and keys; they are tested against fakes and, where a sandbox exists, against the sandbox once the owner supplies keys. Tests at a billion rows need a large database, not this machine. Every hand-over says which of these were run and which were not.

## 11. Risks

- **Size.** Five programmes are years of work for a team. The order in section 8 delivers value early: management numbers and routing first, the platform second, the heavy integrations and AI after the base is sound.
- **Privacy.** Email sync, call recording and AI touch personal data; each is off until the company turns it on, minimal by default, and reversible by deletion.
- **Rule engine abuse.** An engine that can do anything can do harm; limits, a named actor, dry run, run history and permissions are part of P2-2, not later.
- **Fake precision.** A score without reasons or a forecast without history misleads. Scores show their reasons; forecast shows its accuracy.

## 12. Decisions needed (each with the default I will build on)

1. **AI provider.** Decided by the owner: Anthropic, OpenAI, Gemini, DeepSeek, Meta Llama, Mistral and Qwen, plus an address for any self-hosted open model, all behind the one port; AI is off until the company adds a key and turns it on; data is masked by default.
2. **Telephony.** Default: Africa's Talking first, Twilio second. Tell me if the company already has a provider.
3. **Email sync.** Default: Google and Microsoft OAuth, shared only for contacts of the company's own customers and leads.
4. **E-signature.** Default: a built-in signature with a record of time, place and person, and a port for a provider later.
5. **Search beyond Postgres.** Decided by the owner: OpenSearch, a switch any company may turn on or off whenever it wishes, of any size; Postgres search always works underneath.
6. **Order.** Default: the order in section 8. Tell me if you want any programme earlier, for example AI or marketing before contracts.
7. **Mobile.** Default: an installable offline web app on the existing offline pattern, not a store app.
8. **Scope of the first release.** Default: each programme is released when its slices are green; nothing waits for all five.
