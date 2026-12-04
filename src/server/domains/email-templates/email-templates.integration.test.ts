import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import type * as serviceModule from './service';

/**
 * The words of every email (database): the original wording until it is changed, a change kept with a version and a history nobody can
 * rewrite, a clash between two editors refused, and a message that is sent with the company's own words.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('email templates (database)', () => {
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let service: InstanceType<typeof serviceModule.EmailTemplateService>;
  let TemplateError: typeof serviceModule.TemplateError;
  let companyId: string;
  const who = randomUUID();

  beforeAll(async () => {
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const mod = await import('./service');
    TemplateError = mod.TemplateError;
    service = new mod.EmailTemplateService(db);
    const { getContainer } = await import('@/server/di/container');
    companyId = (await getContainer().companySettings.ensureSeeded()).id;
  });

  // The company's words are shared by every test that reads an email, so what these tests changed is put back when they are done.
  const touched = ['shop_order_placed_customer', 'shop_order_paid_staff', 'delivery_returned', 'vendor_approved', 'vendor_suspended', 'delivery_delivered'];
  afterAll(async () => {
    await db.delete(schema.emailTemplates).where(inArray(schema.emailTemplates.templateKey, touched));
  });

  const vars = { tradingName: 'Acme', firstName: 'Wanjiku', orderNumber: 'ORD-9', payAtDoor: '', onAccount: '', payOnline: 'yes' };

  it('says the original words until someone changes them', async () => {
    const detail = await service.detail(companyId, 'shop_order_paid_customer');
    expect(detail?.customised).toBe(false);
    expect(detail?.version).toBe(0);
    expect(detail?.content).toEqual(detail?.defaults);
    const message = await service.compose(companyId, { key: 'shop_order_paid_customer', vars, actionUrl: 'https://s/track' });
    expect(message.subject).toBe('Payment received for order ORD-9');
    expect(message.text).toContain('Thank you. Your payment for order ORD-9 was received and Acme is getting your order ready.');
  });

  it('keeps only what was changed, sends the new words, and keeps every change in a history', async () => {
    const key = 'shop_order_placed_customer';
    const saved = await service.save(companyId, who, key, { content: { subject: 'Thank you, order {{orderNumber}} is in', body: 'We are on it, {{firstName}}.' }, expectedVersion: 0 });
    expect(saved.version).toBe(1);
    expect(saved.customised).toBe(true);
    const [row] = await db.select().from(schema.emailTemplates).where(eq(schema.emailTemplates.templateKey, key));
    expect(Object.keys(row?.content ?? {}).sort()).toEqual(['body', 'subject']);
    const message = await service.compose(companyId, { key, vars });
    expect(message.subject).toBe('Thank you, order ORD-9 is in');
    expect(message.text).toContain('We are on it, Wanjiku.');
    expect(message.text).toContain('We have your order'); // the heading was not changed
    expect((await service.revisions(companyId, key)).map((r) => r.kind)).toEqual(['edit']);
    expect((await service.list(companyId)).find((t) => t.key === key)?.customised).toBe(true);
  });

  it('refuses a second editor who started from an older version, and keeps the first one’s words', async () => {
    const key = 'shop_order_paid_staff';
    await service.save(companyId, who, key, { content: { heading: 'Money in' }, expectedVersion: 0 });
    await expect(service.save(companyId, who, key, { content: { heading: 'Cash in' }, expectedVersion: 0 })).rejects.toThrow(/Someone else changed/);
    expect((await service.detail(companyId, key))?.content.heading).toBe('Money in');
  });

  it('refuses words that could not be sent and says why', async () => {
    const key = 'delivery_delivered';
    const attempt = (content: Record<string, string>) => service.save(companyId, who, key, { content, expectedVersion: 0 });
    await expect(attempt({ body: 'Delivered to {{address}}.' })).rejects.toThrow(/not offered/);
    await expect(attempt({ body: '{{#if receivedBy}}open' })).rejects.toThrow(/never closed/);
    await expect(attempt({ subject: '   ' })).rejects.toThrow(/subject cannot be empty/);
    await expect(attempt({ heading: '', body: '' })).rejects.toThrow(/heading or some words/);
    await expect(attempt({ body: 'x'.repeat(5001) })).rejects.toThrow(/too long/);
    await expect(service.save(companyId, who, key, { content: { cta2: 'x' }, expectedVersion: 0 })).rejects.toBeInstanceOf(TemplateError);
    await expect(service.save(companyId, who, 'no_such_email', { content: {}, expectedVersion: 0 })).rejects.toThrow(/not one we send/);
    expect((await service.detail(companyId, key))?.customised).toBe(false);
  });

  it('puts the original words back, and records that', async () => {
    const key = 'delivery_returned';
    const first = await service.save(companyId, who, key, { content: { heading: 'Coming back' }, expectedVersion: 0 });
    const back = await service.restore(companyId, who, key, first.version);
    expect(back.customised).toBe(false);
    expect(back.content.heading).toBe(back.defaults.heading);
    expect((await service.revisions(companyId, key)).map((r) => r.kind)).toEqual(['restore', 'edit']);
    const message = await service.compose(companyId, { key, vars: { tradingName: 'Acme', orderNumber: 'ORD-1', firstName: '' } });
    expect(message.text).toContain('We could not deliver, and it is coming back to us');
  });

  it('treats a save that matches the original as going back to it', async () => {
    const key = 'vendor_approved';
    const detail = await service.detail(companyId, key);
    const same = await service.save(companyId, who, key, { content: detail?.defaults ?? {}, expectedVersion: 0 });
    expect(same.customised).toBe(false);
    expect(same.version).toBe(0);
  });

  it('cannot have its history changed or removed', async () => {
    await service.save(companyId, who, 'vendor_suspended', { content: { cta: 'Open my account' }, expectedVersion: 0 });
    await expect(db.update(schema.emailTemplateRevisions).set({ kind: 'edit' })).rejects.toThrow();
    await expect(db.delete(schema.emailTemplateRevisions)).rejects.toThrow();
  });

  it('shows a preview with example values that the system added are named', () => {
    const preview = service.preview('invoice_send', { subject: 'Your {{subjectKind}} from {{tradingName}}' }, 'Acme');
    expect(preview.subject).toBe('Your Tax Invoice from Acme');
    expect(preview.html).toContain('Dear Wanjiku Mwangi,');
    expect(preview.html).toContain('Added by the system');
  });
});
