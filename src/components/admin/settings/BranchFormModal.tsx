'use client';

import { Tell } from '@/components/feedback/Tell';
import { useFeedback } from '@/components/feedback/FeedbackProvider';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { clearBranchPinAction, createBranchAction, findBranchPlaceAction, setBranchPinAction, updateBranchAction, type BranchView } from '@/server/domains/branches/actions';
import { RouteModal } from '@/components/admin/RouteModal';
import { FindPlace } from '@/components/admin/delivery/FindPlace';
import { buttonClass, cardClass, Field, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { submitWords } from '@/lib/form-words';
import { branchPayload, emptyBranchForm, pinFormFor, type BranchForm, type PinForm } from '@/lib/branch-forms';
import { boxesOf, pinLabelFor } from '@/lib/find-place';
import { readGeoPoint } from '@/lib/geo';

const LIST = '/admin/settings/branches';

/**
 * A new branch, or the details and map pin of one, in a window over the list, or the same form as a page of its own when the address is
 * opened directly. The code is given once, when the branch is made: other records point at it.
 */
export function BranchFormModal({ presentation, branch }: { presentation: 'intercepted' | 'page'; branch?: BranchView }) {
  const router = useRouter();
  const uid = useId();
  const run = useActionFeedback();
  const feedback = useFeedback();
  const editing = branch !== undefined;
  const [form, setForm] = useState<BranchForm>(() => (editing ? { code: branch.code, name: branch.name, actsIndependently: branch.actsIndependently } : emptyBranchForm()));
  const [isDefault, setIsDefault] = useState(branch?.isDefault ?? false);
  const [pin, setPin] = useState<PinForm>(() => pinFormFor(branch?.pin ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState<string | null>(null);

  const close = () => {
    if (presentation === 'intercepted') router.back();
    else router.push(LIST);
  };
  const done = () => {
    router.refresh();
    close();
  };

  const useMyLocation = () => {
    if (!('geolocation' in navigator)) {
      setLocating('This device cannot share its location. Type the latitude and longitude instead.');
      return;
    }
    setLocating('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setPin((f) => ({ ...f, latitude: position.coords.latitude.toFixed(6), longitude: position.coords.longitude.toFixed(6) }));
        setLocating(`Found it, accurate to about ${String(Math.round(position.coords.accuracy))} metres. Check it, then save.`);
      },
      () => setLocating('Could not get your location. Allow location for this site, or type the latitude and longitude.'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };

  const save = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const checked = branchPayload(form);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    if (branch === undefined) {
      setBusy(true);
      const res = await run(() => createBranchAction(checked.payload), { success: `${checked.payload.name} added.` });
      setBusy(false);
      if (res.ok) done();
      return;
    }
    const before = pinFormFor(branch.pin);
    const pinChanged = pin.latitude !== before.latitude || pin.longitude !== before.longitude || pin.label !== before.label;
    const pinTyped = pin.latitude.trim() !== '' || pin.longitude.trim() !== '';
    const point = pinChanged && pinTyped ? readGeoPoint(pin.latitude, pin.longitude) : null;
    if (point !== null && !point.ok) {
      setError(point.error);
      return;
    }
    setBusy(true);
    const changed = checked.payload.name !== branch.name || checked.payload.actsIndependently !== branch.actsIndependently || (isDefault && !branch.isDefault);
    if (changed) {
      const res = await run(() => updateBranchAction(branch.id, { name: checked.payload.name, actsIndependently: checked.payload.actsIndependently, ...(isDefault && !branch.isDefault ? { isDefault: true } : {}) }));
      if (!res.ok) {
        setBusy(false);
        return;
      }
    }
    if (point?.ok === true) {
      const res = await run(() => setBranchPinAction(branch.id, { latitude: point.point.latitude, longitude: point.point.longitude, label: pin.label }));
      if (!res.ok) {
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    if (changed || point !== null) feedback.success(`${checked.payload.name} saved.`);
    done();
  };

  const removePin = async () => {
    if (branch === undefined) return;
    setBusy(true);
    const res = await run(() => clearBranchPinAction(branch.id), { success: `${branch.name} is no longer on the map.` });
    setBusy(false);
    if (res.ok) done();
  };

  const body = (
    <form onSubmit={(e) => void save(e)} className="space-y-4" aria-label={editing ? `Edit ${branch.name}` : 'New branch'}>
      <Tell kind="error" title={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field id={`${uid}-code`} label="Code" hint={editing ? 'Fixed once the branch is made.' : undefined}>
          <input id={`${uid}-code`} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. NBO" className={`${fieldClass} font-mono uppercase`} readOnly={editing} required autoFocus={!editing} />
        </Field>
        <Field id={`${uid}-name`} label="Name">
          <input id={`${uid}-name`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Nairobi Branch" className={fieldClass} required autoFocus={editing} />
        </Field>
        <label className="flex min-h-10 items-center gap-2 self-end text-sm text-fg">
          <input type="checkbox" checked={form.actsIndependently} onChange={(e) => setForm({ ...form, actsIndependently: e.target.checked })} className="size-5 rounded border-line-strong" />
          Acts independently (own KRA PIN, paybill and bank)
        </label>
        {editing ? (
          <label className="flex min-h-10 items-center gap-2 self-end text-sm text-fg">
            <input type="checkbox" checked={isDefault} disabled={branch.isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="size-5 rounded border-line-strong" />
            {branch.isDefault ? 'This is the default branch' : 'Make this the default branch'}
          </label>
        ) : null}
      </div>
      {editing ? (
        <fieldset className="space-y-3 border-t border-line pt-3">
          <legend className="text-sm font-bold text-fg-strong">Where the branch is</legend>
          <p className="text-xs text-fg-muted">Delivery works out the nearest branch, and how far it is from the customer, from this pin. Without one the branch is left out.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="sm:col-span-2 xl:col-span-4">
              <FindPlace search={findBranchPlaceAction} onPick={(p) => setPin((f) => ({ ...f, ...boxesOf(p.point), label: pinLabelFor(f.label, p.label) }))} />
            </div>
            <Field id={`${uid}-lat`} label="Latitude">
              <input id={`${uid}-lat`} inputMode="decimal" value={pin.latitude} onChange={(e) => setPin({ ...pin, latitude: e.target.value })} placeholder="-1.286389" className={`${fieldClass} font-mono`} autoComplete="off" />
            </Field>
            <Field id={`${uid}-lng`} label="Longitude">
              <input id={`${uid}-lng`} inputMode="decimal" value={pin.longitude} onChange={(e) => setPin({ ...pin, longitude: e.target.value })} placeholder="36.817223" className={`${fieldClass} font-mono`} autoComplete="off" />
            </Field>
            <div className="sm:col-span-2">
              <Field id={`${uid}-label`} label="What to call the place (optional)">
                <input id={`${uid}-label`} value={pin.label} onChange={(e) => setPin({ ...pin, label: e.target.value })} placeholder="e.g. Shop front on Moi Avenue" maxLength={120} className={fieldClass} />
              </Field>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={buttonClass} onClick={useMyLocation}>
              Use my current location
            </button>
            {branch.pin === null ? null : (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void removePin()}>
                Remove the pin
              </button>
            )}
          </div>
          <Tell kind="info" title={locating} />
        </fieldset>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryClass}>
          {submitWords(busy, branch?.id ?? null, 'Add branch', 'Save')}
        </button>
        <button type="button" className={buttonClass} onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );

  const title = editing ? `Edit ${branch.name}` : 'New branch';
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
