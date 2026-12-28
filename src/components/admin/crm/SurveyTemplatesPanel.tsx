'use client';

import { use, useEffect, useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { saveSurveyTemplateAction, setSurveyTemplateActiveAction, surveyTemplatesAction } from '@/server/domains/crm/survey-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { QUESTION_TYPES, SURVEY_KINDS, type QuestionType, type SurveyKind } from '@/lib/crm-surveys';

type Loaded = Extract<Awaited<ReturnType<typeof surveyTemplatesAction>>, { ok: true }>['data'];
type Template = Loaded[number];

export function SurveyTemplatesPanel({ firstPromise }: { firstPromise: ReturnType<typeof surveyTemplatesAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<Template | 'new' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(surveyTemplatesAction()).then((r) => {
      if (current && r.ok) setRows(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Surveys and assessments">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">Surveys and assessments</h2>
        <button type="button" className={primaryClass} onClick={() => setEditing('new')}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> New set of questions</button>
      </div>
      <p className="text-sm text-fg-muted">A survey is sent to a customer, who answers it on a page of their own. An assessment is filled in by staff about a customer or a lead. None ship; write the ones the business uses.</p>
      <Message notice={notice} />
      <ul className="space-y-1.5">
        {rows.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span><strong>{t.name}</strong> <span className="text-xs text-fg-muted">{SURVEY_KINDS[t.kind]}, {t.questions.length} {t.questions.length === 1 ? 'question' : 'questions'}</span> {t.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
            <span className="flex gap-1.5">
              <button type="button" className={buttonClass} onClick={() => setEditing(t)}>Edit</button>
              <button type="button" className={buttonClass} onClick={() => void attempt(setSurveyTemplateActiveAction({ id: t.id, active: !t.isActive })).then((r) => { if (r.ok) { setNotice({ kind: 'ok', text: t.isActive ? `${t.name} is no longer used.` : `${t.name} is used again.` }); setReload((n) => n + 1); } else setNotice({ kind: 'error', text: r.error }); })}>{t.isActive ? 'Stop using' : 'Use again'}</button>
            </span>
          </li>
        ))}
      </ul>
      {editing === null ? null : <Editor template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setNotice({ kind: 'ok', text }); setReload((n) => n + 1); }} />}
    </section>
  );
}

interface Draft {
  key: string;
  text: string;
  type: QuestionType;
  required: boolean;
  weight: string;
  /** One option a line, written label=points. */
  options: string;
}

const draftOf = (q: Template['questions'][number], n: number): Draft => ({ key: `q${String(n)}`, text: q.text, type: q.type, required: q.required, weight: String(q.weight), options: q.options.map((o) => `${o.label}=${String(o.score)}`).join('\n') });

function Editor({ template, onClose, onSaved }: { template: Template | null; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [kind, setKind] = useState<SurveyKind>(template?.kind ?? 'survey');
  const [name, setName] = useState(template?.name ?? '');
  const [intro, setIntro] = useState(template?.intro ?? '');
  const [invitation, setInvitation] = useState(template?.invitationText ?? '');
  const [pass, setPass] = useState(template?.passPercent === null || template === null ? '' : String(template.passPercent));
  const [alert, setAlert] = useState(template?.alertAtOrBelowPercent === null || template === null ? '' : String(template.alertAtOrBelowPercent));
  const [days, setDays] = useState(template?.linkDays === null || template === null ? '' : String(template.linkDays));
  const [auto, setAuto] = useState(template?.sendOnCaseResolved ?? false);
  const [qs, setQs] = useState<Draft[]>(template === null ? [{ key: 'q0', text: '', type: 'rating', required: true, weight: '1', options: '' }] : template.questions.map(draftOf));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setQ = (key: string, p: Partial<Draft>) => setQs((l) => l.map((q) => (q.key === key ? { ...q, ...p } : q)));
  const save = async () => {
    setBusy(true);
    setError(null);
    const questions = qs.map((q) => ({ text: q.text, type: q.type, required: q.required, weight: q.weight, options: q.options.split('\n').map((l) => l.trim()).filter((l) => l !== '').map((l) => { const at = l.lastIndexOf('='); return at < 0 ? { label: l, score: '' } : { label: l.slice(0, at).trim(), score: l.slice(at + 1).trim() }; }) }));
    const r = await attempt(saveSurveyTemplateAction({ id: template?.id, expectedVersion: template?.version, kind, name, intro, invitationText: invitation, passPercent: pass, alertAtOrBelowPercent: alert, linkDays: days, sendOnCaseResolved: auto, questions }));
    setBusy(false);
    if (r.ok) onSaved(`${name} was saved.`);
    else setError(r.error);
  };
  return (
    <Modal title={template === null ? 'New set of questions' : `Edit ${template.name}`} onClose={onClose} extraWide>
      <form className="space-y-4" aria-label="Set of questions" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {template === null ? <ChoicePicker label="Kind" source="crm-survey-kinds" choice={{ id: kind, label: SURVEY_KINDS[kind] }} onChoice={(c) => c !== null && setKind(c.id as SurveyKind)} clearable={false} /> : <Field id={`${uid}-k`} label="Kind"><p id={`${uid}-k`} className="min-h-10 py-2 text-sm">{SURVEY_KINDS[kind]}</p></Field>}
          <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field>
          <Field id={`${uid}-i`} label="Words before the questions"><input id={`${uid}-i`} className={fieldClass} value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={600} autoComplete="off" /></Field>
          {kind === 'survey' ? <Field id={`${uid}-w`} label="Words sent with the link" hint="Write {link} where the address goes."><input id={`${uid}-w`} className={fieldClass} value={invitation} onChange={(e) => setInvitation(e.target.value)} maxLength={300} autoComplete="off" /></Field> : <Field id={`${uid}-p`} label="Pass mark (%)" hint="Empty for no pass mark."><input id={`${uid}-p`} className={`${fieldClass} text-right tabular-nums`} value={pass} onChange={(e) => setPass(e.target.value)} inputMode="numeric" maxLength={3} autoComplete="off" /></Field>}
          {kind === 'survey' ? <Field id={`${uid}-a`} label="Open a case at or below (%)" hint="Empty for never."><input id={`${uid}-a`} className={`${fieldClass} text-right tabular-nums`} value={alert} onChange={(e) => setAlert(e.target.value)} inputMode="numeric" maxLength={2} autoComplete="off" /></Field> : null}
          {kind === 'survey' ? <Field id={`${uid}-d`} label="Link lasts (days)" hint="Empty for always."><input id={`${uid}-d`} className={`${fieldClass} text-right tabular-nums`} value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" maxLength={3} autoComplete="off" /></Field> : null}
          {kind === 'survey' ? <label className="flex min-h-10 items-center gap-2 self-end text-sm"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Send when a case is resolved</label> : null}
        </div>
        <section aria-label="Questions" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-fg-strong">Questions</h3><button type="button" className={buttonClass} onClick={() => setQs((l) => [...l, { key: `q${String(Date.now())}${String(l.length)}`, text: '', type: 'rating', required: false, weight: '1', options: '' }])}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Add a question</button></div>
          <ol className="space-y-3">
            {qs.map((q, n) => (
              <li key={q.key} className="grid items-end gap-2 rounded-lg border border-line p-3 sm:grid-cols-[2fr_1fr_5rem_auto]">
                <Field id={`${q.key}-t`} label={`Question ${String(n + 1)}`}><input id={`${q.key}-t`} className={fieldClass} value={q.text} onChange={(e) => setQ(q.key, { text: e.target.value })} maxLength={300} autoComplete="off" /></Field>
                <ChoicePicker label="Answer" source="crm-question-types" choice={{ id: q.type, label: QUESTION_TYPES[q.type] }} onChoice={(c) => c !== null && setQ(q.key, { type: c.id as QuestionType })} clearable={false} />
                <Field id={`${q.key}-w`} label="Counts"><input id={`${q.key}-w`} className={`${fieldClass} text-right tabular-nums`} value={q.type === 'text' ? '0' : q.weight} disabled={q.type === 'text'} onChange={(e) => setQ(q.key, { weight: e.target.value })} inputMode="numeric" maxLength={3} autoComplete="off" /></Field>
                <span className="flex items-center gap-2"><label className="flex min-h-10 items-center gap-1 text-sm"><input type="checkbox" checked={q.required} onChange={(e) => setQ(q.key, { required: e.target.checked })} /> Required</label><button type="button" className={buttonClass} aria-label={`Remove question ${String(n + 1)}`} onClick={() => setQs((l) => l.filter((x) => x.key !== q.key))}><Trash2 className="h-4 w-4" aria-hidden /></button></span>
                {q.type === 'choice' ? <div className="sm:col-span-4"><Field id={`${q.key}-o`} label="Options, one a line, with the points each is worth: Great=100"><textarea id={`${q.key}-o`} className={`${fieldClass} min-h-20 font-mono`} value={q.options} onChange={(e) => setQ(q.key, { options: e.target.value })} spellCheck={false} /></Field></div> : null}
              </li>
            ))}
          </ol>
        </section>
        <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button></div>
      </form>
    </Modal>
  );
}
