import type { Metadata } from 'next';
import { needsReorderingAction, reorderAccessAction } from '@/server/domains/item-card/actions';
import { ReorderListClient } from '@/components/admin/item-card/ReorderListClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Items to reorder' };

export default function ReorderPage() {
  return (
    <SettingsFrame label="items to reorder">
      <ReorderListClient firstPage={needsReorderingAction()} access={reorderAccessAction()} />
    </SettingsFrame>
  );
}
