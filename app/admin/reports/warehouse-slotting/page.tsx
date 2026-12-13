import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Slotting suggestions' };

export default function Page() {
  return <WarehouseReportScreen report="slotting" />;
}
