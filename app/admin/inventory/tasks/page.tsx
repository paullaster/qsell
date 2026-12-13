import type { Metadata } from 'next';
import { canPermission } from '@/server/domains/access-control/guard';
import { StockTasksClient } from '@/components/admin/stock/StockTasksClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Warehouse jobs' };

export default function StockTasksPage() {
  // The rights start now, beside the screen's own reads, and the frame shows at once.
  const canManage = canPermission('stock:tasks_manage');
  return (
    <SettingsFrame label="warehouse jobs">
      <StockTasksClient canManage={canManage} />
    </SettingsFrame>
  );
}
