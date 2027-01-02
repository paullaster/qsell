'use client';

import Link from 'next/link';
import { use } from 'react';
import { useRouter } from 'next/navigation';
import { Crown, MapPin, Pencil, Star } from 'lucide-react';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useFeedback } from '@/components/feedback/FeedbackProvider';
import { branchRegisterAction, branchTotalsAction, setBranchHqAction, updateBranchAction, type BranchView } from '@/server/domains/branches/actions';
import { SimpleRegister, type RegisterView } from '@/components/ui/data-list/SimpleRegister';
import { RowActions, type RowAction } from '@/components/ui/data-list/RowActions';
import { Chip, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';
import { BRANCH_SPEC } from '@/lib/branch-register';

const VIEWS: RegisterView[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'open', label: 'Open', set: { state: 'on' } },
  { id: 'independent', label: 'Acting independently', set: { kind: 'independent' } },
  { id: 'nopin', label: 'Not on the map', set: { kind: 'nopin' } },
  { id: 'closed', label: 'Closed', set: { state: 'off' } },
];

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

export function AdminBranchesClient({ firstPage }: { firstPage: ReturnType<typeof branchRegisterAction> }) {
  const first = use(firstPage);
  return first.ok ? <Register first={first.data} /> : <LoadFailed error={first.error} />;
}

function Register({ first }: { first: Extract<Awaited<ReturnType<typeof branchRegisterAction>>, { ok: true }>['data'] }) {
  const router = useRouter();
  const run = useActionFeedback();
  const feedback = useFeedback();
  const { can } = first;

  const actionsFor = (b: BranchView, reload: () => void): RowAction[] => {
    const list: RowAction[] = [];
    if (can.manage) list.push({ id: 'edit', label: 'Edit', icon: Pencil, pinned: true, onSelect: () => router.push(`/admin/settings/branches/${b.id}/edit`) });
    if (can.manage && !b.isDefault && b.isActive) {
      list.push({
        id: 'default',
        label: 'Make the default branch',
        icon: Star,
        onSelect: () => void run(() => updateBranchAction(b.id, { isDefault: true }), { success: `${b.name} is now the default.` }).then((r) => r.ok && reload()),
      });
    }
    if (can.setHq && !b.isHq && b.isActive) {
      list.push({
        id: 'hq',
        label: 'Make the head office',
        icon: Crown,
        onSelect: () =>
          void feedback.confirm({ title: `Make ${b.name} the head office?`, message: 'The branch that is the head office now stops being it.', confirmLabel: 'Make head office' }).then((yes) => {
            if (yes) void run(() => setBranchHqAction(b.id), { success: `${b.name} is now the head office.` }).then((r) => r.ok && reload());
          }),
      });
    }
    return list;
  };

  return (
    <SimpleRegister<BranchView, Extract<Awaited<ReturnType<typeof branchTotalsAction>>, { ok: true }>['data']>
      label="Branches"
      spec={BRANCH_SPEC}
      sources="branch"
      first={first}
      load={(input) => branchRegisterAction(input)}
      loadTotals={(f) => branchTotalsAction(f)}
      views={VIEWS}
      searchPlaceholder="Code or name"
      empty={{ none: 'There are no branches yet.', narrowed: 'No branch matches that.' }}
      href={can.manage ? (b) => `/admin/settings/branches/${b.id}/edit` : () => null}
      exportBase={can.export ? '/api/admin/settings/branches/export' : undefined}
      header={(downloads) => (
        <PageHeader
          title="Branches"
          intro="A branch can hold its own payment credentials, KRA PIN and bank details when it acts independently."
          actions={
            <>
              {downloads}
              {can.manage ? (
                <Link href="/admin/settings/branches/new" className={primaryClass}>
                  New branch
                </Link>
              ) : null}
            </>
          }
        />
      )}
      tiles={(t, show) => [
        { key: 'count', title: 'Branches', body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.count)}</span> },
        { key: 'open', title: 'Open', pressLabel: 'Show the open branches', onPress: () => show('open'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.open)}</span> },
        { key: 'independent', title: 'Acting independently', pressLabel: 'Show the branches acting independently', onPress: () => show('independent'), body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.independent)}</span> },
        {
          key: 'nopin',
          title: 'Not on the map',
          pressLabel: 'Show the branches with no map pin',
          onPress: () => show('nopin'),
          ...(t !== null && t.withoutPin > 0 ? { tone: 'warn' as const } : {}),
          body: <span className="text-2xl font-bold tabular-nums">{t === null ? '' : whole(t.withoutPin)}</span>,
        },
      ]}
      columns={({ reload }) => [
        {
          id: 'branch',
          header: 'Branch',
          width: 'w-[30%]',
          card: 'title',
          sort: { asc: 'name', desc: 'newest' },
          cell: (b) => (
            <>
              <span className="block font-semibold text-fg-strong">{b.name}</span>
              <span className="block font-mono text-xs font-normal text-fg-muted">{b.code}</span>
            </>
          ),
        },
        {
          id: 'state',
          header: 'Status',
          width: 'w-[26%]',
          card: 'status',
          cell: (b) => (
            <span className="flex flex-wrap gap-1">
              {b.isHq ? <Chip tone="sky">Head office</Chip> : null}
              {b.isDefault ? <Chip tone="amber">Default</Chip> : null}
              {b.isActive ? <Chip tone="green">Open</Chip> : <Chip tone="gray">Closed</Chip>}
            </span>
          ),
        },
        { id: 'independent', header: 'Acts independently', width: 'w-[14%]', cell: (b) => (b.actsIndependently ? 'Yes' : '') },
        {
          id: 'place',
          header: 'On the map',
          width: 'w-[18%]',
          cell: (b) =>
            b.pin === null ? null : (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-4 text-fg-muted" aria-hidden />
                {b.pin.label ?? `${b.pin.latitude.toFixed(4)}, ${b.pin.longitude.toFixed(4)}`}
              </span>
            ),
        },
        { id: 'actions', header: '', width: 'w-[12%]', align: 'right', card: 'end', cell: (b) => <RowActions subject={b.name} actions={actionsFor(b, reload)} /> },
      ]}
    />
  );
}
