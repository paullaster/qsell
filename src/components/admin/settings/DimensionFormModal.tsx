'use client';

import { Tell } from '@/components/feedback/Tell';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createDimensionAction, updateDimensionAction, type DimensionView } from '@/server/domains/dimensions/actions';
import { globalDimensionFieldName, shortcutDimensionFieldName } from '@/server/domains/dimensions/projection';
import { publishCustomerShortcut } from '@/components/admin/customer-shortcuts';
import { RouteModal } from '@/components/admin/RouteModal';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { buttonClass, cardClass, Field, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { submitWords } from '@/lib/form-words';
import { applyFlagChange, dimensionPayload, emptyDimensionForm, formFromDimension, needsDimensionNo, type DimensionFlags, type DimensionForm } from '@/lib/dimension-forms';
import type { Choice } from '@/lib/payment-options';

const LIST = '/admin/settings/dimensions';
const FLAGS: { key: keyof DimensionFlags; label: string }[] = [
  { key: 'isDefault', label: 'Default' },
  { key: 'isGlobal', label: 'Global' },
  { key: 'isShortcut', label: 'Shortcut' },
];

/**
 * A new dimension, or the details of one, in a window over the list, or the same form as a page of its own when the address is opened
 * directly. A dimension made from the customer form publishes itself back to that form as it closes.
 */
export function DimensionFormModal({ presentation, dimension }: { presentation: 'intercepted' | 'page'; dimension?: DimensionView }) {
  const router = useRouter();
  const uid = useId();
  const run = useActionFeedback();
  const editing = dimension !== undefined;
  const [form, setForm] = useState<DimensionForm>(() => (editing ? formFromDimension(dimension) : emptyDimensionForm()));
  const [parent, setParent] = useState<Choice | null>(() => (dimension?.parentId == null ? null : { id: dimension.parentId, label: dimension.parentCode ?? dimension.parentId }));
  const [option, setOption] = useState<Choice | null>(() => (dimension?.optionString == null ? null : { id: dimension.optionString, label: dimension.optionLabel ?? dimension.optionString }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (presentation === 'intercepted') router.back();
    else router.push(LIST);
  };
  const set = <K extends keyof DimensionForm>(key: K, value: DimensionForm[K]) => setForm((prev) => ({ ...prev, [key]: value }));
  const setFlag = (change: Partial<DimensionFlags>) => setForm((prev) => ({ ...prev, ...applyFlagChange(prev, change) }));

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const checked = dimensionPayload({ ...form, parentId: parent?.id ?? '', optionString: option?.id ?? '' });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    setBusy(true);
    const res =
      dimension === undefined
        ? await run(() => createDimensionAction(checked.payload), { success: `${checked.payload.code.trim().toUpperCase()} added.` })
        : await run(() => updateDimensionAction(dimension.id, checked.payload), { success: `${dimension.code} saved.` });
    setBusy(false);
    if (!res.ok) return;
    if (presentation === 'intercepted' && dimension === undefined && (res.data.isGlobal || res.data.isShortcut)) {
      const no = res.data.dimensionNo ?? checked.payload.dimensionNo ?? 1;
      publishCustomerShortcut({
        kind: 'dimension',
        field: {
          fieldName: res.data.isGlobal ? globalDimensionFieldName(no) : shortcutDimensionFieldName(no),
          dimensionId: res.data.id,
          dimensionCode: res.data.code,
          kind: res.data.isGlobal ? 'global' : 'shortcut',
          values: [],
        },
      });
    }
    router.refresh();
    if (presentation === 'intercepted') router.back();
    else router.push(dimension === undefined ? `${LIST}/${res.data.id}` : LIST);
  };

  const body = (
    <form onSubmit={(e) => void submit(e)} className="space-y-4" aria-label={editing ? `Edit ${dimension.code}` : 'New dimension'}>
      <Tell kind="error" title={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field id={`${uid}-code`} label="Code">
          <input id={`${uid}-code`} value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="WAREHOUSE" className={`${fieldClass} font-mono uppercase`} required autoFocus />
        </Field>
        <Field id={`${uid}-name`} label="Name">
          <input id={`${uid}-name`} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Warehouse" className={fieldClass} required />
        </Field>
        <Field id={`${uid}-no`} label={`Number ${needsDimensionNo(form) ? '(required)' : '(optional)'}`}>
          <input id={`${uid}-no`} type="number" min={1} step={1} inputMode="numeric" value={form.dimensionNo} onChange={(e) => set('dimensionNo', e.target.value)} className={fieldClass} placeholder="1" />
        </Field>
        <ChoicePicker label="Under" source="dimensions" filters={editing ? { exclude: dimension.id } : undefined} choice={parent} onChoice={setParent} placeholder="None" clearable />
        <div className="sm:col-span-2">
          <Field id={`${uid}-desc`} label="Description">
            <input id={`${uid}-desc`} value={form.description} onChange={(e) => set('description', e.target.value)} className={fieldClass} />
          </Field>
        </div>
        <ChoicePicker label="Option" source="dimension-option-strings" choice={option} onChoice={setOption} placeholder="None" clearable />
        <fieldset className="flex flex-wrap items-end gap-4 pb-1">
          <legend className="sr-only">How it is offered</legend>
          {FLAGS.map((f) => (
            <label key={f.key} className="flex min-h-10 items-center gap-2 text-sm text-fg">
              <input
                type="checkbox"
                className="size-5"
                checked={form[f.key]}
                disabled={(f.key === 'isGlobal' && form.isDefault) || (f.key === 'isShortcut' && (form.isDefault || form.isGlobal))}
                onChange={(e) => setFlag({ [f.key]: e.target.checked })}
              />
              {f.label}
            </label>
          ))}
        </fieldset>
      </div>
      {option?.id === 'branch' ? <p className="text-xs text-fg-muted">Each value of a branch dimension is a real branch.</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryClass}>
          {submitWords(busy, dimension?.id ?? null, 'Add dimension', 'Save')}
        </button>
        <button type="button" className={buttonClass} onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );

  const title = editing ? `Edit ${dimension.code}` : 'New dimension';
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
