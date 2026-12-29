'use client';

import { Tell } from '@/components/feedback/Tell';
import { useCompanyCurrency } from '@/components/company-currency';
import { use, useState } from 'react';
import Link from 'next/link';
import { customerTimelineAction } from '@/server/domains/crm/actions';
import type { customer360Action } from '@/server/domains/crm/report-actions';
import type { TimelineRow } from '@/server/domains/crm/timeline';
import { Timeline, type TimelineItem } from '@/components/ui/Timeline';
import { Chip, LoadFailed, attempt, buttonClass, cardClass } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';
import { HEALTH_WORDS } from '@/lib/crm-health';

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const TONE = { good: 'green', watch: 'amber', at_risk: 'red' } as const;

export function CustomerRelationship({ customerId, summaryPromise, firstPage }: { customerId: string; summaryPromise: ReturnType<typeof customer360Action>; firstPage: ReturnType<typeof customerTimelineAction> }) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const summary = use(summaryPromise);
  const page = use(firstPage);
  const date = useDate();
  const [rows, setRows] = useState<TimelineRow[] | null>(null);
  const [next, setNext] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  if (!summary.ok) return <LoadFailed error={summary.error} />;
  if (!page.ok) return <LoadFailed error={page.error} />;
  const s = summary.data;
  const shown = rows ?? page.data.rows;
  const cursor = next === undefined ? page.data.next : next;
  const more = async () => {
    if (cursor === null) return;
    const r = await attempt(customerTimelineAction({ customerId, after: cursor }));
    if (r.ok) {
      setRows([...shown, ...r.data.rows]);
      setNext(r.data.next);
    } else setError(r.error);
  };
  const items: TimelineItem[] = shown.map((r) => ({ id: String(r.seq), at: r.occurredAt, when: date(r.occurredAt), title: r.summary, tone: 'neutral', detail: r.reason, by: null }));
  const tiles: { label: string; value: string; href?: string }[] = [
    { label: 'Open cases', value: whole(s.openCases), href: '/admin/crm/cases' },
    { label: 'Open deals', value: s.openDeals === 0 ? '0' : `${whole(s.openDeals)} (${companyCurrency} ${whole(s.openDealValue)})`, href: '/admin/crm/deals' },
    { label: 'Follow-ups to do', value: whole(s.openActivities), href: '/admin/crm/my-day' },
    { label: 'Orders', value: whole(s.orders) },
    { label: 'Worth so far', value: `${companyCurrency} ${whole(s.lifetimeValue)}` },
    ...(s.lastOrderAt === null ? [] : [{ label: 'Last order', value: date(s.lastOrderAt) }]),
    ...(s.lastScorePercent === null ? [] : [{ label: 'Last survey score', value: `${String(s.lastScorePercent)}%` }]),
    { label: 'Contacts', value: whole(s.contacts), href: '/admin/crm/contacts' },
  ];
  return (
    <section aria-labelledby="customer-crm-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="customer-crm-heading" className="text-sm font-bold text-fg-strong">Relationship</h3>
        <Chip tone={TONE[s.health.level]}>{HEALTH_WORDS[s.health.level]}</Chip>
      </div>
      {s.health.reasons.length === 0 ? null : (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-fg">
          {s.health.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className={cardClass}>
            <dt className="text-xs text-fg-muted">{t.href === undefined ? t.label : <Link href={t.href} className="underline-offset-2 hover:underline">{t.label}</Link>}</dt>
            <dd className="mt-0.5 text-lg font-bold text-fg-strong tabular-nums">{t.value}</dd>
          </div>
        ))}
      </dl>
      <div className={`${cardClass} space-y-2`}>
        <h4 className="text-sm font-bold text-fg-strong">Activity</h4>
        <Tell kind="error" title={error} />
        {items.length === 0 ? <p className="text-sm text-fg-muted">Nothing has been recorded for this customer yet.</p> : <Timeline label="Customer history" items={items} />}
        {cursor === null ? null : <button type="button" className={buttonClass} onClick={() => void more()}>Show more</button>}
      </div>
    </section>
  );
}
