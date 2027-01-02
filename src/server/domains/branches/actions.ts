'use server';

import { getContainer } from '@/server/di/container';
import { runSetting, SettingsError } from '@/server/domains/settings/action-runner';
import { isUniqueViolation } from '@/server/domains/settings/errors';
import { canPermission } from '@/server/domains/access-control/guard';
import { BRANCH_SPEC } from '@/lib/branch-register';
import { readRegisterFilter } from '@/lib/list-register';
import { branchTotals, listBranches } from '@/server/domains/branches/register';
import type { BranchRow } from '@/server/db/drizzle/schema';
import { trimToNull } from '@/lib/values';
import { drizzleDb } from '@/server/db/drizzle/client';
import { BranchRuleError } from '@/server/domains/branches/repository';
import { seedHeadOffice } from '@/server/seeders/branches';
import { readGeoPoint } from '@/lib/geo';
import { findPlacesForStaff } from '@/server/domains/delivery/staff-places';

const PATHS = ['/admin/settings/branches', '/admin/settings/payments', '/admin/settings/tax-compliance/kra-tims-etims'];

export interface BranchView {
  id: string;
  code: string;
  name: string;
  actsIndependently: boolean;
  isDefault: boolean;
  /** The head office. Exactly one branch is. */
  isHq: boolean;
  isActive: boolean;
  /** Where the branch is on the map, or null when nobody has set it: delivery cannot work out distances from it until then. */
  pin: { latitude: number; longitude: number; label: string | null; setAt: string | null } | null;
}

const toView = (b: BranchRow): BranchView => ({
  id: b.id,
  code: b.code,
  name: b.name,
  actsIndependently: b.actsIndependently,
  isDefault: b.isDefault,
  isHq: b.isHq,
  isActive: b.isActive,
  pin: b.latitude === null || b.longitude === null ? null : { latitude: b.latitude, longitude: b.longitude, label: b.pinLabel, setAt: b.pinSetAt?.toISOString() ?? null },
});

const friendly = (error: unknown): string | null => {
  if (error instanceof BranchRuleError) return error.message;
  return isUniqueViolation(error) ? 'A branch with that code already exists.' : null;
};

/** The company always has a first branch; this makes sure of it before anything is listed. */
async function ensureFirstBranch(): Promise<void> {
  const { companySettings } = getContainer();
  const company = await companySettings.ensureSeeded();
  await seedHeadOffice(drizzleDb, company);
}

/** One page of the register: what the request asks for (read again here, never trusted), and what this person may do with it. */
export async function branchRegisterAction(input: unknown) {
  return runSetting('branches:read', async ({ companyId }) => {
    await ensureFirstBranch();
    const cursor = typeof input === 'object' && input !== null && typeof (input as { cursor?: unknown }).cursor === 'string' ? (input as { cursor: string }).cursor : null;
    const page = await listBranches(drizzleDb, companyId, readRegisterFilter(input, BRANCH_SPEC), cursor);
    const [manage, setHq, exporting] = await Promise.all([canPermission('branches:manage'), canPermission('branches:set_hq'), canPermission('reports:export')]);
    return { rows: page.rows.map(toView), nextCursor: page.nextCursor, can: { manage, setHq, export: exporting } };
  });
}

/** The figures over everything the request matches. */
export async function branchTotalsAction(input: unknown) {
  return runSetting('branches:read', ({ companyId }) => branchTotals(drizzleDb, companyId, readRegisterFilter(input, BRANCH_SPEC)));
}

/** One branch, for its edit window. */
export async function getBranchAction(id: string) {
  return runSetting('branches:read', async ({ companyId }) => toView(await ownBranch(companyId, id)));
}

/** The branch, only when it is this company's. */
async function ownBranch(companyId: string, id: string): Promise<BranchRow> {
  const row = await getContainer().branches.getById(id);
  if (row?.companyId !== companyId) throw new SettingsError('That branch does not exist.', 'NOT_FOUND');
  return row;
}

export async function createBranchAction(input: { code: string; name: string; actsIndependently?: boolean }) {
  return runSetting(
    'branches:manage',
    async ({ companyId }) => {
      const code = input.code.trim().toUpperCase();
      const name = input.name.trim();
      if (code === '' || name === '') throw new SettingsError('A branch needs a code and a name.');
      const created = await getContainer().branches.create({ companyId, code, name, actsIndependently: input.actsIndependently === true, isDefault: false, isActive: true });
      return toView(created);
    },
    { paths: PATHS, friendly },
  );
}

/** Makes this branch the head office. The branch that was, stops being. Only a person with the head office permission can. */
export async function setBranchHqAction(id: string) {
  return runSetting(
    'branches:set_hq',
    async ({ companyId }) => {
      const branch = await ownBranch(companyId, id);
      if (!branch.isActive) throw new SettingsError('A branch that is switched off cannot be the head office.');
      return toView(await getContainer().branches.update(id, { isHq: true }));
    },
    { paths: PATHS, friendly },
  );
}

export async function updateBranchAction(id: string, patch: { name?: string; actsIndependently?: boolean; isDefault?: boolean }) {
  return runSetting(
    'branches:manage',
    async ({ companyId }) => {
      await ownBranch(companyId, id);
      const name = patch.name?.trim();
      if (name !== undefined && name === '') throw new SettingsError('A branch needs a name.');
      const updated = await getContainer().branches.update(id, {
        ...(name === undefined ? {} : { name }),
        ...(patch.actsIndependently === undefined ? {} : { actsIndependently: patch.actsIndependently }),
        ...(patch.isDefault === undefined ? {} : { isDefault: patch.isDefault }),
      });
      return toView(updated);
    },
    { paths: PATHS, friendly },
  );
}

/** Staff on the branch pin form: places by name, to fill the latitude and longitude. */
export async function findBranchPlaceAction(q: unknown) {
  return runSetting('branches:manage', async ({ userId }) => await findPlacesForStaff(userId, q));
}

/** Where a branch is. A pin the person dropped, typed in, or took from their phone's location; checked here, never trusted from the browser. */
export async function setBranchPinAction(id: string, input: { latitude: unknown; longitude: unknown; label?: string }) {
  return runSetting(
    'branches:manage',
    async ({ companyId, userId }) => {
      const before = await ownBranch(companyId, id);
      const point = readGeoPoint(input.latitude, input.longitude);
      if (!point.ok) throw new SettingsError(point.error);
      const label = trimToNull(input.label)?.slice(0, 120) ?? null;
      const { branches, decisionLog } = getContainer();
      const updated = await branches.update(id, { latitude: point.point.latitude, longitude: point.point.longitude, pinLabel: label, pinSetAt: new Date(), pinSetBy: userId });
      await decisionLog.record({
        companyId,
        subject: { type: 'branch', id },
        action: 'branches.pin_set',
        actor: { type: 'user', id: userId },
        from: before.latitude === null ? 'no pin' : `${String(before.latitude)},${String(before.longitude)}`,
        to: `${String(point.point.latitude)},${String(point.point.longitude)}`,
      });
      return toView(updated);
    },
    { paths: PATHS, friendly },
  );
}

/** Takes the pin off a branch, for example one that moved. Delivery then leaves it out of the nearest-branch choice. */
export async function clearBranchPinAction(id: string) {
  return runSetting(
    'branches:manage',
    async ({ companyId, userId }) => {
      const before = await ownBranch(companyId, id);
      const { branches, decisionLog } = getContainer();
      const updated = await branches.update(id, { latitude: null, longitude: null, pinLabel: null, pinSetAt: null, pinSetBy: null });
      await decisionLog.record({
        companyId,
        subject: { type: 'branch', id },
        action: 'branches.pin_cleared',
        actor: { type: 'user', id: userId },
        from: before.latitude === null ? 'no pin' : `${String(before.latitude)},${String(before.longitude)}`,
        to: 'no pin',
      });
      return toView(updated);
    },
    { paths: PATHS, friendly },
  );
}
