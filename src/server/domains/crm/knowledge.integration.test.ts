import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** The knowledge base against a real database, in companies of their own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM knowledge base (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const SUMMARY = 'How to reset a password for your account on our shop, step by step, in a few minutes.';
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Kb ${tag()}`, tradingName: 'Kb', email: 'kb@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const input = (over: Record<string, unknown> = {}) => ({ title: `Reset ${tag()}`, summary: SUMMARY, body: '## Steps\n\nOpen the page.\n\n- Enter your email\n- Follow the link', categoryId: null, audience: 'staff', reviewOn: null, ...over }) as never;
  const make = async (over: Record<string, unknown> = {}) => {
    const k = await import('./knowledge');
    return await k.createArticle(db, co, 'u1', input(over));
  };
  const row = async (id: string) => (await db.select().from(schema.crmArticles).where(eq(schema.crmArticles.id, id)))[0];

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    await c.companySettings.ensureSeeded();
    co = await company();
    rival = await company();
  });
  afterAll(async () => {
    for (const id of [co, rival]) await db.delete(schema.companySettings).where(eq(schema.companySettings.id, id)).catch(() => undefined);
  });

  it('keeps categories apart by name and gives each an address', async () => {
    const k = await import('./knowledge');
    await k.addCategory(db, co, 'Delivery & returns');
    await expect(k.addCategory(db, co, ' delivery & RETURNS ')).rejects.toThrow(/already a category/);
    const [cat] = await k.listCategories(db, co);
    expect(cat).toMatchObject({ name: 'Delivery & returns', slug: 'delivery-returns', isActive: true });
    await k.setCategoryActive(db, co, cat?.id ?? '', false);
    expect((await k.listCategories(db, co))[0]?.isActive).toBe(false);
    await expect(k.setCategoryActive(db, rival, cat?.id ?? '', true)).rejects.toThrow(/could not be found/);
    await expect(k.createArticle(db, rival, 'u1', input({ categoryId: cat?.id }))).rejects.toThrow(/category could not be found/);
  });

  it('writes an article as a draft with its first version and an address from its title, and the same title gets another address', async () => {
    const id = await make({ title: 'How do I reset my password?' });
    const again = await make({ title: 'How do I reset my password?' });
    expect((await row(id))).toMatchObject({ slug: 'how-do-i-reset-my-password', status: 'draft', currentVersion: 1 });
    expect((await row(again))?.slug).toBe('how-do-i-reset-my-password-2');
    const k = await import('./knowledge');
    expect((await k.articleVersions(db, co, id)).map((v) => v.version)).toEqual([1]);
    await expect(k.articleVersions(db, rival, id)).rejects.toThrow(/could not be found/);
  });

  it('keeps every save as a version that cannot be changed, refuses a stale save, and can go back to an earlier version without losing any', async () => {
    const k = await import('./knowledge');
    const id = await make({ title: `Versions ${tag()}`, body: 'First words.' });
    await k.updateArticle(db, co, 'u2', id, input({ title: 'Versions renamed', body: 'Second words.' }), 1);
    await expect(k.updateArticle(db, co, 'u3', id, input({ body: 'Late words.' }), 1)).rejects.toThrow(/Someone else/);
    expect((await row(id))).toMatchObject({ currentVersion: 2, body: 'Second words.', title: 'Versions renamed' });
    await k.restoreVersion(db, co, 'u1', id, 1);
    expect((await row(id))).toMatchObject({ currentVersion: 3, body: 'First words.' });
    expect((await k.articleVersions(db, co, id)).map((v) => v.version)).toEqual([3, 2, 1]);
    await expect(db.update(schema.crmArticleVersions).set({ body: 'x' }).where(eq(schema.crmArticleVersions.articleId, id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await expect(k.restoreVersion(db, co, 'u1', id, 99)).rejects.toThrow(/could not be found/);
    await expect(k.updateArticle(db, rival, 'u1', id, input(), undefined)).rejects.toThrow(/could not be found/);
  });

  it('publishes a public article only with a summary of the right length, keeps that rule on later edits, and a staff article needs none', async () => {
    const k = await import('./knowledge');
    const bad = await make({ audience: 'public', summary: 'Too short.' });
    await expect(k.setArticleStatus(db, co, bad, 'published')).rejects.toThrow(/70 to 160/);
    const good = await make({ audience: 'public' });
    await k.setArticleStatus(db, co, good, 'published');
    expect((await row(good))?.status).toBe('published');
    expect((await row(good))?.publishedAt).not.toBeNull();
    await expect(k.updateArticle(db, co, 'u1', good, input({ audience: 'public', summary: 'Now too short.' }), undefined)).rejects.toThrow(/70 to 160/);
    const staff = await make({ summary: null });
    await k.setArticleStatus(db, co, staff, 'published');
    expect((await row(staff))?.status).toBe('published');
    await k.setArticleStatus(db, co, good, 'draft');
    expect((await row(good))).toMatchObject({ status: 'draft', publishedAt: null });
    await k.setArticleStatus(db, co, good, 'archived');
    await expect(k.updateArticle(db, co, 'u1', good, input(), undefined)).rejects.toThrow(/archived/);
    await expect(k.setArticleStatus(db, rival, good, 'draft')).rejects.toThrow(/could not be found/);
  });

  it('shows the public only what is published and public, never a draft, a staff article or another company’s', async () => {
    const k = await import('./knowledge');
    const t = tag();
    const pub = await make({ title: `Public ${t}`, audience: 'public' });
    await make({ title: `Draft ${t}`, audience: 'public' });
    const staff = await make({ title: `Staff ${t}` });
    await k.setArticleStatus(db, co, pub, 'published');
    await k.setArticleStatus(db, co, staff, 'published');
    const list = await k.publicArticles(db, co, { query: t });
    expect(list.map((a) => a.title)).toEqual([`Public ${t}`]);
    expect((await k.publicArticle(db, co, `public-${t}`))?.title).toBe(`Public ${t}`);
    expect(await k.publicArticle(db, co, `staff-${t}`)).toBeNull();
    expect(await k.publicArticle(db, co, `draft-${t}`)).toBeNull();
    expect(await k.publicArticle(db, rival, `public-${t}`)).toBeNull();
    expect(await k.publicArticle(db, co, 'x'.repeat(200))).toBeNull();
  });

  it('counts one answer from each person, moves it when they change their mind, and refuses an unpublished article', async () => {
    const k = await import('./knowledge');
    const id = await make({ audience: 'public' });
    await expect(k.vote(db, id, 'v:one', true)).rejects.toThrow(/could not be found/);
    await k.setArticleStatus(db, co, id, 'published');
    await k.vote(db, id, 'v:one', true);
    await k.vote(db, id, 'v:one', true);
    await k.vote(db, id, 'v:two', false);
    expect(await row(id)).toMatchObject({ helpfulYes: 1, helpfulNo: 1 });
    await k.vote(db, id, 'v:two', true);
    expect(await row(id)).toMatchObject({ helpfulYes: 2, helpfulNo: 0 });
    await k.vote(db, id, 'v:one', false);
    expect(await row(id)).toMatchObject({ helpfulYes: 1, helpfulNo: 1 });
    expect(k.visitorVoter('10.0.0.1', id)).toBe(k.visitorVoter('10.0.0.1', id));
    expect(k.visitorVoter('10.0.0.1', id)).not.toBe(k.visitorVoter('10.0.0.2', id));
    expect(k.visitorVoter('10.0.0.1', id)).not.toContain('10.0.0.1');
  });

  it('suggests the closest published articles for some words, best first, and nothing for words too short', async () => {
    const k = await import('./knowledge');
    const t = tag();
    const a = await make({ title: `Torn bags on delivery ${t}`, summary: SUMMARY, body: 'What to do when the bags arrive torn.' });
    const b = await make({ title: `Opening hours ${tag()}`, body: 'When the shop is open.' });
    await k.setArticleStatus(db, co, a, 'published');
    await k.setArticleStatus(db, co, b, 'published');
    const found = await k.suggestArticles(db, co, `Torn bags on delivery ${t}`);
    expect(found[0]?.id).toBe(a);
    expect(found.map((x) => x.id)).not.toContain(b);
    expect(await k.suggestArticles(db, co, 'ab')).toEqual([]);
    expect(await k.suggestArticles(db, rival, `Torn bags on delivery ${t}`)).toEqual([]);
  });

  it('notes an article used on a case once, writes it to the customer’s history, and reports which articles solved cases', async () => {
    const k = await import('./knowledge');
    const { listCaseTypes, listPriorities, listQueues } = await import('./case-setup');
    const id = await make({ title: `Solver ${tag()}` });
    await k.setArticleStatus(db, co, id, 'published');
    const [cust] = await db.insert(schema.customers).values({ companyId: co, number: `KB-${tag()}`, name: 'Kb customer', accountType: 'cash' }).returning();
    const [types, priorities, queues] = await Promise.all([listCaseTypes(db, co), listPriorities(db, co), listQueues(db, co)]);
    const values = { companyId: co, customerId: cust?.id ?? '', subject: 'A case', typeId: types[0]?.id ?? '', priorityId: priorities[0]?.id ?? '', queueId: queues[0]?.id ?? '', createdBy: 'u' };
    const [open] = await db.insert(schema.crmCases).values({ ...values, number: `CAS-${tag()}` }).returning();
    const [done] = await db.insert(schema.crmCases).values({ ...values, number: `CAS-${tag()}` }).returning();
    const resolution = (await db.insert(schema.crmResolutionCodes).values({ companyId: co, name: `Fixed ${tag()}` }).returning())[0];
    await db.update(schema.crmCases).set({ status: 'resolved', resolutionCodeId: resolution?.id ?? null }).where(eq(schema.crmCases.id, done?.id ?? ''));
    await k.noteArticleOnCase(db, co, 'u1', id, open?.id ?? '');
    await k.noteArticleOnCase(db, co, 'u1', id, open?.id ?? '');
    await k.noteArticleOnCase(db, co, 'u1', id, done?.id ?? '');
    const result = (await k.articleResults(db, co)).find((r) => r.id === id);
    expect(result).toMatchObject({ used: 2, solved: 1 });
    const { customerTimeline } = await import('./timeline');
    expect((await customerTimeline(db, co, cust?.id ?? '')).rows.filter((r) => r.kind === 'case.article_used')).toHaveLength(2);
    const draft = await make();
    await expect(k.noteArticleOnCase(db, co, 'u1', draft, open?.id ?? '')).rejects.toThrow(/could not be found/);
    await expect(k.noteArticleOnCase(db, co, 'u1', id, randomUUID())).rejects.toThrow(/case could not be found/);
  });

  it('lists and counts articles, with the ones due to be read again, and pages newest changed first', async () => {
    const k = await import('./knowledge');
    const { readArticleFilter } = await import('@/lib/crm-knowledge');
    const t = tag();
    const due = await make({ title: `Due ${t}`, reviewOn: '2027-01-01' });
    await k.setArticleStatus(db, co, due, 'published');
    await make({ title: `Later ${t}`, reviewOn: '2099-01-01' });
    for (let n = 0; n < 32; n += 1) await make({ title: `Page ${t} ${String(n).padStart(2, '0')}` });
    const f = readArticleFilter({ query: t });
    const first = await k.listArticles(db, co, f, '2027-06-01', null);
    expect(first.rows).toHaveLength(30);
    expect((await k.listArticles(db, co, f, '2027-06-01', first.next)).rows).toHaveLength(4);
    expect(await k.articleTotals(db, co, f, '2027-06-01')).toMatchObject({ count: 34, published: 1, reviewDue: 1 });
    expect((await k.listArticles(db, co, readArticleFilter({ query: t, reviewDue: true }), '2027-06-01', null)).rows.map((r) => r.title)).toEqual([`Due ${t}`]);
  });

  it('takes a vote over the web route and refuses an article that is not public', async () => {
    const route = await import('../../../../app/api/help/articles/[slug]/vote/route');
    const k = await import('./knowledge');
    const shop = await c.companySettings.ensureSeeded();
    const t = tag();
    const id = await k.createArticle(db, shop.id, 'u1', input({ title: `Route ${t}`, audience: 'public' }));
    const slug = `route-${t}`;
    const post = async (body: unknown, ip = `10.3.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`) => await route.POST(new Request('http://x/api/help/articles/x/vote', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }), { params: Promise.resolve({ slug }) });
    expect((await post({ helpful: true })).status).toBe(404);
    await k.setArticleStatus(db, shop.id, id, 'published');
    expect((await post({ helpful: 'yes' })).status).toBe(400);
    expect((await post({ helpful: true }, '10.9.9.9')).status).toBe(200);
    expect((await post({ helpful: true }, '10.9.9.9')).status).toBe(200);
    expect(await row(id)).toMatchObject({ helpfulYes: 1, helpfulNo: 0 });
  });
});
