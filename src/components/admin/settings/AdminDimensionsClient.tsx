'use client';

import Link from 'next/link';
import { use } from 'react';
import { useRouter } from 'next/navigation';
import { ListTree, Pencil, Power, PowerOff, Trash2 } from 'lucide-react';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useFeedback } from '@/components/feedback/FeedbackProvider';
import { deleteDimensionAction, dimensionRegisterAction, dimensionTotalsAction, updateDimensionAction, type DimensionView } from '@/server/domains/dimensions/actions';
import { SimpleRegister, type RegisterView } from '@/components/ui/data-list/SimpleRegister';
import { RowActions, type RowAction } from '@/components/ui/data-list/RowActions';
import { Chip, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';
import { DIMENSION_SPEC } from '@/lib/dimension-register';
import { has } from '@/lib/values';

const VIEWS: RegisterView[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'use', label: 'In use', set: { state: 'on' } },
  { id: 'global', label: 'Global', set: { kind: 'global' } },
  { id: 'shortcut', label: 'Shortcut', set: { kind: 'shortcut' } },
  { id: 'off', label: 'Switched off', set: { state: 'off' } },
];

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

export function AdminDimensionsClient({ firstPage }: { firstPage: ReturnType<typeof dimensionRegisterAction> }) {
  const first = use(firstPage);
  return first.ok ? <Register first={first.data} /> : <LoadFailed error={first.error} />;
}

function Register({ first }: { first: Extract<Awaited<ReturnType<typeof dimensionRegisterAction>>, { ok: true }>['data'] }) {
  const router = useRouter();
  const run = useActionFeedback();
  const feedback = useFeedback();
  const { can } = first;

  const actionsFor = (d: DimensionView, reload: () => void, reloadTotals: () => void): RowAction[] => {
    const again = () => {
      reload();
      reloadTotals();
      router.refresh();
    };
    const list: RowAction[] = [{ id: 'values', label: 'Values', icon: ListTree, pinned: true, onSelect: () => router.push(`/admin/settings/dimensions/${d.id}`) }];
    if (!can.manage) return list;
    list.push({ id: 'edit', label: 'Edit', icon: Pencil, pinned: true, onSelect: () => router.push(`/admin/settings/dimensions/${d.id}/edit`) });
    list.push({
      id: 'state',
      label: d.isActive ? 'Switch off' : 'Switch on',
      icon: d.isActive ? PowerOff : Power,
      onSelect: () => void run(() => updateDimensionAction(d.id, { isActive: !d.isActive }), { success: `${d.code} is ${d.isActive ? 'switched off' : 'switched on'}.` }).then((r) => r.ok && again()),
    });
    list.push({
      id: 'delete',
      label: 'Delete',
      icon: Trash2,
      danger: true,
      onSelect: () =>
        void feedback.confirm({ title: `Delete ${d.code}?`, message: 'Its values are deleted with it. This cannot be taken back.', confirmLabel: 'Delete with its values', danger: true }).then((yes) => {
          if (yes) void run(() => deleteDimensionAction(d.id), { success: `${d.code} deleted.` }).then((r) => r.ok && again());
        }),
    });
    return list;
  };

  return (
    <SimpleRegister<DimensionView, Extract<Awaited<ReturnType<typeof dimensionTotalsAction>>, { ok: true }>['data']>
      label="Dimensions"
      spec={DIMENSION_SPEC}
      sources="dimension-register"
      first={first}
      load={(input) => dimensionRegisterAction(input)}
      loadTotals={(f) => dimensionTotalsAction(f)}
      views={VIEWS}
      searchPlaceholder="Code or name"
      empty={{ none: 'There are no dimensions yet.', narrowed: 'No dimension matches that.' }}
      href={(d) => `/admin/settings/dimensions/${d.id}`}
      exportBase={can.export ? '/api/admin/settings/dimensions/export' : undefined}
      header={(downloads) => (
        <PageHeader
          title="Dimensions"
          intro="Ways to classify any record, each with its own values. A default dimension is always global; a dimension cannot be both global and shortcut."
          actions={
            <>
              {downloads}
              {can.manage ? (
                <Link href="/admin/settings/dimensions/new" className={primaryClass}>
                  New dimension
                </Link>
              ) : null}
            </>
          }
        />
      )}
      tiles={(t, show) => [
        { key: 'count', title: 'Dimensions', body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.count)}</span> },
        { key: 'use', title: 'In use', pressLabel: 'Show the dimensions in use', onPress: () => show('use'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.inUse)}</span> },
        { key: 'offered', title: 'Global or shortcut', pressLabel: 'Show the global dimensions', onPress: () => show('global'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.offered)}</span> },
        { key: 'off', title: 'Switched off', pressLabel: 'Show the dimensions switched off', onPress: () => show('off'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.switchedOff)}</span> },
      ]}
      columns={({ reload, reloadTotals }) => [
        {
          id: 'dimension',
          header: 'Dimension',
          width: 'w-[30%]',
          card: 'title',
          sort: { asc: 'code', desc: 'newest' },
          cell: (d) => (
            <>
              <span className="block font-semibold text-fg-strong">{d.name}</span>
              <span className="block font-mono text-xs font-normal text-fg-muted">{d.code}</span>
            </>
          ),
        },
        {
          id: 'offered',
          header: 'Offered as',
          width: 'w-[24%]',
          card: 'status',
          cell: (d) => (
            <span className="flex flex-wrap gap-1">
              {d.isDefault ? <Chip tone="amber">Default</Chip> : null}
              {d.isGlobal ? <Chip tone="sky">Global</Chip> : null}
              {d.isShortcut ? <Chip tone="gray">Shortcut</Chip> : null}
              {d.dimensionNo === null ? null : <Chip tone="gray">No. {d.dimensionNo}</Chip>}
            </span>
          ),
        },
        { id: 'option', header: 'Option', width: 'w-[14%]', cell: (d) => (has(d.optionLabel) ? d.optionLabel : null) },
        { id: 'parent', header: 'Under', width: 'w-[12%]', cell: (d) => (has(d.parentCode) ? <span className="font-mono">{d.parentCode}</span> : null) },
        { id: 'state', header: 'State', width: 'w-[10%]', card: 'detail', cell: (d) => <Chip tone={d.isActive ? 'green' : 'gray'}>{d.isActive ? 'In use' : 'Switched off'}</Chip> },
        { id: 'actions', header: '', width: 'w-[10%]', align: 'right', card: 'end', cell: (d) => <RowActions subject={d.code} actions={actionsFor(d, reload, reloadTotals)} /> },
      ]}
    />
  );
}
