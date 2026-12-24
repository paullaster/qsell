import { and, eq, sql, type SQL } from 'drizzle-orm';
import { users } from '@/server/db/drizzle/schema';

/**
 * An account that is staff: super_admin, or a role marked as a back-office role and switched on. A customer, a vendor's portal login, a rider and any
 * role that is not a staff role are never staff. It reads the same as `UserRepository.isStaffRoleKey`: an admin or manager whose role row has not been seeded is still staff. This is the one test every list of people to give work, approvals or permissions to uses, so a
 * vendor's login can never be offered, or saved, as someone who approves.
 */
export const IS_STAFF_ACCOUNT: SQL = sql`(${users.role} = 'super_admin' OR EXISTS (SELECT 1 FROM roles r WHERE r.key = ${users.role} AND r.is_staff AND r.is_active) OR (${users.role} IN ('admin', 'manager') AND NOT EXISTS (SELECT 1 FROM roles r WHERE r.key = ${users.role})))`;

/** A staff account that can sign in now: staff, and neither suspended nor switched off. */
export const ACTIVE_STAFF_ACCOUNT: SQL = and(IS_STAFF_ACCOUNT, eq(users.status, 'active'), eq(users.isActive, true)) ?? IS_STAFF_ACCOUNT;
