import { getDimensionAction, valueRegisterAction } from '@/server/domains/dimensions/actions';
import { AdminDimensionValuesClient } from '@/components/admin/settings/AdminDimensionValuesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function AdminDimensionValuesPage({ params }: { params: Promise<{ id: string }> }) {
  // Nothing is awaited here: the dimension and its first page of values start at once.
  const dimension = params.then(({ id }) => getDimensionAction(id));
  const firstPage = params.then(({ id }) => valueRegisterAction(id, {}));
  return (
    <SettingsFrame label="dimension values">
      <MissingAs404 result={dimension}>
        <AdminDimensionValuesClient dimensionPromise={dimension} firstPage={firstPage} />
      </MissingAs404>
    </SettingsFrame>
  );
}
