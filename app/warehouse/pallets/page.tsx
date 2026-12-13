import type { Metadata } from 'next';
import { WarehousePalletScreen } from '@/components/warehouse/WarehousePalletScreen';

export const metadata: Metadata = { title: 'Move a pallet' };

export default function WarehousePalletsPage() {
  return <WarehousePalletScreen />;
}
