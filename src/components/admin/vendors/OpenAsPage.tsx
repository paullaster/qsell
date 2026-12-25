'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

/** A dialog route that caught an address that is a page of its own (a note's neighbours: new, no-order, ...) loads that page in full. */
export function OpenAsPage({ id }: { id: string }) {
  const search = useSearchParams().toString();
  useEffect(() => {
    // The address bar may not have changed yet, so the page is named here rather than reloaded.
    window.location.replace(`/admin/vendors/receipts/${encodeURIComponent(id)}${search === '' ? '' : `?${search}`}`);
  }, [id, search]);
  return null;
}
