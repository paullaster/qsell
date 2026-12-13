import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Batch trace' };

export default function Page() {
  return <WarehouseReportScreen report="lot_trace" />;
}
