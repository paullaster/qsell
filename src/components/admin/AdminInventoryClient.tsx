'use client';

import { useRouter } from 'next/navigation';
import { AdminInventory } from '@/components/admin/AdminInventory';
import type { Product } from '@/types/index';

export function AdminInventoryClient({
  productsPromise,
}: {
  productsPromise: Promise<Product[]>;
}) {
  const router = useRouter();
  return (
    <AdminInventory
      productsPromise={productsPromise}
      onRefresh={() => router.refresh()}
    />
  );
}
