import type { Metadata } from 'next';
import { stockAdjustmentFormAction } from '@/server/domains/stock/adjustment-actions';
import { AdjustmentFormPage } from '@/components/admin/stock/AdjustmentFormPage';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'New stock adjustment' };

export default function NewStockAdjustmentPage({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const form = stockAdjustmentFormAction();
  const startWith = searchParams.then((q) => (typeof q.item === 'string' && q.item !== '' ? q.item.slice(0, 80) : null));
  return (
    <SettingsFrame label="the adjustment form">
      <AdjustmentFormPage formPromise={form} startWith={startWith} />
    </SettingsFrame>
  );
}
