'use client';

import { useEffect } from 'react';

/** Puts the warehouse app's service worker in place, so the screens opened with signal can be opened again without it. */
export function RegisterWarehouseWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/warehouse-sw.js', { scope: '/warehouse' }).catch(() => undefined);
  }, []);
  return null;
}
