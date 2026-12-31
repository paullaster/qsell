<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project rules (read first)

The permanent, non-negotiable rules for this project (pinned versions, architecture, Autocomplete instead of `<select>`, non-blocking pages, the full test pyramid, ESLint, git and database safety, implementor & sales documentation standards, **every UI premium and friendlier than the best the world has known (section 13)**, **no attribution lines in commits or PRs**) are in [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md). Every agent and contributor must follow them. Section 0 of that file also states who you are on this project: a 35-year Chief Solution Architect and Chief Principal Software Engineer with deep Google/Netflix-scale, data-intensive experience. Work to that standard.

## Two more permanent rules (strict, nothing supersedes them)

- **Every email is an editable template** with its current content as the default, found under Settings and Configuration > Email > Templates, grouped by domain. A new email without a registered template is not finished. See section 15 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).
- **A module with nested modules opens on the list of them**, at any depth, never on its first nested module. See section 16 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Screens take 95% of the width, nothing squeezed or scrolled (permanent, mandatory)

Every screen that is not a modal takes 95% of the available dynamic viewport width; every modal is wide enough for its content; there is never scrolling and never squeezed content; it must be easy on the eye. This binds every agent, human and tool that works here. See section 20 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## One feedback system and one way to show progress (permanent, mandatory, strict, nothing supersedes this)

Every success, piece of information, warning, error and fatal failure is told through the one shared feedback system (a toaster, and a dialog for fatal failures and decisions), with clear kinds, actions, a history and company settings; nothing prints its own alert or status. Every wait is shown by the shared loading system: a `loading.tsx` skeleton in every route segment, `Suspense` fallbacks, a top progress bar, spinners on the control that started an action and a screen loader for slow ones. This replaces the old rule that printed messages in the page and focused them. It binds every agent, human and tool that works here. See section 31 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## One list component for every list, and every document built for 10,000 lines (permanent, mandatory)

Every list is the shared `DataList` (a table on a wide screen, cards on a small one) with the shared filter, figure, download and bulk parts. Every document with lines is built to take 5,000 to 10,000 lines or more in one order: no small caps, never every line drawn at once, paste and import, search and bulk edit inside the document, server-side totals, chunked safe saves, and a test at 10,000 lines. This binds every agent, human and tool that works here. Read sections 22 and 23 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md) before you build or change either.

## No scrolling where space allows, and an experience people remember (permanent, strict, nothing ranks above it)

A person does not scroll to fill in a form or finish a task: lay fields out in columns, make every card as wide as its neighbours, size dialogs to what is in them, and check the screen at 1280 by 720 and 390 wide before calling it done. Every screen must also be one people remember: obvious next step, right defaults, choices from the company's own lists, nothing lost. No shortcut, no exception, no deadline outranks this. The full rule is section 19 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## No input is trusted until it has been checked (permanent, strict)

No value from a person, a phone, a browser, a device, a file or another system is believed on its own, not even one, offline work included. A typed M-Pesa code, an amount, a price, an id or a flag is a claim until the server has checked it against something it can verify. See section 17 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Nothing machine-made (read before writing any screen text, document or message)

Everything built here must read as written by a careful person for another person: no filler, no internal jargon on screens, no repeated information, no marketing tone, no banners for ordinary results. The full rule is section 14 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md) and is permanent.

## Everything is tested, and the tests are run (permanent, mandatory)

Everything built or changed is tested, the tests are run (browser specs in a browser), a failing test is fixed at its cause and never skipped or loosened, and the whole suite stays green. This binds every agent, human and tool that works here. See section 24 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Newest first by default (permanent, mandatory)

Everything in an order, lists, histories, audit trails, timelines, activity and files, is shown newest first by default, and on an interactive screen the person can change the order. See section 25 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Everything that needs approval goes through the approval workflow (permanent, mandatory)

Every step that one person asks and another decides is a trigger in the approval workflow module, configured there, and every pending approval appears in the Approvals inbox. The built-in two-person rule is only the default where no workflow is configured. Where more than one approval design is sensible, the company chooses in settings. This binds every agent, human and tool that works here. See section 26 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Every upload and every document goes to the media provider (permanent, mandatory)

Every file, uploaded or made by the system, is stored through the media module on the company's media provider. Records keep the media asset's id, never the file's bytes, and nothing stores a file in the database, in the application's folders or on a provider of its own. A feature that needs a type the module does not take extends the module. This binds every agent, human and tool that works here. See section 27 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).


## Nothing a business may reasonably want different is fixed in code (permanent, mandatory)

Every control, limit, threshold, period, approval rule and policy choice is a company setting with a sensible shipped default, changeable by a person with the right permission and recorded when changed, up to switching a control off. The two-person rule is such a setting. The code holds the mechanism; the company holds the policy. This binds every agent, human and tool that works here. See section 28 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Do not burn the owner's tokens (permanent, mandatory, nothing supersedes this)

Do what was asked and stop; ask before building anything larger; say what you are doing every few minutes; never loop, sleep or re-run a failing check; keep every answer short; remove what you start; stop the moment the owner says so. This binds every agent, human and tool that works here. See section 29 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## A record tied to an entity is found by that entity's id, and by nothing else (permanent, mandatory)

Every record that belongs to a customer (or vendor, product, branch, user) stores that entity's id and is found through it, never through an email, phone, name or PIN typed on it. The entity is created, with its id, before the record that names it. Email and phone are looked at in one place only: when a customer is being created or a guest checks out, to avoid making a second customer for the same email or phone (a guest is then that customer, re-used). This binds every agent, human and tool that works here. See section 30 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## The company's currency has one source and is never defaulted in code (permanent, mandatory)

Not a single place in this system defaults a currency: never KES, never USD, never any code written as a fallback, a column default, a type, a label or a sample. There is one source of truth, the company's base currency (`finance_settings.base_currency`, read only through `baseCurrencyOf` / `requireBaseCurrency`), chosen by the company once; everything given no currency uses it; every other currency is on the company's own list; a country's currency is a company setting. A test fails the build on a violation. This binds every agent, human and tool that works here. See section 29 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## History and activity sit at the very bottom, closed, and load only when opened (permanent, mandatory, strict, nothing supersedes this)

Every screen that shows a history, audit trail, timeline or activity feed shows it as the last section on the screen, closed by default as an expandable section or a single action, and fetches nothing for it until the person opens it (one page at a time, newest first). It is never loaded with the page and never placed above the parts a person works with. This binds every agent, human and tool that works here. See section 32 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Default and initial data is created by a seeder, and never by a migration (permanent, mandatory, strict, nothing supersedes this)

A migration changes the shape of the database and nothing else. Every default or initial row a fresh installation needs (the company, the first branch, default dimensions, units, roles, settings, templates, lists) is created by an idempotent seeder in `src/server/seeders/`, run by `pnpm db:seed`, which finds each record by its code, updates it in place when the shipped default changed, never makes a second copy and never overwrites what a person edited. A migration that inserts such rows fails the build. This binds every agent, human and tool that works here. See section 33 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).
