import { renderTemplate } from './engine';
import { templateOf } from './registry';
import { FIELD_KEYS, type TemplateContent, type TemplateDefinition } from './types';

/** The label and value rows a message shows in a box under its words. They come from the system, never from the template. */
export type DetailRows = readonly (readonly [label: string, value: string])[];

/** Lines the system adds under the words as a table of their own: each column has a name, and the rows are plain text. */
export interface EmailTable {
  columns: readonly { label: string; align: 'left' | 'right' }[];
  rows: readonly (readonly string[])[];
}

/** What a sender gives the templates module: which template, and the values to put in it. */
export interface TemplateInput {
  key: string;
  vars: Record<string, string>;
  details?: DetailRows;
  table?: EmailTable;
}

/**
 * Renders every part of a message from the content to use and the values. A part that cannot be rendered (it should never get this
 * far, because a template is checked when saved) falls back to the original wording, so a mail is never sent with a hole in it.
 */
export function renderContent(def: TemplateDefinition, content: Partial<TemplateContent>, vars: Readonly<Record<string, string>>): TemplateContent {
  const out = { ...def.defaults };
  for (const field of FIELD_KEYS) {
    const source = content[field] ?? def.defaults[field];
    const chosen = renderTemplate(source, vars);
    out[field] = chosen.ok ? chosen.text : (() => { const original = renderTemplate(def.defaults[field], vars); return original.ok ? original.text : ''; })();
  }
  return out;
}

/** The message as the system words it before anyone changes it. */
export function renderOriginal(key: string, vars: Readonly<Record<string, string>>): TemplateContent {
  const def = templateOf(key);
  if (def === null) throw new Error(`There is no email template called ${key}.`);
  return renderContent(def, {}, vars);
}

/** What a sender works out for one email: the template, the values for it and the rows under the words. The wording is the template's. */
export interface EmailParts extends TemplateInput {
  details: DetailRows;
}

/** The email as its parts would read with the original wording. Used by tests and by anything that wants to show the wording the system started with. */
export function originalOf(parts: EmailParts): TemplateContent & { details: DetailRows } {
  return { ...renderOriginal(parts.key, parts.vars), details: parts.details };
}
