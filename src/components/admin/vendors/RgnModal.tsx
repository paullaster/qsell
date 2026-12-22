'use client';

import { useRouter } from 'next/navigation';
import { RouteModal } from '@/components/admin/RouteModal';

/** The dialog a received goods note opens in over the screen it was opened from; closing it goes back to that screen. */
export function RgnModal({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  return <RouteModal title="Received goods note" onClose={() => router.back()} full>{children}</RouteModal>;
}
