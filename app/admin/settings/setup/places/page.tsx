import { notFound } from 'next/navigation';
import { findNavItemById } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

export default function AdminPlacesSettingsHubPage() {
  const section = findNavItemById('settings-places');
  if (!section) notFound();
  return <AdminNavHub section={section} />;
}
