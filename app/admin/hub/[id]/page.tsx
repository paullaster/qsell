import { notFound } from 'next/navigation';
import { findNavItemById, hasSubLinks } from '@/config/admin-nav';
import { AdminNavHub } from '@/components/admin/nav/AdminNavHub';

/**
 * The opening page of a module whose own address belongs to its first screen: it lists the nested modules instead of
 * showing one of them. Every module with nested modules opens on such a list (docs/PROJECT_RULES.md, section 16).
 */
export default async function AdminNavHubPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const section = findNavItemById(id);
  if (section === null || !hasSubLinks(section)) notFound();
  return <AdminNavHub section={section} />;
}
