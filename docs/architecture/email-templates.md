# Email templates

Every email the system sends is a template a person with the **Email templates** permission can change (docs/PROJECT_RULES.md, section 15). This note is for the person adding or changing an email.

## Shape

- **Registry** (`src/lib/email-templates/defs/*.ts`, joined in `registry.ts`): one definition per email with its key, domain, name, when it is sent, the parts a person can change (`subject`, `heading`, `greeting`, `body`, `cta`, `footer`), the values it offers (each with a plain label and a sample) and its default wording. The default is the wording the email had before it was a template.
- **Language** (`engine.ts`): `{{value}}`, `{{#if value}}…{{else}}…{{/if}}`, `{{#unless value}}…{{/unless}}`. Values are plain text; the message drawer escapes them. A value a template does not offer is refused when saved.
- **Storage**: `email_templates` holds only the parts a company changed, with a version; `email_template_revisions` is the append-only history (a trigger refuses change or delete). A template with no row says its default.
- **Service** (`src/server/domains/email-templates/service.ts`): list, detail, save (checked, versioned, one transaction), restore, history, preview and compose.
- **The door** (`compose.ts`): `composeEmail({ key, vars, actionUrl, details })` returns `{ subject, html, text }`. The sender adds the addressing, sender and attachments and calls `email.send`.
- **Rows under the words** (`details`: label and value) come from the sender, not from the template. The registry's `adds` text names them for the editor.

## Adding an email

1. Add a definition to the file of its domain in `src/lib/email-templates/defs/` (or a new domain in `types.ts`).
2. Work out the values in the sender, and call `composeEmail` with the key. Never build a subject or body in the sender.
3. Add the sender to the tests. A sender with no database in its test mocks `@/server/domains/email-templates/compose` with `testing.ts`.
4. Describe it in the implementor guide (guide 13, Email, Templates).

`enforcement.test.ts` fails the build when a file sends mail without going through the templates module, when a key is not registered, or when a registered template is never used.

## Not templates

Text messages, browser alerts and PDFs are not emails and are not covered. Who receives an email is Settings, Email, Routing.
