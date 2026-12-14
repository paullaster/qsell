import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { prequalCategoryPeople, procurementCategories, roles, users } from '@/server/db/drizzle/schema';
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

  /**
   * People who can be named for a job: signed-in back-office staff (a user whose primary role is a staff role) who also hold the permission
   * for it now. Customers, vendor portal users, riders and anyone else are never offered. Filtered by a typed search, a page's worth.
   */
  async candidates(role: PanelRole, search: string, limit = 200): Promise<{ id: string; name: string; email: string }[]> {
    const like = `%${search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const staff = await this.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .innerJoin(roles, eq(roles.key, users.role))
      .where(and(eq(users.isActive, true), eq(roles.isActive, true), or(eq(roles.isStaff, true), eq(roles.key, 'super_admin')), search.trim() === '' ? undefined : or(ilike(users.name, like), ilike(users.email, like))))
      .orderBy(asc(users.name))
      .limit(limit);
    const out: { id: string; name: string; email: string }[] = [];
    for (const u of staff) if (await this.access.can(u.id, PANEL_PERMISSION[role])) out.push(u);
    return out;
  }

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
      const found = await this.db.select({ id: users.id, name: users.name }).from(users).innerJoin(roles, eq(roles.key, users.role)).where(and(inArray(users.id, ids), eq(users.isActive, true), eq(roles.isActive, true), or(eq(roles.isStaff, true), eq(roles.key, 'super_admin'))));
      if (found.length !== ids.length) throw new FinanceError('NOT_FOUND', 'One of those people is not a member of staff who can sign in to the back office.');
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
