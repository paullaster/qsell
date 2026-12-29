'use client';

import * as Sentry from '@sentry/nextjs';
import Link from 'next/link';
import { useEffect } from 'react';
import { useStaleBuildReload } from '@/components/StaleBuildReload';
import { CopyReference } from './CopyReference';
import { KIND_STYLE } from './kind-style';

const WORDS = {
  shop: { title: 'We could not show this page', message: 'Please try again in a moment. Nothing you did was lost.', home: { label: 'Back to the shop', href: '/' } },
  console: { title: 'This screen could not be shown', message: 'Try again. If it keeps happening, quote the reference to support.', home: { label: 'Back to the dashboard', href: '/admin' } },
  page: { title: 'Something went wrong', message: 'Please try again in a moment.', home: { label: 'Back to the start', href: '/' } },
} as const;

/** What an `error.tsx` shows: what happened in plain words, a reference for support, and the way out. Details go to the team, never to the screen. */
export function RouteError({ error, reset, scope }: { error: Error & { digest?: string }; reset: () => void; scope: keyof typeof WORDS }) {
  const stale = useStaleBuildReload(error);
  useEffect(() => {
    if (!stale) Sentry.captureException(error);
  }, [error, stale]);
  const words = WORDS[scope];
  const { Icon, icon } = KIND_STYLE.fatal;
  const reference = error.digest !== undefined && error.digest !== '' ? error.digest : null;
  return (
    <div className="mx-auto flex min-h-[50dvh] max-w-lg items-center justify-center p-4">
      <div className="w-full rounded-2xl border border-line bg-surface-raised p-6 text-fg shadow-xl">
        <div className="flex items-start gap-3">
          <Icon className={`mt-1 h-6 w-6 shrink-0 ${icon}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-fg-strong">{stale ? 'The site was updated' : words.title}</h1>
            <p className="mt-1 text-sm text-fg-muted">{stale ? 'Reload to carry on.' : words.message}</p>
            {reference === null ? null : <CopyReference reference={reference} />}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={stale ? () => window.location.reload() : reset}
            className="inline-flex min-h-10 items-center rounded-lg bg-fg-strong px-4 text-sm font-medium text-canvas hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
          >
            {stale ? 'Reload' : 'Try again'}
          </button>
          <Link href={words.home.href} className="inline-flex min-h-10 items-center rounded-lg border border-line px-4 text-sm text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-indigo-500">
            {words.home.label}
          </Link>
        </div>
      </div>
    </div>
  );
}
