import type { Metadata } from 'next';
import { binLocationsAction } from '@/server/domains/stock/bin-actions';
import { canPermission } from '@/server/domains/access-control/guard';
import { BinsClient } from '@/components/admin/stock/BinsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Bins and layout' };

export default function BinsPage() {
  // Both start now and run side by side; the frame shows at once.
  const locations = binLocationsAction();
  const canManage = canPermission('stock:bins_manage');
  const canMove = canPermission('stock:bins_move');
  const canGoLive = canPermission('stock:bins_golive');
  const canRules = canPermission('stock:bins_rules');
  const canTasks = canPermission('stock:tasks_manage');
  const canLots = Promise.all([
    canPermission('stock:lots_manage'),
    canPermission('stock:lots_hold'),
  ]).then(([manage, hold]) => ({ manage, hold }));
  return (
    <SettingsFrame label="bins and layout">
      <BinsClient
        locations={locations}
        canManage={canManage}
        canMove={canMove}
        canGoLive={canGoLive}
        canLots={canLots}
        canRules={canRules}
        canTasks={canTasks}
      />
    </SettingsFrame>
  );
}
