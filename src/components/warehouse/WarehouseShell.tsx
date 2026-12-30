'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonClass } from '@/components/ui/screen-kit';
import { WarehouseProvider, useWarehouse } from './useWarehouse';

/** The frame of the warehouse app: where you are, whether the phone has signal, and how many confirmations are waiting to be sent. */
export function WarehouseShell({ children }: { children: ReactNode }) {
  return (
    <WarehouseProvider>
      <Frame>{children}</Frame>
    </WarehouseProvider>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { online, waiting, queue, flush, dismiss } = useWarehouse();
  const refused = queue.filter((q) => q.state === 'rejected');
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-raised px-4 py-3">
        <Link href="/warehouse" className="text-base font-bold text-fg-strong">Warehouse</Link>
        <LiveRegion as="p" className="flex flex-wrap items-center gap-2 text-xs" kind="status" aria-live="polite">
          <span className={`rounded-full px-2 py-0.5 font-semibold ${online ? 'bg-emerald-500/15 text-emerald-700' : 'bg-amber-500/15 text-amber-700'}`}>{online ? 'Connected' : 'No signal'}</span>
          {waiting > 0 ? (
            <button type="button" className={buttonClass} onClick={() => void flush()}>
              {String(waiting)} waiting to be sent. Send now
            </button>
          ) : null}
        </LiveRegion>
      </header>
      {refused.length === 0 ? null : (
        <LiveRegion as="section" className="space-y-2 border-b border-red-500/30 bg-red-500/10 px-4 py-3" aria-label="Not accepted" kind="alert">
          <p className="text-sm font-semibold text-red-700">{String(refused.length)} confirmation{refused.length === 1 ? ' was' : 's were'} not accepted</p>
          <ul className="space-y-1">
            {refused.map((r) => (
              <li key={r.clientKey} className="flex flex-wrap items-center justify-between gap-2 text-sm text-red-700">
                <span>{r.reason ?? 'The server could not take it.'}</span>
                <button type="button" className={buttonClass} onClick={() => dismiss(r.clientKey)}>Dismiss</button>
              </li>
            ))}
          </ul>
        </LiveRegion>
      )}
      <main className="flex-1 px-4 py-4">{children}</main>
    </div>
  );
}
