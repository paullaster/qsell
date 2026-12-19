import { notFound } from 'next/navigation';
import { findNavItemById } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

export default function AdminPurchasesSettingsHubPage() {
  const section = findNavItemById('settings-purchases');
  if (!section) notFound();
  return <AdminNavHub section={section} />;
}
