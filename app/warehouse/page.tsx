import type { Metadata } from 'next';
import { WarehouseHome } from '@/components/warehouse/WarehouseHome';

export const metadata: Metadata = { title: 'My lists' };

export default function WarehousePage() {
  return <WarehouseHome />;
}
