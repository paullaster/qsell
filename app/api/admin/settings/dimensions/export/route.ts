import { drizzleDb } from '@/server/db/drizzle/client';
import { DIMENSION_SPEC } from '@/lib/dimension-register';
import { dimensionTable } from '@/server/domains/dimensions/dimension-export';
import { exportDimensions } from '@/server/domains/dimensions/register';
import { downloadRegister } from '@/server/domains/settings/register-download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET the dimensions a filter matches as a file: `/api/admin/settings/dimensions/export?format=csv|xlsx|pdf&<the register's filter>`. */
export function GET(request: Request) {
  return downloadRegister(request, {
    spec: DIMENSION_SPEC,
    read: 'settings:read',
    plural: 'dimensions',
    title: 'Dimensions',
    load: (companyId, filter) => exportDimensions(drizzleDb, companyId, filter),
    table: dimensionTable,
  });
}
