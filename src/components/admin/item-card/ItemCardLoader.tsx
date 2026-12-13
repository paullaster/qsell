import { MissingAs404 } from '@/components/ui/missing-record';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { ItemCardClient } from './ItemCardClient';
import { startItemCardReads, type ItemCardAccess } from './reads';

/**
 * Decides which boxes this person may have (a decision, so it is awaited), starts them all together, and shows the not-found page
 * when the item is not there. The card itself draws at once and each box fills in as its own answer arrives.
 */
export async function ItemCardLoader({ productId, access }: { productId: string; access: Promise<ItemCardAccess> }) {
  const rights = await access;
  const initial = startItemCardReads(productId, rights);
  return (
    <MissingAs404 result={initial.header}>
      <ItemCardClient productId={productId} initial={initial} access={rights} today={businessDate()} />
    </MissingAs404>
  );
}
