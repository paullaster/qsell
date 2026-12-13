'use client';

import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { confirmTaskAction } from '@/server/domains/stock/task-actions';
import { enqueue, isFinalRefusal, keyOf, markRejected, markSent, markTried, pending, tidy, type QueuedConfirm } from '@/lib/warehouse-outbox';

const QUEUE_KEY = 'warehouse-outbox-v1';
const DEVICE_KEY = 'warehouse-device-v1';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A phone that will not keep it still sends while the app is open.
  }
}

/** The last copy of something read from the server, so a screen opened with signal opens again without it. */
export const kept = {
  get: (key: string): unknown => read<unknown>(`warehouse-keep:${key}`, null),
  set: (key: string, value: unknown): void => write(`warehouse-keep:${key}`, value),
};

/**
 * The warehouse phone's link to the server: confirmations are written down on the phone first, then sent in order whenever there is
 * signal. A confirmation the server cannot take (somebody else did the job, the list was cancelled) is kept with its reason for the
 * person to see. A confirmation sent twice changes nothing, because each carries its own key.
 */
export interface WarehouseLink {
  online: boolean;
  queue: QueuedConfirm[];
  waiting: number;
  confirm: (job: { id: string; listId: string }, input: QueuedConfirm['input']) => void;
  flush: () => Promise<void>;
  dismiss: (key: string) => void;
}

const LinkContext = createContext<WarehouseLink | null>(null);

/** Makes the one link to the server for the whole app, so the frame and the screens inside it see the same queue. */
export function WarehouseProvider({ children }: { children: ReactNode }) {
  const link = useWarehouseLink();
  return createElement(LinkContext.Provider, { value: link }, children);
}

/** The app's link to the server: the one made by the frame. */
export function useWarehouse(): WarehouseLink {
  const link = useContext(LinkContext);
  if (link === null) throw new Error('The warehouse screens must be inside the warehouse frame.');
  return link;
}

function useWarehouseLink(): WarehouseLink {
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedConfirm[]>([]);
  const queueRef = useRef<QueuedConfirm[]>([]);
  const sending = useRef(false);

  const save = useCallback((next: QueuedConfirm[]) => {
    queueRef.current = next;
    setQueue(next);
    write(QUEUE_KEY, next);
  }, []);

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (const q of pending(queueRef.current)) {
        let answer: Awaited<ReturnType<typeof confirmTaskAction>>;
        try {
          answer = await confirmTaskAction(q.taskId, { ...q.input, clientKey: q.clientKey, deviceTime: q.deviceTime });
        } catch {
          // No signal, or the server did not answer: it waits for the next try, in the same order.
          save(markTried(queueRef.current, q.clientKey));
          setOnline(false);
          return;
        }
        setOnline(true);
        if (answer.ok) save(markSent(queueRef.current, q.clientKey));
        else if (isFinalRefusal(answer)) save(markRejected(queueRef.current, q.clientKey, answer.error));
        else return;
      }
    } finally {
      sending.current = false;
    }
  }, [save]);

  useEffect(() => {
    // What the phone kept is read once the screen is up (not while it is first drawn), and the first send follows it.
    const boot = window.setTimeout(() => {
      const first = tidy(read<QueuedConfirm[]>(QUEUE_KEY, []), new Date());
      queueRef.current = first;
      setQueue(first);
      setOnline(window.navigator.onLine);
      void flush();
    }, 0);
    const up = () => {
      setOnline(true);
      void flush();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    // A phone that thinks it is online may still have no signal: try again every so often while anything waits.
    const timer = window.setInterval(() => {
      if (pending(queueRef.current).length > 0) void flush();
    }, 20_000);
    return () => {
      window.clearTimeout(boot);
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      window.clearInterval(timer);
    };
  }, [flush]);

  const confirm = useCallback(
    (job: { id: string; listId: string }, input: QueuedConfirm['input']) => {
      const saved = read<string>(DEVICE_KEY, '');
      const device = saved === '' ? Math.random().toString(36).slice(2, 6) : saved;
      write(DEVICE_KEY, device);
      const key = keyOf(device, job.id, queueRef.current.filter((q) => q.taskId === job.id).length + 1);
      save(enqueue(queueRef.current, { clientKey: key, taskId: job.id, listId: job.listId, input, deviceTime: new Date().toISOString() }));
      void flush();
    },
    [flush, save],
  );

  const dismiss = useCallback((key: string) => save(queueRef.current.filter((q) => q.clientKey !== key)), [save]);

  return { online, queue, waiting: pending(queue).length, confirm, flush, dismiss };
}
