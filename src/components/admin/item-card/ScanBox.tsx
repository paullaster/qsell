'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { findItemByCodeAction } from '@/server/domains/item-card/actions';
import type { BarcodeHit } from '@/lib/barcodes';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';

/**
 * A box for a scanner or a keyboard: a code goes in, the item and the unit it stands for come out. A scanner types the digits and
 * presses Enter. The screen decides what to do with the answer; a code nobody holds is said in words and nothing else happens.
 */
export function ScanBox({
  label = 'Scan an item',
  disabled = false,
  onHit,
}: {
  label?: string;
  disabled?: boolean;
  /** Returns the words to show under the box, or null when there is nothing to say. */
  onHit: (hit: BarcodeHit) => string | null;
}) {
  const uid = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ error: boolean; text: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const submit = async () => {
    const typed = code.trim();
    if (typed === '' || busy) return;
    setBusy(true);
    const res = await attempt(findItemByCodeAction(typed));
    setBusy(false);
    if (!res.ok) {
      setSaid({ error: true, text: res.error });
    } else if (res.data === null) {
      setSaid({ error: true, text: `No item has the barcode ${typed.toUpperCase()}.` });
    } else {
      const text = onHit(res.data);
      setSaid(text === null ? null : { error: false, text });
    }
    setCode('');
    // Ready for the next scan without a tap.
    field.current?.focus();
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void submit();
  };

  return (
    <div className="space-y-1">
      <label htmlFor={`${uid}-scan`} className="block text-xs font-semibold text-fg">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          ref={field}
          id={`${uid}-scan`}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={onKey}
          disabled={disabled}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={60}
          placeholder="Scan it or type the barcode"
          className={`${fieldClass} font-mono`}
        />
        <button type="button" className={buttonClass} disabled={disabled || busy || code.trim() === ''} onClick={() => void submit()}>
          {busy ? 'Looking…' : 'Find'}
        </button>
      </div>
      {said === null ? null : (
        <p role={said.error ? 'alert' : 'status'} className={`text-xs ${said.error ? 'text-red-700' : 'text-fg-muted'}`}>
          {said.text}
        </p>
      )}
    </div>
  );
}
