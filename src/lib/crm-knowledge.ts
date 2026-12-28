/**
 * The knowledge base, pure: how an article and a filter are read, the address an article lives at, the plain way its words are laid out
 * (so staff and public pages draw them the same and nothing in them can become markup), and what a public article must have before it is shown.
 */
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export const AUDIENCES = { staff: 'Staff only', public: 'Everyone, on the help pages' } as const;
export type Audience = keyof typeof AUDIENCES;
export const STATUSES = { draft: 'Draft', published: 'Published', archived: 'Archived' } as const;
export type ArticleStatus = keyof typeof STATUSES;

/** What search results and shared links show: a public article needs words of a length they can use. */
export const SUMMARY_MIN = 70;
export const SUMMARY_MAX = 160;

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface ArticleInput {
  title: string;
  summary: string | null;
  body: string;
  categoryId: string | null;
  audience: Audience;
  reviewOn: string | null;
}

export function readArticle(raw: unknown): Checked<ArticleInput> {
  const i = obj(raw);
  const title = text(i.title, 160);
  if (title === '') return { ok: false, error: 'Give the article a title.' };
  const body = typeof i.body === 'string' ? i.body.replace(/\r\n/g, '\n').trim().slice(0, 40_000) : '';
  if (body === '') return { ok: false, error: 'Write the article.' };
  const audience = i.audience === 'public' ? 'public' : 'staff';
  const category = i.categoryId === undefined || i.categoryId === null || i.categoryId === '' ? null : i.categoryId;
  if (category !== null && !isUuid(category)) return { ok: false, error: 'That category could not be found.' };
  const review = text(i.reviewOn, 10);
  if (review !== '' && (!DAY.test(review) || new Date(`${review}T00:00:00Z`).toISOString().slice(0, 10) !== review)) return { ok: false, error: 'The review day is not a real date.' };
  return { ok: true, value: { title, summary: trimToNull(text(i.summary, 400)), body, categoryId: category, audience, reviewOn: review === '' ? null : review } };
}

/** Whether an article may be published as it is, and if not, what is missing in a sentence. A staff article needs only its words. */
export function publishProblem(a: Pick<ArticleInput, 'audience' | 'summary' | 'title'>): string | null {
  if (a.audience === 'staff') return null;
  const n = a.summary?.length ?? 0;
  if (n < SUMMARY_MIN || n > SUMMARY_MAX) return `A public article needs a summary of ${String(SUMMARY_MIN)} to ${String(SUMMARY_MAX)} characters (it is now ${String(n)}): search results and shared links show it.`;
  return null;
}

/** An address-safe name for an article: lower case words joined by hyphens, with accents removed. */
export function slugify(title: string): string {
  const base = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
  return base === '' ? 'article' : base;
}

/** `slug`, then `slug-2`, `slug-3` … the first one not taken. */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; n < 10_000; n += 1) if (!taken.has(`${base}-${String(n)}`)) return `${base}-${String(n)}`;
  return `${base}-${String(Date.now())}`;
}

export type Block = { kind: 'heading'; text: string } | { kind: 'paragraph'; text: string } | { kind: 'list'; items: string[] };

/**
 * Lays out an article's words: a blank line starts a paragraph, a line starting `## ` is a heading, lines starting `- ` are a list. Nothing
 * else is interpreted, so the words can never become markup; both the staff and the public pages draw these blocks as plain text.
 */
export function blocksOf(body: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of body.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const lines = chunk.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    if (lines.every((l) => l.startsWith('- '))) blocks.push({ kind: 'list', items: lines.map((l) => l.slice(2).trim()) });
    else if (lines.length === 1 && (lines[0] ?? '').startsWith('## ')) blocks.push({ kind: 'heading', text: (lines[0] ?? '').slice(3).trim() });
    else blocks.push({ kind: 'paragraph', text: lines.join(' ').trim() });
  }
  return blocks;
}

export const plainText = (body: string): string => blocksOf(body).map((b) => (b.kind === 'list' ? b.items.join('; ') : b.text)).join(' ');

export interface ArticleFilter {
  query: string;
  status: '' | ArticleStatus;
  audience: '' | Audience;
  categoryId: string;
  reviewDue: boolean;
}
export const EMPTY_ARTICLE_FILTER: ArticleFilter = { query: '', status: '', audience: '', categoryId: '', reviewDue: false };

export function readArticleFilter(raw: unknown): ArticleFilter {
  const i = obj(raw);
  return { query: text(i.query, 100), status: i.status === 'draft' || i.status === 'published' || i.status === 'archived' ? i.status : '', audience: i.audience === 'staff' || i.audience === 'public' ? i.audience : '', categoryId: isUuid(i.categoryId) ? i.categoryId : '', reviewDue: i.reviewDue === true };
}
export const articleFiltersInUse = (f: ArticleFilter): number => (f.query === '' ? 0 : 1) + (f.status === '' ? 0 : 1) + (f.audience === '' ? 0 : 1) + (f.categoryId === '' ? 0 : 1) + (f.reviewDue ? 1 : 0);

/** The share of votes that said it helped, or null with none. */
export const helpfulShare = (yes: number, no: number): number | null => (yes + no === 0 ? null : Math.round((yes * 100) / (yes + no)));
