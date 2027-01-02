'use client';

import Link from 'next/link';
import { use } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Power, PowerOff, Trash2 } from 'lucide-react';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useFeedback } from '@/components/feedback/FeedbackProvider';
import { deleteDimensionValueAction, updateDimensionValueAction, valueRegisterAction, valueTotalsAction, type DimensionValueView, type DimensionView } from '@/server/domains/dimensions/actions';
import { SimpleRegister, type RegisterView } from '@/components/ui/data-list/SimpleRegister';
import { RowActions, type RowAction } from '@/components/ui/data-list/RowActions';
import { Chip, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';
import { VALUE_SPEC } from '@/lib/dimension-register';
import { has } from '@/lib/values';

type Dimension = DimensionView;
type Loaded = Extract<Awaited<ReturnType<typeof valueRegisterAction>>, { ok: true }>['data'];

const VIEWS: RegisterView[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'use', label: 'In use', set: { state: 'on' } },
  { id: 'blocked', label: 'Blocked', set: { kind: 'blocked' } },
  { id: 'off', label: 'Switched off', set: { state: 'off' } },
];

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

interface Props {
  dimensionPromise: Promise<{ ok: true; data: Dimension } | { ok: false; error: string }>;
  firstPage: ReturnType<typeof valueRegisterAction>;
}

export function AdminDimensionValuesClient({ dimensionPromise, firstPage }: Props) {
  const dimension = use(dimensionPromise);
  const first = use(firstPage);
  if (!dimension.ok) return <LoadFailed error={dimension.error} />;
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Register dimension={dimension.data} first={first.data} />;
}

function Register({ dimension, first }: { dimension: Dimension; first: Loaded }) {
  const router = useRouter();
  const run = useActionFeedback();
  const feedback = useFeedback();
  const { can } = first;
  const base = `/admin/settings/dimensions/${dimension.id}`;

  const actionsFor = (v: DimensionValueView, reload: () => void, reloadTotals: () => void): RowAction[] => {
    if (!can.manage) return [];
    const again = () => {
      reload();
      reloadTotals();
    };
    return [
      { id: 'edit', label: 'Edit', icon: Pencil, pinned: true, onSelect: () => router.push(`${base}/values/${v.id}/edit`) },
      {
        id: 'state',
        label: v.isActive ? 'Switch off' : 'Switch on',
        icon: v.isActive ? PowerOff : Power,
        onSelect: () => void run(() => updateDimensionValueAction(v.id, { isActive: !v.isActive }), { success: `${v.code} is ${v.isActive ? 'switched off' : 'switched on'}.` }).then((r) => r.ok && again()),
      },
      {
        id: 'delete',
        label: 'Delete',
        icon: Trash2,
        danger: true,
        onSelect: () =>
          void feedback.confirm({ title: `Delete ${v.code}?`, message: 'It is taken off every record that carries it. This cannot be taken back.', confirmLabel: 'Delete for good', danger: true }).then((yes) => {
            if (yes) void run(() => deleteDimensionValueAction(v.id), { success: `${v.code} deleted.` }).then((r) => r.ok && again());
          }),
      },
    ];
  };

  return (
    <SimpleRegister<DimensionValueView, Extract<Awaited<ReturnType<typeof valueTotalsAction>>, { ok: true }>['data']>
      label="Values"
      spec={VALUE_SPEC}
      sources="dimension-value"
      first={first}
      load={(input) => valueRegisterAction(dimension.id, input)}
      loadTotals={(f) => valueTotalsAction(dimension.id, f)}
      views={VIEWS}
      searchPlaceholder="Code or name"
      empty={{ none: 'This dimension has no values yet.', narrowed: 'No value matches that.' }}
      {...(can.manage ? { href: (v: DimensionValueView) => `${base}/values/${v.id}/edit` } : {})}
      exportBase={can.export ? `/api/admin/settings/dimensions/${dimension.id}/values/export` : undefined}
      header={(downloads) => (
        <>
          <Link href="/admin/settings/dimensions" className="inline-flex min-h-10 items-center text-xs text-fg-subtle hover:text-indigo-500">
            ← All dimensions
          </Link>
          <PageHeader
            title={`${dimension.code}: ${dimension.name}`}
            intro={dimension.optionString === 'branch' ? 'Each value here is a real branch: adding or changing one updates the branch.' : undefined}
            actions={
              <>
                {downloads}
                {can.manage ? (
                  <Link href={`${base}/values/new`} className={primaryClass}>
                    New value
                  </Link>
                ) : null}
              </>
            }
          />
        </>
      )}
      tiles={(t, show) => [
        { key: 'count', title: 'Values', body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.count)}</span> },
        { key: 'use', title: 'In use', pressLabel: 'Show the values in use', onPress: () => show('use'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.inUse)}</span> },
        { key: 'off', title: 'Switched off', pressLabel: 'Show the values switched off', onPress: () => show('off'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.switchedOff)}</span> },
        {
          key: 'blocked',
          title: 'Blocked',
          pressLabel: 'Show the blocked values',
          onPress: () => show('blocked'),
          ...(t !== null && t.blocked > 0 ? { tone: 'warn' as const } : {}),
          body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.blocked)}</span>,
        },
      ]}
      columns={({ reload, reloadTotals }) => [
        {
          id: 'value',
          header: 'Value',
          width: 'w-[34%]',
          card: 'title',
          sort: { asc: 'code', desc: 'newest' },
          cell: (v) => (
            <>
              <span className="block font-semibold text-fg-strong">{v.name}</span>
              <span className="block font-mono text-xs font-normal text-fg-muted">{v.code}</span>
            </>
          ),
        },
        { id: 'parent', header: 'Under', width: 'w-[24%]', card: 'subtitle', cell: (v) => (has(v.parentLabel) ? v.parentLabel : null) },
        {
          id: 'state',
          header: 'State',
          width: 'w-[22%]',
          card: 'status',
          cell: (v) => (
            <span className="flex flex-wrap gap-1">
              <Chip tone={v.isActive ? 'green' : 'gray'}>{v.isActive ? 'In use' : 'Switched off'}</Chip>
              {v.blocked ? <Chip tone="amber">Blocked</Chip> : null}
            </span>
          ),
        },
        { id: 'actions', header: '', width: 'w-[12%]', align: 'right', card: 'end', cell: (v) => <RowActions subject={v.code} actions={actionsFor(v, reload, reloadTotals)} /> },
      ]}
    />
  );
}
