'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  type profileOverviewAction,
  submitProfileAction,
} from '@/server/domains/vendors/profile-actions';
import { Building2, Eye, FileText, Landmark, Paperclip, Pencil, Users } from 'lucide-react';
import {
  Chip,
  LoadFailed,
  Message,
  PageHeader,
  attempt,
  buttonClass,
  cardClass,
  primaryClass,
  type Notice,
} from '@/components/ui/screen-kit';
import type { SectionStatus } from '@/lib/vendor-profile';
import { Timeline } from '@/components/ui/Timeline';
import { useWhen } from '@/components/business-time';

const TONE = { not_started: 'gray', draft: 'amber', complete: 'green' } as const;
const WORDS: Record<SectionStatus, string> = {
  not_started: 'Not started',
  draft: 'In progress',
  complete: 'Complete',
};

const ICONS = {
  profile: Building2,
  business: FileText,
  financial: Landmark,
  contacts: Users,
  attachments: Paperclip,
} as const;

const BANNER: Record<string, string> = {
  registered: 'Fill in the five sections below, then send your profile for review.',
  profile_in_progress: 'Fill in the five sections below, then send your profile for review.',
  profile_submitted:
    'Your profile has been sent. We will look at it soon. You will not be able to change it while it is being reviewed.',
  under_review:
    'Your profile is being reviewed. You will not be able to change it until we decide.',
  revision_requested:
    'We asked for changes. Fix what is marked below, then send your profile again.',
  active:
    'Your profile is approved. You can keep public business information, contact persons and documents up to date. Verified business type, registration and payment details remain protected.',
  suspended:
    'Your account is suspended. You can keep permitted profile information, contact persons and documents up to date.',
  rejected: 'Your application was not accepted.',
};

export function ProfileOverviewClient({
  overviewPromise,
}: {
  overviewPromise: ReturnType<typeof profileOverviewAction>;
}) {
  const res = use(overviewPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  return <Overview view={res.data} />;
}

/** What the button on a section says: start it, edit it, or only look at it. */
const sectionVerb = (canEdit: boolean, status: string): string => {
  if (!canEdit) return 'View';
  return status === 'not_started' ? 'Start' : 'Edit';
};

type View = Extract<Awaited<ReturnType<typeof profileOverviewAction>>, { ok: true }>['data'];

function Overview({ view }: { view: View }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const showWhy =
    !view.canSubmit &&
    view.submitBlockedBecause !== null &&
    (view.status === 'registered' ||
      view.status === 'profile_in_progress' ||
      view.status === 'revision_requested');
  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(submitProfileAction());
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: 'Your profile has been sent for review.' });
    router.refresh();
  };
  const done = view.sections.filter((s) => s.status === 'complete').length;
  const total = view.sections.length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  const open = view.sections.filter((s) => s.canEdit).length > 0;
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Your profile" intro={BANNER[view.status] ?? ''} />
      <Message notice={notice} />

      <section
        aria-label="How far the profile is"
        className={`${cardClass} flex flex-wrap items-center gap-x-6 gap-y-3`}
      >
        <div className="min-w-48 flex-1">
          <p className="text-sm font-semibold text-fg-strong">
            {done} of {total} sections complete
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-surface-sunken"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Profile completion"
          >
            <div
              className={`h-full rounded-full ${percent === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`}
              style={{ width: `${String(percent)}%` }}
            />
          </div>
        </div>
        {view.canSubmit ? (
          <div className="space-y-1 sm:text-right">
            <button
              type="button"
              className={`${primaryClass} min-h-11 px-6`}
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy ? 'Sending…' : 'Send my profile for review'}
            </button>
            <p className="text-xs text-fg-muted">
              After you send it, it cannot be changed until we decide.
            </p>
          </div>
        ) : null}
      </section>
      {showWhy ? <p className="text-sm text-fg-muted">{view.submitBlockedBecause}</p> : null}

      <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Profile sections">
        {view.sections.map((s) => {
          const Icon = ICONS[s.id];
          return (
            <li
              key={s.id}
              className="flex flex-col gap-3 rounded-xl border border-line bg-surface-raised p-4"
              data-section={s.id}
            >
              <div className="flex items-start gap-3">
                <span
                  className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-300"
                  aria-hidden
                >
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-bold text-fg-strong">{s.label}</h2>
                  <p className="text-xs text-fg-muted">{s.hint}</p>
                </div>
                <Chip tone={TONE[s.status]}>{WORDS[s.status]}</Chip>
              </div>
              {s.note === null ? null : (
                <p
                  role="note"
                  className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-fg"
                >
                  <span className="font-semibold">To fix:</span> {s.note}
                </p>
              )}
              {s.status !== 'complete' && s.canEdit && s.missing.length > 0 ? (
                <ul className="list-disc space-y-0.5 pl-5 text-xs text-fg-muted">
                  {s.missing.slice(0, 4).map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                  {s.missing.length > 4 ? <li>and {s.missing.length - 4} more</li> : null}
                </ul>
              ) : null}
              {!s.canEdit && s.readOnlyBecause !== null ? (
                <p className="text-xs text-fg-muted">{s.readOnlyBecause}</p>
              ) : null}
              <div className="mt-auto pt-1">
                <Link
                  href={`/vendor/profile/${s.id}`}
                  className={
                    s.canEdit
                      ? `${primaryClass} min-h-10 w-full gap-1.5`
                      : `${buttonClass} min-h-10 w-full gap-1.5`
                  }
                  aria-label={`${s.canEdit ? 'Edit' : 'View'} ${s.label}`}
                >
                  {s.canEdit ? (
                    <Pencil className="size-4" aria-hidden />
                  ) : (
                    <Eye className="size-4" aria-hidden />
                  )}
                  {sectionVerb(s.canEdit, s.status)}
                </Link>
              </div>
            </li>
          );
        })}
      </ol>
      {open ? null : (
        <p className="text-sm text-fg-muted">
          Nothing here can be changed right now. The reason is under each section.
        </p>
      )}
      <ApplicationHistory journey={view.journey} />
    </div>
  );
}

/** The story of the application: what was sent, decided and asked, with the reasons. Newest first, and it can be turned round. */
function ApplicationHistory({ journey }: { journey: View['journey'] }) {
  const when = useWhen();
  if (journey.length < 2) return null;
  return (
    <section aria-label="Application history" className={cardClass}>
      <h2 className="mb-3 text-sm font-bold text-fg-strong">Application history</h2>
      <Timeline
        label="Application history"
        items={journey.map((j) => ({ id: j.id, at: j.at, when: when(j.at), title: j.title, tone: j.tone, detail: j.detail, quote: j.quote, by: j.by, links: j.files.map((f) => ({ href: `/api/vendor/files/${f.id}`, label: f.fileName })) }))}
      />
    </section>
  );
}
