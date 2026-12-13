import type { Metadata } from 'next';
import { stockAdjustmentSettingsAction } from '@/server/domains/stock/adjustment-actions';
import { AdjustmentRulesClient } from '@/components/admin/stock/AdjustmentRulesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Adjustment rules' };

export default function StockAdjustmentRulesPage() {
  return (
    <SettingsFrame label="the adjustment rules">
      <AdjustmentRulesClient firstPromise={stockAdjustmentSettingsAction()} />
    </SettingsFrame>
  );
}
