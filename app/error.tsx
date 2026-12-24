'use client';

import { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';
import { orElse } from '@/lib/values';
import { useStaleBuildReload } from '@/components/StaleBuildReload';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const stale = useStaleBuildReload(error);
  useEffect(() => {
    if (!stale) Sentry.captureException(error);
  }, [error, stale]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="max-w-md space-y-4 text-center">
        <h2 className="text-xl font-semibold text-fg-strong">Something went wrong</h2>
        <p className="text-sm text-fg-muted">{stale ? 'The site was updated. Reload to continue.' : orElse(error.message, 'Unexpected error')}</p>
        <button
          type="button"
          onClick={stale ? () => window.location.reload() : reset}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm text-white hover:bg-indigo-500"
        >
          {stale ? 'Reload' : 'Try again'}
        </button>
      </div>
    </div>
  );
}
