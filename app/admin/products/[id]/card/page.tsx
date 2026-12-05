import type { Metadata } from 'next';
import { itemCardAccessAction } from '@/server/domains/item-card/actions';
import { ItemCardLoader } from '@/components/admin/item-card/ItemCardLoader';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Item card' };

/**
 * One item with its live stock, cost and price facts. Nothing is awaited here: the person's rights and every box are started now
 * and the card draws its frame at once, each box filling in as its own answer arrives. A missing item shows the not-found page.
 */
export default async function ItemCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <SettingsFrame label="item card">
      <ItemCardLoader productId={id} access={itemCardAccessAction()} />
    </SettingsFrame>
  );
}
