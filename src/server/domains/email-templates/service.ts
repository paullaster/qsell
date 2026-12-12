import { and, desc, eq, inArray } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { emailTemplateRevisions, emailTemplates, users } from '@/server/db/drizzle/schema';
import { problemWith, renderTemplate } from '@/lib/email-templates/engine';
import { EMAIL_TEMPLATES, defaultContent, sampleValues, templateOf, variablesOf } from '@/lib/email-templates/registry';
import { renderContent, type EmailTable } from '@/lib/email-templates/render';
import { FIELD_KEYS, FIELD_LABELS, type FieldKey, type TemplateContent, type TemplateDefinition } from '@/lib/email-templates/types';
import { drawMessage, type ComposedEmail } from './message';

/** A refusal to show the person who made the request, in words they can act on. */
export class TemplateError extends Error {}

const LIMITS: Record<FieldKey, number> = { subject: 200, heading: 200, greeting: 200, body: 5000, cta: 80, footer: 600 };

export interface TemplateListItem {
  key: string;
  domain: string;
  name: string;
  when: string;
  customised: boolean;
  changedAt: string | null;
}

export interface TemplateDetail {
  key: string;
  domain: string;
  name: string;
  when: string;
  adds: string | null;
  fields: FieldKey[];
  variables: { key: string; label: string; sample: string }[];
  defaults: TemplateContent;
  content: TemplateContent;
  version: number;
  customised: boolean;
  changedAt: string | null;
}

export interface TemplateRevision {
  id: number;
  version: number;
  kind: 'edit' | 'restore';
  changedBy: string;
  changedAt: string;
  content: Partial<Record<FieldKey, string>>;
}

export interface TemplatePreview {
  subject: string;
  html: string;
  text: string;
}

const onlyFields = (raw: unknown): Partial<Record<FieldKey, string>> => {
  const out: Partial<Record<FieldKey, string>> = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const field of FIELD_KEYS) {
    const value = (raw as Record<string, unknown>)[field];
    if (typeof value === 'string') out[field] = value;
  }
  return out;
};

/**
 * The words of every email, kept per company over the defaults in the registry. A template that was never edited has no row and says its
 * default. Edits are checked here (the browser's checking is for convenience only), written with a version so two people do not overwrite
 * each other, and kept in an append-only history.
 */
export class EmailTemplateService {
  constructor(private readonly db: DrizzleDb) {}

  private async row(companyId: string, key: string): Promise<typeof emailTemplates.$inferSelect | null> {
    const [row] = await this.db.select().from(emailTemplates).where(and(eq(emailTemplates.companyId, companyId), eq(emailTemplates.templateKey, key)));
    return row ?? null;
  }

  private mergeOver(def: TemplateDefinition, stored: Record<string, string> | null): TemplateContent {
    const content = defaultContent(def);
    if (stored === null) return content;
    for (const [field, value] of Object.entries(onlyFields(stored))) if (def.fields.includes(field as FieldKey)) content[field as FieldKey] = value;
    return content;
  }

  /** What the template says now: the company's words over the defaults. */
  async contentOf(companyId: string, key: string): Promise<TemplateContent> {
    const def = templateOf(key);
    if (def === null) throw new TemplateError('That email is not one we send.');
    const row = await this.row(companyId, key);
    return this.mergeOver(def, row === null ? null : row.content);
  }

  async list(companyId: string): Promise<TemplateListItem[]> {
    const rows = await this.db.select().from(emailTemplates).where(eq(emailTemplates.companyId, companyId));
    const byKey = new Map(rows.map((r) => [r.templateKey, r]));
    return EMAIL_TEMPLATES.map((t) => {
      const row = byKey.get(t.key);
      const changed = row !== undefined && Object.keys(onlyFields(row.content)).length > 0;
      return { key: t.key, domain: t.domain, name: t.name, when: t.when, customised: changed, changedAt: changed ? row.updatedAt.toISOString() : null };
    });
  }

  async detail(companyId: string, key: string): Promise<TemplateDetail | null> {
    const def = templateOf(key);
    if (def === null) return null;
    const row = await this.row(companyId, key);
    const changed = row !== null && Object.keys(onlyFields(row.content)).length > 0;
    return {
      key: def.key,
      domain: def.domain,
      name: def.name,
      when: def.when,
      adds: def.adds ?? null,
      fields: [...def.fields],
      variables: variablesOf(def),
      defaults: defaultContent(def),
      content: this.mergeOver(def, row === null ? null : row.content),
      version: row?.version ?? 0,
      customised: changed,
      changedAt: changed ? row.updatedAt.toISOString() : null,
    };
  }

  /** Says what is wrong with what was typed, or null when it can be saved. */
  check(def: TemplateDefinition, content: Partial<Record<FieldKey, string>>): string | null {
    const allowed = variablesOf(def).map((v) => v.key);
    for (const field of def.fields) {
      const text = content[field];
      if (text === undefined) continue;
      if (text.length > LIMITS[field]) return `${FIELD_LABELS[field].label} is too long. Keep it under ${String(LIMITS[field])} characters.`;
      const problem = problemWith(text, allowed);
      if (problem !== null) return `${FIELD_LABELS[field].label}: ${problem}`;
    }
    const values = sampleValues(def);
    const shown = (field: FieldKey): string => {
      const out = renderTemplate(content[field] ?? def.defaults[field], values);
      return out.ok ? out.text.trim() : '';
    };
    if (def.fields.includes('subject') && shown('subject') === '') return 'The subject cannot be empty: a message without one looks like spam.';
    const needsWords = def.fields.includes('heading') || def.fields.includes('body');
    if (needsWords && def.defaults.heading.trim() + def.defaults.body.trim() !== '' && shown('heading') === '' && shown('body') === '') return 'Give the message a heading or some words.';
    return null;
  }

  /** Saves the company's words. Only the parts that differ from the originals are kept; nothing differing means the original. */
  async save(companyId: string, userId: string, key: string, input: { content: unknown; expectedVersion: number }): Promise<TemplateDetail> {
    const def = templateOf(key);
    if (def === null) throw new TemplateError('That email is not one we send.');
    const typed = onlyFields(input.content);
    const unknown = Object.keys((typeof input.content === 'object' && input.content !== null ? input.content : {}) as Record<string, unknown>).filter((f) => !def.fields.includes(f as FieldKey));
    if (unknown.length > 0) throw new TemplateError('This email does not have that part to change.');
    const problem = this.check(def, typed);
    if (problem !== null) throw new TemplateError(problem);
    const changes: Record<string, string> = {};
    for (const field of def.fields) {
      const text = typed[field];
      if (text !== undefined && text !== def.defaults[field]) changes[field] = text;
    }
    await this.write(companyId, userId, key, changes, input.expectedVersion, Object.keys(changes).length === 0 ? 'restore' : 'edit');
    const saved = await this.detail(companyId, key);
    if (saved === null) throw new TemplateError('That email is not one we send.');
    return saved;
  }

  async restore(companyId: string, userId: string, key: string, expectedVersion: number): Promise<TemplateDetail> {
    if (templateOf(key) === null) throw new TemplateError('That email is not one we send.');
    await this.write(companyId, userId, key, {}, expectedVersion, 'restore');
    const saved = await this.detail(companyId, key);
    if (saved === null) throw new TemplateError('That email is not one we send.');
    return saved;
  }

  private async write(companyId: string, userId: string, key: string, changes: Record<string, string>, expectedVersion: number, kind: 'edit' | 'restore'): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(emailTemplates).where(and(eq(emailTemplates.companyId, companyId), eq(emailTemplates.templateKey, key))).for('update');
      const version = current?.version ?? 0;
      if (version !== expectedVersion) throw new TemplateError('Someone else changed this email while you were editing. Reload it to see their words, then make your change again.');
      const next = version + 1;
      if (current === undefined) {
        if (Object.keys(changes).length === 0) return;
        await tx.insert(emailTemplates).values({ companyId, templateKey: key, content: changes, version: next, updatedBy: userId });
      } else {
        await tx.update(emailTemplates).set({ content: changes, version: next, updatedBy: userId, updatedAt: new Date() }).where(eq(emailTemplates.id, current.id));
      }
      await tx.insert(emailTemplateRevisions).values({ companyId, templateKey: key, version: next, content: changes, kind, changedBy: userId });
    });
  }

  async revisions(companyId: string, key: string, limit = 20): Promise<TemplateRevision[]> {
    const rows = await this.db.select().from(emailTemplateRevisions).where(and(eq(emailTemplateRevisions.companyId, companyId), eq(emailTemplateRevisions.templateKey, key))).orderBy(desc(emailTemplateRevisions.id)).limit(limit);
    const ids = [...new Set(rows.map((r) => r.changedBy))].filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    const names = new Map((ids.length === 0 ? [] : await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.name]));
    return rows.map((r) => ({ id: r.id, version: r.version, kind: r.kind === 'restore' ? 'restore' : 'edit', changedBy: names.get(r.changedBy) ?? 'Someone on the team', changedAt: r.changedAt.toISOString(), content: onlyFields(r.content) }));
  }

  /** What a message would look like with example values, for the screen to show while someone is typing. */
  preview(key: string, content: unknown, tradingName: string): TemplatePreview {
    const def = templateOf(key);
    if (def === null) throw new TemplateError('That email is not one we send.');
    const typed = onlyFields(content);
    const values = { ...sampleValues(def), tradingName };
    const parts = renderContent(def, typed, values);
    const message: ComposedEmail = drawMessage(parts, { actionUrl: parts.cta.trim() === '' ? '' : 'https://example.co.ke/open', details: def.adds === undefined ? [] : [['Added by the system', def.adds]] });
    return message;
  }

  /** The rendered parts of a message, for a sender that draws the message itself. */
  async parts(companyId: string, key: string, vars: Record<string, string>): Promise<TemplateContent> {
    const def = templateOf(key);
    if (def === null) throw new TemplateError(`There is no email template called ${key}.`);
    return renderContent(def, await this.contentOf(companyId, key), vars);
  }

  /** The message to send: the company's words, or the original wording when none were chosen. */
  async compose(companyId: string, input: { key: string; vars: Record<string, string>; actionUrl?: string; details?: readonly (readonly [string, string])[]; table?: EmailTable }): Promise<ComposedEmail> {
    const def = templateOf(input.key);
    if (def === null) throw new TemplateError(`There is no email template called ${input.key}.`);
    const parts = renderContent(def, await this.contentOf(companyId, input.key), input.vars);
    return drawMessage(parts, { actionUrl: input.actionUrl ?? '', details: input.details, ...(input.table === undefined ? {} : { table: input.table }) });
  }
}
