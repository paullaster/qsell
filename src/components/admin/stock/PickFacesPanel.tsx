'use client';

import { useId, useState } from 'react';
import {
  assignmentsPageAction,
  createAssignmentAction,
  removeAssignmentAction,
  updateAssignmentAction,
  type BinLocationView,
} from '@/server/domains/stock/bin-actions';
import type { AssignmentView } from '@/server/domains/stock/bin-assignments';
import { pickFaceLevelsAction, refillPickFacesAction } from '@/server/domains/stock/task-actions';
import type { FaceView } from '@/server/domains/stock/replenishment';
import { useServerRead } from '@/components/ui/useServerRead';
import { CategoryBinsPanel } from './CategoryBinsPanel';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { usePagedList } from '@/components/ui/usePagedList';
import {
  Chip,
  Field,
  Message,
  attempt,
  buttonClass,
  cardClass,
  fieldClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import {
  ASSIGNMENT_ROLES,
  ASSIGNMENT_ROLE_WORDS,
  type AssignmentRole,
} from '@/lib/bins-assignments';
import type { Choice } from '@/lib/payment-options';

const FILTERS: [string, string][] = [
  ['', 'All'],
  ...ASSIGNMENT_ROLES.map((r): [string, string] => [r, ASSIGNMENT_ROLE_WORDS[r]]),
];

const levels = (a: AssignmentView): string =>
  a.minQuantity === null || a.maxQuantity === null
    ? ''
    : `Refill below ${String(a.minQuantity)}, fill to ${String(a.maxQuantity)}`;
const levelUnit = (a: AssignmentView): string => (levels(a) === '' || a.unit === '' ? '' : `Unit: ${a.unit}`);

/** Which product belongs in which bin of a location: pick faces with their refill levels, default bins and preferred bins. */
export function PickFacesPanel({ location, may, mayRefill = false }: { location: BinLocationView; may: boolean; mayRefill?: boolean }) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [editing, setEditing] = useState<AssignmentView | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const faces = useServerRead(() => pickFaceLevelsAction({ locationId: location.id }), location.id);
  const levelOf = new Map<string, FaceView>(faces.value?.ok === true ? faces.value.data.faces.map((f) => [f.assignmentId, f]) : []);
  const dueCount = [...levelOf.values()].filter((f) => f.due).length;
  const list = usePagedList<AssignmentView, { query: string; role: string }>({
    load: (filters, cursor) => assignmentsPageAction(location.id, { ...filters, cursor }),
    filters: { query: query.trim(), role },
  });

  const done = (text: string) => {
    setNotice({ kind: 'ok', text });
    setEditing(null);
    list.reload();
    faces.reload();
  };
  const refill = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(refillPickFacesAction({ locationId: location.id }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const d = res.data;
    let text = `${d.lists[0]?.number ?? 'A list'} was made for ${String(d.lists[0]?.tasks ?? 0)} refills.`;
    if (d.lists.length === 0) text = d.due === 0 ? 'No face is below its minimum.' : 'The faces below their minimum already have a refill on the way.';
    const shortWords = `${text} ${String(d.short.length)} face${d.short.length === 1 ? '' : 's'} could not be filled from the reserve.`;
    setNotice({ kind: d.short.length > 0 ? 'error' : 'ok', text: d.short.length > 0 ? shortWords : text });
    faces.reload();
  };
  const remove = async (a: AssignmentView) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(removeAssignmentAction(a.id));
    setBusy(false);
    if (res.ok) done(`${a.productName} no longer has ${a.binCode} assigned.`);
    else setNotice({ kind: 'error', text: res.error });
  };

  if (location.levels === null) {
    return (
      <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
        Set up the layout of {location.code} on the Layout tab first.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      {editing === null && (may || mayRefill) ? (
        <div className="flex flex-wrap items-center gap-2">
          {may ? (
            <button
              type="button"
              className={primaryClass}
              onClick={() => {
                setNotice(null);
                setEditing('new');
              }}
            >
              Assign a product to a bin
            </button>
          ) : null}
          {mayRefill ? (
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void refill()}>
              {dueCount > 0 ? `Refill the ${String(dueCount)} face${dueCount === 1 ? '' : 's'} below minimum` : 'Check the faces for a refill'}
            </button>
          ) : null}
        </div>
      ) : null}
      {may && editing !== null ? (
        <section
          className={`${cardClass} space-y-3`}
          aria-label={editing === 'new' ? 'New assignment' : `Change ${editing.productName}`}
        >
          <h3 className="text-sm font-bold text-fg-strong">
            {editing === 'new'
              ? 'Assign a product to a bin'
              : `${editing.productName} in ${editing.binCode}`}
          </h3>
          <AssignmentForm
            key={editing === 'new' ? 'new' : editing.id}
            location={location}
            current={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSaved={(words) => done(words)}
          />
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,22rem)_auto] sm:items-end">
        <div>
          <label htmlFor={`${uid}-search`} className="sr-only">
            Find a product or bin
          </label>
          <input
            id={`${uid}-search`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a product or a bin"
            className={fieldClass}
            autoComplete="off"
          />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {FILTERS.map(([id, words]) => (
            <button
              key={id}
              type="button"
              aria-pressed={role === id}
              className={role === id ? primaryClass : buttonClass}
              onClick={() => setRole(id)}
            >
              {words}
            </button>
          ))}
        </div>
      </div>

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {list.phase === 'loading' ? (
        <p role="status" className="text-sm text-fg-muted">
          Loading…
        </p>
      ) : null}

      <ul className="space-y-2" aria-label="Products in bins">
        {list.rows.map((a) => (
          <li key={a.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  {a.productName}{' '}
                  <span className="font-mono text-[11px] font-normal text-fg-muted">{a.sku}</span>
                </p>
                <p className="mt-1 text-sm text-fg">
                  <span className="font-mono">{a.binCode}</span>
                  <span className="text-fg-muted"> · {a.binTypeName}</span>
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <Chip tone={a.role === 'pick_face' ? 'green' : 'gray'}>
                    {ASSIGNMENT_ROLE_WORDS[a.role]}
                  </Chip>
                  {levels(a) === '' ? null : <Chip tone="gray">{levels(a)}</Chip>}
                  {levelUnit(a) === '' ? null : <Chip tone="gray">{levelUnit(a)}</Chip>}
                  {levelOf.get(a.id) === undefined ? null : (
                    <Chip tone={levelOf.get(a.id)?.due === true ? 'amber' : 'green'}>
                      {`${String(levelOf.get(a.id)?.level ?? 0)} to sell${(levelOf.get(a.id)?.inbound ?? 0) > 0 ? `, ${String(levelOf.get(a.id)?.inbound)} on its way` : ''}${levelOf.get(a.id)?.due === true ? ', below minimum' : ''}`}
                    </Chip>
                  )}
                  {a.fixed ? <Chip tone="gray">Kept when empty</Chip> : null}
                  {a.binActive ? null : <Chip tone="amber">Bin retired</Chip>}
                </p>
              </div>
              {may ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => {
                      setNotice(null);
                      setEditing(a);
                    }}
                    aria-label={`Change ${a.productName} in ${a.binCode}`}
                  >
                    Change
                  </button>
                  <InlineConfirm
                    label={`Remove ${a.productName} from ${a.binCode}`}
                    action="Remove"
                    confirm="Yes, remove it"
                    busy={busy}
                    onConfirm={() => void remove(a)}
                  />
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {query.trim() === '' && role === ''
            ? 'No product has a bin of its own here yet.'
            : 'Nothing matches that.'}
        </p>
      ) : null}
      {list.cursor !== null ? (
        <button
          type="button"
          className={buttonClass}
          onClick={list.loadMore}
          disabled={list.phase === 'more'}
        >
          {list.phase === 'more' ? 'Loading…' : 'Show more'}
        </button>
      ) : null}
      <CategoryBinsPanel location={location} may={may} />
    </div>
  );
}

function AssignmentForm({
  location,
  current,
  onCancel,
  onSaved,
}: {
  location: BinLocationView;
  current: AssignmentView | null;
  onCancel: () => void;
  onSaved: (words: string) => void;
}) {
  const uid = useId();
  const [product, setProduct] = useState<Choice | null>(null);
  const [bin, setBin] = useState<Choice | null>(null);
  const [role, setRole] = useState<Choice | null>({
    id: current?.role ?? 'pick_face',
    label: ASSIGNMENT_ROLE_WORDS[current?.role ?? 'pick_face'],
  });
  const [min, setMin] = useState(
    current?.minQuantity === null || current === null ? '' : String(current.minQuantity),
  );
  const [max, setMax] = useState(
    current?.maxQuantity === null || current === null ? '' : String(current.maxQuantity),
  );
  const [fixed, setFixed] = useState(current?.fixed ?? true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const roleId = (role?.id ?? 'pick_face') as AssignmentRole;
  const isFace = roleId === 'pick_face';
  const saveWords = current === null ? 'Assign' : 'Save changes';

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const levelsOnly = isFace ? { minQuantity: min, maxQuantity: max, fixed } : {};
    const call =
      current === null
        ? attempt(
            createAssignmentAction(location.id, {
              productId: product?.id,
              binId: bin?.id,
              role: roleId,
              ...levelsOnly,
            }),
          )
        : attempt(
            updateAssignmentAction(current.id, current.version, { role: roleId, ...levelsOnly }),
          );
    const res = await call;
    setBusy(false);
    if (res.ok) {
      onSaved(
        current === null
          ? `${product?.label ?? 'The product'} assigned to ${bin?.label ?? 'the bin'}.`
          : `${current.productName} in ${current.binCode} saved.`,
      );
    } else setNotice({ kind: 'error', text: res.error });
  };

  return (
    <form
      className="space-y-3"
      aria-label={current === null ? 'New assignment' : 'Change assignment'}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Message notice={notice} />
      <div className="grid gap-3 sm:grid-cols-3">
        {current === null ? (
          <>
            <ChoicePicker
              label="Product"
              source="stock-products"
              choice={product}
              onChoice={setProduct}
              placeholder="Choose a product"
              required
            />
            <ChoicePicker
              key={isFace ? 'face' : 'any'}
              label="Bin"
              source="stock-bins"
              filters={
                isFace ? { location: location.id, for: 'pick_face' } : { location: location.id }
              }
              choice={bin}
              onChoice={setBin}
              placeholder="Choose a bin"
              required
            />
          </>
        ) : null}
        <ChoicePicker
          label="This bin is the product's"
          source="stock-assignment-roles"
          choice={role}
          onChoice={setRole}
          required
        />
      </div>
      {isFace ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field
            id={`${uid}-min`}
            label="Refill when it falls below"
            hint="In the unit the product is counted in."
          >
            <input
              id={`${uid}-min`}
              value={min}
              onChange={(e) => setMin(e.target.value)}
              className={fieldClass}
              inputMode="decimal"
              autoComplete="off"
            />
          </Field>
          <Field id={`${uid}-max`} label="Fill it up to">
            <input
              id={`${uid}-max`}
              value={max}
              onChange={(e) => setMax(e.target.value)}
              className={fieldClass}
              inputMode="decimal"
              autoComplete="off"
            />
          </Field>
          <label className="flex min-h-10 items-center gap-2 self-end text-sm text-fg">
            <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
            Keep it assigned when it is empty
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={primaryClass}
          disabled={busy || (current === null && (product === null || bin === null))}
        >
          {busy ? 'Saving…' : saveWords}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
