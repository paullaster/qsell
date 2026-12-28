'use client';

import { use, useEffect, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { consentHistoryAction, contactListAction, contactTotalsAction, createContactAction, makeMainContactAction, recordConsentAction, setContactActiveAction, updateContactAction } from '@/server/domains/crm/actions';
import type { ContactRow, ContactTotals } from '@/server/domains/crm/contacts';
import type { ConsentRow } from '@/server/domains/crm/consents';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { FigureTiles, FilterPanel } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { CONSENT_SOURCES, CONTACT_SORTS, CRM_CHANNELS, EMPTY_CONTACT_FILTER, isCrmChannel, contactFiltersInUse, currentConsent, type ContactFilter, type ContactSort, type CrmChannel } from '@/lib/crm';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof contactListAction>>, { ok: true }>;

export function ContactsClient({ firstPage }: { firstPage: ReturnType<typeof contactListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Contacts first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const channelWords = (id: string | null): string => (id !== null && isCrmChannel(id) ? CRM_CHANNELS[id] : '');

function Contacts({ first }: { first: First }) {
  const [filter, setFilter] = useState<ContactFilter>(EMPTY_CONTACT_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<ContactTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<ContactRow | 'new' | null>(null);
  const [consentFor, setConsentFor] = useState<ContactRow | null>(null);
  const can = first.data.can;
  const query = filter.query.trim();
  const patch = (p: Partial<ContactFilter>) => setFilter((f) => ({ ...f, ...p }));

  const list = usePagedList<ContactRow, ContactFilter>({
    load: async (f, cursor) => {
      const res = await contactListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const signature = JSON.stringify({ ...filter, sort: 'newest', query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void contactTotalsAction(JSON.parse(signature)).then((r) => {
        if (current && r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);

  const changed = (text: string) => {
    setNotice({ kind: 'ok', text });
    list.reload();
    setStamp((n) => n + 1);
  };
  const step = async (call: Promise<{ ok: boolean; error?: string }>, done: string) => {
    setNotice(null);
    const r = await attempt(call);
    if (r.ok) changed(done);
    else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };

  const inUse = contactFiltersInUse(filter);
  const clear = () => {
    setFilter({ ...EMPTY_CONTACT_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const columns: Column<ContactRow>[] = [
    {
      id: 'person',
      header: 'Person',
      card: 'title',
      sort: { asc: 'name', desc: 'name_desc' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.name}</span>
          {r.jobTitle === null ? null : <span className="block text-xs font-normal text-fg-muted">{r.jobTitle}</span>}
        </>
      ),
    },
    {
      id: 'customer',
      header: 'Customer',
      width: 'w-[20%]',
      card: 'subtitle',
      cell: (r) => (
        <>
          <span className="block">{r.customerName}</span>
          <span className="block font-mono text-xs font-normal text-fg-muted">{r.customerNumber}</span>
        </>
      ),
    },
    {
      id: 'reach',
      header: 'Reach them on',
      width: 'w-[20%]',
      cell: (r) => (
        <>
          {r.phone === null ? null : <span className="block tabular-nums">{r.phone}</span>}
          {r.email === null ? null : <span className="block text-xs font-normal break-all text-fg-muted">{r.email}</span>}
        </>
      ),
    },
    { id: 'channel', header: 'Prefers', width: 'w-[10%]', cell: (r) => channelWords(r.preferredChannel) },
    {
      id: 'marks',
      header: 'Role',
      width: 'w-[12%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap gap-1.5">
          {r.isMain ? <Chip tone="green">Main contact</Chip> : null}
          {r.isActive ? null : <Chip tone="gray">No longer used</Chip>}
        </span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      width: 'w-[22%]',
      card: 'detail',
      cell: (r) => (
        <span className="flex flex-wrap gap-1.5">
          {can.update ? (
            <button type="button" className={buttonClass} onClick={() => setEditing(r)}>
              Edit
            </button>
          ) : null}
          {can.consent ? (
            <button type="button" className={buttonClass} onClick={() => setConsentFor(r)}>
              Messages
            </button>
          ) : null}
          {can.update && r.isActive && !r.isMain ? (
            <button type="button" className={buttonClass} onClick={() => void step(makeMainContactAction({ id: r.id }), `${r.name} is now the main contact.`)}>
              Make main
            </button>
          ) : null}
          {can.update ? (
            <button type="button" className={buttonClass} onClick={() => void step(setContactActiveAction({ id: r.id, active: !r.isActive }), r.isActive ? `${r.name} is no longer used.` : `${r.name} is used again.`)}>
              {r.isActive ? 'Stop using' : 'Use again'}
            </button>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Contacts"
        intro="The people at each customer, and how to reach them."
        actions={
          can.create ? (
            <button type="button" className={primaryClass} onClick={() => setEditing('new')}>
              <Plus className="mr-1 inline h-4 w-4" aria-hidden /> Add a contact
            </button>
          ) : null
        }
      />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Contacts', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'customers', title: 'Customers covered', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.customers)}</span> },
          { key: 'whatsapp', title: 'Prefer WhatsApp', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.reachableOnWhatsapp)}</span> },
        ]}
      />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="Name, job title, phone or email"
        inUse={inUse}
        onClear={clear}
        main={
          <>
            <ChoicePicker label="Customer" source="trade-customers" choice={picked.customerId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, customerId: c })); patch({ customerId: c?.id ?? '' }); }} placeholder="Any customer" clearable />
            <ChoicePicker label="Prefers" source="crm-channels" choice={picked.channel ?? (filter.channel === '' ? null : { id: filter.channel, label: CRM_CHANNELS[filter.channel] })} onChoice={(c) => { setPicked((x) => ({ ...x, channel: c })); patch({ channel: (c?.id ?? '') as ContactFilter['channel'] }); }} placeholder="Any channel" clearable />
            <ChoicePicker label="Show" source="crm-contact-statuses" choice={{ id: filter.status === '' ? 'all' : filter.status, label: { active: 'In use', inactive: 'No longer used', '': 'Everyone' }[filter.status] }} onChoice={(c) => patch({ status: c === null ? '' : (c.id as 'active' | 'inactive') })} placeholder="Everyone" clearable />
            <ChoicePicker label="Sort" source="crm-contact-sorts" choice={{ id: filter.sort, label: CONTACT_SORTS[filter.sort] }} onChoice={(c) => patch({ sort: (c?.id ?? 'newest') as ContactSort })} clearable={false} />
          </>
        }
      />
      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      <DataList
        label="Contacts"
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="contact-row"
        columns={columns}
        sort={filter.sort}
        onSort={(key) => patch({ sort: key as ContactSort })}
        loading={list.phase === 'loading'}
        empty={query === '' && inUse === 0 ? 'No contacts yet. Add the first person at a customer.' : 'No contact matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
      />
      {editing === null ? null : (
        <ContactForm
          contact={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            changed(text);
          }}
        />
      )}
      {consentFor === null ? null : <ConsentDialog contact={consentFor} onClose={() => setConsentFor(null)} onSaved={(text) => changed(text)} />}
    </div>
  );
}

function ContactForm({ contact, onClose, onSaved }: { contact: ContactRow | null; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [customer, setCustomer] = useState<Choice | null>(contact === null ? null : { id: contact.customerId, label: contact.customerName });
  const [name, setName] = useState(contact?.name ?? '');
  const [jobTitle, setJobTitle] = useState(contact?.jobTitle ?? '');
  const [phone, setPhone] = useState(contact?.phone ?? '');
  const [email, setEmail] = useState(contact?.email ?? '');
  const [channel, setChannel] = useState<Choice | null>(contact?.preferredChannel == null ? null : { id: contact.preferredChannel, label: channelWords(contact.preferredChannel) });
  const [notes, setNotes] = useState(contact?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const body = { customerId: customer?.id ?? '', name, jobTitle, phone, email, preferredChannel: channel?.id ?? '', notes };
    const r = await attempt(contact === null ? createContactAction(body) : updateContactAction({ ...body, id: contact.id, expectedVersion: contact.version }));
    setBusy(false);
    if (r.ok) onSaved(contact === null ? `${name} was added.` : `${name} was saved.`);
    else setError(r.error);
  };
  return (
    <Modal title={contact === null ? 'Add a contact' : `Edit ${contact.name}`} onClose={onClose} wide>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {error === null ? null : (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            {contact === null ? (
              <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={setCustomer} placeholder="Find the customer" clearable={false} />
            ) : (
              <Field id={`${uid}-customer`} label="Customer">
                <p id={`${uid}-customer`} className="min-h-10 py-2 text-sm">{contact.customerName}</p>
              </Field>
            )}
          </div>
          <Field id={`${uid}-name`} label="Name">
            <input id={`${uid}-name`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" />
          </Field>
          <Field id={`${uid}-job`} label="Job title">
            <input id={`${uid}-job`} className={fieldClass} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} maxLength={120} autoComplete="off" />
          </Field>
          <Field id={`${uid}-phone`} label="Phone or WhatsApp number">
            <input id={`${uid}-phone`} className={fieldClass} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={30} autoComplete="off" placeholder="0712 345 678" />
          </Field>
          <Field id={`${uid}-email`} label="Email">
            <input id={`${uid}-email`} className={fieldClass} value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" maxLength={200} autoComplete="off" />
          </Field>
          <div>
            <ChoicePicker label="Prefers" source="crm-channels" choice={channel} onChoice={setChannel} placeholder="No preference" clearable />
          </div>
        </div>
        <Field id={`${uid}-notes`} label="Notes">
          <input id={`${uid}-notes`} className={fieldClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} autoComplete="off" />
        </Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ConsentDialog({ contact, onClose, onSaved }: { contact: ContactRow; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const date = useDate();
  const [history, setHistory] = useState<ConsentRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [channel, setChannel] = useState<Choice | null>(null);
  const [status, setStatus] = useState<'granted' | 'withdrawn'>('granted');
  const [source, setSource] = useState<Choice | null>(null);
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    let current = true;
    void attempt(consentHistoryAction(contact.customerId)).then((r) => {
      if (!current) return;
      if (r.ok) setHistory(r.data);
      else setLoadError(r.error);
    });
    return () => {
      current = false;
    };
  }, [contact.customerId, reloads]);

  const mine = (history ?? []).filter((h) => h.contactId === contact.id);
  const latest = currentConsent(mine);
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt(recordConsentAction({ customerId: contact.customerId, contactId: contact.id, channel: channel?.id ?? '', status, source: source?.id ?? '', evidence }));
    setBusy(false);
    if (r.ok) {
      onSaved('The answer was recorded.');
      setEvidence('');
      setReloads((n) => n + 1);
    } else setError(r.error);
  };
  return (
    <Modal title={`Messages to ${contact.name}`} onClose={onClose} wide>
      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-label="What is allowed now" className="space-y-2">
          <h3 className="text-sm font-bold text-fg-strong">Allowed now</h3>
          {loadError === null ? null : <p role="alert" className="text-sm text-red-700">{loadError}</p>}
          <ul className="space-y-1.5">
            {(Object.keys(CRM_CHANNELS) as CrmChannel[]).map((c) => {
              const row = latest.get(c);
              return (
                <li key={c} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                  <span>{CRM_CHANNELS[c]}</span>
                  {row === undefined ? (
                    <span className="text-fg-muted">Not asked</span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Chip tone={row.status === 'granted' ? 'green' : 'red'}>{row.status === 'granted' ? 'Agreed' : 'Withdrawn'}</Chip>
                      <span className="text-xs text-fg-muted">{date(row.recordedAt)}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <form
          className="space-y-3"
          aria-label="Record an answer"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h3 className="text-sm font-bold text-fg-strong">Record what they said</h3>
          {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <ChoicePicker label="Channel" source="crm-channels" choice={channel} onChoice={setChannel} placeholder="Choose a channel" clearable={false} />
            <ChoicePicker label="How they told us" source="crm-consent-sources" choice={source} onChoice={setSource} placeholder="Choose" clearable={false} />
          </div>
          <SegmentedChoice label="Answer" value={status} options={[{ value: 'granted', label: 'Agreed' }, { value: 'withdrawn', label: 'Withdrew' }]} onChange={setStatus} />
          <Field id={`${uid}-ev`} label="What they said, or where it is written" hint={status === 'granted' ? 'Needed when they agree.' : undefined}>
            <input id={`${uid}-ev`} className={fieldClass} value={evidence} onChange={(e) => setEvidence(e.target.value)} maxLength={500} autoComplete="off" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryClass} disabled={busy}>
              {busy ? 'Saving…' : 'Record'}
            </button>
            <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
              Close
            </button>
          </div>
        </form>
      </div>
      {mine.length === 0 ? null : (
        <section aria-label="History" className="mt-5 space-y-1.5 border-t border-line pt-4">
          <h3 className="text-sm font-bold text-fg-strong">History</h3>
          <ul className="space-y-1 text-sm">
            {mine.slice(0, 20).map((h) => (
              <li key={h.id} className="flex flex-wrap gap-x-3 text-fg-muted">
                <span className="text-fg">{CRM_CHANNELS[h.channel as CrmChannel]}: {h.status === 'granted' ? 'agreed' : 'withdrew'}</span>
                <span>{CONSENT_SOURCES[h.source as keyof typeof CONSENT_SOURCES]}</span>
                <span>{date(h.recordedAt)}</span>
                {h.evidence === null ? null : <span>“{h.evidence}”</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}
