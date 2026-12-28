'use client';

import { Suspense, use, useId, useState } from 'react';
import { saveCrmSettingsAction, type crmSettingsAction } from '@/server/domains/crm/actions';
import type { leadSettingsAction } from '@/server/domains/crm/lead-actions';
import { LeadSettingsPanel } from './LeadSettingsPanel';
import type { CrmSettingsView } from '@/server/domains/crm/settings';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, LoadFailed, Message, PageHeader, attempt, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { RECORD_SCOPES, type RecordScope } from '@/lib/crm';
import type { Choice } from '@/lib/payment-options';

export function CrmSettingsClient({ firstPromise, leadsPromise }: { firstPromise: ReturnType<typeof crmSettingsAction>; leadsPromise: ReturnType<typeof leadSettingsAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Body initial={res.data} leadsPromise={leadsPromise} /> : <LoadFailed error={res.error} />;
}

function Body({ initial, leadsPromise }: { initial: CrmSettingsView; leadsPromise: ReturnType<typeof leadSettingsAction> }) {
  const uid = useId();
  const [saved, setSaved] = useState(initial);
  const [scope, setScope] = useState<Choice>({ id: initial.recordScope, label: RECORD_SCOPES[initial.recordScope] });
  const [from, setFrom] = useState(initial.quietFrom ?? '');
  const [to, setTo] = useState(initial.quietTo ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveCrmSettingsAction({ recordScope: scope.id as RecordScope, quietFrom: from, quietTo: to, expectedVersion: saved.version }));
    setBusy(false);
    if (r.ok) {
      setSaved(r.data);
      setNotice({ kind: 'ok', text: 'Saved.' });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="CRM settings" intro="Who sees which records, and when messages to customers are held back." />
      <Message notice={notice} />
      <form
        className={`${cardClass} space-y-4`}
        aria-label="CRM settings"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ChoicePicker label="People see" source="crm-record-scopes" choice={scope} onChoice={(c) => c !== null && setScope(c)} clearable={false} />
          <Field id={`${uid}-from`} label="Quiet hours start" hint="Leave both empty for none.">
            <input id={`${uid}-from`} className={fieldClass} type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field id={`${uid}-to`} label="Quiet hours end">
            <input id={`${uid}-to`} className={fieldClass} type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <p className="text-sm text-fg-muted">People with a wider permission always see more than this. Quiet hours use the business time zone and may cross midnight, such as 21:00 to 07:00.</p>
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {saved.updatedBy === null ? null : <p className="text-xs text-fg-muted">Last changed by {saved.updatedBy}.</p>}
      </form>
      <Suspense fallback={<p className="text-sm text-fg-muted">Loading the lead sources…</p>}>
        <LeadSettingsPanel firstPromise={leadsPromise} />
      </Suspense>
    </div>
  );
}
