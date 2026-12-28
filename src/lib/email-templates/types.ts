/**
 * What an email template is. Every email the system sends has one of these in the registry (docs/PROJECT_RULES.md, section 15):
 * its words can be changed by a person with permission, and what it says before anyone changes it is the default written here.
 */

export type EmailDomain = 'accounts' | 'shop' | 'quotes' | 'invoices' | 'delivery' | 'vendors' | 'newsletter' | 'operations' | 'crm';

export const EMAIL_DOMAINS: readonly { code: EmailDomain; label: string; hint: string }[] = [
  { code: 'accounts', label: 'Accounts and sign-in', hint: 'Confirming an address, resetting a password, a new account.' },
  { code: 'shop', label: 'Web shop orders', hint: 'What a shopper and your team read about an order, and the reminder about a cart.' },
  { code: 'quotes', label: 'Quotes', hint: 'Quotes sent to customers, quote requests from the web shop and acceptances.' },
  { code: 'invoices', label: 'Invoices', hint: 'The invoice a customer receives by email.' },
  { code: 'delivery', label: 'Delivery and collection', hint: 'Messages as a delivery moves, orders to collect, visits and late deliveries.' },
  { code: 'vendors', label: 'Vendors and purchasing', hint: 'Vendor onboarding, bank changes, requests for quotation, purchase orders, invoices and payments.' },
  { code: 'newsletter', label: 'Newsletter', hint: 'Confirming a subscription and the wording around each newsletter.' },
  { code: 'operations', label: 'Alerts to the team', hint: 'Warnings your own people receive, such as late orders.' },
  { code: 'crm', label: 'Customer service', hint: 'What your team writes to customers from the inbox and from cases.' },
];

/** The parts of a message a person can change. A template lists the ones it uses. */
export type FieldKey = 'subject' | 'heading' | 'greeting' | 'body' | 'cta' | 'footer';
export const FIELD_KEYS: readonly FieldKey[] = ['subject', 'heading', 'greeting', 'body', 'cta', 'footer'];

export const FIELD_LABELS: Record<FieldKey, { label: string; hint: string }> = {
  subject: { label: 'Subject', hint: 'The line shown in the inbox.' },
  heading: { label: 'Heading', hint: 'The large line at the top of the message.' },
  greeting: { label: 'Greeting', hint: 'The first line, for example “Hello Wanjiku,”. Leave empty for none.' },
  body: { label: 'Message', hint: 'The words of the message. A blank line starts a new paragraph.' },
  cta: { label: 'Button', hint: 'The words on the button. Leave empty for no button.' },
  footer: { label: 'Small print', hint: 'The small line at the bottom. Leave empty for none.' },
};

export type TemplateContent = Record<FieldKey, string>;

export interface TemplateVariable {
  key: string;
  /** What it stands for, in plain words. */
  label: string;
  /** An example, used for the preview. */
  sample: string;
}

export interface TemplateDefinition {
  key: string;
  domain: EmailDomain;
  name: string;
  /** When it is sent and to whom, in one sentence. */
  when: string;
  fields: readonly FieldKey[];
  variables: readonly TemplateVariable[];
  /** What the system adds under the message that this screen does not edit (a table of figures, an attachment). */
  adds?: string;
  defaults: TemplateContent;
}

/** Offered in every template without being listed: the shop's own trading name. */
export const GLOBAL_VARIABLES: readonly TemplateVariable[] = [{ key: 'tradingName', label: 'The name of your business', sample: 'Mama Mboga Fresh' }];

export const EMPTY_CONTENT: TemplateContent = { subject: '', heading: '', greeting: '', body: '', cta: '', footer: '' };
