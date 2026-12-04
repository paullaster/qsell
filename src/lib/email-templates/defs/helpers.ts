import { EMPTY_CONTENT, type EmailDomain, type FieldKey, type TemplateContent, type TemplateDefinition, type TemplateVariable } from '../types';

export const v = (key: string, label: string, sample: string): TemplateVariable => ({ key, label, sample });

const ALL: readonly FieldKey[] = ['subject', 'heading', 'greeting', 'body', 'cta', 'footer'];

/** A template whose parts are all written here; `fields` narrows the ones a person may change. */
export function template(def: {
  key: string;
  domain: EmailDomain;
  name: string;
  when: string;
  variables?: readonly TemplateVariable[];
  fields?: readonly FieldKey[];
  adds?: string;
  defaults: Partial<TemplateContent>;
}): TemplateDefinition {
  return { key: def.key, domain: def.domain, name: def.name, when: def.when, fields: def.fields ?? ALL, variables: def.variables ?? [], adds: def.adds, defaults: { ...EMPTY_CONTENT, ...def.defaults } };
}
