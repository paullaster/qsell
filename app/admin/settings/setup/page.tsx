import { notFound } from 'next/navigation';
import { findNavItemById } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

export default function AdminSetupHubPage() {
  const section = findNavItemById('settings-setup');
  if (!section) notFound();
  return <AdminNavHub section={section} />;
}
