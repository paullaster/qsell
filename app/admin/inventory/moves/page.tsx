import type { Metadata } from 'next';
import { stockMovesAction } from '@/server/domains/stock/moves-actions';
import { StockMovesClient } from '@/components/admin/stock/StockMovesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Stock moves' };

export default function StockMovesPage() {
  const firstPage = stockMovesAction({});
  return (
    <SettingsFrame label="stock moves">
      <StockMovesClient firstPage={firstPage} />
    </SettingsFrame>
  );
}
