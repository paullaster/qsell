'use client';

import { productGridClassName } from '@/config/company-ui';
import { useCompanyUiConfig } from '@/components/company/CompanyUiConfigProvider';

export function SkeletonCard() {
  return (
    <div className="animate-pulse space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div className="h-48 w-full rounded-xl bg-pulse" />
      <div className="space-y-2">
        <div className="h-4 w-1/3 rounded bg-pulse" />
        <div className="h-5 w-3/4 rounded bg-pulse" />
        <div className="h-4 w-full rounded bg-pulse" />
      </div>
      <div className="flex items-center justify-between pt-2">
        <div className="h-6 w-1/4 rounded bg-pulse" />
        <div className="h-9 w-28 rounded-lg bg-pulse" />
      </div>
    </div>
  );
}

/** Names for the placeholders of a loading list, so each has a key of its own. */
const slots = (count: number): string[] => Array.from({ length: count }, (_, i) => `slot-${String(i)}`);

export function SkeletonGrid({ count = 6 }: { count?: number }) {
  const { productGrid } = useCompanyUiConfig();
  return (
    <div className={productGridClassName(productGrid.desktopColumns)}>
      {slots(count).map((slot) => (
        <SkeletonCard key={slot} />
      ))}
    </div>
  );
}

export function SkeletonDashboard() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
        {slots(4).map((slot) => (
          <div key={slot} className="h-28 rounded-2xl border border-line bg-surface p-4" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="h-80 rounded-2xl border border-line bg-surface lg:col-span-2" />
        <div className="h-80 rounded-2xl border border-line bg-surface" />
      </div>
    </div>
  );
}

export const SkeletonMetrics = SkeletonDashboard;

export function SkeletonTable() {
  return (
    <div className="animate-pulse space-y-4 rounded-2xl border border-line bg-surface p-6">
      <div className="h-6 w-1/4 rounded bg-pulse" />
      <div className="space-y-3 pt-2">
        {slots(5).map((slot) => (
          <div key={slot} className="h-12 rounded-lg bg-pulse" />
        ))}
      </div>
    </div>
  );
}

/** A list page: the filter bar, then rows. Shaped like `DataList` so nothing jumps when the real list arrives. */
export function SkeletonList({ rows = 8 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse space-y-4 motion-reduce:animate-none">
      <div className="h-9 w-1/3 rounded bg-pulse" />
      <div className="flex flex-wrap gap-3">
        <div className="h-11 min-w-48 flex-1 rounded-xl bg-pulse" />
        <div className="h-11 w-36 rounded-xl bg-pulse" />
        <div className="h-11 w-36 rounded-xl bg-pulse" />
      </div>
      <div className="space-y-2 rounded-2xl border border-line bg-surface p-4">
        {slots(rows).map((slot) => (
          <div key={slot} className="h-12 rounded-lg bg-pulse" />
        ))}
      </div>
    </div>
  );
}

/** A form page: a heading, then fields in columns, then the save button. */
export function SkeletonForm({ fields = 8 }: { fields?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse space-y-5 motion-reduce:animate-none">
      <div className="h-9 w-1/4 rounded bg-pulse" />
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-2 lg:grid-cols-4">
        {slots(fields).map((slot) => (
          <div key={slot} className="space-y-2">
            <div className="h-4 w-1/2 rounded bg-pulse" />
            <div className="h-11 rounded-xl bg-pulse" />
          </div>
        ))}
      </div>
      <div className="h-11 w-32 rounded-xl bg-pulse" />
    </div>
  );
}

/** A plain page: a heading and a few blocks of text. For the small screens (sign in, a notice, an account page). */
export function SkeletonPage() {
  return (
    <div aria-busy="true" aria-label="Loading" className="mx-auto w-full max-w-3xl animate-pulse space-y-4 p-4 motion-reduce:animate-none sm:p-8">
      <div className="h-9 w-1/2 rounded bg-pulse" />
      <div className="h-40 rounded-2xl border border-line bg-surface" />
      <div className="h-24 rounded-2xl border border-line bg-surface" />
    </div>
  );
}
