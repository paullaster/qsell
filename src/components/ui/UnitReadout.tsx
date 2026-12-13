import { Field, fieldClass } from '@/components/ui/screen-kit';

/**
 * The unit of the item chosen on a line, shown in its own cell between the quantity and the price. It is read from the item
 * (the picker offers it), never typed; with no item or no unit recorded the cell stays empty.
 */
export function UnitReadout({ id, label = 'Unit', choice }: { id: string; label?: string; choice: { meta?: Record<string, string> } | null }) {
  const unit = choice?.meta?.unit ?? '';
  return (
    <Field id={id} label={label}>
      <output id={id} className={`${fieldClass} block min-h-[2.5rem] bg-surface-raised text-fg-muted`}>
        {unit}
      </output>
    </Field>
  );
}
