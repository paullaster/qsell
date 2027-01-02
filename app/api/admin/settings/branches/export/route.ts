import { drizzleDb } from '@/server/db/drizzle/client';
import { BRANCH_SPEC } from '@/lib/branch-register';
import { branchTable } from '@/server/domains/branches/branch-export';
import { exportBranches } from '@/server/domains/branches/register';
import { downloadRegister } from '@/server/domains/settings/register-download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET the branches a filter matches as a file: `/api/admin/settings/branches/export?format=csv|xlsx|pdf&<the register's filter>`. */
export function GET(request: Request) {
  return downloadRegister(request, {
    spec: BRANCH_SPEC,
    read: 'branches:read',
    plural: 'branches',
    title: 'Branches',
    load: (companyId, filter) => exportBranches(drizzleDb, companyId, filter),
    table: branchTable,
  });
}
