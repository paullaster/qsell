import { drizzleDb } from '@/server/db/drizzle/client';
import { VALUE_SPEC } from '@/lib/dimension-register';
import { getContainer } from '@/server/di/container';
import { valueTable } from '@/server/domains/dimensions/dimension-export';
import { exportValues } from '@/server/domains/dimensions/register';
import { downloadRegister } from '@/server/domains/settings/register-download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET the values of one dimension a filter matches as a file. The dimension must be this company's; anything else is answered as not found. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let code = '';
  return await downloadRegister(request, {
    spec: VALUE_SPEC,
    read: 'settings:read',
    plural: 'values',
    title: 'Dimension values',
    load: async (companyId, filter) => {
      const dimension = UUID.test(id) ? await getContainer().dimensions.getById(id) : null;
      if (dimension?.companyId !== companyId) throw new Error('That dimension does not exist.');
      code = dimension.code;
      return await exportValues(drizzleDb, id, filter);
    },
    table: (rows) => valueTable(rows, code),
  });
}
