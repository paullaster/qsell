'use client';

import { useId, useState } from 'react';
import { saveBinSetupAction, type BinLocationView } from '@/server/domains/stock/bin-actions';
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
import { MAX_BIN_LEVELS } from '@/lib/bins';
import type { Choice } from '@/lib/payment-options';

const TEMPLATES: { name: string; levels: string[] }[] = [
  { name: 'Shop with stockroom', levels: ['Room', 'Shelf'] },
  { name: 'Warehouse with racks', levels: ['Zone', 'Aisle', 'Rack', 'Shelf', 'Position'] },
  { name: 'Floor stacks and a cage', levels: ['Yard', 'Stack'] },
  { name: 'Cold room and dry store', levels: ['Room', 'Rack', 'Shelf'] },
];

const HANDLING: Record<string, string> = {
  column: 'Marked inside the same location',
  locations: 'Kept in a location of its own',
};
const PICKING: Record<string, string> = {
  system: 'The system chooses',
  manual: 'A person chooses afterwards',
};

let nextKey = 0;
/** A level name with a key of its own, so removing one from the middle does not shuffle the others' text. */
const keyed = (names: string[]): { key: number; name: string }[] =>
  names.map((name) => ({ key: nextKey++, name }));

/** Names the levels of a location and records two choices about how it works. The server checks everything again. */
export function BinSetupForm({
  location,
  onCancel,
  onSaved,
}: {
  location: BinLocationView;
  onCancel: (() => void) | null;
  onSaved: () => void;
}) {
  const uid = useId();
  const [levels, setLevels] = useState(() =>
    keyed(location.levels ?? ['Zone', 'Aisle', 'Rack', 'Shelf']),
  );
  const [separator, setSeparator] = useState<Choice | null>({
    id: location.separator,
    label: location.separator,
  });
  const [handling, setHandling] = useState<Choice | null>({
    id: location.unavailableHandling,
    label: HANDLING[location.unavailableHandling] ?? location.unavailableHandling,
  });
  const [picking, setPicking] = useState<Choice | null>({
    id: location.picking,
    label: PICKING[location.picking] ?? location.picking,
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const setLevel = (index: number, value: string) =>
    setLevels((all) => all.map((l, i) => (i === index ? { ...l, name: value } : l)));
  const example = levels
    .map((l, i) => (l.name.trim() === '' ? `?${String(i + 1)}` : String(i + 1).padStart(2, '0')))
    .join(separator?.id ?? '-');

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(
      saveBinSetupAction(location.id, {
        levels: levels.map((l) => l.name),
        separator: separator?.id,
        unavailableHandling: handling?.id,
        picking: picking?.id,
      }),
    );
    setBusy(false);
    if (res.ok) onSaved();
    else setNotice({ kind: 'error', text: res.error });
  };

  return (
    <form
      className="space-y-4"
      aria-label={`Setup of ${location.code}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-fg">
          Name the levels, from the outside in
        </legend>
        <p className="text-[11px] text-fg-muted">
          Use your own words. A small shop may need only Room and Shelf; the deepest level is the
          bin that holds stock.
        </p>
        <div className="flex flex-wrap gap-2">
          {TEMPLATES.map((t) => (
            <button
              key={t.name}
              type="button"
              className={buttonClass}
              onClick={() => setLevels(keyed(t.levels))}
            >
              {t.name}
            </button>
          ))}
        </div>
        <ol className="grid gap-2 sm:grid-cols-2">
          {levels.map(({ key, name }, index) => (
            <li key={key} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field id={`${uid}-level-${String(index)}`} label={`Level ${String(index + 1)}`}>
                  <input
                    id={`${uid}-level-${String(index)}`}
                    value={name}
                    onChange={(e) => setLevel(index, e.target.value)}
                    className={fieldClass}
                    maxLength={24}
                    autoComplete="off"
                  />
                </Field>
              </div>
              {levels.length > 1 ? (
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Remove level ${String(index + 1)}`}
                  onClick={() => setLevels((all) => all.filter((_, i) => i !== index))}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ol>
        {levels.length < MAX_BIN_LEVELS ? (
          <button
            type="button"
            className={buttonClass}
            onClick={() => setLevels((all) => [...all, ...keyed([''])])}
          >
            Add a level
          </button>
        ) : null}
        <p className="text-[11px] text-fg-muted">A bin code will look like {example}</p>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <ChoicePicker
          label="Join the parts of a code with"
          source="stock-bin-separators"
          choice={separator}
          onChoice={setSeparator}
          required
        />
        <ChoicePicker
          label="Stock that cannot be sold"
          source="stock-bin-unavailable-handling"
          choice={handling}
          onChoice={setHandling}
          required
        />
        <ChoicePicker
          label="When a sale takes stock, the bin is chosen by"
          source="stock-bin-picking"
          choice={picking}
          onChoice={setPicking}
          required
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>
          {busy ? 'Saving…' : 'Save setup'}
        </button>
        {onCancel === null ? null : (
          <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
