import { notFound } from 'next/navigation';
import { findNavItemById } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

/** The opening page of Proforma invoices: it lists what is in the module (docs/PROJECT_RULES.md, section 16). */
export default function AdminProformaHubPage() {
  const section = findNavItemById('proforma-invoices');
  if (!section) notFound();
  return <AdminNavHub section={section} />;
}
