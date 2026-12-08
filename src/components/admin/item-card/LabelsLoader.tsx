import { MissingAs404 } from '@/components/ui/missing-record';
import type { BarcodeRow } from '@/lib/barcodes';
import type { ItemHeader } from '@/lib/item-card';
import type { Answer } from './boxes';
import { LabelsClient } from './LabelsClient';

export function LabelsLoader({ productId, header, codes }: { productId: string; header: Answer<ItemHeader>; codes: Answer<BarcodeRow[]> }) {
  return (
    <MissingAs404 result={header}>
      <LabelsClient productId={productId} header={header} codes={codes} />
    </MissingAs404>
  );
}
