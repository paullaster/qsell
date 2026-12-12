'use client';

import { useEffect, useRef } from 'react';
import type { Choice } from '@/lib/payment-options';
import { onCreated } from './created-events';
import { LookupAutocomplete, type LookupAutocompleteProps } from './LookupAutocomplete';

export interface ChoicePickerProps extends Omit<LookupAutocompleteProps, 'value' | 'valueLabel' | 'onChange'> {
  /** The chosen option (its id and the words to show for it), or null. */
  choice: Choice | null;
  onChoice: (choice: Choice | null) => void;
  /** The kind of record the "create new" window makes: when it makes one, this picker takes it. */
  createdKind?: string;
}

/** A LookupAutocomplete whose value is one `{ id, label }`, so a saved value shows its words before the list is ever opened. */
export function ChoicePicker({ choice, onChoice, createdKind, ...props }: ChoicePickerProps) {
  const latest = useRef(onChoice);
  useEffect(() => {
    latest.current = onChoice;
  });
  useEffect(() => (createdKind === undefined ? undefined : onCreated(createdKind, (c) => latest.current(c))), [createdKind]);
  return (
    <LookupAutocomplete
      {...props}
      value={choice?.id ?? null}
      valueLabel={choice?.label ?? null}
      onChange={(option) => onChoice(option ? { id: option.id, label: option.label, ...(option.meta === undefined ? {} : { meta: option.meta }) } : null)}
    />
  );
}
