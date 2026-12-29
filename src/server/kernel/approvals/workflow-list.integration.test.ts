import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type * as Schema from '@/server/db/drizzle/schema';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import type { AppContainer } from '@/server/di/container';
import type * as Guard from '@/server/domains/access-control/guard';
import type * as Actions from './actions';
import { required } from '@/lib/values';

/** The workflow list at the size a large business reaches: ten thousand workflows, paged, filtered and counted in the database. */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

const held = new Set<string>(['approvals:manage']);
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<typeof Guard>()),
  requirePermission: async (key: string) => {
    const { AccessDeniedError: Denied } = await import('@/server/domains/access-control/engine');
    if (!held.has(key)) throw new Denied(key, { allowed: false, reason: 'no_permission' } as never);
    return 'workflow-tester';
  },
  canPermission: (key: string) => Promise.resolve(held.has(key)),
}));

const SIZE = 10_000;

describe.skipIf(url === '')('the approval workflow list at 10,000 workflows (database)', () => {
  let db: typeof Db;
  let c: AppContainer;
  let schema: typeof Schema;
  /** The company the ten thousand live in, apart from the shared one, so no other test sees a workflow of theirs. */
  let companyId = '';
  let sharedCompanyId = '';
  let actions: typeof Actions;
  const tag = randomUUID().slice(0, 6).toUpperCase();

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    c = mod.getContainer();
    actions = await import('./actions');
    schema = await import('@/server/db/drizzle/schema');
    sharedCompanyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(sharedCompanyId);
    const [own] = await db.insert(schema.companySettings).values({ legalName: `WF ${tag}`, tradingName: `WF ${tag}`, email: 'wf@b.c', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: `W${tag}`, isActive: false }).returning();
    companyId = own?.id ?? '';
    // Ten thousand in one statement: a quarter in each status, spread over two modules, none with approver steps.
    await db.execute(sql`
      INSERT INTO approval_workflows (company_id, code, name, module, trigger, status, draft, updated_at)
      SELECT ${companyId}::uuid, ${tag} || '-' || lpad(i::text, 5, '0'), ${tag} || ' workflow ' || i,
             CASE WHEN i % 2 = 0 THEN 'sales' ELSE 'vendors' END,
             CASE WHEN i % 2 = 0 THEN 'sales_order.submitted' ELSE 'vendor_contract.approved' END,
             (ARRAY['enabled','draft','disabled','retired'])[1 + i % 4],
             '{"steps": []}'::jsonb,
             now() - (i || ' seconds')::interval
      FROM generate_series(1, ${SIZE}) AS i`);
    // Every tenth one is published and unchanged; every fiftieth of those then has a draft that differs.
    await db.execute(sql`
      WITH v AS (
        INSERT INTO approval_workflow_versions (workflow_id, version, definition, published_by)
        SELECT id, 1, draft, 'test' FROM approval_workflows WHERE company_id = ${companyId}::uuid AND code LIKE ${`${tag}-%`} AND right(code, 1) = '0'
        RETURNING id, workflow_id)
      UPDATE approval_workflows w SET current_version_id = v.id FROM v WHERE w.id = v.workflow_id`);
    await db.execute(sql`UPDATE approval_workflows SET draft = '{"steps": [], "note": "changed"}'::jsonb WHERE company_id = ${companyId}::uuid AND code LIKE ${`${tag}-%`} AND right(code, 2) = '50'`);
  }, 120_000);

  afterAll(async () => {
    await db.delete(schema.companySettings).where(eq(schema.companySettings.id, companyId));
  }, 120_000);

  const walk = async (filter: Parameters<AppContainer['approvalConfig']['pageWorkflows']>[1]) => {
    const seen: { id: string; code: string; name: string; updatedAt: Date }[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Awaited<ReturnType<AppContainer['approvalConfig']['pageWorkflows']>> = await c.approvalConfig.pageWorkflows(companyId, { ...filter, query: tag, cursor });
      seen.push(...page.rows);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    return { seen, pages };
  };

  it('pages all ten thousand, newest change first, each exactly once, in bounded time', async () => {
    const started = Date.now();
    const { seen, pages } = await walk({ sort: 'newest' });
    expect(seen).toHaveLength(SIZE);
    expect(new Set(seen.map((r) => r.id)).size).toBe(SIZE);
    expect(pages).toBe(SIZE / 25);
    for (let i = 1; i < 200; i++) expect(required(seen[i - 1]).updatedAt.getTime()).toBeGreaterThanOrEqual(required(seen[i]).updatedAt.getTime());
    expect(Date.now() - started).toBeLessThan(90_000);
  }, 120_000);

  it('pages in each other order too, with no row lost or repeated across pages', async () => {
    for (const sort of ['oldest', 'code', 'name'] as const) {
      const { seen } = await walk({ sort });
      expect(new Set(seen.map((r) => r.id)).size).toBe(SIZE);
      const key = (r: (typeof seen)[number]) => ({ oldest: r.updatedAt.getTime(), code: r.code, name: r.name })[sort];
      for (let i = 1; i < seen.length; i += 97) expect(key(required(seen[i - 1])) <= key(required(seen[i]))).toBe(true);
    }
  }, 240_000);

  it('narrows by status, module, trigger and unpublished changes in the database', async () => {
    const page = (f: Parameters<AppContainer['approvalConfig']['pageWorkflows']>[1]) => c.approvalConfig.pageWorkflows(companyId, { ...f, query: tag });
    expect((await page({ status: 'enabled' })).rows.every((r) => r.status === 'enabled')).toBe(true);
    expect((await page({ module: 'vendors' })).rows.every((r) => r.module === 'vendors')).toBe(true);
    expect((await page({ trigger: 'sales_order.submitted' })).rows.every((r) => r.trigger === 'sales_order.submitted')).toBe(true);
    const unpublished = await walk({ unpublished: true, sort: 'code' });
    // 1,000 were published; 100 of them (code ending 50) were then changed. The 9,000 never published count as unpublished too.
    expect(unpublished.seen).toHaveLength(SIZE - 1000 + 100);
    const changed = unpublished.seen.filter((r) => r.code.endsWith('0'));
    expect(changed).toHaveLength(100);
    expect((await page({ unpublished: true })).rows.every((r) => r.unpublished)).toBe(true);
  }, 240_000);

  it('counts over the whole match, not the page, leaving the status out of the figures', async () => {
    const all = await c.approvalConfig.workflowCounts(companyId, { query: tag });
    expect(all).toMatchObject({ total: SIZE, enabled: SIZE / 4, draft: SIZE / 4, disabled: SIZE / 2, noSteps: SIZE, unpublished: SIZE - 1000 + 100 });
    const sales = await c.approvalConfig.workflowCounts(companyId, { query: tag, module: 'sales', status: 'enabled' });
    expect(sales.total).toBe(SIZE / 2);
  });

  it('exports what a filter matches, and refuses in words above the limit instead of cutting the file', async () => {
    expect((await c.approvalConfig.exportWorkflows(companyId, { query: tag, status: 'enabled' }, 5000))?.length).toBe(SIZE / 4);
    expect(await c.approvalConfig.exportWorkflows(companyId, { query: tag }, 9999)).toBeNull();
  });

  it('reads a filter from the screen without believing it', async () => {
    const { readWorkflowFilter } = await import('./workflow-filter');
    expect(readWorkflowFilter({ status: 'drop table', sort: 'sideways', branchId: 'x', unpublished: 'yes', query: 'a'.repeat(500) })).toMatchObject({ status: '', branchId: '', unpublished: false });
    expect(readWorkflowFilter({ query: 'a'.repeat(500) }).query?.length).toBe(100);
    expect(readWorkflowFilter(null)).toMatchObject({ module: '', status: '' });
  });

  it('a step on several at once reports each one, and refuses what it should', async () => {
    const actor = { type: 'user' as const, id: 'workflow-tester' };
    const made = await Promise.all([1, 2, 3].map((n) => c.approvalConfig.createWorkflow(sharedCompanyId, { code: `${tag}-B${String(n)}`, name: `${tag} bulk ${String(n)}`, trigger: 'sales_order.submitted' }, actor)));
    const ids = made.map((r) => r.id);
    await c.approvalConfig.setWorkflowStatus(sharedCompanyId, ids[0] ?? '', 'disabled', actor, { code: 'POLICY_CHANGE' });
    await c.approvalConfig.setWorkflowStatus(sharedCompanyId, ids[1] ?? '', 'disabled', actor, { code: 'POLICY_CHANGE' });
    await c.approvalConfig.setWorkflowStatus(sharedCompanyId, ids[2] ?? '', 'disabled', actor, { code: 'POLICY_CHANGE' });
    const reason = { code: 'POLICY_CHANGE', text: '' };
    const enabled = await actions.workflowBulkAction({ action: 'enable', ids, reason });
    // Nothing here was ever published, so none can be switched on; each is named with the reason, and the call itself still answers.
    expect(enabled.ok).toBe(true);
    if (enabled.ok) {
      expect(enabled.data.words).toBe('enabled');
      expect(enabled.data.results).toHaveLength(3);
      expect(enabled.data.results.every((r) => !r.ok && (r.error?.length ?? 0) > 0 && r.name.startsWith(tag))).toBe(true);
    }
    const published = await actions.workflowBulkAction({ action: 'publish', ids, reason });
    expect(published.ok).toBe(true);
    if (published.ok) expect(published.data.results.every((r) => !r.ok && (r.error?.length ?? 0) > 0)).toBe(true);
    const retired = await actions.workflowBulkAction({ action: 'retire', ids: [ids[0] ?? ''], reason });
    expect(retired.ok && retired.data.results[0]?.ok).toBe(true);
    expect(await actions.workflowBulkAction({ action: 'delete', ids, reason })).toMatchObject({ ok: false });
    expect(await actions.workflowBulkAction({ action: 'enable', ids: [], reason })).toMatchObject({ ok: false });
    expect(await actions.workflowBulkAction({ action: 'enable', ids: Array.from({ length: 501 }, () => randomUUID()), reason })).toMatchObject({ ok: false });
    held.clear();
    expect(await actions.workflowBulkAction({ action: 'enable', ids, reason })).toMatchObject({ ok: false, forbidden: true });
    expect(await actions.workflowTotalsAction({ query: tag })).toMatchObject({ ok: false, forbidden: true });
    held.add('approvals:manage');
    // Nothing of these is left behind: an enabled workflow would apply to other tests' documents.
    await db.delete(schema.approvalWorkflows).where(sql`${schema.approvalWorkflows.id} IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  });
});
