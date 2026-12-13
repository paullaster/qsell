'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from './action-runner';

const ROOT = '/admin/finance/staff-debtors';
const container = () => getContainer();

/** What staff owe, the unverified M-Pesa payments behind it, and the groups staff are in. */
export async function staffDebtorsOverviewAction() {
  return await run('staff_debtors:read', { surface: 'finance/staff-debtors', action: 'view' }, async (ctx) => {
    const c = container();
    const [open, settled, balances, groups, canManage] = await Promise.all([c.unverifiedMpesa.list(ctx.companyId, 'open'), c.unverifiedMpesa.list(ctx.companyId, 'settled'), c.staffDebtors.balances(ctx.companyId), c.staffDebtors.groups(ctx.companyId), canPermission('staff_debtors:manage')]);
    return { open, settled: settled.slice(0, 25), balances, groups: groups.map((g) => ({ id: g.id, code: g.code, name: g.name, isDefault: g.isDefault })), canManage };
  });
}

/** One person's entries: each debt and each repayment. */
export async function staffEntriesAction(userId: string) {
  return await run('staff_debtors:read', { surface: 'finance/staff-debtors', action: 'entries' }, async (ctx) => await container().staffDebtors.entries(ctx.companyId, userId));
}

/** Looks at the statements imported so far and settles what they settle. */
export async function settleUnverifiedAction() {
  return await run('staff_debtors:manage', { surface: 'finance/staff-debtors', action: 'settle' }, async (ctx) => await container().unverifiedMpesa.settle(ctx), [ROOT]);
}

/** A staff member pays back some of what they owe. */
export async function repayStaffAction(input: { userId: string; amount: string; methodId: string; reference: string }) {
  return await run('staff_debtors:manage', { surface: 'finance/staff-debtors', action: 'repay' }, async (ctx) => await container().staffDebtors.repay(ctx, input), [ROOT]);
}

/** Puts a staff member in a posting group (the default group when none is chosen). */
export async function assignStaffGroupAction(input: { userId: string; groupId: string | null }) {
  return await run('staff_debtors:manage', { surface: 'finance/staff-debtors', action: 'assign_group' }, async (ctx) => await container().staffDebtors.assign(ctx, input.userId, input.groupId), [ROOT]);
}
