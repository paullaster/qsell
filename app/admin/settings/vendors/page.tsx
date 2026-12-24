import { notFound } from 'next/navigation';
import { findNavItemById } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

export default function AdminVendorSettingsHubPage() {
  const section = findNavItemById('settings-vendors');
  if (!section) notFound();
  return <AdminNavHub section={section} />;
}
