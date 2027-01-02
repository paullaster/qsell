'use client';

import { Tell } from '@/components/feedback/Tell';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createDimensionValueAction, updateDimensionValueAction, type DimensionValueView } from '@/server/domains/dimensions/actions';
import { publishCustomerShortcut } from '@/components/admin/customer-shortcuts';
import { RouteModal } from '@/components/admin/RouteModal';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { buttonClass, cardClass, Field, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { submitWords } from '@/lib/form-words';
import { emptyValueForm, parentValueDimension, valuePayload, type DimensionValueForm } from '@/lib/dimension-forms';
import type { Choice } from '@/lib/payment-options';

/**
 * A new value of a dimension, or the details of one, in a window over the list, or the same form as a page of its own when the address is
 * opened directly. A value made from the customer form is handed back to that form (`fieldName`) as it closes.
 */
export function DimensionValueFormModal({
  presentation,
  dimension,
  value,
  fieldName = '',
}: {
  presentation: 'intercepted' | 'page';
  dimension: { id: string; code: string; parentId: string | null };
  value?: DimensionValueView;
  fieldName?: string;
}) {
  const router = useRouter();
  const uid = useId();
  const run = useActionFeedback();
  const editing = value !== undefined;
  const [form, setForm] = useState<DimensionValueForm>(() => (editing ? { code: value.code, name: value.name, description: value.description ?? '', parentId: value.parentId ?? '' } : emptyValueForm()));
  const [parent, setParent] = useState<Choice | null>(() => (value?.parentId == null ? null : { id: value.parentId, label: value.parentLabel ?? value.parentId }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = `/admin/settings/dimensions/${dimension.id}`;
  const close = () => {
    if (presentation === 'intercepted') router.back();
    else router.push(list);
  };
  const set = (key: 'code' | 'name' | 'description', v: string) => setForm((p) => ({ ...p, [key]: v }));

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const checked = valuePayload({ ...form, parentId: parent?.id ?? '' });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    setBusy(true);
    const res =
      value === undefined
        ? await run(() => createDimensionValueAction({ dimensionId: dimension.id, ...checked.payload }), { success: `${checked.payload.code.trim().toUpperCase()} added.` })
        : await run(() => updateDimensionValueAction(value.id, checked.payload), { success: `${value.code} saved.` });
    setBusy(false);
    if (!res.ok) return;
    if (presentation === 'intercepted' && value === undefined && fieldName !== '') publishCustomerShortcut({ kind: 'dimensionValue', fieldName, value: { code: res.data.code, name: res.data.name } });
    router.refresh();
    close();
  };

  const body = (
    <form onSubmit={(e) => void submit(e)} className="space-y-4" aria-label={editing ? `Edit ${value.code}` : `New ${dimension.code} value`}>
      <Tell kind="error" title={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field id={`${uid}-code`} label="Code">
          <input id={`${uid}-code`} value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="WH-A" className={`${fieldClass} font-mono uppercase`} required autoFocus />
        </Field>
        <Field id={`${uid}-name`} label="Name">
          <input id={`${uid}-name`} value={form.name} onChange={(e) => set('name', e.target.value)} className={fieldClass} required />
        </Field>
        <ChoicePicker
          label="Under"
          source="dimension-values"
          filters={{ dimension: parentValueDimension(dimension), ...(editing ? { exclude: value.id } : {}) }}
          choice={parent}
          onChoice={setParent}
          placeholder="None"
          clearable
        />
        <Field id={`${uid}-desc`} label="Description">
          <input id={`${uid}-desc`} value={form.description} onChange={(e) => set('description', e.target.value)} className={fieldClass} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryClass}>
          {submitWords(busy, value?.id ?? null, 'Add value', 'Save')}
        </button>
        <button type="button" className={buttonClass} onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );

  const title = editing ? `Edit ${value.code}` : `New ${dimension.code} value`;
  if (presentation === 'intercepted') {
    return (
      <RouteModal title={title} onClose={close} wide>
        {body}
      </RouteModal>
    );
  }
  return (
    <div className={`${cardClass} w-full space-y-3`}>
      <h2 className="text-lg font-bold text-fg-strong">{title}</h2>
      {body}
    </div>
  );
}
