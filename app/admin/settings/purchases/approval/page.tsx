import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { PurchaseApprovalClient } from '@/components/admin/settings/purchases/PurchaseApprovalClient';
import { controlsAction } from '@/server/domains/controls/actions';
import { purchaseApprovalRulesAction } from '@/server/domains/vendors/po-actions';

export const metadata: Metadata = { title: 'Purchase approval' };

export default function PurchaseApprovalPage() {
  const first = purchaseApprovalRulesAction();
  return (
    <SettingsFrame label="purchase approval">
      <PurchaseApprovalClient firstPromise={first} controls={controlsAction('purchasing')} />
    </SettingsFrame>
  );
}
