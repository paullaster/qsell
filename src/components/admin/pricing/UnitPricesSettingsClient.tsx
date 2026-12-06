'use client';

import { use, useId, useState } from 'react';
import { BREAKS_CHOICES, CARTON_WEIGHT_CHOICES, type PricingSettingsView } from '@/lib/unit-prices';
import { savePricingSettingsAction, type pricingSettingsAction } from '@/server/domains/pricing/pricing-settings-actions';
import { attempt, Chip, LoadFailed, Message, PageHeader, primaryClass, cardClass, type Notice } from '@/components/ui/screen-kit';

type Loaded = Awaited<ReturnType<typeof pricingSettingsAction>>;

export function UnitPricesSettingsClient({ settings, canManage }: { settings: Promise<Loaded>; canManage: Promise<boolean> }) {
  const loaded = use(settings);
  const may = use(canManage);
  return loaded.ok ? <Settings start={loaded.data} canManage={may} /> : <LoadFailed error={loaded.error} />;
}

function Settings({ start, canManage }: { start: PricingSettingsView; canManage: boolean }) {
  const name = useId();
  const [saved, setSaved] = useState(start);
  const [choice, setChoice] = useState(start.unitPriceBreaks);
  const weightName = useId();
  const [weight, setWeight] = useState(start.cartonWeight);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const save = async () => {
    setBusy(true);
    const res = await attempt(savePricingSettingsAction({ unitPriceBreaks: choice, cartonWeight: weight, version: saved.version }));
    setBusy(false);
    if (res.ok) {
      setSaved(res.data);
      setChoice(res.data.unitPriceBreaks);
      setWeight(res.data.cartonWeight);
      setNotice({ kind: 'ok', text: 'Saved. It applies to prices from now on; documents already made keep their prices.' });
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="Carton prices" intro="An item can have a price for a carton or a pack, set on its item card. This chooses how your price lists meet that price." />
      <fieldset className="space-y-3" disabled={!canManage || busy}>
        <legend className="sr-only">How price lists meet a carton price</legend>
        {BREAKS_CHOICES.map((c) => (
          <label key={c.value} className={`${cardClass} block cursor-pointer space-y-2 ${choice === c.value ? 'ring-2 ring-indigo-500' : ''}`}>
            <span className="flex items-center gap-2">
              <input type="radio" name={name} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} />
              <span className="text-sm font-bold text-fg-strong">{c.title}</span>
              {c.recommended ? <Chip tone="green">Usual choice</Chip> : null}
              {saved.unitPriceBreaks === c.value ? <Chip tone="gray">In use</Chip> : null}
            </span>
            <dl className="space-y-1.5 pl-6 text-sm text-fg">
              <div>
                <dt className="inline font-semibold">What it does. </dt>
                <dd className="inline">{c.does}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Example. </dt>
                <dd className="inline">{c.example}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Use it when. </dt>
                <dd className="inline">{c.use}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">What to expect. </dt>
                <dd className="inline">{c.expect}</dd>
              </div>
            </dl>
          </label>
        ))}
      </fieldset>
      <h2 className="pt-2 text-base font-bold text-fg-strong">Weight of a carton on a delivery</h2>
      <fieldset className="space-y-3" disabled={!canManage || busy}>
        <legend className="sr-only">How the weight of a carton is worked out</legend>
        {CARTON_WEIGHT_CHOICES.map((c) => (
          <label key={c.value} className={`${cardClass} block cursor-pointer space-y-2 ${weight === c.value ? 'ring-2 ring-indigo-500' : ''}`}>
            <span className="flex items-center gap-2">
              <input type="radio" name={weightName} value={c.value} checked={weight === c.value} onChange={() => setWeight(c.value)} />
              <span className="text-sm font-bold text-fg-strong">{c.title}</span>
              {c.recommended ? <Chip tone="green">Usual choice</Chip> : null}
              {saved.cartonWeight === c.value ? <Chip tone="gray">In use</Chip> : null}
            </span>
            <dl className="space-y-1.5 pl-6 text-sm text-fg">
              <div>
                <dt className="inline font-semibold">What it does. </dt>
                <dd className="inline">{c.does}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Example. </dt>
                <dd className="inline">{c.example}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Use it when. </dt>
                <dd className="inline">{c.use}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">What to expect. </dt>
                <dd className="inline">{c.expect}</dd>
              </div>
            </dl>
          </label>
        ))}
      </fieldset>
      {canManage ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={primaryClass} disabled={busy || (choice === saved.unitPriceBreaks && weight === saved.cartonWeight)} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <Message notice={notice} />
        </div>
      ) : (
        <p className="text-sm text-fg-muted">You can see this setting. Changing it needs permission to manage pricing.</p>
      )}
    </div>
  );
}
