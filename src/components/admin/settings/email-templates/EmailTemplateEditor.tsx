'use client';

import Link from 'next/link';
import { Suspense, use, useEffect, useRef, useState } from 'react';
import { type emailTemplateAction, previewEmailTemplateAction, restoreEmailTemplateAction, saveEmailTemplateAction } from '@/server/domains/email-templates/actions';
import type { TemplateDetail, TemplatePreview, TemplateRevision } from '@/server/domains/email-templates/service';
import { EMAIL_DOMAINS, FIELD_LABELS, type FieldKey, type TemplateContent } from '@/lib/email-templates/types';
import { Chip, Field, LoadFailed, PageHeader, PageSkeleton, buttonClass, cardClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { useWhen } from '@/components/business-time';

type First = Awaited<ReturnType<typeof emailTemplateAction>>;
interface Loaded {
  detail: TemplateDetail;
  revisions: TemplateRevision[];
}

export function EmailTemplateEditor({ firstPromise }: { firstPromise: Promise<First> }) {
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <Suspense fallback={<PageSkeleton label="this email" />}>
        <Opened firstPromise={firstPromise} />
      </Suspense>
    </div>
  );
}

function Opened({ firstPromise }: { firstPromise: Promise<First> }) {
  const first = use(firstPromise);
  if (!first.ok) return <LoadFailed error={first.error} />;
  if (first.data === null) return <LoadFailed error="That email is not one we send." />;
  return <Editor start={first.data} />;
}

const MULTILINE: readonly FieldKey[] = ['body', 'footer'];

function Editor({ start }: { start: Loaded }) {
  const when = useWhen();
  const [loaded, setLoaded] = useState<Loaded>(start);
  const { detail } = loaded;
  const [draft, setDraft] = useState<TemplateContent>(detail.content);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const focused = useRef<FieldKey | null>(null);
  const boxes = useRef<Partial<Record<FieldKey, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const domain = EMAIL_DOMAINS.find((d) => d.code === detail.domain);
  const edited = detail.fields.some((f) => draft[f] !== detail.content[f]);

  const settled = useDebouncedValue(draft, 400);
  useEffect(() => {
    let live = true;
    const typed = Object.fromEntries(detail.fields.map((f) => [f, settled[f]]));
    void previewEmailTemplateAction(detail.key, typed).then((r) => {
      if (!live) return;
      if (r.ok) {
        setPreview(r.data);
        setPreviewError(null);
      } else setPreviewError(r.error);
    });
    return () => {
      live = false;
    };
  }, [settled, detail.key, detail.fields]);

  const adopt = (next: Loaded) => {
    setLoaded(next);
    setDraft(next.detail.content);
  };

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const typed = Object.fromEntries(detail.fields.map((f) => [f, draft[f]]));
    const r = await saveEmailTemplateAction(detail.key, typed, detail.version);
    setBusy(false);
    if (r.ok) {
      adopt(r.data);
      setMessage({ tone: 'ok', text: 'Saved. The next email of this kind uses these words.' });
    } else setMessage({ tone: 'error', text: r.error });
  };

  const restore = async () => {
    setBusy(true);
    setMessage(null);
    const r = await restoreEmailTemplateAction(detail.key, detail.version);
    setBusy(false);
    if (r.ok) {
      adopt(r.data);
      setMessage({ tone: 'ok', text: 'The original words are back.' });
    } else setMessage({ tone: 'error', text: r.error });
  };

  const insert = (name: string) => {
    const field = focused.current ?? detail.fields.find((f) => f === 'body') ?? detail.fields[0];
    if (field === undefined) return;
    const box = boxes.current[field];
    const tag = `{{${name}}}`;
    const at = box?.selectionStart ?? draft[field].length;
    const to = box?.selectionEnd ?? at;
    setDraft((d) => ({ ...d, [field]: d[field].slice(0, at) + tag + d[field].slice(to) }));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(at + tag.length, at + tag.length);
    });
  };

  return (
    <>
      <PageHeader
        title={detail.name}
        intro={detail.when}
        actions={<Link href="/admin/settings/email/templates" className={buttonClass}>All emails</Link>}
      />
      <p className="text-xs text-fg-muted">
        {domain?.label ?? 'Email'} · {detail.customised ? <Chip tone="sky">Changed{detail.changedAt === null ? '' : ` ${when(detail.changedAt)}`}</Chip> : 'Still the original words'}
      </p>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div className={`${cardClass} space-y-4`}>
            {detail.fields.map((field) => {
              const id = `tpl-${field}`;
              const common = {
                id,
                value: draft[field],
                className: fieldClass,
                onFocus: () => {
                  focused.current = field;
                },
                onChange: (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [field]: e.target.value })),
              };
              return (
                <Field key={field} id={id} label={FIELD_LABELS[field].label} hint={FIELD_LABELS[field].hint}>
                  {MULTILINE.includes(field) ? (
                    <textarea {...common} rows={field === 'body' ? 8 : 3} ref={(el) => { boxes.current[field] = el; }} />
                  ) : (
                    <input {...common} type="text" ref={(el) => { boxes.current[field] = el; }} />
                  )}
                </Field>
              );
            })}
          </div>
          <div className={cardClass}>
            <p className="text-sm font-semibold text-fg-strong">Values you can use</p>
            <p className="mt-1 text-xs text-fg-muted">Press one to put it where the cursor is. It is replaced by the real value when the email is sent.</p>
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Values you can use">
              {detail.variables.map((v) => (
                <li key={v.key}>
                  <button type="button" className={`${buttonClass} !normal-case`} onClick={() => insert(v.key)} title={`${v.label}. For example: ${v.sample}`}>
                    {`{{${v.key}}}`}
                  </button>
                </li>
              ))}
            </ul>
            <ul className="mt-3 space-y-1 text-xs text-fg-muted">
              {detail.variables.map((v) => (
                <li key={v.key}><span className="font-mono text-fg">{`{{${v.key}}}`}</span> {v.label}</li>
              ))}
            </ul>
            <details className="mt-3 text-xs text-fg-muted">
              <summary className="cursor-pointer font-semibold text-fg">Showing a part only sometimes</summary>
              <p className="mt-2">{'Put words between {{#if value}} and {{/if}} to show them only when that value has something in it. Add {{else}} for the words to show otherwise.'}</p>
            </details>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={primaryClass} onClick={() => void save()} disabled={busy || !edited}>Save changes</button>
            {detail.customised ? <InlineConfirm label={`Go back to the original words of ${detail.name}`} action="Restore the original" confirm="Yes, restore" busy={busy} onConfirm={() => void restore()} /> : null}
            {edited && !busy ? <button type="button" className={buttonClass} onClick={() => setDraft(detail.content)}>Undo my typing</button> : null}
          </div>
          {message === null ? null : (
            <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-700' : 'text-sm text-fg-muted'}>{message.text}</p>
          )}
        </div>
        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className={`${cardClass} space-y-3`}>
            <p className="text-sm font-semibold text-fg-strong">How it will look</p>
            {previewError === null ? null : <p role="alert" className="text-sm text-red-700">{previewError}</p>}
            {previewError === null && preview === null ? <p className="text-sm text-fg-muted">Preparing the preview…</p> : null}
            {previewError === null && preview !== null ? (
              <>
                <p className="text-sm text-fg-muted">Subject: <span data-testid="preview-subject" className="font-semibold text-fg-strong">{preview.subject}</span></p>
                <iframe title="The email as it will look" sandbox="" srcDoc={preview.html} className="h-[28rem] w-full rounded-lg border border-line bg-white" data-testid="preview-frame" />
              </>
            ) : null}
            {detail.adds === null ? null : <p className="text-xs text-fg-muted">The system adds: {detail.adds}</p>}
          </div>
          <details className={cardClass}>
            <summary className="cursor-pointer text-sm font-semibold text-fg-strong">Earlier changes ({loaded.revisions.length})</summary>
            {loaded.revisions.length === 0 ? (
              <p className="mt-2 text-sm text-fg-muted">Nobody has changed this email.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line text-sm" aria-label="Earlier changes">
                {loaded.revisions.map((r) => (
                  <li key={r.id} className="py-2">
                    <span className="font-semibold text-fg-strong">{r.kind === 'restore' ? 'Went back to the original' : 'Words changed'}</span>
                    <span className="text-fg-muted"> · {r.changedBy} · {when(r.changedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>
      </div>
    </>
  );
}
