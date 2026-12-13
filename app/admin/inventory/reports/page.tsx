import { redirect } from 'next/navigation';

/** The warehouse reports live under Reports now; an old link lands on the first of them. */
export default function WarehouseReportsMoved(): never {
  redirect('/admin/reports/warehouse-stock-by-bin');
}
