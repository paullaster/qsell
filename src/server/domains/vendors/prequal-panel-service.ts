import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { prequalCategoryPeople, procurementCategories, users } from '@/server/db/drizzle/schema';
import type { AccessControlService } from '@/server/domains/access-control/engine';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { FinanceError } from '@/server/domains/finance/errors';

export type PanelRole = 'evaluator' | 'approver';

/** The permission each job needs, on top of being named. */
export const PANEL_PERMISSION: Record<PanelRole, PermissionKey> = {
  evaluator: 'prequalification:evaluate',
  approver: 'prequalification:decide',
};

export const PANEL_MAX = 50;

export interface PanelPerson {
  userId: string;
  name: string;
  email: string;
  role: PanelRole;
  /** Whether the person holds the permission for the job now; a named person who does not is shown, and cannot act. */
  allowed: boolean;
}

/**
 * Who is named to evaluate and to approve a category's applications. Naming someone does not give them the permission: both are needed,
 * so a person is only named if they already hold it, and one who loses it later stays on the list marked as unable to act.
 */
export class PrequalPanelService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly access: AccessControlService,
  ) {}

  async panel(companyId: string, categoryId: string): Promise<PanelPerson[]> {
    const rows = await this.db
      .select({ userId: users.id, name: users.name, email: users.email, role: prequalCategoryPeople.role })
      .from(prequalCategoryPeople)
      .innerJoin(users, eq(users.id, prequalCategoryPeople.userId))
      .innerJoin(procurementCategories, eq(procurementCategories.id, prequalCategoryPeople.categoryId))
      .where(and(eq(prequalCategoryPeople.categoryId, categoryId), eq(procurementCategories.companyId, companyId)))
      .orderBy(asc(prequalCategoryPeople.role), asc(users.name));
    return await Promise.all(rows.map(async (r) => ({ ...r, allowed: await this.access.can(r.userId, PANEL_PERMISSION[r.role]) })));
  }

  /** Replaces the people named for one job. An empty list returns the job to anyone who holds the permission. */
  async set(companyId: string, categoryId: string, role: PanelRole, userIds: string[], by: string | null): Promise<void> {
    const ids = [...new Set(userIds)];
    if (ids.length > PANEL_MAX) throw new FinanceError('INVALID', `Name ${String(PANEL_MAX)} people at most for one job.`);
    const [cat] = await this.db.select({ id: procurementCategories.id }).from(procurementCategories).where(and(eq(procurementCategories.id, categoryId), eq(procurementCategories.companyId, companyId)));
    if (cat === undefined) throw new FinanceError('NOT_FOUND', 'That category does not exist.');
    if (ids.length > 0) {
      const found = await this.db.select({ id: users.id, name: users.name }).from(users).where(and(inArray(users.id, ids), ne(users.role, 'customer'), eq(users.isActive, true)));
      if (found.length !== ids.length) throw new FinanceError('NOT_FOUND', 'One of those people is not a staff member who can sign in.');
      const lacking: string[] = [];
      for (const u of found) if (!(await this.access.can(u.id, PANEL_PERMISSION[role]))) lacking.push(u.name);
      if (lacking.length > 0) {
        const job = role === 'evaluator' ? 'evaluate' : 'approve';
        throw new FinanceError('NOT_PERMITTED', `${lacking.join(', ')} ${lacking.length === 1 ? 'cannot' : 'cannot'} ${job} yet: their role does not allow it. Give them the permission under Users & Access, Roles & Permissions first.`);
      }
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(prequalCategoryPeople).where(and(eq(prequalCategoryPeople.categoryId, categoryId), eq(prequalCategoryPeople.role, role)));
      if (ids.length > 0) await tx.insert(prequalCategoryPeople).values(ids.map((userId) => ({ categoryId, userId, role, addedBy: by })));
    });
  }

  /** Whether this person may do the job for the category: anyone may when nobody is named, otherwise only those named. */
  async permits(categoryId: string, userId: string, role: PanelRole): Promise<boolean> {
    const [named] = await this.db.select({ n: sql<number>`count(*)::int`, me: sql<number>`count(*) FILTER (WHERE ${prequalCategoryPeople.userId} = ${userId}::uuid)::int` }).from(prequalCategoryPeople).where(and(eq(prequalCategoryPeople.categoryId, categoryId), eq(prequalCategoryPeople.role, role)));
    return named === undefined || named.n === 0 || named.me > 0;
  }
}
