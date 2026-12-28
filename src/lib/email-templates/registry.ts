import { ACCOUNT_TEMPLATES, CRM_TEMPLATES, INVOICE_TEMPLATES, NEWSLETTER_TEMPLATES, OPERATIONS_TEMPLATES, QUOTE_TEMPLATES, SHOP_TEMPLATES } from './defs/core';
import { DELIVERY_TEMPLATES } from './defs/delivery';
import { VENDOR_TEMPLATES } from './defs/vendors';
import { GLOBAL_VARIABLES, type EmailDomain, type TemplateContent, type TemplateDefinition, type TemplateVariable } from './types';

/**
 * Every email the system sends, in one list. A new email is not finished until it is here (docs/PROJECT_RULES.md, section 15):
 * add its definition to the file of its domain, send it through `composeEmail`, and the Templates screen shows it.
 */
export const EMAIL_TEMPLATES: readonly TemplateDefinition[] = [
  ...ACCOUNT_TEMPLATES,
  ...SHOP_TEMPLATES,
  ...QUOTE_TEMPLATES,
  ...INVOICE_TEMPLATES,
  ...DELIVERY_TEMPLATES,
  ...VENDOR_TEMPLATES,
  ...NEWSLETTER_TEMPLATES,
  ...OPERATIONS_TEMPLATES,
  ...CRM_TEMPLATES,
];

const BY_KEY = new Map(EMAIL_TEMPLATES.map((t) => [t.key, t]));

export const templateOf = (key: string): TemplateDefinition | null => BY_KEY.get(key) ?? null;
export const isTemplateKey = (key: unknown): key is string => typeof key === 'string' && BY_KEY.has(key);

export const templatesIn = (domain: EmailDomain): TemplateDefinition[] => EMAIL_TEMPLATES.filter((t) => t.domain === domain);

/** The values a template may use: its own and the ones every template has. */
export const variablesOf = (def: TemplateDefinition): TemplateVariable[] => [...GLOBAL_VARIABLES, ...def.variables];

/** Example values for the preview. */
export function sampleValues(def: TemplateDefinition): Record<string, string> {
  return Object.fromEntries(variablesOf(def).map((v) => [v.key, v.sample]));
}

export const defaultContent = (def: TemplateDefinition): TemplateContent => ({ ...def.defaults });
