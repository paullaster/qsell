'use client';

import type { VanPack } from '@/server/domains/van-sales/offline';
import { inOrder, type OutboxEntry } from './outbox';

/**
 * The phone's memory in the browser (IndexedDB): the day's pack (kept while online), this phone's own number, and every document written for the day,
 * waiting to be sent and afterwards. Every read and write is wrapped by its caller: a browser that blocks storage simply cannot work with no signal.
 */
const NAME = 'qsell-offline-van';
const VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser cannot keep the day on the phone.'));
      return;
    }
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('packs')) db.createObjectStore('packs', { keyPath: 'dayId' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The phone\'s memory could not be opened.'));
  });
}

type StoreName = 'meta' | 'packs' | 'outbox';

function run<T>(store: StoreName, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const request = work(tx.objectStore(store));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('The phone\'s memory could not be used.'));
        tx.oncomplete = () => db.close();
      }),
  );
}

export interface KeptPack {
  dayId: string;
  savedAt: string;
  pack: VanPack;
}

export const savePack = (kept: KeptPack): Promise<IDBValidKey> => run('packs', 'readwrite', (s) => s.put(kept));
export const getPack = (dayId: string): Promise<KeptPack | undefined> => run<KeptPack | undefined>('packs', 'readonly', (s) => s.get(dayId) as IDBRequest<KeptPack | undefined>);
export const outboxPut = (entry: OutboxEntry): Promise<IDBValidKey> => run('outbox', 'readwrite', (s) => s.put(entry));
export const outboxDelete = (key: string): Promise<undefined> => run('outbox', 'readwrite', (s) => s.delete(key));
export const outboxAll = async (): Promise<OutboxEntry[]> => (await run<OutboxEntry[]>('outbox', 'readonly', (s) => s.getAll() as IDBRequest<OutboxEntry[]>)).sort(inOrder);
export const outboxFor = async (dayId: string): Promise<OutboxEntry[]> => (await outboxAll()).filter((e) => e.dayId === dayId);

/** How many documents of this day are still on this phone, waiting to be sent or unable to be taken. Zero when the browser has none to keep. */
export async function waitingFor(dayId: string): Promise<number> {
  try {
    return (await outboxFor(dayId)).filter((e) => e.state !== 'sent').length;
  } catch {
    return 0;
  }
}

const getMeta = <T>(key: string): Promise<T | undefined> => run<T | undefined>('meta', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
const setMeta = (key: string, value: unknown): Promise<IDBValidKey> => run('meta', 'readwrite', (s) => s.put(value, key));

/** This phone's short name, made once and kept (it prefixes the reference given to every customer). */
export async function deviceId(): Promise<string> {
  const known = await getMeta<string>('deviceId');
  if (known !== undefined) return known;
  const made = Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  await setMeta('deviceId', made);
  return made;
}

/** The next number for a reference on this phone. */
export async function nextCounter(): Promise<number> {
  const next = ((await getMeta<number>('counter')) ?? 0) + 1;
  await setMeta('counter', next);
  return next;
}

/** Lets go of the packs and the sent documents of other days, so the phone does not keep a day after it is over. Documents still waiting are never let go. */
export async function forgetOtherDays(dayId: string): Promise<void> {
  const entries = await outboxAll();
  const stillWaiting = new Set(entries.filter((e) => e.state !== 'sent').map((e) => e.dayId));
  for (const e of entries) if (e.dayId !== dayId && e.state === 'sent') await outboxDelete(e.key);
  const db = await open();
  const packs = await new Promise<KeptPack[]>((resolve, reject) => {
    const request = db.transaction('packs', 'readonly').objectStore('packs').getAll() as IDBRequest<KeptPack[]>;
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The phone\'s memory could not be read.'));
  });
  db.close();
  for (const p of packs) if (p.dayId !== dayId && !stillWaiting.has(p.dayId)) await run('packs', 'readwrite', (s) => s.delete(p.dayId));
}
