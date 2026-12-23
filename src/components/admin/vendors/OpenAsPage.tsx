'use client';

import { useEffect } from 'react';

/** A dialog route that caught an address that is a page of its own (a note's neighbours: new, no-order, ...) loads that page in full. */
export function OpenAsPage() {
  useEffect(() => {
    window.location.reload();
  }, []);
  return null;
}
