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

## No scrolling where space allows, and an experience people remember (permanent, strict, nothing ranks above it)

A person does not scroll to fill in a form or finish a task: lay fields out in columns, make every card as wide as its neighbours, size dialogs to what is in them, and check the screen at 1280 by 720 and 390 wide before calling it done. Every screen must also be one people remember: obvious next step, right defaults, choices from the company's own lists, nothing lost. No shortcut, no exception, no deadline outranks this. The full rule is section 19 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## No input is trusted until it has been checked (permanent, strict)

No value from a person, a phone, a browser, a device, a file or another system is believed on its own, not even one, offline work included. A typed M-Pesa code, an amount, a price, an id or a flag is a claim until the server has checked it against something it can verify. See section 17 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md).

## Nothing machine-made (read before writing any screen text, document or message)

Everything built here must read as written by a careful person for another person: no filler, no internal jargon on screens, no repeated information, no marketing tone, no banners for ordinary results. The full rule is section 14 of [`docs/PROJECT_RULES.md`](docs/PROJECT_RULES.md) and is permanent.
