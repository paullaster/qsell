'use client';

import Link from 'next/link';
import { Suspense, use, useMemo, useState } from 'react';
import type { emailTemplatesListAction } from '@/server/domains/email-templates/actions';
import { EMAIL_DOMAINS } from '@/lib/email-templates/types';
import { Chip, LoadFailed, PageHeader, PageSkeleton, fieldClass } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type First = Awaited<ReturnType<typeof emailTemplatesListAction>>;
type Item = Extract<First, { ok: true }>['data'][number];

export function EmailTemplatesClient({ firstPromise }: { firstPromise: Promise<First> }) {
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <Suspense fallback={<PageSkeleton label="the emails" />}>
        <Loaded firstPromise={firstPromise} />
      </Suspense>
    </div>
  );
}

function Loaded({ firstPromise }: { firstPromise: Promise<First> }) {
  const first = use(firstPromise);
  return first.ok ? <Body items={first.data} /> : <LoadFailed error={first.error} />;
}

function Body({ items }: { items: Item[] }) {
  const date = useDate();
  const [typed, setTyped] = useState('');
  const needle = typed.trim().toLowerCase();
  const shown = useMemo(() => (needle === '' ? items : items.filter((i) => `${i.name} ${i.when}`.toLowerCase().includes(needle))), [items, needle]);
  const changed = items.filter((i) => i.customised).length;
  return (
    <>
      <PageHeader title="Email templates" intro={`The words of the ${String(items.length)} emails the system sends. Each starts with the wording it came with; ${changed === 0 ? 'none has been changed' : `${String(changed)} ${changed === 1 ? 'has' : 'have'} been changed`}.`} />
      <div>
        <label htmlFor="template-search" className="mb-1 block text-sm font-medium text-fg-muted">Find an email</label>
        <input id="template-search" type="search" className={fieldClass} placeholder="For example invoice, password or delivery" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} />
      </div>
      {shown.length === 0 ? (
        <p data-testid="templates-empty" className="text-sm text-fg-muted">No email matches “{typed.trim()}”.</p>
      ) : (
        <div className="space-y-3">
          {EMAIL_DOMAINS.map((domain) => {
            const rows = shown.filter((i) => i.domain === domain.code);
            if (rows.length === 0) return null;
            const done = rows.filter((r) => r.customised).length;
            return (
              <details key={domain.code} open={needle !== '' || undefined} className="group rounded-xl border border-line bg-surface-raised" data-testid={`templates-${domain.code}`}>
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block font-semibold text-fg-strong">{domain.label}</span>
                    <span className="block text-xs text-fg-muted">{domain.hint}</span>
                  </span>
                  <span className="shrink-0 text-xs text-fg-muted">{rows.length} {rows.length === 1 ? 'email' : 'emails'}{done === 0 ? '' : `, ${String(done)} changed`}</span>
                </summary>
                <ul className="divide-y divide-line border-t border-line" aria-label={domain.label}>
                  {rows.map((row) => (
                    <li key={row.key}>
                      <Link href={`/admin/settings/email/templates/${row.key}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-hover">
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-fg-strong">{row.name}</span>
                          <span className="block text-xs text-fg-muted">{row.when}</span>
                        </span>
                        {row.customised ? <Chip tone="sky">Changed{row.changedAt === null ? '' : ` ${date(row.changedAt)}`}</Chip> : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
      )}
    </>
  );
}
