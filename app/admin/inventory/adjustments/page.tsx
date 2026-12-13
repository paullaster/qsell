import type { Metadata } from 'next';
import { stockAdjustmentsPageAction } from '@/server/domains/stock/adjustment-actions';
import { canPermission } from '@/server/domains/access-control/guard';
import { AdjustmentsClient } from '@/components/admin/stock/AdjustmentsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Stock adjustments' };

export default function StockAdjustmentsPage() {
  const firstPage = stockAdjustmentsPageAction({});
  const canAdjust = canPermission('stock:adjust');
  return (
    <SettingsFrame label="stock adjustments">
      <AdjustmentsClient firstPage={firstPage} canAdjust={canAdjust} />
    </SettingsFrame>
  );
}
