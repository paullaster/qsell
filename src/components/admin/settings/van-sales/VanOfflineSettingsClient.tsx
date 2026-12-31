'use client';

import { useCurrencyNote } from '@/components/company-currency';
import { use, useId, useState } from 'react';
import { saveVanOfflineAction, type vanOfflineScreenAction, type VanOfflineScreen } from '@/server/domains/van-sales/actions';
import { Chip, Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { ReasonField, type ReasonValue } from '../numbering/ReasonField';

type Loaded = Awaited<ReturnType<typeof vanOfflineScreenAction>>;

/** Whether reps may keep working from a van with no signal, and its limits: shown only to the people given the permission that exists for this alone. */
export function VanOfflineSettingsClient({ firstPromise }: { firstPromise: ReturnType<typeof vanOfflineScreenAction> }) {
  const res: Loaded = use(firstPromise);
  if (!res.ok) return null;
  return <Body initial={res.data} />;
}

function Body({ initial }: { initial: VanOfflineScreen }) {
  const currencyNote = useCurrencyNote();
  const uid = useId();
  const [data, setData] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [maxCredit, setMaxCredit] = useState(String(initial.limits.maxCreditPerDay));
  const [maxHours, setMaxHours] = useState(String(initial.limits.maxHours));
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const changed = enabled !== data.enabled || Number(maxCredit) !== data.limits.maxCreditPerDay || Number(maxHours) !== data.limits.maxHours;
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveVanOfflineAction({ enabled, limits: { maxCreditPerDay: Number(maxCredit), maxHours: Number(maxHours) } }, reason));
    setBusy(false);
    if (r.ok) {
      setData(r.data);
      setReason({ code: '', text: '' });
      setNotice({ kind: 'ok', text: 'Saved. A rep\'s phone picks it up the next time it is made ready.' });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <form aria-label="Working with no signal" className={`${cardClass} space-y-4`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-fg-strong">Working with no signal</h2>
          <p className="text-sm text-fg-muted">{data.updatedBy === null ? 'Never changed: off by default.' : `Last changed by ${data.updatedBy}${data.updatedAt === null ? '' : ` on ${new Date(data.updatedAt).toLocaleDateString('en-GB')}`}.`}</p>
        </div>
        <Chip tone={data.enabled ? 'green' : 'gray'}>{data.enabled ? 'On' : 'Off'}</Chip>
      </div>
      <Message notice={notice} />
      <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm" data-testid="van-offline-acceptance">
        <p className="font-semibold text-fg-strong">What switching it on means for the company</p>
        <ul className="list-disc space-y-1 pl-5 text-fg-muted">
          <li>A rep can keep visiting, selling and taking orders with no signal. A sale made that way cannot take a receipt number or be signed with KRA until it is sent: the customer leaves with a <strong>provisional slip</strong> and the tax receipt follows.</li>
          <li>The customer is charged the <strong>price the phone had for them</strong>, never a higher one; any difference from the price now is flagged for the office. Orders are priced when they are sent.</li>
          <li>A sale on account is accepted even if the customer was stopped or went over their limit in the meantime, and is flagged. What a rep may put on accounts with no signal in a day is limited below.</li>
          <li>Whatever cannot be made when it is sent, such as stock not on the van, is <strong>kept, not lost</strong>, and the day cannot be closed until the office has dealt with it.</li>
        </ul>
      </div>
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Allow reps to work with no signal
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${uid}-credit`} label={`Most to put on accounts with no signal in a day${currencyNote}`}><input id={`${uid}-credit`} type="number" min={0} step="1" className={fieldClass} value={maxCredit} onChange={(e) => setMaxCredit(e.target.value)} /></Field>
        <Field id={`${uid}-hours`} label="Longest a document may wait on the phone to be sent (hours)"><input id={`${uid}-hours`} type="number" min={1} max={168} step="1" className={fieldClass} value={maxHours} onChange={(e) => setMaxHours(e.target.value)} /></Field>
      </div>
      <ReasonField value={reason} onChange={setReason} source="van-sales-reasons" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || !changed || reason.code === ''}>{busy ? 'Saving…' : 'Save'}</button>
        {changed ? <button type="button" className={buttonClass} onClick={() => { setEnabled(data.enabled); setMaxCredit(String(data.limits.maxCreditPerDay)); setMaxHours(String(data.limits.maxHours)); }}>Undo</button> : null}
      </div>
    </form>
  );
}
