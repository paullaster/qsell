import type { Metadata } from 'next';
import { WarehouseReportScreen } from '@/components/admin/stock/WarehouseReportScreen';

export const metadata: Metadata = { title: 'Bin utilisation' };

export default function Page() {
  return <WarehouseReportScreen report="bin_utilisation" />;
}
