'use client';

import { use, useId, useState } from 'react';
import { usePagedList } from '@/components/ui/usePagedList';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { attempt, buttonClass, cardClass, Chip, Field, fieldClass, LoadFailed, Message, PageHeader, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { placeAction, placesAction, saveCityAction, saveCountryAction, saveRegionAction, saveTownAction, setPlaceActiveAction } from '@/server/domains/places/actions';
import { checkCity, checkCountry, checkRegion, checkTown, emptyCountry, PLACE_WORDS, type PlaceKind } from '@/lib/places';
import type { Choice } from '@/lib/payment-options';
import { submitWords } from '@/lib/form-words';
import type { PlaceDetail } from '@/server/domains/places/service';

type Page = Extract<Awaited<ReturnType<typeof placesAction>>, { ok: true }>;
type Row = Page['data']['rows'][number];

const PARENT: Record<PlaceKind, { source: string; label: string } | null> = {
  country: null,
  region: { source: 'countries', label: 'Country' },
  city: { source: 'countries', label: 'Country' },
  town: { source: 'cities', label: 'City' },
};

/** One list of places, with the form to add or change one. The same screen serves all four kinds. */
export function PlacesClient({ kind, initial }: { kind: PlaceKind; initial: ReturnType<typeof placesAction> }) {
  const first = use(initial);
  const uid = useId();
  const [query, setQuery] = useState('');
  const [parent, setParent] = useState<Choice | null>(null);
  const [editing, setEditing] = useState<{ row: Row; detail: PlaceDetail } | 'new' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const filterKey = kind === 'town' ? 'cityId' : 'countryCode';
  const list = usePagedList<Row, { query: string; parent: string }>({
    load: (f, cursor) => placesAction({ kind, query: f.query, [filterKey]: f.parent, cursor }),
    filters: { query: query.trim(), parent: parent?.id ?? '' },
    initialPage: first.ok ? first : { ok: true, data: { rows: [], nextCursor: null } },
  });
  const change = async (r: Row) => {
    setNotice(null);
    const res = await attempt(placeAction(kind, r.id));
    if (res.ok) setEditing({ row: r, detail: res.data });
    else setNotice({ kind: 'error', text: res.error });
  };
  if (!first.ok) return <LoadFailed error={first.error} />;
  const words = PLACE_WORDS[kind];
  const filter = PARENT[kind];
  return (
    <div className="w-full space-y-5">
      <PageHeader title={words.many} actions={<button type="button" className={primaryClass} onClick={() => { setNotice(null); setEditing('new'); }}>Add {kind === 'region' ? 'one' : `a ${words.one}`}</button>} />
      <Message notice={notice} />
      {editing === null ? null : (
        <PlaceForm key={editing === 'new' ? 'new' : editing.row.id} kind={kind} row={editing === 'new' ? null : editing.row} detail={editing === 'new' ? null : editing.detail} onDone={(text) => { setEditing(null); setNotice({ kind: 'ok', text }); list.reload(); }} onCancel={() => setEditing(null)} />
      )}
      <section className={`${cardClass} flex flex-wrap items-end gap-3`} aria-label="Find">
        <div className="min-w-48 flex-1">
          <label htmlFor={`${uid}-q`} className="sr-only">Search</label>
          <input id={`${uid}-q`} type="search" role="searchbox" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name" className={fieldClass} />
        </div>
        {filter === null ? null : <div className="min-w-48 flex-1"><ChoicePicker label={`In ${filter.label.toLowerCase()}`} source={filter.source} choice={parent} onChoice={setParent} placeholder={`Any ${filter.label.toLowerCase()}`} /></div>}
      </section>
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error}</p> : null}
      <ul className="space-y-2" aria-label={words.many}>
        {list.rows.map((r) => (
          <li key={r.id} className={`${cardClass} flex flex-wrap items-center justify-between gap-2`}>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg-strong">{r.name}</p>
              {r.detail === '' ? null : <p className="text-xs text-fg-muted">{r.detail}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {r.isActive ? null : <Chip tone="gray">Not used</Chip>}
              <button type="button" className={buttonClass} onClick={() => void change(r)}>Change</button>
              <ActiveButton kind={kind} row={r} onDone={(text) => { setNotice({ kind: 'ok', text }); list.reload(); }} onFail={(text) => setNotice({ kind: 'error', text })} />
            </div>
          </li>
        ))}
      </ul>
      {list.phase === 'idle' && list.rows.length === 0 ? <p className="text-sm text-fg-muted">{query.trim() === '' && parent === null ? `No ${words.many.toLowerCase()} yet.` : 'Nothing matches.'}</p> : null}
      {list.cursor === null ? null : <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </div>
  );
}

function ActiveButton({ kind, row, onDone, onFail }: { kind: PlaceKind; row: Row; onDone: (text: string) => void; onFail: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={buttonClass}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void attempt(setPlaceActiveAction(kind, row.id, !row.isActive)).then((res) => {
          setBusy(false);
          if (res.ok) onDone(row.isActive ? `${row.name} is no longer offered.` : `${row.name} is offered again.`);
          else onFail(res.error);
        });
      }}
    >
      {row.isActive ? 'Stop using' : 'Use again'}
    </button>
  );
}

interface Values {
  code: string;
  alpha3: string;
  name: string;
  nationality: string;
  phoneCode: string;
  currencyCode: string;
  postalCode: string;
  regionCode: string;
}

function PlaceForm({ kind, row, detail, onDone, onCancel }: { kind: PlaceKind; row: Row | null; detail: PlaceDetail | null; onDone: (text: string) => void; onCancel: () => void }) {
  const uid = useId();
  const [v, setV] = useState<Values>({ ...emptyCountry(), postalCode: detail?.postalCode ?? '', regionCode: detail?.code ?? '', name: detail?.name ?? '', ...(kind === 'country' && detail !== null ? { code: detail.code ?? '', alpha3: detail.alpha3 ?? '', nationality: detail.nationality ?? '', phoneCode: detail.phoneCode ?? '', currencyCode: detail.currencyCode ?? '' } : {}) });
  const [parent, setParent] = useState<Choice | null>(detail?.parentId === undefined ? null : { id: detail.parentId, label: detail.parentName ?? '' });
  const [region, setRegion] = useState<Choice | null>(detail?.regionId === undefined || detail.regionId === '' ? null : { id: detail.regionId, label: detail.regionName ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setV((p) => ({ ...p, [key]: value }));
  const editing = row !== null;

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const problems = {
      country: () => checkCountry({ code: v.code, alpha3: v.alpha3, name: v.name, nationality: v.nationality, phoneCode: v.phoneCode, currencyCode: v.currencyCode }),
      region: () => checkRegion({ countryCode: parent?.id ?? '', code: v.regionCode, name: v.name }),
      city: () => checkCity({ countryCode: parent?.id ?? '', regionId: region?.id ?? '', name: v.name }),
      town: () => checkTown({ cityId: parent?.id ?? '', name: v.name, postalCode: v.postalCode }),
    }[kind]();
    const why = Object.values(problems)[0];
    if (why !== undefined) {
      setError(why);
      return;
    }
    setBusy(true);
    setError(null);
    const id = row?.id ?? null;
    const active = row?.isActive ?? true;
    const saves = {
      country: () => saveCountryAction(id, { code: v.code, alpha3: v.alpha3, name: v.name, nationality: v.nationality, phoneCode: v.phoneCode, currencyCode: v.currencyCode }, active),
      region: () => saveRegionAction(id, { countryCode: parent?.id ?? '', code: v.regionCode, name: v.name }, active),
      city: () => saveCityAction(id, { countryCode: parent?.id ?? '', regionId: region?.id ?? '', name: v.name }, active),
      town: () => saveTownAction(id, { cityId: parent?.id ?? '', name: v.name, postalCode: v.postalCode }, active),
    };
    const res = await attempt(saves[kind]());
    setBusy(false);
    if (!res.ok) setError(res.error);
    else onDone(`${v.name.trim()} is saved.`);
  };

  const filter = PARENT[kind];
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className={`${cardClass} space-y-3`} aria-label={editing ? `Change ${row.name}` : `New ${PLACE_WORDS[kind].one}`}>
      {error === null ? null : <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-600">{error}</p>}
      {filter === null ? null : <ChoicePicker label={filter.label} source={filter.source} choice={parent} onChoice={(c) => { setParent(c); setRegion(null); }} required clearable={false} placeholder={`Choose the ${filter.label.toLowerCase()}…`} />}
      {kind === 'city' && parent !== null ? <ChoicePicker label="County, state or province (optional)" source="regions" filters={{ country: parent.id }} choice={region} onChoice={setRegion} placeholder="Choose, or leave empty" /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id={`${uid}-name`} label="Name"><input id={`${uid}-name`} value={v.name} onChange={(e) => set('name', e.target.value)} className={fieldClass} autoComplete="off" autoFocus /></Field>
        {kind === 'country' ? (
          <>
            <Field id={`${uid}-code`} label="Country code" hint="Two letters, such as KE."><input id={`${uid}-code`} value={v.code} onChange={(e) => set('code', e.target.value)} maxLength={2} disabled={editing} className={`${fieldClass} uppercase`} autoComplete="off" /></Field>
            <Field id={`${uid}-a3`} label="Long code" hint="Three letters, such as KEN."><input id={`${uid}-a3`} value={v.alpha3} onChange={(e) => set('alpha3', e.target.value)} maxLength={3} className={`${fieldClass} uppercase`} autoComplete="off" /></Field>
            <Field id={`${uid}-nat`} label="Nationality" hint="What a person of this country is called, such as Kenyan."><input id={`${uid}-nat`} value={v.nationality} onChange={(e) => set('nationality', e.target.value)} className={fieldClass} autoComplete="off" /></Field>
            <Field id={`${uid}-ph`} label="Dialling code" hint="Digits only, without the plus."><input id={`${uid}-ph`} inputMode="numeric" value={v.phoneCode} onChange={(e) => set('phoneCode', e.target.value)} maxLength={4} className={fieldClass} autoComplete="off" /></Field>
            <Field id={`${uid}-cur`} label="Usual currency" hint="Three letters, such as the ones on the Currencies screen."><input id={`${uid}-cur`} value={v.currencyCode} onChange={(e) => set('currencyCode', e.target.value)} maxLength={3} className={`${fieldClass} uppercase`} autoComplete="off" /></Field>
          </>
        ) : null}
        {kind === 'region' ? <Field id={`${uid}-rc`} label="Code" hint="Where the government numbers them."><input id={`${uid}-rc`} value={v.regionCode} onChange={(e) => set('regionCode', e.target.value)} maxLength={10} className={fieldClass} autoComplete="off" /></Field> : null}
        {kind === 'town' ? <Field id={`${uid}-pc`} label="Postal code"><input id={`${uid}-pc`} value={v.postalCode} onChange={(e) => set('postalCode', e.target.value)} maxLength={12} className={fieldClass} autoComplete="off" /></Field> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryClass}>{submitWords(busy, row?.id ?? null, 'Add')}</button>
        <button type="button" className={buttonClass} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
