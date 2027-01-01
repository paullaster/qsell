import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import type * as Schema from '@/server/db/drizzle/schema';
import type * as Sources from '@/server/domains/lookups/sources';
import type * as Request from '@/server/domains/lookups/request';
import type { AppContainer } from '@/server/di/container';

/**
 * The approval settings against a real database: the pickers' lists (people, groups, roles,
 * branches, fields, comparisons, scopes), and the paged lists behind the Approvers, Workflows,
 * Switches and Monitor screens.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === '')('approval settings (database)', () => {
  let db: typeof Db;
  let schema: typeof Schema;
  let sources: typeof Sources;
  let request: typeof Request;
  let c: AppContainer;
  let companyId = '';
  let boss = '';
  let clerk = '';
  let customerId = '';
  const tag = randomUUID().slice(0, 5).toUpperCase();
  const actor = { type: 'user' as const, id: 'tester' };
  const reason = { code: 'POLICY_CHANGE' };

  const search = async (key: string, over: { query?: string; filters?: Record<string, string> } = {}) => {
    const parsed = request.parseLookupRequest({ source: key, query: over.query, filters: over.filters });
    if (!parsed.ok) throw new Error(parsed.error);
    const source = sources.getLookupSource(key);
    if (source === undefined) throw new Error(`no source ${key}`);
    const { query, limit, after, filters } = parsed.value;
    return await source.search({ companyId, query, limit, after, filters });
  };
  const user = async (name: string, over: Record<string, unknown> = {}) =>
    (await db.insert(schema.users).values({ email: `${name}-${randomUUID()}@approvals-settings.test`, passwordHash: 'x', name, role: 'manager', ...over }).returning())[0]?.id ?? '';

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    sources = await import('@/server/domains/lookups/sources');
    request = await import('@/server/domains/lookups/request');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    boss = await user(`${tag} Boss`);
    clerk = await user(`${tag} Clerk`);
    await user(`${tag} Customer`, { role: 'customer' });
    await user(`${tag} Suspended`, { status: 'suspended' });
    // Accounts that are not staff are never offered as someone who approves: a vendor's portal login, a role that is not a back-office role, a role nobody defined, and a staff account switched off.
    await db.insert(schema.roles).values({ key: `${tag}-plain`, name: `${tag} plain role`, isStaff: false }).onConflictDoNothing();
    await user(`${tag} Vendor`, { role: 'vendor' });
    await user(`${tag} Plain role`, { role: `${tag}-plain` });
    await user(`${tag} Ghost role`, { role: `ghost-${tag}` });
    await user(`${tag} Switched off`, { isActive: false });
    customerId = randomUUID();
  });

  describe('the pickers', () => {
    it('offer staff who can approve: not customers, not a vendor’s login, not an account without a staff role, not suspended or switched-off people, never the excluded one', async () => {
      const found = await search('approval-users', { query: tag });
      expect(found.options.map((o) => o.label).sort()).toEqual([`${tag} Boss`, `${tag} Clerk`]);
      expect(found.options[0]?.description).toMatch(/@approvals-settings\.test$/);
      const without = await search('approval-users', { query: tag, filters: { exclude: boss } });
      expect(without.options.map((o) => o.id)).toEqual([clerk]);
      await expect(search('approval-users', { filters: { exclude: 'nope' } })).rejects.toThrow();
    });

    it('refuse, when saved, a vendor’s login or any account that is not staff as an approver, a member of a group, or someone’s approver or cover', async () => {
      const vendor = await user(`${tag} Vendor login`, { role: 'vendor' });
      const code = async (p: Promise<unknown>): Promise<string> => {
        try {
          await p;
          return 'OK';
        } catch (e) {
          return (e as { code?: string }).code ?? 'OTHER';
        }
      };
      expect(await code(c.approvalConfig.saveProfile(companyId, { userId: vendor, limits: [] }, actor, reason))).toBe('INVALID_PROFILE');
      expect(await code(c.approvalConfig.saveProfile(companyId, { userId: clerk, approverUserId: vendor, limits: [] }, actor, reason))).toBe('INVALID_PROFILE');
      expect(await code(c.approvalConfig.saveProfile(companyId, { userId: clerk, substituteUserId: vendor, limits: [] }, actor, reason))).toBe('INVALID_PROFILE');
      expect(await code(c.approvalConfig.saveGroup(companyId, { code: `${tag}V`, name: `${tag} with a vendor`, memberUserIds: [boss, vendor] }, actor, reason))).toBe('INVALID_GROUP');
      // Staff are still accepted.
      expect(await code(c.approvalConfig.saveProfile(companyId, { userId: clerk, approverUserId: boss, limits: [] }, actor, reason))).toBe('OK');
    });

    it('offer groups with how many people are in them', async () => {
      await c.approvalConfig.saveGroup(companyId, { code: `${tag}G`, name: `${tag} Finance`, memberUserIds: [boss, clerk] }, actor, reason);
      const groups = await search('approval-groups', { query: tag });
      expect(groups.options).toHaveLength(1);
      expect(groups.options[0]?.description).toBe('2 people');
      expect(groups.options[0]?.meta).toEqual({ members: '2' });
    });

    it('offer roles that are active and never the customer role', async () => {
      const found = await search('approval-roles');
      expect(found.options.map((o) => o.id)).not.toContain('customer');
      expect(found.options.length).toBeGreaterThan(0);
    });

    it('offer active branches', async () => {
      await db.insert(schema.branches).values([{ companyId, code: `A${tag}`, name: `${tag} Open` }, { companyId, code: `B${tag}`, name: `${tag} Shut`, isActive: false }]);
      expect((await search('approval-branches', { query: tag })).options.map((o) => o.label)).toEqual([`${tag} Open`]);
    });

    it('offer the situations, the fields of one situation and the comparisons for a kind of field', async () => {
      // The situations run to more than a page, so one is found by what is typed.
      const triggers = await search('approval-triggers', { query: 'Sales order' });
      expect(triggers.options.map((o) => o.id)).toContain('sales_order.submitted');
      expect((await search('approval-triggers', { query: 'contract' })).options.map((o) => o.id)).toContain('contract.approve');
      const fields = await search('approval-trigger-fields', { filters: { trigger: 'sales_order.submitted' } });
      expect(fields.options.map((o) => o.id)).toContain('amount');
      const numbers = await search('approval-trigger-fields', { filters: { trigger: 'sales_order.submitted', type: 'number', exclude: 'amount' } });
      expect(numbers.options.every((o) => o.meta?.type === 'number')).toBe(true);
      expect(numbers.options.map((o) => o.id)).not.toContain('amount');
      await expect(search('approval-trigger-fields')).rejects.toThrow();
      await expect(search('approval-trigger-fields', { filters: { trigger: 'nope' } })).rejects.toThrow();
      await expect(search('approval-trigger-fields', { filters: { trigger: 'sales_order.submitted', type: 'weird' } })).rejects.toThrow();
      expect((await search('approval-comparisons', { filters: { type: 'boolean' } })).options.map((o) => o.id)).toEqual(['eq', 'ne']);
      await expect(search('approval-comparisons')).rejects.toThrow();
    });

    it('offer the fixed lists and the switch scopes', async () => {
      expect((await search('approval-on-off')).options.map((o) => o.id).sort()).toEqual(['false', 'true']);
      expect((await search('approval-authority-modes')).options.map((o) => o.id).sort()).toEqual(['none', 'unlimited', 'up_to']);
      expect((await search('approval-rule-types')).options).toHaveLength(6);
      const scopes = await search('approval-switch-scopes', { query: 'All of' });
      expect(scopes.options.every((o) => o.id.endsWith('|'))).toBe(true);
    });

    it('all sit behind the permission to manage approvals', () => {
      for (const key of ['approval-users', 'approval-groups', 'approval-roles', 'approval-branches', 'approval-trigger-fields', 'approval-comparisons', 'approval-switch-scopes']) {
        expect(sources.getLookupSource(key)?.permission).toBe('approvals:manage');
      }
    });
  });

  describe('the paged lists', () => {
    it('pages staff by name and finds them by text', async () => {
      const page = await c.approvalConfig.pageStaff({ query: tag });
      expect(page.rows.map((r) => r.name)).toEqual([`${tag} Boss`, `${tag} Clerk`]);
      expect((await c.approvalConfig.pageStaff({ query: 'zzz-nobody' })).rows).toHaveLength(0);
    });

    it('reads approver settings only for the people on screen', async () => {
      await c.approvalConfig.saveProfile(companyId, { userId: clerk, approverUserId: boss, limits: [{ documentKind: 'sales_order', maxAmount: 100, unlimited: false }] }, actor, reason);
      const profiles = await c.approvalConfig.profilesFor(companyId, [clerk]);
      expect(profiles).toHaveLength(1);
      expect(profiles[0]?.limits.map((l) => l.documentKind)).toEqual(['sales_order']);
      expect(await c.approvalConfig.profilesFor(companyId, [])).toEqual([]);
      expect(await c.approvalConfig.profilesFor(companyId, [boss])).toEqual([]);
    });

    it('pages groups with their members in order', async () => {
      const page = await c.approvalConfig.pageGroups(companyId, { query: tag });
      expect(page.rows).toHaveLength(1);
      expect(page.rows[0]?.members.map((m) => m.userId)).toEqual([boss, clerk]);
    });

    it('pages workflows by code and names each current version in one query', async () => {
      for (let i = 0; i < 30; i++) await c.approvalConfig.createWorkflow(companyId, { code: `${tag}-W${String(i).padStart(2, '0')}`, name: `${tag} workflow ${String(i)}`, trigger: 'sales_order.submitted' }, actor);
      const first = await c.approvalConfig.pageWorkflows(companyId, { query: tag });
      expect(first.rows).toHaveLength(25);
      const second = await c.approvalConfig.pageWorkflows(companyId, { query: tag, cursor: first.nextCursor });
      expect(second.rows).toHaveLength(5);
      expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(30);
      expect(await c.approvalConfig.versionsByIds([])).toEqual([]);
    });

    it('splits switches into company-wide ones and a page of branch exceptions', async () => {
      const branch = (await db.select().from(schema.branches).where(eq(schema.branches.code, `A${tag}`)))[0]?.id ?? '';
      await c.approvalConfig.setSwitch(companyId, { module: 'sales', trigger: null, branchId: null, enabled: false }, actor, reason);
      await c.approvalConfig.setSwitch(companyId, { module: 'sales', trigger: 'sales_order.submitted', branchId: branch, enabled: true }, actor, reason);
      expect((await c.approvalConfig.companySwitches(companyId)).every((s) => s.branchId === null)).toBe(true);
      const page = await c.approvalConfig.pageBranchSwitches(companyId, {});
      expect(page.rows.every((s) => s.branchId !== null)).toBe(true);
      expect(page.rows.map((s) => s.branchId)).toContain(branch);
      await c.approvalConfig.setSwitch(companyId, { module: 'sales', trigger: null, branchId: null, enabled: true }, actor, reason);
    });

    it('pages what is waiting, oldest first, and counts what is overdue in the database', async () => {
      c.approvals.registerDocument('sales_order', { snapshot: () => Promise.resolve({}), onReleased: () => Promise.resolve(), onRejected: () => Promise.resolve(), onReopened: () => Promise.resolve() });
      const wf = await c.approvalConfig.createWorkflow(companyId, { code: `${tag}-PEND`, name: `${tag} pending`, trigger: 'sales_order.submitted' }, actor);
      await c.approvalConfig.saveDraft(companyId, wf.id, { conditions: { op: 'eq', field: 'customer.id', value: customerId }, steps: [{ sequence: 1, name: 'Boss', approver: { type: 'user', userId: boss } }] } as never, actor);
      await c.approvalConfig.publish(companyId, wf.id, actor, reason);
      const before = await c.approvals.pendingCounts(companyId);
      for (let i = 0; i < 27; i++) {
        await db.transaction((t) =>
          c.approvals.submit({ companyId, trigger: 'sales_order.submitted', documentId: `${tag}-doc-${String(i)}`, requestedBy: clerk, amount: 10 + i, snapshot: { customer: { id: customerId } } }, t),
        );
      }
      const counts = await c.approvals.pendingCounts(companyId);
      expect(counts.waiting - before.waiting).toBe(27);

      const first = await c.approvals.pendingPage(companyId, {});
      expect(first.rows).toHaveLength(25);
      expect(first.nextCursor).not.toBeNull();
      const second = await c.approvals.pendingPage(companyId, { cursor: first.nextCursor });
      expect(second.rows.length).toBeGreaterThanOrEqual(1);
      const ids = [...first.rows, ...second.rows].map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      const dates = first.rows.map((r) => r.createdAt.getTime());
      expect([...dates].sort((a, b) => a - b)).toEqual(dates);
      expect(first.rows[0]?.openEntries.length).toBeGreaterThan(0);

      // Make two entries overdue; only their requests are counted and listed as overdue.
      const mine = await db.select().from(schema.approvalEntries).where(and(eq(schema.approvalEntries.approverUserId, boss), eq(schema.approvalEntries.status, 'open'))).limit(2);
      expect(mine).toHaveLength(2);
      for (const e of mine) await db.update(schema.approvalEntries).set({ dueAt: new Date(Date.now() - 3_600_000) }).where(eq(schema.approvalEntries.id, e.id));
      const overdue = await c.approvals.pendingCounts(companyId);
      expect(overdue.overdue - before.overdue).toBe(2);
      const onlyOverdue = await c.approvals.pendingPage(companyId, { overdueOnly: true });
      expect(onlyOverdue.rows.length).toBeGreaterThanOrEqual(1);
      expect(onlyOverdue.rows.every((r) => r.openEntries.some((e) => e.dueAt !== null && e.dueAt.getTime() < Date.now()))).toBe(true);
    });

    it('pages what waits on one approver and what one requester sent, each with the database doing the narrowing', async () => {
      const mine = randomUUID();
      c.approvals.registerDocument('sales_order', { snapshot: () => Promise.resolve({}), onReleased: () => Promise.resolve(), onRejected: () => Promise.resolve(), onReopened: () => Promise.resolve() });
      const approver = await user(`${tag} Inbox approver`);
      const sender = await user(`${tag} Inbox sender`);
      const wf = await c.approvalConfig.createWorkflow(companyId, { code: `${tag}-INBOX`, name: `${tag} inbox`, trigger: 'sales_order.submitted' }, actor);
      await c.approvalConfig.saveDraft(companyId, wf.id, { conditions: { op: 'eq', field: 'customer.id', value: mine }, steps: [{ sequence: 1, name: 'Approver', approver: { type: 'user', userId: approver } }] } as never, actor);
      await c.approvalConfig.publish(companyId, wf.id, actor, reason);
      for (let i = 0; i < 27; i++) {
        await db.transaction((t) =>
          c.approvals.submit({ companyId, trigger: 'sales_order.submitted', documentId: `${tag}-INB-${String(i).padStart(2, '0')}`, requestedBy: sender, amount: 5 + i, snapshot: { customer: { id: mine } } }, t),
        );
      }

      // The inbox: 25 then 2, newest first, no repeats, and only this approver's.
      const first = await c.approvals.inboxPage(approver, {});
      expect(first.rows).toHaveLength(25);
      expect(first.nextCursor).not.toBeNull();
      const second = await c.approvals.inboxPage(approver, { cursor: first.nextCursor });
      expect(second.rows).toHaveLength(2);
      expect(second.nextCursor).toBeNull();
      const entries = [...first.rows, ...second.rows].map((r) => r.entryId);
      expect(new Set(entries).size).toBe(27);
      expect((await c.approvals.inboxPage(sender, {})).rows).toHaveLength(0);
      expect(await c.approvals.inboxCounts(approver)).toEqual({ waiting: 27, overdue: 0 });

      // Text finds a document, or a situation by its name; a wildcard is just text.
      expect((await c.approvals.inboxPage(approver, { query: `${tag}-INB-07`.toLowerCase() })).rows.map((r) => r.documentId)).toEqual([`${tag}-INB-07`]);
      expect((await c.approvals.inboxPage(approver, { query: 'sales order' })).rows.length).toBeGreaterThan(0);
      expect((await c.approvals.inboxPage(approver, { query: '%' })).rows).toHaveLength(0);

      // Overdue: two entries past their time are the only ones listed and counted.
      const open = await db.select().from(schema.approvalEntries).where(and(eq(schema.approvalEntries.approverUserId, approver), eq(schema.approvalEntries.status, 'open'))).limit(2);
      for (const e of open) await db.update(schema.approvalEntries).set({ dueAt: new Date(Date.now() - 3_600_000) }).where(eq(schema.approvalEntries.id, e.id));
      expect(await c.approvals.inboxCounts(approver)).toEqual({ waiting: 27, overdue: 2 });
      expect((await c.approvals.inboxPage(approver, { overdueOnly: true })).rows.map((r) => r.entryId).sort()).toEqual(open.map((e) => e.id).sort());

      // My requests: newest first, 25 then 2, no repeats, narrowed by status in the database.
      const sent = await c.approvals.requestsPage(companyId, sender, {});
      expect(sent.rows).toHaveLength(25);
      const rest = await c.approvals.requestsPage(companyId, sender, { cursor: sent.nextCursor });
      expect(rest.rows).toHaveLength(2);
      const times = sent.rows.map((r) => r.createdAt.getTime());
      expect([...times].sort((a, b) => b - a)).toEqual(times);
      expect(new Set([...sent.rows, ...rest.rows].map((r) => r.id)).size).toBe(27);
      expect((await c.approvals.requestsPage(companyId, sender, { status: 'pending' })).rows).toHaveLength(25);
      expect((await c.approvals.requestsPage(companyId, sender, { status: 'approved' })).rows).toHaveLength(0);
      expect((await c.approvals.requestsPage(companyId, approver, {})).rows).toHaveLength(0);

      // Sorted by amount the whole way through the pages, with the same keyset: no repeats, none missing, in either direction.
      const walk = async (sort: 'largest' | 'smallest' | 'oldest') => {
        const out: { amount: string; createdAt: Date; id: string }[] = [];
        let cursor: string | null = null;
        do {
          const page: Awaited<ReturnType<typeof c.approvals.requestsPage>> = await c.approvals.requestsPage(companyId, sender, { sort, cursor });
          out.push(...page.rows);
          cursor = page.nextCursor;
        } while (cursor !== null);
        return out;
      };
      const big = await walk('largest');
      expect(big).toHaveLength(27);
      expect(new Set(big.map((r) => r.id)).size).toBe(27);
      expect(big.map((r) => Number(r.amount))).toEqual([...big.map((r) => Number(r.amount))].sort((a, b) => b - a));
      const small = await walk('smallest');
      expect(small.map((r) => Number(r.amount))).toEqual([...big.map((r) => Number(r.amount))].reverse());
      const old = await walk('oldest');
      expect(old.map((r) => r.createdAt.getTime())).toEqual([...old.map((r) => r.createdAt.getTime())].sort((a, b) => a - b));

      // The search finds a document by its id or its kind, in the database; the figures follow the same search.
      expect((await c.approvals.requestsPage(companyId, sender, { query: `${tag}-INB-07`.toLowerCase() })).rows.map((r) => r.documentId)).toEqual([`${tag}-INB-07`]);
      expect((await c.approvals.requestsPage(companyId, sender, { query: 'sales order' })).rows.length).toBeGreaterThan(0);
      expect((await c.approvals.requestsPage(companyId, sender, { query: '%' })).rows).toHaveLength(0);
      expect(await c.approvals.requestsTotals(companyId, sender, {})).toEqual({ all: 27, pending: 27, rejected: 0, approved: 0 });
      expect(await c.approvals.requestsTotals(companyId, sender, { query: `${tag}-INB-07` })).toEqual({ all: 1, pending: 1, rejected: 0, approved: 0 });

      // What waits on an approver is sorted the same way, newest first unless told otherwise.
      const waiting = await c.approvals.inboxPage(approver, {});
      const stamps = waiting.rows.map((r) => r.waitingSince.getTime());
      expect(stamps).toEqual([...stamps].sort((a, b) => b - a));
      const dearest = await c.approvals.inboxPage(approver, { sort: 'largest' });
      expect(dearest.rows.map((r) => Number(r.amount))).toEqual([...dearest.rows.map((r) => Number(r.amount))].sort((a, b) => b - a));
      expect(sent.rows[0]?.openEntries).toHaveLength(1);

      // A withdrawn request is not a request any more: it is in neither the whole list nor any filter.
      const gone = sent.rows[0];
      expect(gone).toBeDefined();
      await db.update(schema.approvalRequests).set({ status: 'canceled' }).where(eq(schema.approvalRequests.id, gone?.id ?? ''));
      const all = async () => [
        ...(await c.approvals.requestsPage(companyId, sender, {})).rows,
        ...(await c.approvals.requestsPage(companyId, sender, { cursor: (await c.approvals.requestsPage(companyId, sender, {})).nextCursor })).rows,
      ];
      const after = await all();
      expect(after).toHaveLength(26);
      expect(after.map((r) => r.id)).not.toContain(gone?.id);

      // A document is listed once, by its latest request. Send the same document again: the older one drops out; reopen it: it leaves the list.
      const again = sent.rows[1];
      expect(again).toBeDefined();
      await db.update(schema.approvalRequests).set({ status: 'reopened' }).where(eq(schema.approvalRequests.id, again?.id ?? ''));
      await db.transaction((t) =>
        c.approvals.submit({ companyId, trigger: 'sales_order.submitted', documentId: again?.documentId ?? '', requestedBy: sender, amount: 9, snapshot: { customer: { id: mine } } }, t),
      );
      const resent = await all();
      expect(resent).toHaveLength(26);
      expect(resent.filter((r) => r.documentId === again?.documentId)).toHaveLength(1);
      expect(resent.find((r) => r.documentId === again?.documentId)?.id).not.toBe(again?.id);
      await db.update(schema.approvalRequests).set({ status: 'reopened' }).where(and(eq(schema.approvalRequests.documentId, again?.documentId ?? ''), eq(schema.approvalRequests.status, 'pending')));
      expect((await all()).map((r) => r.documentId)).not.toContain(again?.documentId);
    });
  });
});
