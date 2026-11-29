'use client';

import { vanPackAction } from '@/server/domains/van-sales/actions';
import { forgetOtherDays, savePack } from './store';

/** The page the rep works from with no signal, and the file that keeps it (and what it needs to start) in the browser. */
export const OFFLINE_VAN_PATH = '/rep/offline';
const WORKER = '/rep-sw.js';

/**
 * Makes this phone ready to keep working the day if the signal drops: keeps the page and its files, and the day's pack. Safe to call again at any time. Returns
 * why it could not, in words.
 */
export async function prepareOfflineVan(dayId: string): Promise<{ ok: true; savedAt: string } | { ok: false; error: string }> {
  try {
    if (!('serviceWorker' in navigator)) return { ok: false, error: 'This browser cannot keep the day for use with no signal.' };
    const made = await vanPackAction(dayId);
    if (!made.ok) return made;
    const savedAt = new Date().toISOString();
    await savePack({ dayId, savedAt, pack: made.data });
    await forgetOtherDays(dayId);
    await navigator.serviceWorker.register(WORKER, { scope: '/rep' });
    await navigator.serviceWorker.ready;
    // Fetching the page through the worker is what keeps it.
    await fetch(OFFLINE_VAN_PATH, { credentials: 'same-origin', headers: { accept: 'text/html' } });
    return { ok: true, savedAt };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The phone could not be made ready for use with no signal.' };
  }
}
