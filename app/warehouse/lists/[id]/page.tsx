import type { Metadata } from 'next';
import { WarehouseListScreen } from '@/components/warehouse/WarehouseListScreen';

export const metadata: Metadata = { title: 'List' };

export default async function WarehouseListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WarehouseListScreen id={id} />;
}
