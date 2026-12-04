import { notFound } from 'next/navigation';
import { findNavItemById } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

export default function AdminApprovalSettingsHubPage() {
  const section = findNavItemById('settings-approvals');
  if (!section) notFound();
  return <AdminNavHub section={section} />;
}
