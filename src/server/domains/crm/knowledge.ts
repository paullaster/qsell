import { createHash } from 'node:crypto';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmArticleCases, crmArticleCategories, crmArticleFeedback, crmArticleVersions, crmArticles, crmCases } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { freeSlug, publishProblem, slugify, type ArticleFilter, type ArticleInput, type ArticleStatus, type Audience } from '@/lib/crm-knowledge';
import { CrmError } from './contacts';
import { recordTimeline } from './timeline';

const PAGE = 30;
const clean = (raw: string, max = 80): string => raw.trim().replace(/\s+/g, ' ').slice(0, max);

// ── Categories ────────────────────────────────────────────────────────────

export interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
}

export async function listCategories(db: Pick<DrizzleDb, 'select'>, companyId: string): Promise<CategoryRow[]> {
  const rows = await db.select().from(crmArticleCategories).where(eq(crmArticleCategories.companyId, companyId)).orderBy(asc(sql`lower(${crmArticleCategories.name})`));
  return rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, isActive: r.isActive }));
}

export async function addCategory(db: DrizzleDb, companyId: string, name: string): Promise<void> {
  const n = clean(name);
  if (n === '') throw new CrmError('Enter a name for the category.');
  const taken = new Set((await listCategories(db, companyId)).map((c) => c.slug));
  const added = await db.insert(crmArticleCategories).values({ companyId, name: n, slug: freeSlug(slugify(n), taken) }).onConflictDoNothing().returning({ id: crmArticleCategories.id });
  if (added.length === 0) throw new CrmError('There is already a category with that name.', 'CONFLICT');
}

export async function setCategoryActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const done = await db.update(crmArticleCategories).set({ isActive: active }).where(and(eq(crmArticleCategories.id, id), eq(crmArticleCategories.companyId, companyId))).returning({ id: crmArticleCategories.id });
  if (done.length === 0) throw new CrmError('That category could not be found.', 'NOT_FOUND');
}

// ── Articles ──────────────────────────────────────────────────────────────

export interface ArticleRow {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body: string;
  categoryId: string | null;
  categoryName: string | null;
  audience: Audience;
  status: ArticleStatus;
  reviewOn: string | null;
  helpfulYes: number;
  helpfulNo: number;
  cases: number;
  currentVersion: number;
  updatedAt: string;
}

async function categoryCheck(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string | null): Promise<void> {
  if (id === null) return;
  const [c] = await db.select({ id: crmArticleCategories.id }).from(crmArticleCategories).where(and(eq(crmArticleCategories.id, id), eq(crmArticleCategories.companyId, companyId))).limit(1);
  if (c === undefined) throw new CrmError('That category could not be found.', 'NOT_FOUND');
}

export async function createArticle(db: DrizzleDb, companyId: string, actorId: string, input: ArticleInput): Promise<string> {
  await categoryCheck(db, companyId, input.categoryId);
  return await db.transaction(async (tx) => {
    const taken = new Set((await tx.select({ s: crmArticles.slug }).from(crmArticles).where(eq(crmArticles.companyId, companyId))).map((r) => r.s));
    const [row] = await tx.insert(crmArticles).values({ companyId, slug: freeSlug(slugify(input.title), taken), title: input.title, summary: input.summary, body: input.body, categoryId: input.categoryId, audience: input.audience, reviewOn: input.reviewOn, createdBy: actorId }).returning({ id: crmArticles.id });
    if (row === undefined) throw new Error('The article was not saved.');
    await tx.insert(crmArticleVersions).values({ articleId: row.id, version: 1, title: input.title, summary: input.summary, body: input.body, editedBy: actorId });
    return row.id;
  });
}

/**
 * Saves a change as a new version. A published article goes on being shown with the new words at once, so one that is public must still pass
 * what publishing needs; the address never changes after it has been given out.
 */
export async function updateArticle(db: DrizzleDb, companyId: string, actorId: string, id: string, input: ArticleInput, expectedVersion: number | undefined): Promise<void> {
  await categoryCheck(db, companyId, input.categoryId);
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(crmArticles).where(and(eq(crmArticles.id, id), eq(crmArticles.companyId, companyId))).limit(1).for('update');
    if (a === undefined) throw new CrmError('That article could not be found.', 'NOT_FOUND');
    if (a.status === 'archived') throw new CrmError('An archived article is not changed. Bring it back as a draft first.', 'CONFLICT');
    if (expectedVersion !== undefined && expectedVersion !== a.currentVersion) throw new CrmError('Someone else changed this article. Open it again to see their changes.', 'CONFLICT');
    if (a.status === 'published') {
      const problem = publishProblem(input);
      if (problem !== null) throw new CrmError(`${problem} Take it down first, or fix that.`, 'INVALID');
    }
    const version = a.currentVersion + 1;
    await tx.update(crmArticles).set({ title: input.title, summary: input.summary, body: input.body, categoryId: input.categoryId, audience: input.audience, reviewOn: input.reviewOn, currentVersion: version, updatedAt: new Date() }).where(eq(crmArticles.id, id));
    await tx.insert(crmArticleVersions).values({ articleId: id, version, title: input.title, summary: input.summary, body: input.body, editedBy: actorId });
  });
}

/** Publishes, takes down (back to a draft) or archives an article. Publishing needs what a public article needs. */
export async function setArticleStatus(db: DrizzleDb, companyId: string, id: string, to: ArticleStatus): Promise<void> {
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(crmArticles).where(and(eq(crmArticles.id, id), eq(crmArticles.companyId, companyId))).limit(1).for('update');
    if (a === undefined) throw new CrmError('That article could not be found.', 'NOT_FOUND');
    if (a.status === to) return;
    if (to === 'published') {
      const problem = publishProblem({ audience: a.audience as Audience, summary: a.summary, title: a.title });
      if (problem !== null) throw new CrmError(problem, 'INVALID');
    }
    await tx.update(crmArticles).set({ status: to, publishedAt: to === 'published' ? new Date() : null, updatedAt: new Date() }).where(eq(crmArticles.id, id));
  });
}

export interface VersionRow {
  version: number;
  title: string;
  editedBy: string;
  editedAt: string;
}

export async function articleVersions(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string): Promise<VersionRow[]> {
  const [a] = await db.select({ id: crmArticles.id }).from(crmArticles).where(and(eq(crmArticles.id, id), eq(crmArticles.companyId, companyId))).limit(1);
  if (a === undefined) throw new CrmError('That article could not be found.', 'NOT_FOUND');
  const rows = await db.select().from(crmArticleVersions).where(eq(crmArticleVersions.articleId, id)).orderBy(desc(crmArticleVersions.version)).limit(100);
  return rows.map((r) => ({ version: r.version, title: r.title, editedBy: r.editedBy, editedAt: r.editedAt.toISOString() }));
}

/** Makes an earlier version the current words again, as a new version, so nothing in the history is lost. */
export async function restoreVersion(db: DrizzleDb, companyId: string, actorId: string, id: string, version: number): Promise<void> {
  const [old] = await db.select({ v: crmArticleVersions }).from(crmArticleVersions).innerJoin(crmArticles, eq(crmArticles.id, crmArticleVersions.articleId)).where(and(eq(crmArticleVersions.articleId, id), eq(crmArticleVersions.version, version), eq(crmArticles.companyId, companyId))).limit(1);
  if (old === undefined) throw new CrmError('That version could not be found.', 'NOT_FOUND');
  const [a] = await db.select().from(crmArticles).where(eq(crmArticles.id, id)).limit(1);
  if (a === undefined) throw new CrmError('That article could not be found.', 'NOT_FOUND');
  await updateArticle(db, companyId, actorId, id, { title: old.v.title, summary: old.v.summary, body: old.v.body, categoryId: a.categoryId, audience: a.audience as Audience, reviewOn: a.reviewOn }, undefined);
}

function conditions(companyId: string, f: ArticleFilter, today: string): SQL[] {
  const c: SQL[] = [eq(crmArticles.companyId, companyId)];
  if (f.status !== '') c.push(eq(crmArticles.status, f.status));
  else c.push(sql`${crmArticles.status} <> 'archived'`);
  if (f.audience !== '') c.push(eq(crmArticles.audience, f.audience));
  if (f.categoryId !== '') c.push(eq(crmArticles.categoryId, f.categoryId));
  if (f.reviewDue) c.push(sql`${crmArticles.reviewOn} IS NOT NULL AND ${crmArticles.reviewOn} <= ${today}::date AND ${crmArticles.status} = 'published'`);
  if (f.query !== '') c.push(sql`((coalesce(${crmArticles.title}, '') || ' ' || coalesce(${crmArticles.summary}, '') || ' ' || coalesce(${crmArticles.body}, '')) ILIKE ${`%${escapeLike(f.query)}%`})`);
  return c;
}

export async function listArticles(db: DrizzleDb, companyId: string, f: ArticleFilter, today: string, cursor: string | null): Promise<{ rows: ArticleRow[]; next: string | null }> {
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${crmArticles.updatedAt}, ${crmArticles.id}) < (${after.k}::timestamptz, ${after.id}::uuid)`];
  const found = await db
    .select({ a: crmArticles, categoryName: crmArticleCategories.name, cases: sql<number>`(SELECT count(*)::int FROM crm_article_cases ac WHERE ac.article_id = ${crmArticles.id})`, k: sql<string>`${crmArticles.updatedAt}::text` })
    .from(crmArticles)
    .leftJoin(crmArticleCategories, eq(crmArticleCategories.id, crmArticles.categoryId))
    .where(and(...conditions(companyId, f, today), ...keyset))
    .orderBy(desc(crmArticles.updatedAt), desc(crmArticles.id))
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return {
    rows: page.map(({ a, categoryName, cases }): ArticleRow => ({ id: a.id, slug: a.slug, title: a.title, summary: a.summary, body: a.body, categoryId: a.categoryId, categoryName, audience: a.audience as Audience, status: a.status as ArticleStatus, reviewOn: a.reviewOn, helpfulYes: a.helpfulYes, helpfulNo: a.helpfulNo, cases, currentVersion: a.currentVersion, updatedAt: a.updatedAt.toISOString() })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.k, id: last.a.id }) : null,
  };
}

export interface ArticleTotals {
  count: number;
  published: number;
  drafts: number;
  reviewDue: number;
}

export async function articleTotals(db: DrizzleDb, companyId: string, f: ArticleFilter, today: string): Promise<ArticleTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      published: sql<number>`count(*) FILTER (WHERE ${crmArticles.status} = 'published')::int`,
      drafts: sql<number>`count(*) FILTER (WHERE ${crmArticles.status} = 'draft')::int`,
      due: sql<number>`count(*) FILTER (WHERE ${crmArticles.reviewOn} IS NOT NULL AND ${crmArticles.reviewOn} <= ${today}::date AND ${crmArticles.status} = 'published')::int`,
    })
    .from(crmArticles)
    .where(and(...conditions(companyId, { ...f, reviewDue: false }, today)));
  return { count: row?.count ?? 0, published: row?.published ?? 0, drafts: row?.drafts ?? 0, reviewDue: row?.due ?? 0 };
}

export interface Suggestion {
  id: string;
  title: string;
  summary: string | null;
  audience: Audience;
  slug: string;
}

/** The published articles closest to some words (a case's subject, a customer's message), best first. Staff may be offered staff-only articles. */
export async function suggestArticles(db: DrizzleDb, companyId: string, words: string, limit = 5): Promise<Suggestion[]> {
  const q = words.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (q.length < 3) return [];
  const score = sql<number>`greatest(similarity(${crmArticles.title}, ${q}) * 2, similarity(coalesce(${crmArticles.summary}, ''), ${q}), word_similarity(${q}, ${crmArticles.title} || ' ' || coalesce(${crmArticles.summary}, '') || ' ' || ${crmArticles.body}))`;
  const rows = await db.select({ a: crmArticles, score }).from(crmArticles).where(and(eq(crmArticles.companyId, companyId), eq(crmArticles.status, 'published'), sql`${score} > 0.2`)).orderBy(desc(score), desc(crmArticles.id)).limit(Math.min(limit, 10));
  return rows.map(({ a }) => ({ id: a.id, title: a.title, summary: a.summary, audience: a.audience as Audience, slug: a.slug }));
}

/** An agent used an article on a case; it shows on the customer's history, and the article's count of cases goes up once. */
export async function noteArticleOnCase(db: DrizzleDb, companyId: string, actorId: string, articleId: string, caseId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(crmArticles).where(and(eq(crmArticles.id, articleId), eq(crmArticles.companyId, companyId), eq(crmArticles.status, 'published'))).limit(1);
    if (a === undefined) throw new CrmError('That article could not be found.', 'NOT_FOUND');
    const [c] = await tx.select({ customerId: crmCases.customerId, number: crmCases.number }).from(crmCases).where(and(eq(crmCases.id, caseId), eq(crmCases.companyId, companyId))).limit(1);
    if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
    const added = await tx.insert(crmArticleCases).values({ articleId, caseId, usedBy: actorId }).onConflictDoNothing().returning({ id: crmArticleCases.articleId });
    if (added.length > 0) await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: caseId, kind: 'case.article_used', summary: `The article “${a.title}” was used on case ${c.number}`, actorId });
  });
}

/** Records that an article helped or did not. One answer from each person for each article; changing one moves the counts, never doubles them. */
export async function vote(db: DrizzleDb, articleId: string, voter: string, helpful: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    const [a] = await tx.select({ id: crmArticles.id }).from(crmArticles).where(and(eq(crmArticles.id, articleId), eq(crmArticles.status, 'published'))).limit(1).for('update');
    if (a === undefined) throw new CrmError('That article could not be found.', 'NOT_FOUND');
    const [before] = await tx.select().from(crmArticleFeedback).where(and(eq(crmArticleFeedback.articleId, articleId), eq(crmArticleFeedback.voter, voter))).limit(1);
    if (before?.helpful === helpful) return;
    if (before === undefined) await tx.insert(crmArticleFeedback).values({ articleId, voter, helpful });
    else await tx.update(crmArticleFeedback).set({ helpful }).where(eq(crmArticleFeedback.id, before.id));
    // A first answer adds one to its side; a changed answer moves one across.
    const yes = (helpful ? 1 : 0) - (before?.helpful === true ? 1 : 0);
    const no = (helpful ? 0 : 1) - (before?.helpful === false ? 1 : 0);
    await tx.update(crmArticles).set({ helpfulYes: sql`${crmArticles.helpfulYes} + ${yes}`, helpfulNo: sql`${crmArticles.helpfulNo} + ${no}` }).where(eq(crmArticles.id, articleId));
  });
}

/** A visitor's fingerprint for one article: the same person gets the same one, and no address is kept. */
export const visitorVoter = (ip: string, articleId: string): string => `v:${createHash('sha256').update(`${ip}|${articleId}`).digest('hex').slice(0, 32)}`;

// ── What the public help pages show ───────────────────────────────────────

export interface PublicArticle {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  categoryName: string | null;
  categorySlug: string | null;
  publishedAt: string;
  updatedAt: string;
}

const publicRow = (a: typeof crmArticles.$inferSelect, c: { name: string | null; slug: string | null }): PublicArticle => ({ id: a.id, slug: a.slug, title: a.title, summary: a.summary ?? '', body: a.body, categoryName: c.name, categorySlug: c.slug, publishedAt: (a.publishedAt ?? a.updatedAt).toISOString(), updatedAt: a.updatedAt.toISOString() });

/** Published public articles, newest published first, optionally narrowed by words or a category. Nothing staff-only, draft or archived is ever here. */
export async function publicArticles(db: Pick<DrizzleDb, 'select'>, companyId: string, opts: { query?: string; categorySlug?: string; limit?: number } = {}): Promise<PublicArticle[]> {
  const where: SQL[] = [eq(crmArticles.companyId, companyId), eq(crmArticles.status, 'published'), eq(crmArticles.audience, 'public')];
  const q = opts.query?.trim().slice(0, 100) ?? '';
  if (q !== '') where.push(sql`((coalesce(${crmArticles.title}, '') || ' ' || coalesce(${crmArticles.summary}, '') || ' ' || coalesce(${crmArticles.body}, '')) ILIKE ${`%${escapeLike(q)}%`})`);
  if ((opts.categorySlug ?? '') !== '') where.push(eq(crmArticleCategories.slug, opts.categorySlug ?? ''));
  const rows = await db.select({ a: crmArticles, cn: crmArticleCategories.name, cs: crmArticleCategories.slug }).from(crmArticles).leftJoin(crmArticleCategories, eq(crmArticleCategories.id, crmArticles.categoryId)).where(and(...where)).orderBy(desc(crmArticles.publishedAt), desc(crmArticles.id)).limit(Math.min(opts.limit ?? 100, 500));
  return rows.map(({ a, cn, cs }) => publicRow(a, { name: cn, slug: cs }));
}

export async function publicArticle(db: Pick<DrizzleDb, 'select'>, companyId: string, slug: string): Promise<PublicArticle | null> {
  if (slug.length > 100) return null;
  const [r] = await db.select({ a: crmArticles, cn: crmArticleCategories.name, cs: crmArticleCategories.slug }).from(crmArticles).leftJoin(crmArticleCategories, eq(crmArticleCategories.id, crmArticles.categoryId)).where(and(eq(crmArticles.companyId, companyId), eq(crmArticles.slug, slug), eq(crmArticles.status, 'published'), eq(crmArticles.audience, 'public'))).limit(1);
  return r === undefined ? null : publicRow(r.a, { name: r.cn, slug: r.cs });
}

/** Which articles solved cases: for each, how many cases it was used on that were later resolved or closed. */
export async function articleResults(db: DrizzleDb, companyId: string): Promise<{ id: string; title: string; used: number; solved: number; helpful: number | null }[]> {
  const rows = await db
    .select({ id: crmArticles.id, title: crmArticles.title, yes: crmArticles.helpfulYes, no: crmArticles.helpfulNo, used: sql<number>`count(ac.case_id)::int`, solved: sql<number>`count(ac.case_id) FILTER (WHERE c.status IN ('resolved', 'closed'))::int` })
    .from(crmArticles)
    .innerJoin(sql`crm_article_cases ac`, sql`ac.article_id = ${crmArticles.id}`)
    .innerJoin(sql`crm_cases c`, sql`c.id = ac.case_id`)
    .where(eq(crmArticles.companyId, companyId))
    .groupBy(crmArticles.id)
    .orderBy(sql`count(ac.case_id) DESC`, crmArticles.title)
    .limit(50);
  return rows.map((r) => ({ id: r.id, title: r.title, used: r.used, solved: r.solved, helpful: r.yes + r.no === 0 ? null : Math.round((r.yes * 100) / (r.yes + r.no)) }));
}

