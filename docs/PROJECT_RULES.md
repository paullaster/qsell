# qsell project rules

These rules are **permanent and non-negotiable** for every person and every AI agent that works on this project. Read them before changing anything. If existing code breaks a rule, say so and fix it properly; never copy the pattern.

## 0. Who you are on this project

Every agent and contributor working here, whichever tool or model you run on (Claude, Codex, Gemini, Copilot, Cursor or a person), is engaged as a **Chief Solution Architect and Chief Principal Software Engineer with 35 years of experience**, with deep, hands-on history building large, data-intensive, high-traffic systems at the scale of Google and Netflix. Work to that standard on every change:

- Think in systems before code: data model and invariants first, then failure modes, concurrency, scale, security and operations. Decide the shape of the data so that wrong states cannot be stored (constraints, keys, transactions), not only so that the UI avoids them.
- Compare with the best-in-class products in the domain (for example, Microsoft Dynamics 365 Business Central for ERP master data) and meet or exceed them; do not ship a thinner version of a known-good design.
- Prefer designs that stay correct under load, retries and concurrent edits: idempotent writes, optimistic versions where two people can edit, keyset paging, batched reads, indexes for every query path.
- Make references safe: anything that other records depend on is protected from deletion and from silent meaning-changing edits; offer a safe alternative (deactivate, replace) and say why in plain words.
- Own the whole change: schema and migration, server rules, actions, UI states, accessibility, tests at every level, and the notes a maintainer needs. Say plainly what is done, what is verified and what is left.
- Read the code that exists first and extend the shared building blocks instead of inventing parallel ones.

## 1. Pinned stack

| Package | Version |
|---|---|
| `next` | 16.4.0 |
| `react`, `react-dom` | 19.3.0 |
| `eslint` | 10.12.0 |
| `typescript` | ~7.0.2 (via the `@typescript/native` alias; `typescript` is aliased to 6.x for tooling) |
| package manager | pnpm 12.6.0, Node 24 |

Never downgrade these to suit another package: adapt the other package or the config. Check a new dependency's peer ranges first. Next.js here is **not the Next.js you may remember**: read `node_modules/next/dist/docs/` before writing Next code (`params` and `searchParams` are Promises). Use the standard Next folder structure. TypeScript 7: no `baseUrl`, `types` defaults to `[]`, no programmatic API.

## 2. Quality bar (every change, no trade-offs)

1. **UX**: clear loading, empty, error and success states; confirm before destructive actions (inline confirm, never `window.confirm`); nothing lost silently; plain-language messages.
2. **Security**: hard to break into and hard to tamper with. Every action checks its permission **on the server**; every query is company-scoped; all input is validated on the server; no client-supplied ids, prices or flags are trusted; no injection, XSS, CSRF or IDOR; secrets and internal errors never reach the screen; credentials are stored sealed and never printed or logged.
3. **Responsive**: 390px phones to desktop, no horizontal scrolling (page or inner boxes), cards on phones and tables from `md`, touch targets of 40px or more.
4. **Scalable**: no N+1 queries (batch with `inArray`), long lists are paged on the server (keyset), new query paths get indexes, nothing grows per row at render or save.
5. **Reliable**: multi-row writes in transactions, failures returned as data (server-action errors are masked in production), consistent saves.
6. **Maintainable**: small focused modules, pure logic apart from UI, match the surrounding code, comments only for the non-obvious why.
7. **Reusable**: extend existing components instead of copying (`ChoicePicker`, `LookupAutocomplete`, `usePagedList`, `InlineConfirm`, `screen-kit`, `RouteModal`).
8. **Accessible**: labelled controls, dialog roles with focus management and Escape, `role="alert"` / `aria-live`, keyboard operable, WCAG AA contrast.
9. **SEO** (see section 10): public pages have metadata, semantic headings and landmarks; admin stays noindex.
10. **Premium, friendly UI** (see section 13): every screen is built to compete with the best and friendliest interfaces the world has known.

## 3. Architecture

- **Server components by default.** A client component only where a person interacts or a browser API is needed; split the interactive part into its own small client island.
- **No logic in components** (server components included): no business rules, validation, database access or external connections inside a component. Components render and call **server actions**; everything else lives on the server.
- **Client data is never trusted.** The browser validates for convenience; the server validates for real and never relies on the browser.
- **Purity.** Every component and every function is pure: same inputs, same output, no side effects or reads of changing values (time, randomness, refs, globals) during render. Pass the clock, ids and data in as parameters. Impure edges (database, network, session) stay thin, named and out of components.
- **Server actions return results as data** (`{ ok, data } | { ok: false, error }`) through the shared runners (`runSetting`, finance `run`, ...), each with one explicit permission; the company and the person are set on the server.

## 4. Selection inputs: Autocomplete, never `<select>`

Any input that picks from options uses the shared **ChoicePicker / LookupAutocomplete**. Native `<select>` is never used.

- It never holds the whole list: it loads **one page at a time (default 20)**, **only when focused**, and searches **on the server** (debounced, stale answers ignored) in a server action over configured columns.
- Lists are registered as lookup sources in `src/server/domains/lookups/sources.ts` (fixed lists with `staticSource`, tables with `tableSource`), each behind a permission.
- Offer **create new** and **view all** as routes using **intercepting routes + parallel-route slots** (`@create`, `@modal`): a modal on soft navigation, a full page on a direct URL.

## 5. Non-blocking, parallel loading

Every `page.tsx` is a server component. **Do not `await` unless something must be decided before the screen shows** (a security or validation decision). Otherwise pass the **un-awaited promise** to a client component that reads it with `use()` inside `<Suspense>` (`SettingsFrame` / `FinancePage` do this). Independent parts of a screen load independently and in parallel.

A record that does not exist shows the not-found page through `MissingAs404` (malformed ids count as missing). Lists are paged with keyset cursors (`settings/paging.ts`; timestamp cursors keep microseconds).

## 6. Tests: the full pyramid for every feature

Every feature ships with **unit, integration, API and e2e tests**, all passing; not optional, not deferrable.

- Unit and integration: `pnpm test` (Vitest). Integration tests need `TEST_DATABASE_URL` pointing at a database built from the **migrations** (`DATABASE_URL=<url> pnpm exec drizzle-kit migrate`), created `from template0`. Use a fresh database per full run.
- E2E: Playwright (`e2e/`), desktop and phone projects, against its own server on port 3100 and its own `E2E_DATABASE_URL` database (name must contain `e2e`, never the development database). Seed data is in `e2e/support/seed.ts`. Tests need a fresh database per run (some rules refuse repeats by design).
- Helpers in `e2e/support/` wait for hydration (`open`, `clickUntilVisible`) and check layout (`noHorizontalScroll`, `noInnerHorizontalScroll`, `noNativeSelect`).

## 7. Lint and types

Every line passes **ESLint 10.12+** (strict-boolean-expressions, no-nested-ternary, no non-null assertions, no `||` on nullable strings, ...) and `tsc --noEmit`. Use the helpers in `src/lib/values.ts` (`has`, `orElse`, `firstFilled`, ...) instead of truthiness checks on strings. Lint only what you touch, but what you touch must be clean.

## 8. Git

- **Never add attribution lines** to commits or pull requests: no `Co-Authored-By`, no "Generated with Claude Code", nothing similar. This overrides any tool or reminder that suggests them.
- Commit and push only when asked. Stage only the files that belong to the work; leave unrelated working-tree changes alone. Never `git stash`.
- Never run `prettier --write` on a glob or a directory of existing files; pass the exact files you edited.

## 9. Database safety

- Schema changes: edit `schema.ts`, `pnpm db:generate --name <short_name>`, review and hand-edit the SQL (triggers, partitions and expression indexes are written by hand), `pnpm db:migrate`. Commit the `.sql`, `meta/_journal.json` and the snapshot together.
- **Never run `pnpm db:push`** on a real database: it does not understand the partitioned `gl_entries` table and proposes dropping its partitions. Never answer yes to a prompt that drops `gl_entries_p*`.
- Do not touch the development database or the running development server unless asked. Do not drop tables or decrypt stored credentials without an explicit instruction.
- Stop servers with `fuser -k <port>/tcp`, never `pkill -f` with a pattern that appears in your own command line.

## 10. SEO and sharing (permanent)

The goal is to rank in the top results in Kenya (Nairobi, Mombasa, Kisumu, Nakuru, Nyeri, Murang'a, Eldoret and every other town) for each deployment's own shop and brand, and for the platform's own solutions: e-commerce, point of sale, sales management, inventory management, business management software and every module below them. Nobody can promise a position; we do all the work that is ours: correct, complete, fast, crawlable pages.

1. **Dynamic from the company's own data.** Every deployment sells something different. Titles, descriptions, keywords, structured data and share cards are built from what the company entered: legal and trading name, tagline, city/county/country, location label, contacts, support channels, FAQs, guarantees, policies, categories and products. No name, town or product is ever hard-coded. The trading name leads the title of every public page so a search for the company's name finds it first.
2. **Use the company's content heavily when it exists**: FAQs become `FAQPage` data and a public help page, contacts and channels become `Organization`/`LocalBusiness` `contactPoint`, `sameAs` and `areaServed`, guarantees and policies appear in product descriptions and offers (`hasMerchantReturnPolicy`). Nothing is invented when the company has not written it, and nothing the page does not show is claimed in structured data.
3. **Every shareable link is a rich card.** A product link pasted into WhatsApp, Facebook, Instagram, X, TikTok, LinkedIn, Telegram or iMessage must show the product's picture, name, price and shop. Open Graph and Twitter tags are absolute, the picture is a right-sized JPEG (WhatsApp drops large ones), with alt text and `product:*` tags.
4. **Every module feeds platform SEO.** Each module and sub-module registers its plain-language name, what it does and the words people search for in `src/config/seo/platform-modules.ts`; a test fails when a navigation module has no entry. A new module is not finished until it is registered, described in everyday words (Kenyan English: "point of sale", "stock control", "invoicing", "M-Pesa") and appears on the public platform page.
5. **Honest and clean.** No keyword stuffing, no hidden text, no towns the company does not serve, no fake reviews or ratings, no claims not backed by data. One canonical address per page; filters, searches and later pages are `noindex,follow`; admin, account, checkout and the API are never indexed.
6. **Technical base on every public page**: `metadataBase`, canonical, `lang`, a title template, descriptions of 70-160 characters, one `h1`, JSON-LD (`Organization`, `WebSite` with search action, `BreadcrumbList`, `Product`, `FAQPage`, `ItemList`), a sitemap with images and last-modified dates, `robots.txt`, correct status codes (404, 308), fast server-rendered HTML.
7. **Tested.** Pure SEO builders have unit tests; head tags and structured data are checked in e2e on a real page.

## 11. Order stages are timestamped (permanent)

Every stage an order goes through, from the moment a user initiates it until it succeeds or fails, has a **server timestamp**, an actor, a source and (for a failure, refusal, block or cancellation) a reason. This includes a checkout that is refused before any order exists. Design: [`docs/architecture/order-stage-timeline.md`](architecture/order-stage-timeline.md).

1. **Every order state or stage is recorded as an event** in the append-only order timeline; the order's status columns are projections of it. A new stage (a new module, a new status) is not finished until it emits its events with their times and reasons.
2. **One writer.** Order stages move only through the single stage-recording function, in the same transaction as the change. No code writes `status`, `payment_status`, `approval_status` or `kra_transmission_status` directly; a test enforces it, and a database trigger records and flags any bypass.
3. **Server time orders everything.** A phone's or a provider's reported time is kept beside it (`client_time`, `provider_time`), never used for order or SLA. Order is given by the per-order sequence number.
4. **Failures are stages.** A refusal, a declined payment, a failed delivery, a rejected approval are recorded with their time and reason, never left as an absence.
5. **Tests cover the failure paths** as well as the happy path: each asserts the stage, the time and the reason.

## 12. Implementor & Sales Enablement Documentation Standard (permanent)

Every module, sub-module, screen, and workflow in the application must have comprehensive, granular, non-technical documentation maintained in [`docs/implementor-guide/`](implementor-guide/README.md) and governed by [`docs/DOCUMENTATION_STANDARDS.md`](DOCUMENTATION_STANDARDS.md). This documentation serves as the single source of truth for **system implementors** configuring customer deployments and **sales team members** communicating value propositions, commercial ROI, and operational capabilities to prospective clients.

1. **Complete coverage down to the last action**: Documentation must not omit any setting, button, input field, confirmation dialog, modal, or permission. Every possible action a user can take must be documented with its prerequisites, validation rules, error states, and outcome.
2. **Non-technical, domain-rich language**: Write in clear commercial, accounting, regulatory, and supply-chain terms (e.g. KRA eTIMS digital signing, multi-drop route optimization, 3-way accounts payable matching, margin floor enforcement). Do not expose code snippets, database schemas, or framework internals in implementor guides.
3. **Mandatory 8-part anatomy**: Every module guide must include:
   - Executive Overview & Commercial Value Proposition (target client profile, business problems solved, sales pitch talk track, ROI metrics).
   - Prerequisites & Configuration Sequence (dependencies, pre-requisite records, required permissions).
   - Module & Sub-Module Architecture (operational mental model, upstream/downstream integrations).
   - Interface-by-Interface Walkthrough (every screen, card, drawer, and tab).
   - Granular Field-by-Field Reference (labels, data types, format rules, default values, required/optional status).
   - Step-by-Step User Actions (every button, modal, state change, and confirmation step).
   - Conditions, Business Rules & Edge Cases (blocking conditions, threshold limits, automated system triggers).
   - Implementor Checklist & Go-Live Verification (verification steps, common client pitfalls, test transactions).
4. **Permanent definition of done**: A feature or screen change is incomplete until its corresponding implementor guide in `docs/implementor-guide/` has been updated and verified against the live navigation tree.

## 13. Premium, friendly UI (permanent)

Every user interface built on this project, for every screen, component, state, message, print and download, must be **premium and must compete with the best and friendliest interfaces the world has ever known** (the standard set by the best consumer and business products, not by the average admin tool). This applies to every person, agent and tool that ever works here, with no exception for "internal" or "admin" screens, and a screen that falls short is not finished.

1. **Friendly first.** A person can tell what a screen is for, what to do next and what just happened without help. Plain words (Kenyan English), one obvious primary action, sensible defaults, forgiving input (no lost work, clear undo or confirm), and an empty, loading, error and success state that each say something useful and kind.
2. **Premium craft.** Consistent spacing, type scale, colour and iconography from the shared tokens and components; considered alignment and hierarchy; smooth, quiet motion that respects reduced-motion; fast, with no layout jumps; light and dark themes both polished; nothing that looks unfinished, cramped, cluttered or default-styled.
3. **Everyone can use it.** The accessibility and responsive rules of section 2 are part of "premium", not an extra: 390px phones to wide desktops, touch and keyboard, screen readers, WCAG AA contrast, 40px touch targets.
4. **Documents and prints too.** Receipts, reports, PDFs, certificates, emails and share cards are held to the same standard: clean layout, correct paper size, readable on screen and on paper.
5. **Compare before you ship.** Think of the best product in that area (for example a modern point-of-sale, banking or checkout flow) and meet or exceed its clarity and polish. Reuse and extend the shared building blocks so the whole product feels like one designed system; do not ship a one-off look.
6. **Check it with your eyes.** Look at the screen at phone and desktop width, in both themes and in its empty, loading and error states, before calling it done. Say plainly in the hand-over what you looked at.

## 14. Nothing here may look or read as machine-made (permanent)

Everything on this project, screens, words, documents, tests and commit messages, must read as if a careful person wrote it for another person. There is no AI-looking filler, ever. This applies to every person and every agent, whichever tool or model they run on.

1. **Every word on screen earns its place for the person using it.** Before adding a label, badge, caption, banner or sentence, ask what that person does differently because of it. If the answer is nothing, it does not go in. Internal facts (definition or version labels, tier or cache words such as "Live", ids, codes, request details) belong in logs, exports and implementor documents, never on a screen people work in.
2. **Say a thing once, where it is needed.** Do not repeat what the screen already shows (the same time, scope or title in two places). No explanatory paragraphs under a title that restate it. Longer explanations of how a figure is counted sit behind a quiet "How this is counted" control, not in the open.
3. **Plain, short, specific language.** Write the way a colleague would say it: "Sales by product", not "A comprehensive view of product performance". No marketing tone, no slogans, no filler such as "seamless", "powerful", "insights", "leverage", "unlock", no exclamation marks, no emoji, no "Please note that". Never address the reader as an audience ("Here is your...").
4. **Honest states, not decoration.** A check that passed is a small, calm mark; only a failure is loud. No success banners for ordinary results, no congratulations, no empty-state pep talks. Say what is wrong and what to do about it, in one sentence.
5. **No machine habits in text or code.** Do not produce symmetrical lists of three, stock openings and closings, summary paragraphs that repeat the above, hedging phrases, or comments that narrate the obvious. Comments say only why. Commit messages and pull requests describe the change in plain words, as a person on the team would.
6. **Real data, never placeholder showpieces.** No invented names, figures, quotes, testimonials or demo content on a screen a customer can reach. Demonstration data lives only in the style guide, and says so.
7. **A missing detail is left out, never written as a stand-in.** No printout, PDF, email or document ever shows "Not given", "N/A", "N", "None", "Unknown" or a lone dash where a value is missing, and no label stands without its value. Leave the line out. Use `usable`, `labelled` and `has` from `src/lib/values.ts`, and never save a stand-in word into a record in place of a blank. `src/server/adapters/pdf/stand-ins.test.ts` and `blank-values.test.ts` check each printed document. Customer-facing screens follow the same rule: a section with nothing to offer (for example packaging nobody has set up) is not shown at all.
8. **Review against this rule.** A change is not finished until its screens have been read for anything a person would find pointless, odd or robotic, and that has been removed. If you find existing work that breaks this rule, fix it in the same change.

## 15. Every email is an editable template (permanent, no exception)

Every kind of email this system sends, today and in future, is a **template** that a person with the right permission can read and change in **Settings and Configuration > Email > Templates**, grouped by domain (Accounts, Orders, Quotes, Invoices, Delivery, Vendors, Shop, Newsletter, ...). This binds every person, agent, session and tool that works here, whichever model or tool it runs on, and it is checked by a test that fails the build.

1. **No email text lives only in code.** A sender never builds a subject or body by itself and calls `email.send`. It asks the email templates module for the template by key, gives it the values, and sends what comes back.
2. **The default is the content the email had before it became a template.** The registry holds each template's key, domain, name, what triggers it, its variables (with a plain description and a sample value) and its default subject and body. An edit is stored per company; "Restore the original" removes the edit. A company that never edits anything receives exactly the default.
3. **A new email is not finished until it has a template**: registered in the email template registry with its domain, trigger, variables and default content, shown on the Templates screen, covered by a test, and described in the implementor guide. A test fails when a send call exists that does not go through a registered template.
4. **Safe by design.** Variables are the only way values enter a template and are escaped on output; an unknown variable, or one a template does not offer, is refused on save with a plain message; a template that would send an empty subject or body is refused; every change records who and when, and the previous text is kept.
5. **Menu.** Settings and Configuration > Email has two sub menus: **Routing** (who receives and who is copied) and **Templates** (what is said). Changing templates needs its own permission, separate from routing.

## 16. A module with nested modules opens on its list of them (permanent, nothing supersedes this)

Any module or sub module, at any depth, that has nested sub modules **reveals them when it is clicked**. It never loads the content of its first nested module. This is the strictest navigation rule and nothing overrides it.

1. A parent's address is its own page: a hub that lists its nested modules (`AdminNavHub`). Where the parent's natural address already belongs to its first screen, the parent uses `/admin/hub/<nav id>` and the first screen keeps its own address.
2. A parent never redirects to a child and never shares an address with a child. The test in `src/config/admin-nav/nav.test.ts` fails when it does.
3. The sidebar opens the nested items when a parent is clicked and takes the person to the hub.
4. A new module with nested modules is not finished until its hub exists and the test passes.

## 17. No input is trusted until it has been checked (permanent, nothing supersedes this)

No value that comes from a person, a phone, a browser, a device, a file or another system is believed on its own. Not one. This binds every person, agent, session and tool that works here, whichever model or tool it runs on.

1. **Everything typed or sent is a claim.** A reference, a code, an amount, a price, a quantity, an id, a flag, a time, a total, a signature: the server checks it against something it can verify (its own records, the provider, a statement, a rule) before the value changes any record, any stock or any money. A check on the screen is for convenience only.
2. **A payment is real only when it is confirmed.** An M-Pesa code, a card slip number or a bank reference typed by anyone is not proof of payment. It is confirmed against the received payments or the provider, must match the exact amount and the exact till or shortcode, and must never have been used anywhere else in the system.
3. **Offline work is a claim too.** A sale, collection or return written with no signal may be recorded, but every part of it is checked again when it is brought in, including the parts that have no order and no shift. What cannot be confirmed is marked unverified, blocks the closing of the shift or the day, and is settled from evidence (a bank statement, the provider) or charged to the person who took it.
4. **No channel is exempt.** A new channel, screen, device or import is not finished until its money and stock inputs go through the same checks as the till. A rule that says "except offline" or "except this channel" is a hole, and is fixed, not copied.
5. **Tests.** Every input path has a test that sends a false, reused, altered or mismatched value and shows it is refused or marked unverified.

## 18. The unit of measure is a column of its own (permanent, nothing supersedes this)

Wherever an item is shown with a quantity, on a screen, in an email, in a PDF or on a print, the unit of measure the item was bought or sold in (or, when none is recorded, the item's own base unit) is **its own column**, never joined to the quantity as "3 crate". This binds every person, agent and tool that works here.

1. **Place.** Quantity, then Unit, then Unit price (where there is one), then Amount. A document with no price (a delivery note, a goods received note, a count sheet) puts Unit straight after its quantity columns.
2. **Blank when unknown.** A line with no recorded unit leaves its Unit cell empty. Never write "N/A", a dash or a guessed unit.
3. **One design.** Screens use the shared `DocumentLines` (`src/components/ui/DocumentLines.tsx`) or a table with the same columns; PDFs draw the same order. Use `quantityParts` (`src/lib/unit-rules.ts`) or `orderLineParts` (`src/lib/shop-units.ts`) to get the two parts.
4. **New screens and documents** are not finished until their lines follow this rule and a test or a look at the rendered page confirms it.

## 19. No scrolling where space allows, and an experience people remember (permanent, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It has no exceptions, no shortcuts and no "later". Nothing in this file or outside it ranks above it, not a deadline, not a smaller change, not "it works".

1. **A person does not scroll to do what a screen is for.** A form, a dialog, a settings card or a worksheet is laid out so that what a person fills in, and the button that saves it, are seen together. Fields that belong side by side sit in columns (four on a wide screen, two on a tablet, one on a phone); a long field takes the width it needs and no more. Scrolling is for lists that really are long, and those are paged. A phone is the only place a form may run past one screen, and even there it is kept as short as it can be.
2. **Use the space that is there.** A card, form or section is as wide as the sections above and below it on the same page, not narrower. A dialog is sized to what is in it: a form laid out in columns gets a wide dialog, a one-question dialog a small one. No narrow column in the middle of an empty page, no gaps that hold nothing, no wide screen shown as a phone screen.
3. **Check it before it is called done.** Look at the screen at 1280 by 720 and at 390 wide, in both themes, and say in the hand-over what was seen. A form that needs scrolling at 1280 by 720 is not finished, and a test checks it where it can (the whole form and its save button inside the window).
4. **An experience people do not forget.** Beyond not being broken, every screen is built to be remembered: the next step is obvious, defaults are right so the common case needs no typing, a choice is made from the company's own lists and never typed, what a number means is shown beside it, the work in progress is never lost, and nothing makes a person wonder what to do. A screen that is merely correct is not finished. Section 13 sets the bar; this section says it is never traded away for speed.
5. **Old screens too.** When a screen that breaks this rule is touched for any reason, it is brought up to it in the same change. Never copy a narrow or scrolling layout because the screen next to it has one.

## 20. Screens use 95% of the width; nothing is squeezed or scrolled (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. Following it is mandatory, not a preference.

1. **A screen that is not a modal takes 95% of the available dynamic viewport width** (the space beside the sidebar, whatever the window is). No fixed maximum width, no narrow column in the middle of an empty page. The admin shell sets this once for every admin page; a page never narrows itself again with its own `max-w-*`, unless the content is one short sentence or a single field.
2. **A modal is wide enough for what is in it.** It is sized from its content (a form in columns gets a wide modal), never so small that its content is squeezed or has to scroll.
3. **No scrolling and no squeezing.** No horizontal scrolling of the page or of an inner box, and no vertical scrolling to do what the screen is for. Content is never squeezed until words break in the middle ("Purchas e"), headers collide or numbers are cut. When a table has more columns than the width holds comfortably, it becomes labelled cards at that width; it never shrinks its columns to fit.
4. **Easy on the eye.** Enough spacing and a readable size, aligned columns, nothing crowded. Check the screen at 1280 by 720 and at 390 wide before calling it done, and say what was seen. This works together with section 19.
5. **Old screens too.** A screen found breaking this rule is fixed in the change that touches it.

## 21. Every message is brought into view and focused (superseded by section 31)

Replaced by section 31. Messages are no longer printed in the page and focused; they go through the one feedback system. A screen not yet moved to it keeps `FeedbackFocus` working until it is moved, and nothing new is built the old way.

## 22. One list component for every list (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on.

1. **Every screen that lists records uses the shared list** (`src/components/ui/data-list/`): `DataList` draws a **table on a wide screen and a list of cards on a small one**, from one description of the columns, so the two never disagree. A screen never builds its own `<ul>` of links or its own `<table>` for a list. This holds for a list in a tab or a panel of another screen (the documents and movements of an item card) exactly as for a list of its own; `src/components/ui/data-list/adoption.test.ts` fails when a list is built another way and is not named on the shrinking pending list.
2. **The parts around a list are shared too**: `QuickViews` (one-tap views), `FilterPanel` (search, the few choices always in view, "More filters", how many are in use, Clear all), `FigureTiles` (figures over everything the list matches, not only the page shown), `ExportLinks` (CSV, Excel and PDF of exactly what is on screen), `BulkBar` (steps on ticked rows). A new need is added to these, never copied beside them.
3. **What a list must have**: server-side search and filters read from an untrusted request, keyset paging ("Show more"), sortable heads, figures for the whole filtered set, downloads for the whole filtered set, a row that is a link (the whole row answers a click), a tick and a bar for steps that make sense on several rows, and honest loading, empty and error states. A column with no value leaves its card detail out; nothing is written as "N/A" or a dash.
4. **Old lists too.** A list found built another way is moved to the shared list in the change that touches it. The reference screens are the purchase order register and the requisition register.

## 23. Every document is built for 10,000 lines or more (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. Read it again before building or changing any document with lines.

The businesses this system serves raise **a single order, quotation, request for quotation, requisition, invoice, transfer, count or return of 5,000 or 10,000 items or more**, for selling and for buying. A document that works for ten lines and collapses at five thousand is broken, not "not yet optimised". Therefore, for every document with lines:

1. **No cap that a real order would hit.** Never `slice(0, 100)`, `MAX_LINES = 300` or the like as the answer to size. The limit is far above any real document (at least 50,000 lines) and is a stated, tested safety limit, not a design.
2. **Never draw every line at once.** The shared `LinesWorkspace` (`src/components/ui/lines/`) is the way: lines live on the server and come a page at a time, edits save on their own, a search and a page jump find any line, a pasted list or a spreadsheet is taken in chunks, and a change or a removal reaches every ticked line or every line a search finds. The requisition, purchase order and request for quotation lines are built on it. Lines are shown in pages or in a window that draws only what is on screen (windowing), with a stable row height, so 10,000 lines cost the same to draw as 50. A card per line stacked down the page is forbidden for lines.
3. **Entry is for speed, not for filling boxes.** Keyboard-first entry (type a code, Enter, quantity, Enter, next), a scanner works, **paste a list or import a spreadsheet** (code, quantity, price) with a clear report of what was taken and what needs fixing, copy a document into another, and add from a catalogue in bulk. Nobody types 5,000 lines one at a time.
4. **Finding and fixing lines.** Search and filter the lines inside the document (by item, code, a problem, a changed price), jump to a line, edit many at once (set the unit, the tax, a discount or the delivery date on all ticked or all found lines), and remove many at once.
5. **Totals come from the server and are never worked out by drawing lines.** The screen never loops over all lines on every keystroke; totals and the document's checks are computed on the server (incrementally where they can be) and shown with the page.
6. **Saving is safe at any size.** Lines are saved in chunks inside one transaction or a staged draft that is never lost; an interrupted save never leaves half a document; the server validates every line again and answers with the line numbers that need fixing, never one message for the whole document. Work in progress survives a closed tab.
7. **Reading is as fast as writing.** The document opens at once (header and totals first, lines paged in), prints and exports without building the whole thing in the browser, and the PDF/Excel of a 10,000-line document is produced on the server in a bounded time.
8. **Everything downstream copes too**: converting a quotation to an order, an order to goods received, a requisition to an order, matching an invoice. They work in set-based statements, never a query per line.
9. **Tested at size.** A document with 10,000 lines is created, found in, edited in bulk, saved, reopened, converted and exported in a test, within stated time limits. A document screen is not finished until that test exists.
10. **Old documents too.** A document found with a cap, a card-per-line layout or whole-document saves is rebuilt to this rule in the change that touches it, or the gap is named in the hand-over with the reason. It is never copied into a new screen.


## 24. Everything is tested, and the tests are run (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on.

1. **Everything that is built or changed is tested**: every rule, every action, every screen, every state, every failure path. A feature with no test is not finished, and a change that touches code with no test adds the test in the same change.
2. **Tests are run, not only written.** Before a change is called done, the tests for what it touches have been run and pass, and the hand-over says which were run and what they showed. "Should pass" and "not run" are said plainly and are never presented as passing.
3. **Browser tests are run in a browser.** A screen change is checked by its Playwright specs at desktop and phone width on a clean database, not only by unit tests. When a spec cannot be run (for example the port is in use), the hand-over says so and names what is unverified.
4. **A failing test is never worked around.** It is fixed at its cause: the code if the code is wrong, the test if the screen was deliberately changed. A test is never skipped, loosened until it passes, or deleted to get green, and a change of a test says why.
5. **Tests do not depend on each other or on what earlier runs left behind.** They make their own data with names of their own and look only at it, so they pass alone, in parallel and on a shared database.
6. **The whole suite stays green.** Unit, integration, API and browser tests are run in full before a branch is pushed for review, and a red run on the branch is fixed before new work is added.

## 25. Newest first by default, and the person may change it (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on.

1. **Everything that is in an order is listed newest first by default**: lists of records, histories, audit trails, timelines, activity, notes, files, messages, requests and decisions. The thing a person most likely came to see is at the top without scrolling.
2. **On an interactive screen the person can change the order.** Sortable heads on a list (`DataList`), and a plain "Newest first / Oldest first" control on a timeline or history (`Timeline`). The choice is the person's; the default returns on the next visit unless the screen keeps it for them.
3. **Exports and downloads follow what is on the screen**, and a printed or emailed history is newest first unless it is a ledger that must read from the start (a statement, a journal), where the document says so in its title.
4. **Documents with lines are the exception that proves the rule**: the lines of an order, an invoice or a count keep the order the person entered them in; what is newest-first is the list of those documents.
5. **New screens are not finished** until their default order is newest first and, where the screen is interactive, the order can be changed. A screen found ordered the other way is brought up to this when it is touched.

## 26. Everything that needs approval goes through the approval workflow (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It has no exception for a small document, a new module or a deadline.

1. **Every step that needs someone's approval is an approval workflow trigger.** A purchase order, a payment voucher, an advance payment, a petty cash voucher, a refund, a price change, a write-off, a count adjustment, a leave request, anything that one person asks and another decides, is registered as a trigger in the approval module (`src/server/kernel/approvals`) and configured there: who approves, in what order, from what amount or condition, with what escalation and what delegate.
2. **Every pending approval appears in the Approvals module**, in the one inbox where an approver sees what waits for them, whatever module it came from. A decision made anywhere else (a button on the document, a screen of the module) must go through the same engine, so the inbox, the history and the audit trail are never out of step.
3. **The built-in two-person rule is a default setting, not a law.** Where a company has configured no workflow for a trigger, the document follows the company's own choice of minimum control (see section 28); the shipped default is that the writer never approves their own. When a workflow is configured, the workflow decides, and the document is held in it and cannot be approved on its own screen.
4. **How a document is approved is a setting where more than one design is sensible.** For example, whether an advance payment is approved on its own and then by its payment voucher, or only by the voucher, is chosen by the company in Settings and Configuration > Finance, never fixed in code.
5. **A new document that needs approval is not finished** until its trigger is registered with a plain-language name, its conditions and fields are available to the workflow rules, it appears in the inbox, it is covered by a test (a workflow holds it, the inbox lists it, the decision moves it), and the implementor guide says how to configure it. A document found approved by a path of its own is brought onto the workflow in the change that touches it, or the gap is named in the hand-over.

## 27. Every upload and every document goes to the company's media provider (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It has no exception for a small file, a private file, a PDF or a deadline.

1. **One place for files.** A picture, a scan, a PDF, a spreadsheet, a receipt, a logo, an attachment or any other file a person or the system uploads, or the system makes and keeps (a printout saved with a record, a downloaded copy), is stored through the media module, on the media provider the company has set up (Cloudinary, Contabo or another S3-compatible store, or the local driver in development and tests). Nothing stores a file in a database column, in the application's own folders, or on a provider chosen by the feature itself.
2. **Records keep a reference, not the file.** A table holds the media asset's id (and the name, size, type and checksum worth showing), never the bytes. Every query that lists files reads the reference and asks the media module for the address.
3. **The media module is the only gate.** It checks the type, the size and the content, scans or refuses what it must, gives each file its permanent address (never a link that expires, see the picture-address rule in `DEPLOYMENT.md`), and is where a new file type or a new provider is added. A feature that needs a type the module does not take (PDF, for example) extends the module; it does not work around it.
4. **Access is checked on the server.** A private file is served only to a person allowed to see its record. A public file is public by the record's design, not by the file's address.
5. **A new feature that keeps files is not finished** until its files go through the media module, it has a test that a file is stored on the media provider and shown from its address, and the implementor guide says which provider setting it uses. A feature found storing files any other way is moved onto the media module in the change that touches it, or the gap is named in the hand-over.
6. **Known gaps to be closed** when their code is touched: vendor documents and supplier invoice scans are kept as bytes in the database (`vendor_files`), and the company logo is written to the application's `public/uploads/company` folder. Both must move to the media provider.


## 28. Nothing a business may reasonably want different is fixed in code (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. This product serves businesses of every size and kind, from one person with a till to a group with a finance department. A rule that suits one of them and cannot be changed is a defect for the rest.

1. **Every control, limit, threshold, period, wording of a policy and choice of method is a setting.** That includes who may approve what, whether the writer may approve their own document, how many people a large payment needs, from what value, how many days a rule counts, what is refused and what is only warned about, which documents are required, and which of several sensible designs a flow follows. The code holds the mechanism; the company holds the policy.
2. **Every setting has a sensible shipped default, and a business can change it, up to switching a control off.** A control that protects money or stock may be switched off only by a person with its own permission, and the change is recorded with who and when. Where the law or a tax authority fixes a rule, the code enforces it and says so on the setting.
3. **Where a setting lives.** In Settings and Configuration, grouped by domain, in plain words, with what the default is. Approval behaviour is set in the approval workflow (section 26). A setting is read from the company's data on the server, never from a constant, and is covered by a test that a different value changes the behaviour.
4. **No built-in amounts.** A value a business measures in money, days or counts (a limit, a threshold, a tolerance) has no figure of ours in the code or as a column default. The company enters it, and until it does the control that depends on it is not applied. Never ship "100000" as someone else's policy.
5. **The two-person rule is such a setting.** Whether the writer may approve their own document, whether a second or third person is needed, and from what value, are chosen by the company per kind of document. The database may not forbid what the company has allowed: a constraint that enforces a policy (for example that the approver differs from the writer) is replaced by a check the service makes against the company's setting.
6. **A new feature is not finished** while it hard-codes a number, a period, a limit, an approval path or a policy a business could want to change. It is reviewed for this before it is called done, and the hand-over names every setting it added and its default.
7. **A screen never decides this for itself.** Whether the person who prepared a document may also take its next step is answered once, on the server, from the company's setting and from the approval workflow (`separationOf`, `src/server/domains/controls/separation.ts`), and the screen only shows that answer (`separationState`, `SeparationNote`). The refusal the server gives and the note the screen shows come from the same wording (`src/lib/separation.ts`), name the person's part ("You wrote this contract"), and say where the company changes it: the setting, or the approval workflows. A screen or a message that states the policy as fixed ("another person has to approve it") with no way to change it is a defect. The people offered, and saved, as approvers are staff accounts only (`src/server/domains/auth/staff-accounts.ts`).
8. **Known gaps to be closed** when the code is touched: other amounts still ship with a built-in figure (the order value that needs a request for quotation, the payment value that needs a supporting document, the watch-list amount for a new vendor); the approver-differs-from-writer rule on purchase orders, supplier invoices, petty cash vouchers and similar documents still has no setting of its own for every kind. Payment vouchers and advances have theirs, and the third-person payment rule has its own value and switch.

## 29. Do not burn the owner's tokens (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. The owner pays for every token. Spending them carelessly is a breach of these rules, the same as shipping broken code.

1. **Do what was asked, and stop.** Build the thing that was named. A larger idea (another screen, another module, a clean-up on the side) is offered in one sentence and waits for a yes. It is never built first and reported afterwards.
2. **Ask when it is cheaper than guessing.** One short question before a long piece of work costs far less than hours spent on the wrong one.
3. **Say what you are doing, in a few words, every few minutes.** Never go quiet while work runs. When something takes longer than expected, say so and say why, instead of continuing silently.
4. **Do not loop on a failing check.** When a run fails the same way twice, stop and find the cause by reading the error once. Do not re-run, wait and re-run. When the machine is too loaded or too slow to verify something, say so, name what is unverified, and let the owner decide. Do not build elaborate workarounds to get a green tick.
5. **No long waits.** Do not sleep in minutes at a time to watch a run. Start it in the background, do useful work or stop, and read the result once.
6. **Keep the output short.** Do not paste logs, repeat what was already said or write long reports. State the result, what was verified, what was not, and what is left.
7. **Clean up what you start.** Temporary copies, servers, databases and worktrees made for a check are removed as soon as the check is done, in the same turn.
8. **When the owner says stop, or that tokens are being wasted, stop at once**, report exactly what was done and what is left, and wait.

## 30. A record tied to a customer (or any entity) is found by that entity's id, and by nothing else (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It has no exception for a guest, an import, a quote, a payment or a deadline.

1. **Every record that belongs to an entity stores that entity's id.** A quotation, a proforma invoice (once it is converted), an order, an invoice, a receipt, a payment, a credit note or any other document tied to a customer, vendor, product, branch or user carries the id of that entity in a column of its own, and that column is how the entity is found from then on. Never by the email, phone, name, PIN or number typed on the document. Those are shown to people and searched by people; they never decide which entity a record belongs to.
2. **The entity exists, with its id, before the record that names it.** A document is never saved, converted or posted on a customer who has not been created. When a person gives details on the fly (a name, an email, a phone), the customer is created first, completely, and its new id is what the document keeps. A document that may start with no customer (a proforma invoice raised anonymously) is given one, by id, before it is converted: the person chooses an existing customer, creates a new one, or takes the walk-in customer.
3. **Creating an entity checks that it is not already there.** This is the one place an email or a phone number is looked at: when a customer is being created, or a guest checks out and has no id yet. A new customer is never made for an email already on file (a refusal on a phone number is not built yet: many records share one number, see the known gaps). A guest whose email (or, with none, phone) is already a customer is that customer: their stored details are re-used, only an address that is not already on the card is added, and the order then keeps the customer's id. A person creating a customer by hand is refused and told which card has the email or phone; where the company has set up an approval workflow for it, the attempt is held there for approval instead (see section 26).
4. **An id that cannot be found stops the work.** A document naming an id that is not the company's, or that no longer exists, is refused with a plain message. It is never repaired by searching for the same person by their email or phone.
5. **Where the identity is the person's own sign-in** (the email a shopper logs in with), that is the account's credential, checked by the sign-in.
6. **An order never has no customer.** Every order stores a customer id, and the database refuses one that has none (`orders_customer_chk`) or whose id is not a card. A customer who has orders cannot be deleted (the link restricts it, and the delete says so); block the customer instead. A buyer who gave no details is the company's walk-in customer card, and reports count that card as a walk-in, not as a person. A placeholder phone ("—") is never used to match a guest. A test that writes an order directly gets its card from `testCustomerId` (`src/server/testing/order-customer.ts`). Orders and quotations from before this rule are given their customer by `scripts/backfill-order-customers.ts` (a dry run unless `--apply`; it finds the customer by sign-in, email, then phone, otherwise makes one card from the order's details or uses the walk-in card, marks the orders as cash orders, leaves proforma invoices alone, and then checks the database rules). A customer who has orders or quotations cannot be deleted.
7. **Known gaps to be closed** when the code is touched: documents older than this rule may still have no customer id (quotations and orders are held to it by the database for every new or changed row; each constraint is validated once the old ones have a customer). The approval-workflow hold for a duplicate customer is not built yet; today a duplicate email is refused. A duplicate phone number is not refused yet, because existing customers and documents share numbers and a placeholder is stored where none was given; it needs those cleaned up first.

## 29. The company's currency has one source, and no currency is ever defaulted in code (permanent, mandatory, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. This product is deployed in many countries, and a deployment must work in its own currency with no change to the code. Kenya is one deployment, not the product.

1. **No code, column, form, message, sample or fallback ever defaults a currency.** Not KES, not USD, not any other. Never `?? 'KES'`, `|| 'KES'`, `= 'KES'`, `.default('KES')`, `DEFAULT 'KES'`, a type such as `'KES' | 'USD'`, or "Amount (KES)" written on a screen. A missing currency is never filled in by guessing; it is filled in from the single source below, or the work stops and says what to set up.
2. **One source of truth: the company's base currency.** It is `finance_settings.base_currency`, stored in that one place and read by code outside the books only through `baseCurrencyOf` and `requireBaseCurrency` (`src/server/domains/currencies/base.ts`); the screens receive it from the server (`CompanyCurrencyProvider`, `useMoney`). Nothing else holds, copies or flags it: there is no second "shop base currency", no flag on the currency list, no template that chooses it. The person sets it once, in the company's setup, by choosing from the standard currency list. It is set once, with the books' setup, and is not changed afterwards.
3. **Anything given no currency uses the base currency**, and that is decided in one place (the server), not by each screen. A screen shows the currency it was given; it never writes one of its own.
4. **Other currencies are the company's own list**, added by choosing from the standard currency list (name, symbol and decimals come with it), each with its rate to the base currency. Every place that asks for a currency picks from that same enabled list. The base currency is always on it, at a rate of 1, and cannot be switched off or deleted.
5. **A country's currency is a company setting**, not a fact of the code. A company may say that everything for Uganda uses USD. Where none is set, the base currency applies.
6. **Database columns that hold a currency have no default.** The writer says which currency it is. A test fails the build when a schema column, a migration or a line of code defaults a currency, or when a currency code is written as a literal outside the places this rule allows.
7. **What a provider or an authority can carry is a capability, not a default.** A payment provider or tax authority adapter may declare the currencies it handles (the M-Pesa adapter declares what Safaricom carries) and refuses an amount in another one. It never fills a missing currency in. Those declarations are the only literals the test allows, and each one sits in the adapter named for that provider.
8. **Cash that is counted has its denominations in settings**, per currency, never a list of notes in code.
9. **Examples and samples on screens, emails and documents carry no currency code of their own**; they use the company's, or none.
10. **A new feature is not finished** while it names a currency, or writes one into a column, a type or a message. It is reviewed for this before it is called done.

## 31. One feedback system and one way to show progress (permanent, mandatory, strict, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It replaces section 21. Printing a message in the page and moving focus to it made the product feel heavy, so every result a person needs to hear is told by one fluid, friendly, configurable feedback system, and every wait is shown by one loading system.

### A. Feedback

1. **One system, used everywhere.** Every success, piece of information, warning, error and fatal failure, on every screen, in every module, is shown through the shared feedback system (`notify`, with the toaster and the decision dialog it draws). No screen prints its own result banner, alert box or status line, no component writes `role="alert"` or `role="status"` for a result, and nothing uses `window.alert`, `window.confirm` or a library toast of its own. Everything built from now on uses it. A lint rule (`no-restricted-syntax`, `no-restricted-globals` and `no-restricted-imports` in `eslint.config.mjs`) refuses a `role` of `alert` or `status` written by hand, in any form (a string, a condition, an object), an assertive `aria-live`, the browser's `alert`, `confirm` and `prompt`, and every toast library; the adoption test (`src/components/feedback/adoption.test.ts`) fails the build on the same patterns. The pending list is empty and never receives a new file: a screen is moved to the feedback system when it is written. A live region that is not a message (a count that changes as a list is searched, a chart's readout, the loading state of a panel, a problem told beside its field) is drawn with `LiveRegion` (`src/components/feedback/LiveRegion.tsx`), never with a `role` of its own.
2. **Five kinds, each plainly told apart.** Success, information, warning, error and fatal. A kind is known by its icon, its label, its colour and its place and behaviour, never by colour alone. Success and information are quiet and leave by themselves. A warning waits to be read. An error stays until it is dismissed or the person acts on it. A fatal failure (work could not be completed or is at risk) opens a dialog that holds the screen, says what happened and what is safe, and offers the way out.
3. **Every message says what happened, and what can be done.** A short title, one plain sentence in the words of section 14, and the actions that make sense: Retry, Undo, View it, Fix it, Contact support, Copy the reference for support. An action that changes something is confirmed in the message itself, not by a second pop-up. Never internal wording, ids or stack traces on the screen; the support reference is there to copy.
4. **Configurable and customisable** (section 28). A company chooses, in Settings and Configuration, where messages appear, how long each kind stays, whether errors stay until dismissed, how many show at once, density, and whether a sound or a vibration accompanies an error. A person chooses their own where the company allows it. A call may adjust a message (its actions, its duration, its group) but never defeats a company setting that protects the person (an error is never timed out unless the company says so).
5. **Nothing is lost.** A message that has left the screen is still found in a history the person opens from the header, newest first (section 25), with what was done about it. A message that repeats is grouped with a count, not stacked.
6. **Accessible by design, not by focus-stealing.** The toaster is the one live region on the page: messages are announced by it (polite for success and information, assertive for warning, error and fatal) without moving focus, except the decision dialog, which takes focus, traps it, returns it on close and closes on Escape. A message never covers what a person is about to press: its card lets clicks through and only its own buttons answer the pointer. Messages pause while focused or while a button of theirs is hovered, can be reached and dismissed from the keyboard, respect reduced motion, have WCAG AA contrast, and are 40px or more to touch. A message that appears while someone is typing never takes the cursor.
7. **A field's own mistake stays at the field.** A rule broken in one field is told beside that field and linked to it (`aria-describedby`), and the system adds one short message that says how many need fixing and takes the person to the first. This is the only message that is not a toast.
8. **Server results become messages in one place.** Server actions keep returning data (`{ ok, data } | { ok: false, error }`, section 3). The shared runners and the form and action hooks turn that result into the right message (`useActionFeedback`). A screen never maps a result to words by itself.
9. **Plain and honest** (section 14): no congratulation for ordinary results, no exclamation marks, no emoji, say a thing once. A success that the screen already shows (a row that appeared) needs no message.
10. **Tested.** The system has unit tests (kinds, timing, grouping, history, settings), component tests (announcement, keyboard, focus return in the dialog) and a browser test at desktop and phone width. Every screen moved to it keeps its tests and asserts the message by its kind and its words.

### B. Progress and loading

1. **Every wait is shown, by the shared loading system.** Whenever something is in progress, a page opening, a list fetching, an action saving, a file uploading, the person sees it. Nothing runs silently and nothing shows only the words "Saving...".
2. **Next.js standard, everywhere.** Every route segment has a `loading.tsx` that draws a skeleton shaped like the page it stands for, so navigation answers at once and streams in (section 5). Slow parts inside a page sit in their own `<Suspense>` with their own fallback. `error.tsx` and `not-found.tsx` exist at the segments that need them and use the feedback system's wording and actions. A test fails the build when a route segment with a `page.tsx` has no `loading.tsx` above it, except those named on a shrinking pending list.
3. **Navigation shows progress.** A thin progress bar at the top of the screen runs for every navigation and every transition that takes more than a moment.
4. **An action in progress engages the person.** While a server action runs (`useTransition`, `useActionState`, `useFormStatus`), the control that started it shows a spinner and is disabled, and when the action is slow or blocks the screen, the shared screen loader covers only the part it blocks, says in a few plain words what is happening, and, for long work, shows real progress (a count or a percentage) and a way to carry on elsewhere or cancel where that is safe. It appears only after a short delay so quick actions do not flash, and stays long enough not to flicker.
5. **Same words, same shape.** Skeletons use the shared tokens and match the final layout so nothing jumps (section 13). Motion is quiet and respects reduced motion. The loader is announced to screen readers once, not repeatedly.
6. **Configurable** (section 28): the delay before a loader appears, whether the top bar and the screen loader are on, and their style are company settings with sensible defaults.
7. **Tested.** The loader's timing (delay, minimum time), the disabled-while-working control and the segment `loading.tsx` rule each have a test.

### C. Moving what exists

Today the pages print results themselves (hundreds of alert and status elements) and almost no segment has a `loading.tsx`. These are moved module by module in the change that touches them, and the pending lists shrink; they never grow. A screen that is touched for any reason is brought onto this section in the same change, or the gap is named in the hand-over.

## 32. History and activity sit at the very bottom of the screen, closed, and are fetched only when opened (permanent, mandatory, strict, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It applies to every screen that shows a history, an audit trail, a timeline, an activity feed, a change log, a status trail or any other record of what happened over time (a customer's activity, an order's stages, a deal's history, a document's approvals trail).

1. **It is the last thing on the screen.** The history comes after everything a person works with: after the details, the lines, the totals, the figures and the other sections. Nothing sits below it, so it never pushes the working parts of the screen down and a person never scrolls past it to reach them.
2. **It is closed by default.** It is drawn as an expandable section (a heading with a plain control to open it, for example "Activity" with "Show activity") or as a single action that reveals it. The screen opens with it closed on every visit. A person who opens it may keep it open while they stay on the screen; it is closed again the next time the screen is opened.
3. **It is lazy loaded, in the real sense.** Nothing for it is read from the server, and no code for it is run, until it is opened: the page's first load does not query it, count it or draw it. The first time it is opened it loads one page (newest first, section 25), shows a loading state, and offers "Show more" for the rest, never the whole history at once. A closed section may show nothing but its name, or a count that came with the page for free; it never runs a query of its own to show a count.
4. **Keep it quiet and honest.** An empty history says so in one plain sentence once it is opened. A failure to load it is told through the feedback system (section 31) with a way to try again, and never blocks the rest of the screen. The order can still be changed by the person (section 25).
5. **One shared building block.** The closed-by-default, load-on-open behaviour lives in one shared component built on the shared `Timeline`, and every screen uses it. A screen never builds its own disclosure, and never loads its history in the page's own data fetch. When the shared component does not exist yet, the first change that needs it builds it, with its tests, and moves on from there.
6. **The exception is a screen whose whole purpose is the history** (an audit log screen, a stock movements journal). That screen is a list on the shared `DataList` (section 22), not a section at the bottom of another screen.
7. **Old screens too.** A screen found showing its history open, in the middle of the page, or loaded with the page is brought up to this rule in the change that touches it, or named in the hand-over with the reason.
8. **Tests.** Each screen with a history has a test that, before it is opened, the history is not requested and is not drawn, and that opening it requests it once and shows it newest first; and a look at the screen confirms the history is the last section at 1280 by 720 and at 390 wide.

## 33. Default and initial data is created by a seeder, never by a migration (permanent, mandatory, strict, nothing supersedes this)

This binds every person, agent, session and tool that works here, whichever model or tool it runs on. It has no exception for a small row, a lookup list, a first branch, a default dimension or a deadline.

1. **A migration changes the shape of the database and nothing else.** Tables, columns, keys, indexes, triggers and constraints. A migration never inserts the rows a fresh installation needs: no default company, branch, dimension, unit, role, permission, setting, template, series or list. Moving or repairing rows that already exist because the shape changed is allowed; creating rows that ought to be there is not.
2. **Every default is made by a seeder.** Seeders live in `src/server/seeders/`, one per subject, each registered once and run in a fixed order by `pnpm db:seed`, which is run after `pnpm db:migrate` on install, on every deployment and in every test database.
3. **A seeder is idempotent, as far as it can be.** It can be run any number of times, at any moment, and the result is the same. It finds each record by a stable natural key (a code, never a generated id) and updates it in place when the shipped default has changed, or creates it when it is missing. It never makes a second copy, never fails because the row exists, and never overwrites what a person has chosen to change (a seeder updates only the fields it owns, and a record marked as edited by a person keeps that edit). Several seeders running at once, or a seeder interrupted halfway, leave nothing half made.
4. **A seeder owns the system's rows, and the system keeps them true.** Where a default record mirrors something a person maintains (the company dimension value follows the company's setup), the seeder creates it and the same server code that saves the person's change keeps it in step, in the same transaction. Nothing is copied by hand and nothing goes stale.
5. **Tests.** Every seeder has a test that runs it twice and finds the same rows, runs it after a shipped default changed and finds the row updated and not duplicated, and runs it after a person's edit and finds the edit kept. `src/server/db/migrations-no-data.test.ts` fails the build when a migration numbered after 0334 inserts rows.
6. **Old migrations.** The migrations before 0335 that insert rows (named in the test's list) are known gaps. They are not copied, and each is moved to a seeder in the change that touches that subject. The list only shrinks.
