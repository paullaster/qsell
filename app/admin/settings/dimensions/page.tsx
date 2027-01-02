import { dimensionRegisterAction } from '@/server/domains/dimensions/actions';
import { AdminDimensionsClient } from '@/components/admin/settings/AdminDimensionsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function AdminDimensionsPage() {
  // Started now and read by the screen inside its frame, so the frame shows at once.
  const firstPage = dimensionRegisterAction({});
  return (
    <SettingsFrame label="dimensions">
      <AdminDimensionsClient firstPage={firstPage} />
    </SettingsFrame>
  );
}
