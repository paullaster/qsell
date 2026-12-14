'use client';

import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { setCategoryPanelAction, type categoryPanelAction } from '@/server/domains/vendors/prequal-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, attempt, buttonClass, cardClass, type Notice } from '@/components/ui/screen-kit';

type Panel = Extract<Awaited<ReturnType<typeof categoryPanelAction>>, { ok: true }>['data'];
type Person = Panel[number];
type Role = 'evaluator' | 'approver';

const JOBS: Record<Role, { title: string; permission: string; open: string; action: string }> = {
  evaluator: { title: 'Evaluators', permission: 'Evaluate prequalification applications', open: 'Nobody is named, so anyone who may evaluate prequalification applications can take them.', action: 'evaluate' },
  approver: { title: 'Approvers', permission: 'Decide prequalification applications', open: 'Nobody is named, so anyone who may decide prequalification applications can approve, refuse or send them back.', action: 'approve' },
};

export function CategoryPanel({ categoryId, panelPromise }: { categoryId: string; panelPromise: ReturnType<typeof categoryPanelAction> }) {
  const res = use(panelPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  return (
    <section aria-label="Evaluators and approvers" className={`${cardClass} space-y-3`}>
      <div>
        <h3 className="text-sm font-bold text-fg-strong">Evaluators and approvers</h3>
        <p className="text-xs text-fg-muted">Name the people who handle this category’s applications. A named person must also hold the permission for the job under Roles &amp; Permissions.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Job categoryId={categoryId} role="evaluator" people={res.data.filter((p) => p.role === 'evaluator')} />
        <Job categoryId={categoryId} role="approver" people={res.data.filter((p) => p.role === 'approver')} />
      </div>
    </section>
  );
}

function Job({ categoryId, role, people }: { categoryId: string; role: Role; people: Person[] }) {
  const router = useRouter();
  const job = JOBS[role];
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [pickerKey, setPickerKey] = useState(0);

  const save = async (ids: string[], done: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(setCategoryPanelAction(categoryId, role, ids));
    setBusy(false);
    setPickerKey((k) => k + 1);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: done });
    router.refresh();
  };

  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <h4 className="text-sm font-semibold text-fg-strong">{job.title}</h4>
      <Message notice={notice} />
      {/* The picker comes first so it stays where it is however long the list below it grows. */}
      <ChoicePicker key={pickerKey} label={`Name ${role === 'evaluator' ? 'an evaluator' : 'an approver'}`} source="prequal-staff" filters={{ job: role }} choice={null} onChoice={(c) => { if (c !== null && !people.some((p) => p.userId === c.id)) void save([...people.map((p) => p.userId), c.id], `${c.label} is now named.`); }} placeholder="Search by name or email…" disabled={busy} />
      {people.length === 0 ? <p className="text-xs text-fg-muted">{job.open}</p> : null}
      {people.length === 0 ? null : (
        <DataList
          label={job.title}
          rows={people}
          rowKey={(p) => p.userId}
          empty=""
          columns={[
            { id: 'name', header: 'Person', card: 'title', cell: (p) => <span><span className="font-semibold">{p.name}</span><span className="block text-xs text-fg-muted">{p.email}</span></span> },
            { id: 'standing', header: 'Standing', width: 'w-[30%]', card: 'status', cell: (p) => (p.allowed ? <Chip tone="green">Can {job.action}</Chip> : <Chip tone="red">Needs the permission</Chip>) },
            { id: 'remove', header: 'Remove', width: 'w-[16%]', align: 'right', card: 'detail', cell: (p) => <button type="button" className={buttonClass} disabled={busy} onClick={() => void save(people.filter((x) => x.userId !== p.userId).map((x) => x.userId), `${p.name} is no longer named.`)} aria-label={`Remove ${p.name} from the ${job.title.toLowerCase()}`}>Remove</button> },
          ]}
        />
      )}
      {people.some((p) => !p.allowed) ? <p className="text-xs text-red-700">Someone named here no longer holds “{job.permission}”, so they cannot act until a role gives it back.</p> : null}
    </div>
  );
}
