'use client';

import { useId, useState } from 'react';
import { updateBinAction } from '@/server/domains/stock/bin-actions';
import type { BinNodeView } from '@/server/domains/stock/bins';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Field,
  Message,
  attempt,
  buttonClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import { STORAGE_CLASS_WORDS, type StorageClass } from '@/lib/bins';
import type { Choice } from '@/lib/payment-options';

const MIXING_WORDS: Record<string, string> = {
  any: 'Anything',
  one_product: 'One product',
  one_lot: 'One batch',
};
const text = (n: number | null): string => (n === null ? '' : String(n));

/** The settings of one bin. The version it was read at goes back with the save, so a change someone else made is never overwritten. */
export function BinEditor({
  bin,
  onClose,
  onSaved,
}: {
  bin: BinNodeView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const uid = useId();
  const [type, setType] = useState<Choice | null>(
    bin.binTypeId === null ? null : { id: bin.binTypeId, label: bin.binTypeName ?? 'Bin type' },
  );
  const [storageClass, setStorageClass] = useState<Choice | null>({
    id: bin.storageClass,
    label: STORAGE_CLASS_WORDS[bin.storageClass as StorageClass],
  });
  const [mixing, setMixing] = useState<Choice | null>(
    bin.mixing === null ? null : { id: bin.mixing, label: MIXING_WORDS[bin.mixing] ?? bin.mixing },
  );
  const [ranking, setRanking] = useState(String(bin.ranking));
  const [sequence, setSequence] = useState(text(bin.pickSequence));
  const [units, setUnits] = useState(text(bin.capacityUnits));
  const [weight, setWeight] = useState(text(bin.capacityWeightKg));
  const [volume, setVolume] = useState(text(bin.capacityVolumeM3));
  const [positions, setPositions] = useState(text(bin.capacityPositions));
  const [inbound, setInbound] = useState(bin.blockInbound);
  const [outbound, setOutbound] = useState(bin.blockOutbound);
  const [count, setCount] = useState(bin.blockCount);
  const [reason, setReason] = useState(bin.blockReason ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const blocked = inbound || outbound || count;

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      updateBinAction(bin.id, bin.version, {
        binTypeId: type?.id,
        storageClass: storageClass?.id,
        mixing: mixing?.id ?? null,
        ranking,
        pickSequence: sequence,
        capacityUnits: units,
        capacityWeightKg: weight,
        capacityVolumeM3: volume,
        capacityPositions: positions,
        blockInbound: inbound,
        blockOutbound: outbound,
        blockCount: count,
        blockReason: reason,
      }),
    );
    setBusy(false);
    if (res.ok) onSaved();
    else setNotice({ kind: 'error', text: res.error });
  };

  const number = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    hint?: string,
  ) => (
    <Field id={`${uid}-${id}`} label={label} hint={hint}>
      <input
        id={`${uid}-${id}`}
        value={value}
        onChange={(e) => set(e.target.value)}
        className={fieldClass}
        inputMode="decimal"
        autoComplete="off"
      />
    </Field>
  );

  return (
    <form
      className="mt-3 space-y-3 border-t border-line pt-3"
      aria-label={`Settings of ${bin.fullCode}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-3">
        <ChoicePicker
          label="Bin type"
          source="stock-bin-types"
          choice={type}
          onChoice={setType}
          required
        />
        <ChoicePicker
          label="Storage class"
          source="stock-storage-classes"
          choice={storageClass}
          onChoice={setStorageClass}
          required
        />
        <ChoicePicker
          label="What may share the bin"
          source="stock-bin-mixing"
          choice={mixing}
          onChoice={setMixing}
          placeholder="As the bin type says"
          clearable
        />
        {number(
          'rank',
          'Ranking, 1 to 100',
          ranking,
          setRanking,
          'Higher is chosen first when places are otherwise equal.',
        )}
        {number('seq', 'Walking order', sequence, setSequence, 'Pick lists are sorted by this.')}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-fg">Limits (leave empty for no limit)</legend>
        <div className="grid gap-3 sm:grid-cols-4">
          {number('units', 'Units', units, setUnits)}
          {number('kg', 'Kilograms', weight, setWeight)}
          {number('m3', 'Cubic metres', volume, setVolume)}
          {number('pos', 'Positions', positions, setPositions, 'Pallets or floor stacks.')}
        </div>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-fg">Block this bin</legend>
        <div className="flex flex-wrap gap-x-4">
          <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              checked={inbound}
              onChange={(e) => setInbound(e.target.checked)}
            />
            Nothing may be put in
          </label>
          <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              checked={outbound}
              onChange={(e) => setOutbound(e.target.checked)}
            />
            Nothing may be taken out
          </label>
          <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
            <input type="checkbox" checked={count} onChange={(e) => setCount(e.target.checked)} />
            Not to be counted
          </label>
        </div>
        {blocked ? (
          <Field id={`${uid}-why`} label="Why">
            <input
              id={`${uid}-why`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={`${fieldClass} max-w-md`}
              maxLength={200}
              autoComplete="off"
            />
          </Field>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
