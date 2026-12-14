'use client';

import { use, useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { approveVendorAction, decideReviewRequestAction, verifyDocumentsAction, rejectVendorAction, requestRevisionAction, startReviewAction, type vendorReviewAction } from '@/server/domains/vendors/review-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { CONTACT_ROLES, DESTINATION_KINDS, ID_TYPES, TURNOVER_BANDS, maskAccount } from '@/lib/vendor-profile';
import { VENDOR_TYPES } from '@/lib/vendor-forms';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, dangerClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { DataList } from '@/components/ui/data-list/DataList';
import { BulkBar, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { DECISION_WORDS as ROUND_WORDS, tookWords } from '@/lib/vendor-rounds';
import { useModalKeys } from '@/components/ui/useModalKeys';

type View = Extract<Awaited<ReturnType<typeof vendorReviewAction>>, { ok: true }>['data'];
type Panel = null | 'approve' | 'revision' | 'reject';

const DOC_TONE = { submitted: 'sky', valid: 'green', invalid: 'red', expired: 'red', replaced: 'gray' } as const;
const DOC_WORDS = { submitted: 'Waiting for a check', valid: 'Valid', invalid: 'Not valid', expired: 'Expired', replaced: 'Replaced' } as const;
const label = (list: readonly { id: string; label: string }[], id: string): string => list.find((x) => x.id === id)?.label ?? id;
const dash = (v: string | null | undefined): string => (v === null || v === undefined || v === '' ? '—' : v);

export function VendorReviewSection({ vendorId, reviewPromise }: { vendorId: string; reviewPromise: ReturnType<typeof vendorReviewAction> }) {
  const res = use(reviewPromise);
  return res.ok ? <VendorReviewPanel vendorId={vendorId} view={res.data} /> : <LoadFailed error={res.error} />;
}

function Facts({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <section aria-label={title} className={cardClass}>
      <h4 className="text-sm font-bold text-fg-strong">{title}</h4>
      <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows.filter(([, v]) => v !== '—' && v !== '').map(([k, v]) => (
          <div key={k}><dt className="text-xs text-fg-muted">{k}</dt><dd className="font-medium text-fg-strong break-words">{v}</dd></div>
        ))}
      </dl>
    </section>
  );
}

function VendorReviewPanel({ vendorId, view }: { vendorId: string; view: View }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState<Choice | null>(null);
  const [reasonText, setReasonText] = useState('');

  const waiting = view.status === 'profile_submitted' || view.status === 'under_review';
  const finish = (res: { ok: true } | { ok: false; error: string }, ok: string) => {
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: ok });
    setPanel(null);
    router.refresh();
  };
  const act = async (call: Promise<{ ok: true } | { ok: false; error: string }>, ok: string) => {
    setBusy(true);
    setNotice(null);
    finish(await attempt(call), ok);
  };
  const needsReasonComment = reason?.meta?.requiresComment === '1';

  const p = view.profile;
  const b = view.business;
  const outstanding = view.documents.filter((d) => d.required && d.doc?.status !== 'valid');

  return (
    <div className="space-y-4">
      {view.requests.length === 0 ? null : <ReviewRequests vendorId={vendorId} requests={view.requests} canDecide={view.can.review} canView={view.can.viewDocuments} />}
      {panel === null ? <Message notice={notice} /> : null}
      {waiting ? (
      <section aria-label="Application" className={`${cardClass} flex flex-wrap items-center justify-between gap-x-4 gap-y-3`}>
        <p className="text-sm font-bold text-fg-strong">Application{view.submittedAt === null ? '' : <span className="ml-2 text-xs font-normal text-fg-muted">sent {when(view.submittedAt)}</span>}</p>
        <div className="flex flex-wrap gap-2">
          {view.status === 'profile_submitted' && view.can.review ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(startReviewAction(vendorId), 'You have taken this profile for review.')}>Take for review</button> : null}
          {view.can.approve ? <button type="button" className={primaryClass} disabled={busy} onClick={() => setPanel('approve')}>Approve</button> : null}
          {view.can.requestRevision ? <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel('revision')}>Send back for revision</button> : null}
          {view.can.reject ? <button type="button" className={dangerClass} disabled={busy} onClick={() => setPanel('reject')}>Refuse</button> : null}
        </div>
        {panel === 'approve' ? (
          <DecisionDialog title="Approve this vendor" label="Approve this vendor" onClose={() => setPanel(null)} busy={busy} notice={notice}>
            <p className="text-sm text-fg">Approving makes the vendor active, gives it a vendor number and puts its bank accounts into use.</p>
            <ApprovalChecklist view={view} />
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel(null)}>Not yet</button>
              <button type="button" className={primaryClass} disabled={busy || outstanding.length > 0} onClick={() => void act(approveVendorAction(vendorId), 'The vendor is approved and active.')}>{busy ? 'Approving…' : 'Approve this vendor'}</button>
            </div>
          </DecisionDialog>
        ) : null}
        {panel === 'revision' ? (
          <DecisionDialog title="Send back for revision" label="Send back for revision" onClose={() => setPanel(null)} busy={busy} notice={notice} wide>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act(requestRevisionAction(vendorId, notes, comment), 'Sent back to the vendor.'); }} noValidate aria-label="Send back for revision">
              <p className="text-sm text-fg">Say what to fix in each section that needs work. Sections you leave empty are accepted as they are.</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {view.sections.map((s) => (
                  <Field key={s.id} id={`${uid}-n-${s.id}`} label={s.label}>
                    <input id={`${uid}-n-${s.id}`} value={notes[s.id] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [s.id]: e.target.value }))} className={fieldClass} maxLength={1000} autoComplete="off" />
                  </Field>
                ))}
              </div>
              <Field id={`${uid}-rc`} label="Message to the vendor (optional)">
                <input id={`${uid}-rc`} value={comment} onChange={(e) => setComment(e.target.value)} className={fieldClass} maxLength={500} autoComplete="off" />
              </Field>
              <div className="flex flex-wrap justify-end gap-2"><button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel(null)}>Cancel</button><button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Sending…' : 'Send back'}</button></div>
            </form>
          </DecisionDialog>
        ) : null}
        {panel === 'reject' ? (
          <DecisionDialog title="Refuse this application" label="Refuse this application" onClose={() => setPanel(null)} busy={busy} notice={notice} wide>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act(rejectVendorAction(vendorId, { code: reason?.id ?? '', text: reasonText }), 'The application is refused.'); }} noValidate aria-label="Refuse this application">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ChoicePicker label="Reason" source="vendor-rejection-reasons" choice={reason} onChoice={setReason} clearable={false} required placeholder="Choose a reason…" />
                <Field id={`${uid}-rt`} label={needsReasonComment ? 'Explain (required)' : 'Comment (optional)'} hint="Kept with your name and the time. The vendor is told the reason.">
                  <input id={`${uid}-rt`} value={reasonText} onChange={(e) => setReasonText(e.target.value)} className={fieldClass} required={needsReasonComment} maxLength={500} autoComplete="off" />
                </Field>
              </div>
              <div className="flex flex-wrap justify-end gap-2"><button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel(null)}>Cancel</button><button type="submit" className={dangerClass} disabled={busy || reason === null}>{busy ? 'Refusing…' : 'Refuse the application'}</button></div>
            </form>
          </DecisionDialog>
        ) : null}
      </section>
      ) : null}
      {!waiting && view.submittedAt === null && view.versions.length === 0 ? <p className="text-sm text-fg-muted">The vendor has not sent its profile yet.</p> : null}

      {view.submittedAt === null && view.versions.length === 0 ? null : (
        <>
          <Facts title="Vendor profile" rows={[
            ['Kind of business', label(VENDOR_TYPES, p.vendorType)], ['Trading name', dash(p.tradingName)], ['Country', dash(p.country)], ['Year established', dash(p.yearEstablished)],
            ['Website', dash(p.website)], ['Phone', dash(p.phone)], ['Address', dash(addressOf(p))], ['Postal address', dash(p.postalAddress)],
            ['What they supply', dash(p.description)],
          ]} />
          <Facts title="Business information" rows={[
            ['Registration number', dash(b.registrationNo)], ['Registered on', dash(b.registrationDate)], ['Tax ID', dash(b.taxId)], ['VAT number', dash(b.vatNo)], ['Employees', dash(b.employeeCount)], ['Tax exempt', b.taxExempt ? 'Yes' : 'No'],
          ]} />
          <FinancialReview view={view} />
          <PeopleReview view={view} />

          <DocumentsReview vendorId={vendorId} view={view} />

          <ApplicationRounds view={view} />
        </>
      )}
    </div>
  );
}

type Requests = View['requests'];

/** What a rejected vendor wrote when it asked for a second look, with the two answers the buyer can give. */
function ReviewRequests({ vendorId, requests, canDecide, canView }: { vendorId: string; requests: Requests; canDecide: boolean; canView: boolean }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const open = requests.find((r) => r.status === 'open');
  const decide = async (outcome: 'reopen' | 'uphold') => {
    if (open === undefined) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(decideReviewRequestAction(vendorId, open.id, outcome, note));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNote('');
    router.refresh();
  };
  return (
    <section aria-label="Request for a second look" className={`${cardClass} space-y-3`}>
      <h3 className="text-sm font-bold text-fg-strong">{open === undefined ? 'Requests for a second look' : 'The vendor asks for a second look'}</h3>
      <Message notice={notice} />
      <ul className="space-y-2 text-sm">
        {requests.map((r) => (
          <li key={r.id} className="rounded-lg border border-line p-3">
            <p className="text-xs text-fg-muted">Asked {when(r.requestedAt)}{r.decidedAt === null ? '' : ` · ${r.status === 'reopened' ? 'Opened again' : 'Rejection kept'} ${when(r.decidedAt)}`}</p>
            <p className="mt-1 whitespace-pre-line text-fg">{r.message}</p>
            {r.files.length === 0 ? null : (
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Evidence attached">
                {r.files.map((f) => <li key={f.id}>{canView ? <a href={`/api/admin/vendors/files/${f.id}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 hover:underline">{f.fileName}</a> : f.fileName}</li>)}
              </ul>
            )}
            {r.decisionNote === null ? null : <p className="mt-1 text-fg-muted">Our reply: {r.decisionNote}</p>}
          </li>
        ))}
      </ul>
      {open !== undefined && canDecide ? (
        <div className="space-y-3">
          <Field id={`${uid}-note`} label="Note to the vendor (needed to keep the rejection)">
            <textarea id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} className={fieldClass} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryClass} disabled={busy} onClick={() => void decide('reopen')}>Open the application again</button>
            <button type="button" className={dangerClass} disabled={busy} onClick={() => void decide('uphold')}>Keep the rejection</button>
          </div>
          <p className="text-xs text-fg-muted">Opening it again lets the vendor change its profile and send it for review once more.</p>
        </div>
      ) : null}
    </section>
  );
}

type Bank = View['banks'][number];

const Figure = ({ title, value, note }: { title: string; value: string; note?: string }) => (
  <div className="rounded-xl border border-line bg-surface-raised p-4">
    <dt className="text-xs font-semibold text-fg-muted">{title}</dt>
    <dd className="mt-1 text-lg font-bold text-fg-strong">{value}</dd>
    {note === undefined ? null : <p className="mt-0.5 text-xs text-fg-muted">{note}</p>}
  </div>
);

/** What a reviewer weighs before approving: the terms the vendor offers against the ones the buyer agreed, its size, and where the money would go. */
function FinancialReview({ view }: { view: View }) {
  const f = view.financial;
  const offered = f.offeredPaymentTermDays === '' ? null : Number(f.offeredPaymentTermDays);
  const differs = offered !== null && offered !== view.agreedTermDays;
  const where = (b: Bank): string => label(DESTINATION_KINDS, b.kind);
  return (
    <section aria-label="Financial information" className={`${cardClass} space-y-4`}>
      <h4 className="text-sm font-bold text-fg-strong">Financial information</h4>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure title="Payment terms we agreed" value={`${String(view.agreedTermDays)} days`} />
        {offered === null ? null : <Figure title="Payment terms the vendor offers" value={`${String(offered)} days`} note={differs ? `Differs from the ${String(view.agreedTermDays)} days we agreed` : undefined} />}
        {f.turnoverBand === '' ? null : <Figure title="Yearly turnover" value={label(TURNOVER_BANDS, f.turnoverBand)} />}
        {f.mobileMoneyNumber === '' ? null : <Figure title="Mobile money number" value={f.mobileMoneyNumber} />}
      </dl>
      <DataList
        label="Where the vendor is paid"
        rows={view.banks}
        rowKey={(x) => x.id}
        empty="The vendor has not added where it is paid."
        columns={[
          { id: 'where', header: 'Paid by', width: 'w-[14%]', card: 'subtitle', cell: (x) => where(x) },
          { id: 'bank', header: 'Bank and branch', card: 'title', cell: (x) => (x.kind === 'bank' ? `${x.bankName}, ${x.branch}` : x.branch) },
          { id: 'name', header: 'Account name', width: 'w-[20%]', card: 'detail', cell: (x) => x.accountName },
          { id: 'account', header: 'Account', width: 'w-[12%]', card: 'detail', cell: (x) => maskAccount(x.last4) },
          { id: 'reference', header: 'Reference to enter', width: 'w-[12%]', card: 'detail', cell: (x) => x.reference },
          { id: 'bankCode', header: 'Bank code', width: 'w-[9%]', card: 'detail', cell: (x) => x.bankCode },
          { id: 'swift', header: 'SWIFT code', width: 'w-[11%]', card: 'detail', cell: (x) => x.swift },
          { id: 'status', header: 'Status', width: 'w-[12%]', card: 'status', cell: (x) => (x.status === 'draft' ? <Chip tone="amber">Not yet in use</Chip> : <Chip tone="green">In use</Chip>) },
        ]}
      />
    </section>
  );
}

/** The people and the track record behind the business: owners and directors, the clients it gives as references, and who to deal with. */
function PeopleReview({ view }: { view: View }) {
  return (
    <>
      <section aria-label="Owners and directors" className={`${cardClass} space-y-3`}>
        <h4 className="text-sm font-bold text-fg-strong">Owners and directors</h4>
        <DataList
          label="Owners and directors"
          rows={view.directors}
          rowKey={(d) => d.id}
          empty="The vendor has not added any owner or director."
          columns={[
            { id: 'name', header: 'Name', card: 'title', cell: (d) => d.name },
            { id: 'idType', header: 'Kind of ID', width: 'w-[22%]', card: 'subtitle', cell: (d) => label(ID_TYPES, d.idType) },
            { id: 'id', header: 'ID number', width: 'w-[18%]', card: 'detail', cell: (d) => `Ending ${d.idLast4}` },
            { id: 'share', header: 'Share of the business', width: 'w-[20%]', align: 'right', card: 'end', cell: (d) => (d.share === null || d.share === '' ? null : `${String(Number(d.share))}%`) },
          ]}
        />
      </section>
      {view.references.length === 0 ? null : (
        <section aria-label="References" className={`${cardClass} space-y-3`}>
          <h4 className="text-sm font-bold text-fg-strong">References</h4>
          <DataList
            label="References"
            rows={view.references}
            rowKey={(r) => `${r.clientName}|${r.year}|${r.valueAmount}`}
            empty="No references."
            columns={[
              { id: 'client', header: 'Client', card: 'title', cell: (r) => r.clientName },
              { id: 'work', header: 'What was supplied', width: 'w-[24%]', card: 'subtitle', cell: (r) => r.workDescription },
              { id: 'year', header: 'Year', width: 'w-[8%]', card: 'detail', cell: (r) => r.year },
              { id: 'value', header: 'Value', width: 'w-[12%]', align: 'right', card: 'end', cell: (r) => r.valueAmount },
              { id: 'contact', header: 'Contact at the client', width: 'w-[16%]', card: 'detail', cell: (r) => r.contactName },
              { id: 'phone', header: 'Their phone', width: 'w-[13%]', card: 'detail', cell: (r) => r.contactPhone },
            ]}
          />
        </section>
      )}
      <section aria-label="Contact persons" className={`${cardClass} space-y-3`}>
        <h4 className="text-sm font-bold text-fg-strong">Contact persons</h4>
        <DataList
          label="Contact persons"
          rows={view.contacts}
          rowKey={(c) => `${c.email}|${c.name}`}
          empty="The vendor has not added a contact person."
          columns={[
            { id: 'name', header: 'Name', card: 'title', cell: (c) => c.name },
            { id: 'role', header: 'Role', width: 'w-[16%]', card: 'subtitle', cell: (c) => label(CONTACT_ROLES, c.role) },
            { id: 'email', header: 'Email', width: 'w-[28%]', card: 'detail', cell: (c) => c.email },
            { id: 'phone', header: 'Phone', width: 'w-[16%]', card: 'detail', cell: (c) => c.phone },
            { id: 'main', header: 'Main contact', width: 'w-[12%]', card: 'status', cell: (c) => (c.isPrimary ? <Chip tone="green">Main contact</Chip> : null) },
          ]}
        />
      </section>
    </>
  );
}

type Doc = View['documents'][number];
const PAGE = 50;
const DOC_VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'check', label: 'Waiting for a check' },
  { id: 'valid', label: 'Valid' },
  { id: 'invalid', label: 'Not valid' },
  { id: 'missing', label: 'Not uploaded' },
] as const;
const fileCell = (d: Doc, link: boolean) => {
  if (d.doc === null) return null;
  return link ? <a href={`/api/admin/vendors/files/${d.doc.fileId}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 hover:underline">{d.doc.fileName}</a> : d.doc.fileName;
};
const docKey = (d: Doc): string => d.doc?.id ?? `type:${d.typeName}`;
const docState = (d: Doc): 'check' | 'valid' | 'invalid' | 'missing' => {
  if (d.doc === null) return 'missing';
  if (d.doc.status === 'valid') return 'valid';
  return d.doc.status === 'invalid' || d.doc.status === 'expired' ? 'invalid' : 'check';
};

/**
 * The vendor's documents, built for a vendor that sends hundreds: figures over all of them, one-tap views, a search, the newest upload
 * first (and any column to sort by), a page at a time, and a tick on any of them to mark many valid, or not valid with one note.
 */
function DocumentsReview({ vendorId, view }: { vendorId: string; view: View }) {
  const when = useWhen();
  const router = useRouter();
  const [filter, setFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('uploaded-desc');
  const [shown, setShown] = useState(PAGE);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<string[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const dialogRef = useModalKeys<HTMLElement>(() => setAsking(null));
  const needle = search.trim().toLowerCase();
  const count = (s: string) => view.documents.filter((d) => docState(d) === s).length;
  const rows = view.documents
    .filter((d) => (filter === 'all' || docState(d) === filter) && (needle === '' || `${d.typeName} ${d.doc?.fileName ?? ''}`.toLowerCase().includes(needle)))
    .sort((a, b) => {
      const at = a.doc?.uploadedAt ?? '';
      const bt = b.doc?.uploadedAt ?? '';
      if (sort === 'name-asc') return a.typeName.localeCompare(b.typeName);
      if (sort === 'name-desc') return b.typeName.localeCompare(a.typeName);
      // A document not yet uploaded sorts last whichever way the dates run.
      if (at === bt) return 0;
      if (at === '' || bt === '') return at === '' ? 1 : -1;
      return sort === 'uploaded-asc' ? at.localeCompare(bt) : bt.localeCompare(at);
    });
  const page = rows.slice(0, shown);
  const checkable = (d: Doc): d is Doc & { doc: NonNullable<Doc['doc']> } => d.doc !== null && (d.doc.status === 'submitted' || d.doc.status === 'valid' || d.doc.status === 'invalid');
  const chosen = view.documents.filter((d) => checkable(d) && ticked.has(docKey(d)));
  const chosenIds = chosen.map((d) => d.doc?.id ?? '').filter((x) => x !== '');
  const canVerify = view.can.verify;

  const toggle = (key: string) => setTicked((t) => { const n = new Set(t); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const toggleAll = () => setTicked((t) => {
    const keys = page.filter(checkable).map(docKey);
    return keys.every((k) => t.has(k)) ? new Set([...t].filter((k) => !keys.includes(k))) : new Set([...t, ...keys]);
  });
  const decide = async (ids: string[], verdict: 'valid' | 'invalid', why: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(verifyDocumentsAction(vendorId, ids, verdict, why));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const { done, failed } = res.data;
    setNotice(failed.length === 0 ? { kind: 'ok', text: `${String(done)} ${done === 1 ? 'document' : 'documents'} marked ${verdict === 'valid' ? 'valid' : 'not valid'}.` } : { kind: 'error', text: `${String(done)} marked, ${String(failed.length)} could not be: ${failed[0]?.reason ?? ''}` });
    setAsking(null);
    setNote('');
    setTicked(new Set());
    router.refresh();
  };

  return (
    <section aria-label="Documents" className={`${cardClass} space-y-4`}>
      <h4 className="text-sm font-bold text-fg-strong">Documents</h4>
      <FigureTiles
        label="Documents in figures"
        tiles={[
          { key: 'check', title: 'Waiting for a check', body: <span className="text-2xl font-bold">{count('check')}</span>, onPress: () => setFilter('check'), pressLabel: 'Show documents waiting for a check', tone: count('check') > 0 ? 'warn' : undefined },
          { key: 'valid', title: 'Valid', body: <span className="text-2xl font-bold">{count('valid')}</span>, onPress: () => setFilter('valid'), pressLabel: 'Show valid documents' },
          { key: 'invalid', title: 'Not valid', body: <span className="text-2xl font-bold">{count('invalid')}</span>, onPress: () => setFilter('invalid'), pressLabel: 'Show documents that are not valid', tone: count('invalid') > 0 ? 'attention' : undefined },
          { key: 'missing', title: 'Not uploaded', body: <span className="text-2xl font-bold">{count('missing')}</span>, onPress: () => setFilter('missing'), pressLabel: 'Show documents not uploaded' },
        ]}
      />
      <QuickViews views={DOC_VIEWS} active={filter} onPick={(v) => { setFilter(v); setShown(PAGE); }} />
      <FilterPanel search={search} onSearch={(v) => { setSearch(v); setShown(PAGE); }} searchPlaceholder="Document or file name" inUse={0} onClear={() => { setSearch(''); setFilter('all'); }} />
      <Message notice={notice} />
      <DataList
        label="Documents"
        rows={page}
        rowKey={docKey}
        empty={view.documents.length === 0 ? 'No documents are asked for.' : 'No document matches.'}
        selection={canVerify ? { ids: ticked, onToggle: toggle, onToggleAll: toggleAll } : undefined}
        selectLabel={(d) => `Select ${d.typeName}`}
        sort={sort}
        onSort={setSort}
        onMore={rows.length > shown ? () => setShown((n) => n + PAGE) : undefined}
        columns={[
          { id: 'name', header: 'Document', card: 'title', sort: { asc: 'name-asc', desc: 'name-desc' }, cell: (d) => `${d.typeName}${d.required ? '' : ' (optional)'}` },
          { id: 'file', header: 'File', width: 'w-[20%]', card: 'subtitle', cell: (d) => fileCell(d, view.can.viewDocuments) },
          { id: 'uploaded', header: 'Uploaded', width: 'w-[13%]', card: 'detail', sort: { asc: 'uploaded-asc', desc: 'uploaded-desc' }, cell: (d) => (d.doc === null ? null : when(d.doc.uploadedAt)) },
          { id: 'expires', header: 'Expires', width: 'w-[9%]', card: 'detail', cell: (d) => d.doc?.expiresOn ?? null },
          { id: 'note', header: 'Note', width: 'w-[16%]', card: 'detail', cell: (d) => d.doc?.note ?? null },
          { id: 'status', header: 'Status', width: 'w-[11%]', card: 'status', cell: (d) => (d.doc === null ? <Chip tone={d.required ? 'amber' : 'gray'}>Not uploaded</Chip> : <Chip tone={DOC_TONE[d.doc.status]}>{DOC_WORDS[d.doc.status]}</Chip>) },
          {
            id: 'steps', header: 'Actions', width: 'w-[16%]', align: 'right', card: 'detail',
            cell: (d) => (!canVerify || !checkable(d) ? null : (
              <span className="flex flex-wrap justify-end gap-2">
                {d.doc.status === 'valid' ? null : <button type="button" className={buttonClass} disabled={busy} onClick={() => void decide([d.doc.id], 'valid', '')} aria-label={`Mark ${d.typeName} valid`}>Mark valid</button>}
                {d.doc.status === 'invalid' ? null : <button type="button" className={buttonClass} disabled={busy} onClick={() => { setNote(''); setAsking([d.doc.id]); }} aria-label={`Mark ${d.typeName} not valid`}>Not valid…</button>}
              </span>
            )),
          },
        ]}
      />
      <BulkBar count={chosenIds.length} noun="document" onClear={() => setTicked(new Set())}>
        <button type="button" className={primaryClass} disabled={busy || chosenIds.length === 0} onClick={() => void decide(chosenIds, 'valid', '')}>Mark valid ({chosenIds.length})</button>
        <button type="button" className={dangerClass} disabled={busy || chosenIds.length === 0} onClick={() => { setNote(''); setAsking(chosenIds); }}>Not valid… ({chosenIds.length})</button>
      </BulkBar>
      {asking === null ? null : (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setAsking(null); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Mark not valid" className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl">
            <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">{asking.length === 1 ? 'Mark this document not valid' : `Mark ${String(asking.length)} documents not valid`}</h2></header>
            <form onSubmit={(e) => { e.preventDefault(); void decide(asking, 'invalid', note); }} noValidate className="space-y-4 p-4" aria-label="Mark not valid">
              <Message notice={notice} />
              <Field id="doc-note" label="What is wrong?"><textarea id="doc-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} className={fieldClass} /></Field>
              <p className="text-xs text-fg-muted">The vendor sees this note beside the document and is asked to replace it.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => setAsking(null)}>Cancel</button>
                <button type="submit" className={dangerClass} disabled={busy || note.trim() === ''}>{busy ? 'Saving…' : 'Mark not valid'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}

type Round = View['versions'][number];

/**
 * Every time the vendor sent its profile, and what became of it: when, who decided, how long it took, and what was said (the reason in
 * words, the comment, and the note on each section that had to change). Newest first, so the round in hand is at the top.
 */
function ApplicationRounds({ view }: { view: View }) {
  const when = useWhen();
  const [order, setOrder] = useState('version-desc');
  const rows = [...view.versions].sort((a, b) => (order === 'version-asc' ? a.version - b.version : b.version - a.version));
  const waiting = view.versions.filter((v) => v.decision === 'pending').length;
  const refused = view.versions.filter((v) => v.decision === 'rejected').length;
  return (
    <section aria-label="Submissions" className={`${cardClass} space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-bold text-fg-strong">Submissions</h4>
        <p className="text-xs text-fg-muted">
          {view.versions.length} {view.versions.length === 1 ? 'time' : 'times'} sent
          {refused === 0 ? '' : `, refused ${String(refused)} ${refused === 1 ? 'time' : 'times'}`}
          {waiting === 0 ? '' : ', one waiting for a decision'}
        </p>
      </div>
      <DataList
        label="Submissions"
        rows={rows}
        rowKey={(r) => String(r.version)}
        empty="The vendor has not sent its profile yet."
        sort={order}
        onSort={setOrder}
        columns={[
          { id: 'version', header: 'Sent', card: 'title', sort: { asc: 'version-asc', desc: 'version-desc' }, cell: (r) => <span><span className="font-semibold">Version {r.version}</span><span className="block text-xs text-fg-muted">{when(r.submittedAt)}</span></span> },
          { id: 'decision', header: 'Decision', width: 'w-[14%]', card: 'status', cell: (r) => <Chip tone={ROUND_WORDS[r.decision].tone}>{ROUND_WORDS[r.decision].text}</Chip> },
          { id: 'decided', header: 'Decided', width: 'w-[17%]', card: 'detail', cell: (r) => (r.decidedAt === null ? null : <span>{when(r.decidedAt)}<span className="block text-xs text-fg-muted">{tookWords(r.submittedAt, r.decidedAt) === null ? '' : `after ${tookWords(r.submittedAt, r.decidedAt) ?? ''}`}</span></span>) },
          { id: 'by', header: 'Decided by', width: 'w-[13%]', card: 'detail', cell: (r) => r.decidedByName },
          { id: 'said', header: 'What was said', width: 'w-[34%]', card: 'detail', cell: (r) => <RoundWords round={r} /> },
        ]}
      />
    </section>
  );
}

function RoundWords({ round }: { round: Round }) {
  if (round.reasonLabel === null && round.comment === null && round.notes.length === 0) return null;
  return (
    <div className="space-y-1 text-sm">
      {round.reasonLabel === null ? null : <p className="font-medium text-fg-strong">{round.reasonLabel}</p>}
      {round.comment === null ? null : <p className="text-fg">{round.comment}</p>}
      {round.notes.length === 0 ? null : (
        <ul className="space-y-0.5 text-xs text-fg-muted" aria-label="Notes on sections">
          {round.notes.map((n) => <li key={n.section}><span className="font-semibold text-fg">{n.section}:</span> {n.note}</li>)}
        </ul>
      )}
    </div>
  );
}

/** The vendor's address in the order a letter is written: street, town, city, county, postal code, each as chosen or as written by the vendor. */
const addressOf = (p: View['profile']): string => {
  const either = (listed: string, written: string): string => (listed === '' ? written : listed);
  return [p.physicalStreet, either(p.physicalTown, p.physicalTownOther), either(p.physicalCity, p.physicalCityOther), either(p.physicalCounty, p.physicalCountyOther), either(p.physicalPostalCode, p.physicalPostalCodeOther)].filter((x) => x !== '').join(', ');
};

/** A decision made in a window of its own, so the choices on the page stay put and an error lands where the person is looking. */
function DecisionDialog({ title, label, onClose, busy, notice, wide = false, children }: { title: string; label: string; onClose: () => void; busy: boolean; notice: Notice; wide?: boolean; children: ReactNode }) {
  const ref = useModalKeys<HTMLElement>(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <section ref={ref} role="dialog" aria-modal="true" aria-label={label} className={`w-full overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl ${wide ? 'max-w-3xl' : 'max-w-xl'}`}>
        <header className="border-b border-line p-4"><h2 className="font-semibold text-fg-strong">{title}</h2></header>
        <div className="space-y-4 p-4">
          <Message notice={notice} />
          {children}
        </div>
      </section>
    </div>
  );
}

/** What stands between the reviewer and an approval, shown before the button is pressed instead of found out by trying: every required document must be valid. */
function ApprovalChecklist({ view }: { view: View }) {
  const needed = view.documents.filter((d) => d.required);
  if (needed.length === 0) return null;
  const done = needed.filter((d) => d.doc?.status === 'valid').length;
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-fg-strong">Required documents: {done} of {needed.length} marked valid</p>
      <ul className="divide-y divide-line rounded-lg border border-line text-sm" aria-label="Required documents">
        {needed.map((d) => {
          const state = docState(d);
          return (
            <li key={d.typeName} className="flex items-center justify-between gap-2 px-3 py-2">
              <span>{d.typeName}</span>
              {state === 'valid' ? <Chip tone="green">Valid</Chip> : null}
              {state === 'check' ? <Chip tone="sky">Waiting for a check</Chip> : null}
              {state === 'invalid' ? <Chip tone="red">Not valid</Chip> : null}
              {state === 'missing' ? <Chip tone="amber">Not uploaded</Chip> : null}
            </li>
          );
        })}
      </ul>
      {done === needed.length ? null : <p className="text-xs text-fg-muted">Mark the others valid in the documents list first. Approval opens when every required document is valid.</p>}
    </div>
  );
}
