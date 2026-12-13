'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  addBankAction, addDirectorAction, type profileFormAction, removeBankAction, removeDirectorAction, removeDocumentAction, saveBusinessAction, saveContactsAction, saveFinancialAction, saveProfileAction, saveReferencesAction,
} from '@/server/domains/vendors/profile-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, dangerClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { VENDOR_TYPES } from '@/lib/vendor-forms';
import { CONTACT_ROLES, DESTINATION_KINDS, numberLabel, ID_TYPES, TURNOVER_BANDS, maskAccount, type BusinessData, type ContactInput, type FinancialData, type ProfileData, type ReferenceInput } from '@/lib/vendor-profile';
import type { Choice } from '@/lib/payment-options';

type Form = Extract<Awaited<ReturnType<typeof profileFormAction>>, { ok: true }>['data'];
type Result = { ok: true } | { ok: false; error: string; problems?: Record<string, string> };

export function SectionClient({ formPromise }: { formPromise: ReturnType<typeof profileFormAction> }) {
  const res = use(formPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  return <SectionView form={res.data} />;
}

const optionOf = (list: readonly { id: string; label: string }[], id: string): Choice | null => {
  const found = list.find((x) => x.id === id);
  return found === undefined ? null : { id: found.id, label: found.label };
};

/** One place that runs a save, keeps its message and the field problems, and refreshes the page behind it. */
function useSave() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const save = async (call: Promise<Result>, done: string): Promise<boolean> => {
    setBusy(true);
    setNotice(null);
    setProblems({});
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      setProblems('problems' in res && res.problems !== undefined ? res.problems : {});
      return false;
    }
    setNotice({ kind: 'ok', text: done });
    router.refresh();
    return true;
  };
  return { busy, notice, problems, save };
}

const err = (problems: Record<string, string>, key: string): string | undefined => problems[key];

function Text({ id, label, value, onChange, problem, type = 'text', hint, disabled, required, autoComplete = 'off' }: { id: string; label: string; value: string; onChange: (v: string) => void; problem?: string; type?: string; hint?: string; disabled: boolean; required?: boolean; autoComplete?: string }) {
  return (
    <Field id={id} label={label} hint={problem ?? hint}>
      <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} className={fieldClass} disabled={disabled} required={required} aria-invalid={problem !== undefined} aria-describedby={problem === undefined ? undefined : `${id}-hint`} autoComplete={autoComplete} />
    </Field>
  );
}

function SectionView({ form }: { form: Form }) {
  const section = form.section;
  return (
    <div className="w-full space-y-5">
      <PageHeader title={form.label} actions={<Link href="/vendor/profile" className={buttonClass}>Back to my profile</Link>} />
      {form.note === null ? null : <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg"><span className="font-semibold">We asked you to fix:</span> {form.note}</p>}
      {form.readOnlyBecause === null ? null : <p role="status" className="rounded-lg border border-line bg-surface-sunken p-3 text-sm text-fg-muted">{form.readOnlyBecause}</p>}
      {section === 'profile' ? <ProfileSection form={form} /> : null}
      {section === 'business' ? <BusinessSection form={form} /> : null}
      {section === 'financial' ? <FinancialSection form={form} /> : null}
      {section === 'contacts' ? <ContactsSection form={form} /> : null}
      {section === 'attachments' ? <AttachmentsSection form={form} /> : null}
    </div>
  );
}

const NO_COUNTY = { physicalCounty: '', physicalCountyOther: '' };
const NO_CITY = { physicalCity: '', physicalCityOther: '' };
const NO_TOWN = { physicalTown: '', physicalTownOther: '' };
const NO_POSTAL = { physicalPostalCode: '', physicalPostalCodeOther: '' };

/**
 * One place on the address: chosen from the company's list, or, when the list has no match, "Other" opens a box to write it.
 * What is written is kept apart from the list value, which is then left empty.
 */
function PlaceField({ label, source, filters, id, listed, other, disabled, required = false, problem, placeholder, onPick, onOther }: {
  label: string;
  source: string;
  filters: Record<string, string>;
  id: string;
  listed: string;
  other: string;
  disabled: boolean;
  required?: boolean;
  problem: string | undefined;
  placeholder: string;
  onPick: (choice: Choice | null) => void;
  onOther: (value: string) => void;
}) {
  const uid = useId();
  const [writing, setWriting] = useState(other !== '');
  const own: Choice | null = listed === '' ? null : { id: id === '' ? listed : id, label: listed };
  const choice: Choice | null = writing ? { id: '__other__', label: 'Other' } : own;
  return (
    <div className="space-y-2">
      <ChoicePicker
        label={label}
        source={source}
        filters={filters}
        choice={choice}
        onChoice={(x) => {
          if (x?.id === '__other__') {
            setWriting(true);
            onPick(null);
            return;
          }
          setWriting(false);
          onOther('');
          onPick(x);
        }}
        disabled={disabled}
        required={required}
        placeholder={placeholder}
      />
      {writing ? <Text id={`${uid}-o`} label={`Your ${label.toLowerCase()}`} value={other} onChange={onOther} disabled={disabled} required={required} autoComplete="off" /> : null}
      {problem === undefined ? null : <p role="alert" className="text-xs text-red-700">{problem}</p>}
    </div>
  );
}

function ProfileSection({ form }: { form: Form }) {
  const uid = useId();
  const { busy, notice, problems, save } = useSave();
  const [d, setD] = useState<ProfileData>(form.profile);
  const set = <K extends keyof ProfileData>(k: K, v: ProfileData[K]) => setD((p) => ({ ...p, [k]: v }));
  const off = !form.canEdit;
  const [code, setCode] = useState(form.places.countryCode);
  const [regionId, setRegionId] = useState(form.places.regionId);
  const [cityId, setCityId] = useState(form.places.cityId);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(saveProfileAction(d), 'Saved.'); }} noValidate className={`${cardClass} space-y-4`} aria-label="Vendor profile">
      <Message notice={notice} />
      <dl className="grid gap-x-6 gap-y-2 rounded-lg border border-line bg-surface-sunken p-3 text-sm sm:grid-cols-3" aria-label="The business as the buyer knows it">
        <div><dt className="text-xs font-semibold text-fg-muted">Registered name</dt><dd className="font-medium break-words text-fg-strong">{form.identity.legalName}</dd></div>
        <div><dt className="text-xs font-semibold text-fg-muted">Business email</dt><dd className="font-medium break-words text-fg-strong">{form.identity.email}</dd></div>
        {form.identity.number === null ? null : <div><dt className="text-xs font-semibold text-fg-muted">Vendor number</dt><dd className="font-medium text-fg-strong">{form.identity.number}</dd></div>}
        <p className="text-xs text-fg-muted sm:col-span-3">The registered name and the business email are changed through the buyer.</p>
      </dl>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <ChoicePicker label="Kind of business" source="vendor-types" choice={optionOf(VENDOR_TYPES, d.vendorType)} onChoice={(c) => set('vendorType', c?.id ?? 'company')} clearable={false} disabled={off || form.vendorTypeReadOnlyBecause !== null} />
          {form.vendorTypeReadOnlyBecause === null ? null : <p className="text-xs text-fg-muted">{form.vendorTypeReadOnlyBecause}</p>}
        </div>
        <Text id={`${uid}-tn`} label="Trading name" value={d.tradingName} onChange={(v) => set('tradingName', v)} problem={err(problems, 'tradingName')} disabled={off} />
      </div>
      <Field id={`${uid}-desc`} label="What you supply" hint={err(problems, 'description') ?? 'A sentence or two about your products or services.'}>
        <textarea id={`${uid}-desc`} value={d.description} onChange={(e) => set('description', e.target.value)} rows={3} className={fieldClass} disabled={off} aria-invalid={err(problems, 'description') !== undefined} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <ChoicePicker label="Country" source="vendor-countries" choice={d.country === '' ? null : { id: code === '' ? d.country : code, label: d.country }} onChoice={(x) => { setCode(x?.id ?? ''); setRegionId(''); setCityId(''); setD((p) => ({ ...p, country: x?.label ?? '', ...NO_COUNTY, ...NO_CITY, ...NO_TOWN, ...NO_POSTAL })); }} clearable={false} disabled={off} required placeholder="Choose the country…" />
          {problems.country === undefined ? null : <p role="alert" className="text-xs text-red-700">{problems.country}</p>}
        </div>
        <Text id={`${uid}-y`} label="Year established" value={d.yearEstablished} onChange={(v) => set('yearEstablished', v)} problem={err(problems, 'yearEstablished')} disabled={off} />
        <Text id={`${uid}-st`} label="Street or building" value={d.physicalStreet} onChange={(v) => set('physicalStreet', v)} problem={err(problems, 'physicalStreet')} disabled={off} required autoComplete="address-line1" />
        <PlaceField key={`county-${code}`} label="County or state" source="vendor-regions" filters={{ country: code }} id={regionId} listed={d.physicalCounty} other={d.physicalCountyOther} disabled={off || code === ''} problem={problems.physicalCounty} placeholder={code === '' ? 'Choose the country first' : 'Choose the county…'}
          onPick={(x) => { setRegionId(x?.id ?? ''); setCityId(''); setD((p) => ({ ...p, physicalCounty: x?.label ?? '', ...NO_CITY, ...NO_TOWN, ...NO_POSTAL })); }} onOther={(v) => set('physicalCountyOther', v)} />
        <PlaceField key={`city-${code}-${regionId}`} label="City" required source="vendor-cities" filters={regionId === '' ? { country: code } : { country: code, region: regionId }} id={cityId} listed={d.physicalCity} other={d.physicalCityOther} disabled={off || code === ''} problem={problems.physicalCity} placeholder={code === '' ? 'Choose the country first' : 'Choose the city…'}
          onPick={(x) => { setCityId(x?.id ?? ''); setD((p) => ({ ...p, physicalCity: x?.label ?? '', ...NO_TOWN, ...NO_POSTAL })); }} onOther={(v) => set('physicalCityOther', v)} />
        <PlaceField key={`town-${cityId}`} label="Town" source="vendor-towns" filters={cityId === '' ? {} : { city: cityId }} id="" listed={d.physicalTown} other={d.physicalTownOther} disabled={off || code === ''} problem={problems.physicalTown} placeholder="Choose the town…"
          onPick={(x) => set('physicalTown', x?.label ?? '')} onOther={(v) => set('physicalTownOther', v)} />
        <PlaceField key={`postal-${cityId}`} label="Postal code" source="vendor-postal-codes" filters={cityId === '' ? {} : { city: cityId }} id="" listed={d.physicalPostalCode} other={d.physicalPostalCodeOther} disabled={off || code === ''} problem={problems.physicalPostalCode} placeholder="Choose the postal code…"
          onPick={(x) => set('physicalPostalCode', x?.label ?? '')} onOther={(v) => set('physicalPostalCodeOther', v)} />
        <Text id={`${uid}-po`} label="Postal address" value={d.postalAddress} onChange={(v) => set('postalAddress', v)} disabled={off} hint="For example P.O. Box 123-00100." />
        <Text id={`${uid}-ph`} label="Business phone" type="tel" value={d.phone} onChange={(v) => set('phone', v)} problem={err(problems, 'phone')} disabled={off} required autoComplete="tel" />
        <Text id={`${uid}-w`} label="Website" type="url" value={d.website} onChange={(v) => set('website', v)} problem={err(problems, 'website')} disabled={off} hint="Starts with https://" />
      </div>
      {off ? null : <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
    </form>
  );
}

function BusinessSection({ form }: { form: Form }) {
  const uid = useId();
  const { busy, notice, problems, save } = useSave();
  const director = useSave();
  const refs = useSave();
  const [d, setD] = useState<BusinessData>(form.business);
  const [dir, setDir] = useState({ name: '', idType: 'national_id', idNumber: '', sharePercent: '' });
  const [adding, setAdding] = useState(false);
  const dialogRef = useModalKeys<HTMLElement>(() => setAdding(false));
  const [list, setList] = useState<(ReferenceInput & { k: string })[]>(() => form.references.map((r) => ({ ...r, k: crypto.randomUUID() })));
  const set = <K extends keyof BusinessData>(k: K, v: BusinessData[K]) => setD((p) => ({ ...p, [k]: v }));
  const off = !form.canEdit;
  const blankRef = (): ReferenceInput & { k: string } => ({ k: crypto.randomUUID(), clientName: '', workDescription: '', valueAmount: '', contactName: '', contactPhone: '', year: '' });
  const [newRef, setNewRef] = useState(blankRef);
  const [addingRef, setAddingRef] = useState(false);
  const refDialogRef = useModalKeys<HTMLElement>(() => setAddingRef(false));
  return (
    <div className="space-y-5">
      <form onSubmit={(e) => { e.preventDefault(); void save(saveBusinessAction(d), 'Saved.'); }} noValidate className={`${cardClass} space-y-4`} aria-label="Business details">
        <Message notice={notice} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Text id={`${uid}-rn`} label="Registration number" value={d.registrationNo} onChange={(v) => set('registrationNo', v)} problem={err(problems, 'registrationNo')} disabled={off} required />
          <Text id={`${uid}-rd`} label="Registered on" type="date" value={d.registrationDate} onChange={(v) => set('registrationDate', v)} problem={err(problems, 'registrationDate')} disabled={off} required />
          <Text id={`${uid}-tx`} label="Tax ID (KRA PIN)" value={d.taxId} onChange={(v) => set('taxId', v)} problem={err(problems, 'taxId')} disabled={off} required />
          <Text id={`${uid}-vt`} label="VAT number" value={d.vatNo} onChange={(v) => set('vatNo', v)} disabled={off} />
          <Text id={`${uid}-em`} label="Number of employees" value={d.employeeCount} onChange={(v) => set('employeeCount', v)} problem={err(problems, 'employeeCount')} disabled={off} />
        </div>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-fg"><input type="checkbox" className="h-5 w-5" checked={d.taxExempt} onChange={(e) => set('taxExempt', e.target.checked)} disabled={off} />My business is tax exempt</label>
        {off ? null : <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
      </form>

      <section className={`${cardClass} space-y-3`} aria-label="Owners and directors">
        <h3 className="text-sm font-bold text-fg-strong">Owners and directors</h3>
        <Message notice={director.notice} />
        <DataList
          label="Owners and directors"
          rows={form.directors}
          rowKey={(x) => x.id}
          empty="Nobody added yet. Add at least one owner or director."
          columns={[
            { id: 'name', header: 'Name', card: 'title', cell: (x) => x.name },
            { id: 'idType', header: 'Kind of ID', width: 'w-[22%]', card: 'subtitle', cell: (x) => ID_TYPES.find((t) => t.id === x.idType)?.label ?? x.idType },
            { id: 'idLast4', header: 'ID number', width: 'w-[18%]', card: 'detail', cell: (x) => `Ending ${x.idLast4}` },
            { id: 'share', header: 'Share of the business', width: 'w-[20%]', align: 'right', card: 'detail', cell: (x) => (x.sharePercent === '' ? null : `${String(Number(x.sharePercent))}%`) },
            { id: 'remove', header: 'Remove', width: 'w-[14%]', align: 'right', card: 'detail', cell: (x) => (off ? null : <button type="button" className={buttonClass} disabled={director.busy} onClick={() => void director.save(removeDirectorAction(x.id), 'Removed.')} aria-label={`Remove ${x.name}`}>Remove</button>) },
          ]}
        />
        {off ? null : <div><button type="button" className={buttonClass} onClick={() => setAdding(true)}>Add an owner or director</button></div>}
        {adding ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !director.busy) setAdding(false); }}>
            <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Add an owner or director" className="w-full max-w-3xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
              <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">Add an owner or director</h2></header>
              <form onSubmit={(e) => { e.preventDefault(); void director.save(addDirectorAction(dir), 'Added.').then((ok) => { if (ok) { setDir({ name: '', idType: 'national_id', idNumber: '', sharePercent: '' }); setAdding(false); } }); }} noValidate className="space-y-4 p-4" aria-label="Add an owner or director">
                <Message notice={director.notice} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Text id={`${uid}-dn`} label="Name" value={dir.name} onChange={(v) => setDir((p) => ({ ...p, name: v }))} problem={err(director.problems, 'directors.0.name')} disabled={false} required />
                  <ChoicePicker label="Kind of ID" source="vendor-id-types" choice={optionOf(ID_TYPES, dir.idType)} onChoice={(c) => setDir((p) => ({ ...p, idType: c?.id ?? 'national_id' }))} clearable={false} />
                  <Text id={`${uid}-di`} label="ID number" value={dir.idNumber} onChange={(v) => setDir((p) => ({ ...p, idNumber: v }))} problem={err(director.problems, 'directors.0.idNumber')} disabled={false} required hint="Kept sealed. Only the last four digits are shown." />
                  <Text id={`${uid}-ds`} label="Share of the business (%)" value={dir.sharePercent} onChange={(v) => setDir((p) => ({ ...p, sharePercent: v }))} problem={err(director.problems, 'directors.0.sharePercent')} disabled={false} />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className={buttonClass} disabled={director.busy} onClick={() => setAdding(false)}>Cancel</button>
                  <button type="submit" className={primaryClass} disabled={director.busy}>{director.busy ? 'Adding…' : 'Add person'}</button>
                </div>
              </form>
            </section>
          </div>
        ) : null}
      </section>

      <section className={`${cardClass} space-y-3`} aria-label="References">
        <h3 className="text-sm font-bold text-fg-strong">References (optional)</h3>
        <p className="text-xs text-fg-muted">Clients you have supplied recently.</p>
        <Message notice={refs.notice} />
        <DataList
          label="References"
          rows={list}
          rowKey={(r) => r.k}
          empty="No references yet."
          columns={[
            { id: 'client', header: 'Client', card: 'title', cell: (r) => r.clientName },
            { id: 'work', header: 'What you supplied', card: 'subtitle', cell: (r) => r.workDescription },
            { id: 'value', header: 'Value', width: 'w-[12%]', align: 'right', card: 'end', cell: (r) => r.valueAmount },
            { id: 'year', header: 'Year', width: 'w-[8%]', card: 'detail', cell: (r) => r.year },
            { id: 'contact', header: 'Contact at the client', width: 'w-[16%]', card: 'detail', cell: (r) => r.contactName },
            { id: 'phone', header: 'Their phone', width: 'w-[14%]', card: 'detail', cell: (r) => r.contactPhone },
            { id: 'remove', header: 'Remove', width: 'w-[10%]', align: 'right', card: 'detail', cell: (r) => (off ? null : <button type="button" className={buttonClass} disabled={refs.busy} onClick={() => void refs.save(saveReferencesAction(list.filter((x) => x.k !== r.k).map(({ k: _k, ...x }) => x)), 'Removed.').then((ok) => { if (ok) setList((l) => l.filter((x) => x.k !== r.k)); })} aria-label={`Remove the reference for ${r.clientName}`}>Remove</button>) },
          ]}
        />
        {off ? null : <div><button type="button" className={buttonClass} onClick={() => setAddingRef(true)}>Add a reference</button></div>}
        {addingRef ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !refs.busy) setAddingRef(false); }}>
            <section ref={refDialogRef} role="dialog" aria-modal="true" aria-label="Add a reference" className="w-full max-w-3xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
              <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">Add a reference</h2></header>
              <form onSubmit={(e) => { e.preventDefault(); const { k: _k, ...mine } = newRef; void refs.save(saveReferencesAction([...list.map(({ k: _x, ...x }) => x), mine]), 'Added.').then((ok) => { if (ok) { setList((l) => [...l, newRef]); setNewRef(blankRef()); setAddingRef(false); } }); }} noValidate className="space-y-4 p-4" aria-label="Add a reference">
                <Message notice={refs.notice} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Text id={`${uid}-rc`} label="Client" value={newRef.clientName} onChange={(v) => setNewRef((p) => ({ ...p, clientName: v }))} problem={err(refs.problems, `references.${String(list.length)}.clientName`)} disabled={false} required />
                  <Text id={`${uid}-rw`} label="What you supplied" value={newRef.workDescription} onChange={(v) => setNewRef((p) => ({ ...p, workDescription: v }))} disabled={false} />
                  <Text id={`${uid}-rv`} label="Value" value={newRef.valueAmount} onChange={(v) => setNewRef((p) => ({ ...p, valueAmount: v }))} problem={err(refs.problems, `references.${String(list.length)}.valueAmount`)} disabled={false} />
                  <Text id={`${uid}-ry`} label="Year" value={newRef.year} onChange={(v) => setNewRef((p) => ({ ...p, year: v }))} problem={err(refs.problems, `references.${String(list.length)}.year`)} disabled={false} />
                  <Text id={`${uid}-rn`} label="Contact at the client" value={newRef.contactName} onChange={(v) => setNewRef((p) => ({ ...p, contactName: v }))} disabled={false} />
                  <Text id={`${uid}-rp`} label="Their phone" type="tel" value={newRef.contactPhone} onChange={(v) => setNewRef((p) => ({ ...p, contactPhone: v }))} problem={err(refs.problems, `references.${String(list.length)}.contactPhone`)} disabled={false} />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className={buttonClass} disabled={refs.busy} onClick={() => setAddingRef(false)}>Cancel</button>
                  <button type="submit" className={primaryClass} disabled={refs.busy}>{refs.busy ? 'Adding…' : 'Add reference'}</button>
                </div>
              </form>
            </section>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function FinancialSection({ form }: { form: Form }) {
  const uid = useId();
  const { busy, notice, problems, save } = useSave();
  const bank = useSave();
  const [addingBank, setAddingBank] = useState(false);
  const bankDialogRef = useModalKeys<HTMLElement>(() => setAddingBank(false));
  const [d, setD] = useState<FinancialData>(form.financial);
  const [b, setB] = useState({ bankName: '', branch: '', accountName: '', accountNumber: '', swift: '', bankCode: '', kind: 'bank', reference: '' });
  const set = <K extends keyof FinancialData>(k: K, v: FinancialData[K]) => setD((p) => ({ ...p, [k]: v }));
  const off = !form.canEdit;
  return (
    <div className="space-y-5">
      <section className={`${cardClass} space-y-3`} aria-label="Bank accounts">
        <h3 className="text-sm font-bold text-fg-strong">Bank accounts</h3>
        <Message notice={bank.notice} />
        <DataList
          label="Bank accounts"
          rows={form.banks}
          rowKey={(x) => x.id}
          empty="No bank account yet. Add the account we will pay into."
          columns={[
            { id: 'bank', header: 'Bank', card: 'title', cell: (x) => `${x.bankName}, ${x.branch}` },
            { id: 'name', header: 'Account name', width: 'w-[22%]', card: 'subtitle', cell: (x) => x.accountName },
            { id: 'bankCode', header: 'Bank code', width: 'w-[10%]', card: 'detail', cell: (x) => x.bankCode },
            { id: 'swift', header: 'SWIFT code', width: 'w-[12%]', card: 'detail', cell: (x) => x.swift },
            { id: 'number', header: 'Account', width: 'w-[16%]', card: 'detail', cell: (x) => maskAccount(x.last4) },
            { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (x) => (x.status === 'draft' ? <Chip tone="gray">Not yet approved</Chip> : <Chip tone="green">In use</Chip>) },
            { id: 'remove', header: 'Remove', width: 'w-[12%]', align: 'right', card: 'detail', cell: (x) => (off || x.status !== 'draft' ? null : <button type="button" className={buttonClass} disabled={bank.busy} onClick={() => void bank.save(removeBankAction(x.id), 'Removed.')} aria-label={`Remove ${x.bankName} account ending ${x.last4}`}>Remove</button>) },
          ]}
        />
        {off ? <p className="text-xs text-fg-muted">To change where you are paid, use the request below.</p> : (
          <>
            <div><button type="button" className={buttonClass} onClick={() => setAddingBank(true)}>Add a bank account</button></div>
            {addingBank ? (
              <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !bank.busy) setAddingBank(false); }}>
                <section ref={bankDialogRef} role="dialog" aria-modal="true" aria-label="Add a bank account" className="w-full max-w-3xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
                  <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">Add a bank account</h2></header>
          <form onSubmit={(e) => { e.preventDefault(); void bank.save(addBankAction(b), 'Bank account added.').then((ok) => { if (ok) { setB({ bankName: '', branch: '', accountName: '', accountNumber: '', swift: '', bankCode: '', kind: 'bank', reference: '' }); setAddingBank(false); } }); }} noValidate className="space-y-4 p-4" aria-label="Add a bank account">
            <Message notice={bank.notice} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ChoicePicker label="Where we pay" source="vendor-destination-kinds" choice={optionOf(DESTINATION_KINDS, b.kind)} onChoice={(c) => setB((p) => ({ ...p, kind: c?.id ?? 'bank' }))} clearable={false} />
            {b.kind === 'bank' ? <Text id={`${uid}-bn`} label="Bank" value={b.bankName} onChange={(v) => setB((p) => ({ ...p, bankName: v }))} problem={err(bank.problems, 'banks.0.bankName')} disabled={false} required /> : null}
            {b.kind === 'bank' ? <Text id={`${uid}-bb`} label="Branch" value={b.branch} onChange={(v) => setB((p) => ({ ...p, branch: v }))} problem={err(bank.problems, 'banks.0.branch')} disabled={false} required /> : null}
              <Text id={`${uid}-ba`} label={b.kind === 'bank' ? 'Account name' : 'Name registered with M-Pesa'} value={b.accountName} onChange={(v) => setB((p) => ({ ...p, accountName: v }))} problem={err(bank.problems, 'banks.0.accountName')} disabled={false} required />
              <Text id={`${uid}-bu`} label={numberLabel(b.kind)} value={b.accountNumber} onChange={(v) => setB((p) => ({ ...p, accountNumber: v }))} problem={err(bank.problems, 'banks.0.accountNumber')} disabled={false} required hint="Kept sealed. Only the last four digits are shown afterwards." />
            {b.kind === 'mpesa_paybill' || b.kind === 'mpesa_till' ? <Text id={`${uid}-br`} label={b.kind === 'mpesa_paybill' ? 'Account number to quote' : 'Reference (optional)'} value={b.reference} onChange={(v) => setB((p) => ({ ...p, reference: v }))} problem={err(bank.problems, 'banks.0.reference')} disabled={false} required={b.kind === 'mpesa_paybill'} /> : null}
            {b.kind === 'bank' ? <Text id={`${uid}-bcd`} label="Bank code" value={b.bankCode} onChange={(v) => setB((p) => ({ ...p, bankCode: v }))} problem={err(bank.problems, 'banks.0.bankCode')} disabled={false} /> : null}
            {b.kind === 'bank' ? <Text id={`${uid}-bs`} label="SWIFT code (foreign banks)" value={b.swift} onChange={(v) => setB((p) => ({ ...p, swift: v }))} problem={err(bank.problems, 'banks.0.swift')} disabled={false} /> : null}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={buttonClass} disabled={bank.busy} onClick={() => setAddingBank(false)}>Cancel</button>
              <button type="submit" className={primaryClass} disabled={bank.busy}>{bank.busy ? 'Adding…' : 'Add bank account'}</button>
            </div>
          </form>
                </section>
              </div>
            ) : null}
          </>
        )}
      </section>

      <form onSubmit={(e) => { e.preventDefault(); void save(saveFinancialAction(d), 'Saved.'); }} noValidate className={`${cardClass} space-y-4`} aria-label="Payment terms">
        <Message notice={notice} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Text id={`${uid}-pt`} label="Payment terms you offer (days)" value={d.offeredPaymentTermDays} onChange={(v) => set('offeredPaymentTermDays', v)} problem={err(problems, 'offeredPaymentTermDays')} disabled={off} />
          <ChoicePicker label="Yearly turnover" source="vendor-turnover-bands" choice={optionOf(TURNOVER_BANDS, d.turnoverBand)} onChoice={(c) => set('turnoverBand', c?.id ?? '')} placeholder="Choose a band" disabled={off} />
          <Text id={`${uid}-mm`} label="Mobile money number (optional)" type="tel" value={d.mobileMoneyNumber} onChange={(v) => set('mobileMoneyNumber', v)} problem={err(problems, 'mobileMoneyNumber')} disabled={off} />
        </div>
        {off ? null : <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
      </form>
    </div>
  );
}

function ContactsSection({ form }: { form: Form }) {
  const uid = useId();
  const { busy, notice, problems, save } = useSave();
  const blank = (primary: boolean): ContactInput => ({ name: '', role: 'management', email: '', phone: '', isPrimary: primary });
  const [list, setList] = useState<(ContactInput & { k: string })[]>(() => (form.contacts.length === 0 ? [blank(true)] : form.contacts).map((c) => ({ ...c, k: crypto.randomUUID() })));
  const off = !form.canEdit;
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<ContactInput>(() => blank(false));
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(form.contactsSaved);
  const dialogRef = useModalKeys<HTMLElement>(() => setOpen(false));
  const saveWord = editing === null ? 'Add contact' : 'Save';
  const strip = (l: (ContactInput & { k: string })[]): ContactInput[] => l.map(({ k: _k, ...c }) => c);
  const persist = async (next: (ContactInput & { k: string })[], text: string): Promise<boolean> => {
    const ok = await save(saveContactsAction(strip(next)), text);
    if (ok) {
      setList(next);
      setSaved(true);
    }
    return ok;
  };
  const mainOnly = (l: (ContactInput & { k: string })[]) => (l.some((x) => x.isPrimary) ? l : l.map((x, j) => ({ ...x, isPrimary: j === 0 })));
  const begin = (i: number | null) => {
    setEditing(i);
    setDraft(i === null ? blank(false) : (({ k: _k, ...c }) => c)(list[i] ?? { ...blank(false), k: '' }));
    setOpen(true);
  };
  const submit = async () => {
    const mine = { ...draft, k: editing === null ? crypto.randomUUID() : (list[editing]?.k ?? crypto.randomUUID()) };
    let next = editing === null ? [...list, mine] : list.map((c, j) => (j === editing ? mine : c));
    // Only one main contact: the one just made main takes it from the others.
    if (mine.isPrimary) next = next.map((c) => ({ ...c, isPrimary: c.k === mine.k }));
    if (await persist(mainOnly(next), editing === null ? 'Contact added.' : 'Contact saved.')) setOpen(false);
  };
  return (
    <div className="space-y-4">
      {open ? null : <Message notice={notice} />}
      <DataList
        label="Contact persons"
        rows={list}
        rowKey={(c) => c.k}
        empty="No contact yet."
        columns={[
          { id: 'name', header: 'Name', card: 'title', cell: (c) => c.name },
          { id: 'role', header: 'Role', width: 'w-[14%]', card: 'subtitle', cell: (c) => CONTACT_ROLES.find((r) => r.id === c.role)?.label ?? c.role },
          { id: 'email', header: 'Email', width: 'w-[24%]', card: 'detail', cell: (c) => c.email },
          { id: 'phone', header: 'Phone', width: 'w-[14%]', card: 'detail', cell: (c) => c.phone },
          { id: 'main', header: 'Main contact', width: 'w-[12%]', card: 'status', cell: (c) => (c.isPrimary ? <Chip tone="green">Main contact</Chip> : null) },
          {
            id: 'steps', header: 'Actions', width: 'w-[22%]', align: 'right', card: 'detail',
            cell: (c) => (off ? null : (
              <span className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => begin(list.findIndex((x) => x.k === c.k))} aria-label={`Edit ${c.name}`}>Edit</button>
                {c.isPrimary ? null : <button type="button" className={buttonClass} disabled={busy} onClick={() => void persist(list.map((x) => ({ ...x, isPrimary: x.k === c.k })), 'Main contact changed.')}>Make main</button>}
                {list.length > 1 ? <button type="button" className={dangerClass} disabled={busy} onClick={() => void persist(mainOnly(list.filter((x) => x.k !== c.k)), 'Contact removed.')} aria-label={`Remove ${c.name}`}>Remove</button> : null}
              </span>
            )),
          },
        ]}
      />
      {off ? null : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => begin(null)}>Add a contact</button>
          {saved || list.length === 0 ? null : <button type="button" className={primaryClass} disabled={busy} onClick={() => void persist(list, 'Contacts saved.')}>Save these contacts</button>}
        </div>
      )}
      {open ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-label={editing === null ? 'Add a contact' : 'Edit contact'} className="w-full max-w-3xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
            <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">{editing === null ? 'Add a contact' : 'Edit contact'}</h2></header>
            <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate className="space-y-4 p-4" aria-label="Contact person">
              <Message notice={notice} />
              {err(problems, 'contacts') === undefined ? null : <p role="alert" className="text-sm text-red-600">{err(problems, 'contacts')}</p>}
              {(() => {
                const at = String(editing ?? list.length);
                return (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Text id={`${uid}-n`} label="Name" value={draft.name} onChange={(v) => setDraft((p) => ({ ...p, name: v }))} problem={err(problems, `contacts.${at}.name`)} disabled={false} required autoComplete="name" />
                    <ChoicePicker label="Role" source="vendor-contact-roles" choice={optionOf(CONTACT_ROLES, draft.role)} onChoice={(x) => setDraft((p) => ({ ...p, role: x?.id ?? 'management' }))} clearable={false} />
                    <Text id={`${uid}-e`} label="Email" type="email" value={draft.email} onChange={(v) => setDraft((p) => ({ ...p, email: v }))} problem={err(problems, `contacts.${at}.email`)} disabled={false} required autoComplete="email" />
                    <Text id={`${uid}-p`} label="Phone" type="tel" value={draft.phone} onChange={(v) => setDraft((p) => ({ ...p, phone: v }))} problem={err(problems, `contacts.${at}.phone`)} disabled={false} required autoComplete="tel" />
                  </div>
                );
              })()}
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-fg"><input type="checkbox" className="h-5 w-5" checked={draft.isPrimary} onChange={(e) => setDraft((p) => ({ ...p, isPrimary: e.target.checked }))} />Main contact</label>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
                <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : saveWord}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}

const DOC_TONE = { submitted: 'sky', valid: 'green', invalid: 'red', expired: 'red', replaced: 'gray' } as const;
const DOC_WORDS = { submitted: 'Waiting for our check', valid: 'Verified', invalid: 'Not accepted', expired: 'Expired', replaced: 'Replaced' } as const;

type DocRow = Form['documents'][number];
const DOC_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';
const DOC_TYPES = new Set(DOC_ACCEPT.split(','));
const DOC_MAX = 10 * 1024 * 1024;
const DAY = 86_400_000;

/** What the vendor should do next about a document, in the order the list shows them: refused first, then missing, then the rest. */
const docRank = (d: DocRow): number => {
  const status = d.current?.status;
  if (status === 'invalid' || status === 'expired') return 0;
  if (d.current === null) return d.required ? 1 : 3;
  return 2;
};

function AttachmentsSection({ form }: { form: Form }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [target, setTarget] = useState<DocRow | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const dialogRef = useModalKeys<HTMLElement>(() => setTarget(null));
  const off = !form.canEdit;
  const rows = [...form.documents].sort((x, y) => docRank(x) - docRank(y));
  const required = form.documents.filter((d) => d.required);
  const done = required.filter((d) => d.current !== null && d.current.status !== 'invalid' && d.current.status !== 'expired').length;

  const begin = (d: DocRow) => {
    setTarget(d);
    setFile(null);
    setExpiry(d.current?.expiresOn ?? '');
    setProblem(null);
    setNotice(null);
  };
  const choose = (f: File | undefined) => {
    if (f === undefined) return;
    if (!DOC_TYPES.has(f.type)) setProblem('Use a PDF, or a JPEG, PNG or WebP picture.');
    else if (f.size > DOC_MAX) setProblem('That file is larger than 10 MB.');
    else setProblem(null);
    setFile(f);
  };
  const upload = async () => {
    if (target === null || file === null || problem !== null) return;
    setBusy(true);
    const body = new FormData();
    body.set('file', file);
    body.set('documentTypeId', target.typeId);
    body.set('expiresOn', expiry);
    try {
      const response = await fetch('/api/vendor/documents', { method: 'POST', body });
      const result = (await response.json()) as { ok: boolean; error?: string };
      if (result.ok) {
        setTarget(null);
        setNotice({ kind: 'ok', text: 'Uploaded. We will check it.' });
        router.refresh();
      } else setProblem(result.error ?? 'The upload failed. Please try again.');
    } catch {
      setProblem('The upload failed. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    setNotice(null);
    const res = await attempt(removeDocumentAction(id));
    setNotice(res.ok ? { kind: 'ok', text: 'Removed.' } : { kind: 'error', text: res.error });
    if (res.ok) router.refresh();
  };
  const expires = (d: DocRow): string | null => {
    const on = d.current?.expiresOn;
    if (on === null || on === undefined) return null;
    const days = Math.ceil((Date.parse(on) - now) / DAY);
    if (days < 0) return `${on} (expired)`;
    return days <= 30 ? `${on} (in ${String(days)} days)` : on;
  };

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      <div className={`${cardClass} flex flex-wrap items-center gap-x-6 gap-y-2`}>
        <p className="text-sm font-semibold text-fg-strong">{done} of {required.length} required documents uploaded</p>
        <div className="h-2 min-w-40 flex-1 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={required.length} aria-valuenow={done} aria-label="Required documents uploaded"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${required.length === 0 ? 100 : Math.round((done / required.length) * 100)}%` }} /></div>
      </div>
      <DataList
        label="Documents"
        rows={rows}
        rowKey={(d) => d.typeId}
        empty="No documents are asked for."
        columns={[
          { id: 'name', header: 'Document', card: 'title', cell: (d) => `${d.name}${d.required ? '' : ' (optional)'}` },
          { id: 'file', header: 'File', width: 'w-[22%]', card: 'subtitle', cell: (d) => (d.current === null ? null : <a href={`/api/vendor/files/${d.current.fileId}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 hover:underline">{d.current.fileName}</a>) },
          { id: 'expires', header: 'Expires', width: 'w-[14%]', card: 'detail', cell: (d) => expires(d) },
          { id: 'note', header: 'From the reviewer', width: 'w-[18%]', card: 'detail', cell: (d) => d.current?.note ?? null },
          { id: 'status', header: 'Status', width: 'w-[14%]', card: 'status', cell: (d) => (d.current === null ? <Chip tone={d.required ? 'amber' : 'gray'}>Not uploaded</Chip> : <Chip tone={DOC_TONE[d.current.status]}>{DOC_WORDS[d.current.status]}</Chip>) },
          {
            id: 'steps', header: 'Actions', width: 'w-[18%]', align: 'right', card: 'detail',
            cell: (d) => (off ? null : (
              <span className="flex flex-wrap items-center justify-end gap-2">
                <button type="button" className={d.current === null || d.current.status === 'invalid' || d.current.status === 'expired' ? primaryClass : buttonClass} onClick={() => begin(d)} aria-label={`${docVerb(d)} ${d.name}`}>{docVerb(d)}</button>
                {d.current !== null && d.current.status !== 'valid' ? <InlineConfirm label="Remove" action={`Remove ${d.name}`} confirm="Yes, remove" onConfirm={() => void remove(d.current?.id ?? '')} /> : null}
              </span>
            )),
          },
        ]}
      />
      {target === null ? null : (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setTarget(null); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-label={`${docVerb(target)} ${target.name}`} className="w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
            <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">{docVerb(target)}: {target.name}</h2></header>
            <form onSubmit={(e) => { e.preventDefault(); void upload(); }} noValidate className="space-y-4 p-4" aria-label="Upload a document">
              {target.current?.note === null || target.current === null ? null : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{target.current.note}</p>}
              <label htmlFor="doc-file" className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line p-4 text-center text-sm text-fg hover:border-indigo-400" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); choose(e.dataTransfer.files[0]); }}>
                <span className="font-semibold text-fg-strong">{file === null ? 'Drop the file here or choose one' : file.name}</span>
                <span className="text-xs text-fg-muted">PDF, JPEG, PNG or WebP, up to 10 MB</span>
                <input id="doc-file" type="file" accept={DOC_ACCEPT} className="sr-only" aria-label="Choose a file" onChange={(e) => choose(e.target.files?.[0])} />
              </label>
              {target.needsExpiry ? (
                <div className="max-w-xs">
                  <label htmlFor="doc-expiry" className="block text-xs font-semibold text-fg-muted">Expiry date</label>
                  <input id="doc-expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className={fieldClass} />
                </div>
              ) : null}
              {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => setTarget(null)}>Cancel</button>
                <button type="submit" className={primaryClass} disabled={busy || file === null || problem !== null}>{busy ? 'Uploading…' : 'Upload'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

const docVerb = (d: DocRow): string => {
  if (d.current === null) return 'Upload';
  return d.current.status === 'invalid' || d.current.status === 'expired' ? 'Upload a corrected file' : 'Replace';
};
