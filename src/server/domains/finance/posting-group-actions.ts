'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { isPostingGroupKind } from '@/lib/posting-groups';
import { FinanceError } from './errors';
import { run } from './action-runner';

const ROOT = '/admin/finance/posting-groups';

const kindOf = (raw: unknown) => {
  if (!isPostingGroupKind(raw)) throw new FinanceError('KIND', 'Choose what the group is for.');
  return raw;
};

/** The groups of one kind with who is in each, and the changes made and planned. Changes that reached their date are carried out first. */
export async function postingGroupsOverviewAction(kind: unknown) {
  return await run('posting_groups:read', { surface: 'finance/posting-groups', action: 'view' }, async (ctx) => {
    const c = getContainer();
    const k = kindOf(kind);
    await c.postingGroups.applyDue(ctx.companyId);
    const [groups, recent, canAssign] = await Promise.all([c.postingGroups.groups(ctx.companyId, k), c.postingGroups.recent(ctx.companyId, k), canPermission('posting_groups:assign')]);
    return { kind: k, groups, recent, canAssign };
  });
}

/** One customer's, vendor's, item's or staff member's group and its changes, for the field on their own form. */
export async function postingGroupOfAction(input: { kind: unknown; entityId: unknown }) {
  return await run('posting_groups:read', { surface: 'finance/posting-groups', action: 'view_one' }, async (ctx) => {
    const c = getContainer();
    const k = kindOf(input.kind);
    const entityId = typeof input.entityId === 'string' ? input.entityId : '';
    await c.postingGroups.applyDue(ctx.companyId);
    const [groups, recent, canAssign] = await Promise.all([c.postingGroups.groups(ctx.companyId, k), c.postingGroups.recent(ctx.companyId, k, entityId, 10), canPermission('posting_groups:assign')]);
    const current = await c.postingGroups.currentOf(ctx.companyId, k, entityId);
    return { groups, recent, canAssign, current };
  });
}

/** Puts one in a group from a date. */
export async function assignPostingGroupAction(input: { kind: unknown; entityId: unknown; groupKey: unknown; effectiveFrom: unknown; reason?: unknown }) {
  return await run('posting_groups:assign', { surface: 'finance/posting-groups', action: 'assign' }, async (ctx) => await getContainer().postingGroups.assign(ctx, input), [ROOT]);
}

/** Makes a staff posting group. */
export async function createStaffGroupAction(input: { code: string; name: string; debtorsAccountId: string | null }) {
  return await run('staff_debtors:manage', { surface: 'finance/posting-groups', action: 'create_staff_group' }, async (ctx) => await getContainer().staffDebtors.createGroup(ctx, input), [ROOT, '/admin/finance/staff-debtors']);
}

/** Whether this person may choose a posting group on a form that makes someone new. */
export async function mayAssignPostingGroupsAction(): Promise<boolean> {
  const [read, assign] = await Promise.all([canPermission('posting_groups:read'), canPermission('posting_groups:assign')]);
  return read && assign;
}
