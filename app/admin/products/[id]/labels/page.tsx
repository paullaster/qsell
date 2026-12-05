import type { Metadata } from 'next';
import { itemBarcodesAction, itemHeaderAction } from '@/server/domains/item-card/actions';
import { LabelsLoader } from '@/components/admin/item-card/LabelsLoader';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Print labels' };

/** Labels with the barcodes of one item, to print. Nothing is awaited here; a missing item shows the not-found page. */
export default async function LabelsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <SettingsFrame label="labels">
      <LabelsLoader productId={id} header={itemHeaderAction(id)} codes={itemBarcodesAction(id)} />
    </SettingsFrame>
  );
}
