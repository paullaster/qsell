import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Shrinkage' };

export default function Page() {
  return <WarehouseReportScreen report="shrinkage" />;
}
