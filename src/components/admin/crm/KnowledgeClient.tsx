'use client';

import { Tell } from '@/components/feedback/Tell';
import { use, useEffect, useId, useState } from 'react';
import { Archive, EyeOff, Pencil, Plus, RotateCcw, Send } from 'lucide-react';
import { articleListAction, articleTotalsAction, articleVersionsAction, createArticleAction, restoreVersionAction, setArticleStatusAction, updateArticleAction } from '@/server/domains/crm/knowledge-actions';
import type { ArticleRow, ArticleTotals, VersionRow } from '@/server/domains/crm/knowledge';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { FigureTiles, FilterPanel } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { AUDIENCES, EMPTY_ARTICLE_FILTER, STATUSES, SUMMARY_MAX, SUMMARY_MIN, articleFiltersInUse, blocksOf, helpfulShare, type ArticleFilter, type Audience } from '@/lib/crm-knowledge';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof articleListAction>>, { ok: true }>;

export function KnowledgeClient({ firstPage }: { firstPage: ReturnType<typeof articleListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Knowledge first={first} />;
}

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const TONE = { draft: 'gray', published: 'green', archived: 'gray' } as const;

function Knowledge({ first }: { first: First }) {
  const date = useDate();
  const [filter, setFilter] = useState<ArticleFilter>(EMPTY_ARTICLE_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<ArticleTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<ArticleRow | 'new' | null>(null);
  const can = first.data.can;
  const query = filter.query.trim();
  const list = usePagedList<ArticleRow, ArticleFilter>({
    load: async (f, cursor) => {
      const res = await articleListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void articleTotalsAction(JSON.parse(signature)).then((r) => {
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
    const r = await attempt(call);
    if (r.ok) changed(done);
    else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  const inUse = articleFiltersInUse(filter);
  const columns: Column<ArticleRow>[] = [
    { id: 'title', header: 'Article', card: 'title', cell: (r) => (<><button type="button" className="block text-left font-semibold text-fg-strong underline-offset-2 hover:underline" onClick={() => setEditing(r)}>{r.title}</button><span className="block text-xs font-normal text-fg-muted">{r.categoryName ?? 'No category'}{r.reviewOn === null ? '' : ` · read again by ${date(r.reviewOn)}`}</span></>) },
    { id: 'audience', header: 'For', width: 'w-[14%]', card: 'subtitle', cell: (r) => AUDIENCES[r.audience] },
    { id: 'status', header: 'State', width: 'w-[10%]', card: 'status', cell: (r) => <Chip tone={TONE[r.status]}>{STATUSES[r.status]}</Chip> },
    { id: 'helped', header: 'Helped', width: 'w-[9%]', align: 'right', cell: (r) => { const s = helpfulShare(r.helpfulYes, r.helpfulNo); return s === null ? '' : <span className="tabular-nums">{s}%</span>; } },
    { id: 'cases', header: 'Used in cases', width: 'w-[10%]', align: 'right', cell: (r) => (r.cases === 0 ? '' : <span className="tabular-nums">{r.cases}</span>) },
    {
      id: 'actions',
      header: 'Actions',
      width: 'w-[14%]',
      card: 'detail',
      cell: (r) => (
        <RowActions
          subject={r.title}
          actions={[
            ...(can.write ? [{ id: 'edit', label: 'Edit', icon: Pencil, pinned: true, onSelect: () => setEditing(r) }] : []),
            ...(can.publish && r.status !== 'published' && r.status !== 'archived' ? [{ id: 'publish', label: 'Publish', icon: Send, pinned: true, primary: true, onSelect: () => void step(setArticleStatusAction({ id: r.id, to: 'published' }), `${r.title} is published.`) }] : []),
            ...(can.publish && r.status === 'published' ? [{ id: 'down', label: 'Take down', icon: EyeOff, onSelect: () => void step(setArticleStatusAction({ id: r.id, to: 'draft' }), `${r.title} is taken down.`) }] : []),
            ...(can.publish && r.status === 'archived' ? [{ id: 'back', label: 'Bring back', icon: RotateCcw, pinned: true, onSelect: () => void step(setArticleStatusAction({ id: r.id, to: 'draft' }), `${r.title} is a draft again.`) }] : []),
            ...(can.publish && r.status !== 'archived' ? [{ id: 'archive', label: 'Archive', icon: Archive, danger: true, onSelect: () => void step(setArticleStatusAction({ id: r.id, to: 'archived' }), `${r.title} is archived.`) }] : []),
          ]}
        />
      ),
    },
  ];
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Knowledge" intro="Help for your team and for customers." actions={can.write ? <button type="button" className={primaryClass} onClick={() => setEditing('new')}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Write an article</button> : null} />
      <Message notice={notice} />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Articles', body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.count ?? 0)}</span> },
          { key: 'pub', title: 'Published', body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.published ?? 0)}</span> },
          { key: 'draft', title: 'Drafts', pressLabel: 'Show the drafts', onPress: () => setFilter((f) => ({ ...f, status: 'draft' })), body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.drafts ?? 0)}</span> },
          { key: 'due', title: 'To read again', pressLabel: 'Show the articles to read again', onPress: () => setFilter((f) => ({ ...f, reviewDue: true })), ...((totals?.reviewDue ?? 0) > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{whole(totals?.reviewDue ?? 0)}</span> },
        ]}
      />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => setFilter((f) => ({ ...f, query: q }))}
        searchPlaceholder="Words in the title or the article"
        inUse={inUse}
        onClear={() => { setFilter(EMPTY_ARTICLE_FILTER); setPicked({}); }}
        main={
          <>
            <ChoicePicker label="State" source="crm-article-statuses" choice={filter.status === '' ? null : { id: filter.status, label: STATUSES[filter.status] }} onChoice={(c) => setFilter((f) => ({ ...f, status: (c?.id ?? '') as ArticleFilter['status'] }))} placeholder="Not archived" clearable />
            <ChoicePicker label="For" source="crm-article-audiences" choice={filter.audience === '' ? null : { id: filter.audience, label: AUDIENCES[filter.audience] }} onChoice={(c) => setFilter((f) => ({ ...f, audience: (c?.id ?? '') as ArticleFilter['audience'] }))} placeholder="Anyone" clearable />
            <ChoicePicker label="Category" source="crm-article-categories" choice={picked.categoryId ?? null} onChoice={(c) => { setPicked((x) => ({ ...x, categoryId: c })); setFilter((f) => ({ ...f, categoryId: c?.id ?? '' })); }} placeholder="Any category" clearable />
          </>
        }
      />
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      <DataList label="Articles" rows={list.rows} rowKey={(r) => r.id} rowTestId="article-row" columns={columns} loading={list.phase === 'loading'} empty={query === '' && inUse === 0 ? 'No articles yet. Write the first one.' : 'No article matches that.'} onMore={list.cursor === null ? undefined : list.loadMore} moreBusy={list.phase === 'more'} />
      {editing === null ? null : <ArticleDialog article={editing === 'new' ? null : editing} canWrite={can.write} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); changed(t); }} />}
    </div>
  );
}

function ArticleDialog({ article, canWrite, onClose, onSaved }: { article: ArticleRow | null; canWrite: boolean; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const date = useDate();
  const [title, setTitle] = useState(article?.title ?? '');
  const [summary, setSummary] = useState(article?.summary ?? '');
  const [body, setBody] = useState(article?.body ?? '');
  const [audience, setAudience] = useState<Choice>({ id: article?.audience ?? 'staff', label: AUDIENCES[article?.audience ?? 'staff'] });
  const [category, setCategory] = useState<Choice | null>(article?.categoryId == null ? null : { id: article.categoryId, label: article.categoryName ?? '' });
  const [review, setReview] = useState(article?.reviewOn ?? '');
  const [versions, setVersions] = useState<VersionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = article?.id ?? '';
  useEffect(() => {
    if (id === '') return;
    let current = true;
    void attempt(articleVersionsAction(id)).then((r) => {
      if (current && r.ok) setVersions(r.data);
    });
    return () => {
      current = false;
    };
  }, [id]);
  const save = async () => {
    setBusy(true);
    setError(null);
    const payload = { title, summary, body, audience: audience.id, categoryId: category?.id ?? '', reviewOn: review };
    const r = await attempt(article === null ? createArticleAction(payload) : updateArticleAction({ ...payload, id: article.id, expectedVersion: article.currentVersion }));
    setBusy(false);
    if (r.ok) onSaved(article === null ? `${title} was saved as a draft.` : `${title} was saved.`);
    else setError(r.error);
  };
  const restore = async (version: number) => {
    setBusy(true);
    setError(null);
    const r = await attempt(restoreVersionAction({ id, version }));
    setBusy(false);
    if (r.ok) onSaved(`Version ${String(version)} is the article again.`);
    else setError(r.error);
  };
  return (
    <Modal title={article === null ? 'Write an article' : article.title} onClose={onClose} extraWide>
      <form className="space-y-4" aria-label="Article" onSubmit={(e) => { e.preventDefault(); if (canWrite) void save(); }}>
        <Tell kind="error" title={error} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field id={`${uid}-t`} label="Title"><input id={`${uid}-t`} className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} autoComplete="off" disabled={!canWrite} /></Field>
          <ChoicePicker label="For" source="crm-article-audiences" choice={audience} onChoice={(c) => c !== null && setAudience(c)} clearable={false} />
          <ChoicePicker label="Category" source="crm-article-categories" choice={category} onChoice={setCategory} placeholder="No category" clearable />
          <Field id={`${uid}-r`} label="Read again by" hint="Optional."><input id={`${uid}-r`} className={fieldClass} type="date" value={review} onChange={(e) => setReview(e.target.value)} disabled={!canWrite} /></Field>
        </div>
        <Field id={`${uid}-s`} label="Summary" hint={audience.id === 'public' ? `Shown in search results and shared links: ${String(SUMMARY_MIN)} to ${String(SUMMARY_MAX)} characters (${String(summary.length)} now).` : 'A line to find it by.'}><input id={`${uid}-s`} className={fieldClass} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={400} autoComplete="off" disabled={!canWrite} /></Field>
        <div className="grid gap-3 lg:grid-cols-2">
          <Field id={`${uid}-b`} label="The article" hint="A blank line starts a paragraph. A line starting ## is a heading. Lines starting - make a list."><textarea id={`${uid}-b`} className={`${fieldClass} min-h-72`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={40000} disabled={!canWrite} /></Field>
          <section aria-label="How it reads" className="space-y-2 rounded-lg border border-line p-3">
            <h3 className="text-sm font-bold text-fg-strong">How it reads</h3>
            <div className="space-y-2 text-sm">
              {blocksOf(body).map((b, n) => {
                const key = `${b.kind}-${String(n)}`;
                if (b.kind === 'heading') return <h4 key={key} className="font-bold">{b.text}</h4>;
                if (b.kind === 'list') return <ul key={key} className="list-disc pl-5">{b.items.map((i) => <li key={i}>{i}</li>)}</ul>;
                return <p key={key}>{b.text}</p>;
              })}
            </div>
          </section>
        </div>
        {versions === null || versions.length === 0 ? null : (
          <section aria-label="Earlier versions" className={`${cardClass} space-y-1.5`}>
            <h3 className="text-sm font-bold text-fg-strong">Versions</h3>
            <ul className="space-y-1 text-sm">
              {versions.slice(0, 10).map((v) => (
                <li key={v.version} className="flex flex-wrap items-center justify-between gap-2"><span>Version {v.version}{v.version === article?.currentVersion ? ' (now)' : ''}: {v.title}, {date(v.editedAt)}</span>{canWrite && v.version !== article?.currentVersion ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void restore(v.version)}>Use this one</button> : null}</li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex flex-wrap gap-2">
          {canWrite ? <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button> : null}
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Close</button>
        </div>
      </form>
    </Modal>
  );
}

export type { Audience };
