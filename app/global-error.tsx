'use client';

import { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';
import { useStaleBuildReload } from '@/components/StaleBuildReload';

export default function GlobalError({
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
    <html>
      <body>
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
          <h1 className="text-xl font-semibold">Something went wrong</h1>
          <p>{stale ? 'The site was updated. Reload to continue.' : 'We couldn’t load this page. Please try again.'}</p>
          {error.digest !== undefined && error.digest !== '' && <p className="font-mono text-xs">Reference: {error.digest}</p>}
          <button type="button" onClick={stale ? () => window.location.reload() : reset}>
            {stale ? 'Reload' : 'Try again'}
          </button>
        </main>
      </body>
    </html>
  );
}
