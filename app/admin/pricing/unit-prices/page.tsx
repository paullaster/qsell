import type { Metadata } from 'next';
import { canPermission } from '@/server/domains/access-control/guard';
import { pricingSettingsAction } from '@/server/domains/pricing/pricing-settings-actions';
import { UnitPricesSettingsClient } from '@/components/admin/pricing/UnitPricesSettingsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Carton prices' };

export default function UnitPricesSettingsPage() {
  return (
    <SettingsFrame label="carton prices">
      <UnitPricesSettingsClient settings={pricingSettingsAction()} canManage={canPermission('pricing:manage')} />
    </SettingsFrame>
  );
}
