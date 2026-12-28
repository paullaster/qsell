'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { isUuid } from '@/lib/crm';
import { readArticle, readArticleFilter } from '@/lib/crm-knowledge';
import { CrmError } from './contacts';
import { addCategory, articleTotals, articleVersions, createArticle, listArticles, listCategories, restoreVersion, setArticleStatus, setCategoryActive, suggestArticles, updateArticle, noteArticleOnCase, vote } from './knowledge';

const PATHS = ['/admin/crm/knowledge', '/admin/settings/crm'];
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);
async function asked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
    throw error;
  }
}
const idOf = (v: unknown): string => {
  if (!isUuid(v)) throw new SettingsError('That record could not be found.', 'NOT_FOUND');
  return v;
};

export async function articleListAction(input: unknown) {
  return await runSetting('crm_knowledge:read', async ({ companyId }) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, write, publish] = await Promise.all([listArticles(drizzleDb, companyId, readArticleFilter(raw), businessDate(), cursor), canPermission('crm_knowledge:write'), canPermission('crm_knowledge:publish')]);
    return { rows: page.rows, nextCursor: page.next, can: { write, publish } };
  });
}

export async function articleTotalsAction(input: unknown) {
  return await runSetting('crm_knowledge:read', async ({ companyId }) => await articleTotals(drizzleDb, companyId, readArticleFilter(obj(input)), businessDate()));
}

export async function createArticleAction(input: unknown) {
  return await runSetting('crm_knowledge:write', async ({ companyId, userId }) => {
    const read = readArticle(input);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    return { id: await asked(async () => await createArticle(drizzleDb, companyId, userId, read.value)) };
  }, { paths: PATHS, friendly });
}

export async function updateArticleAction(input: unknown) {
  return await runSetting('crm_knowledge:write', async ({ companyId, userId }) => {
    const raw = obj(input);
    const read = readArticle(raw);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    await asked(async () => await updateArticle(drizzleDb, companyId, userId, idOf(raw.id), read.value, typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function setArticleStatusAction(input: unknown) {
  return await runSetting('crm_knowledge:publish', async ({ companyId }) => {
    const raw = obj(input);
    if (raw.to !== 'published' && raw.to !== 'draft' && raw.to !== 'archived') throw new SettingsError('Choose what to do with the article.', 'INVALID');
    await asked(async () => await setArticleStatus(drizzleDb, companyId, idOf(raw.id), raw.to as 'published' | 'draft' | 'archived'));
    return { id: raw.id };
  }, { paths: [...PATHS, '/help/articles'], friendly });
}

export async function articleVersionsAction(id: unknown) {
  return await runSetting('crm_knowledge:read', async ({ companyId }) => await asked(async () => await articleVersions(drizzleDb, companyId, idOf(id))));
}

export async function restoreVersionAction(input: unknown) {
  return await runSetting('crm_knowledge:write', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await restoreVersion(drizzleDb, companyId, userId, idOf(raw.id), Number(raw.version)));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

/** The articles nearest some words, for the case and inbox screens. */
export async function suggestArticlesAction(input: unknown) {
  return await runSetting('crm_knowledge:read', async ({ companyId }) => await suggestArticles(drizzleDb, companyId, typeof obj(input).words === 'string' ? (obj(input).words as string) : ''));
}

export async function noteArticleOnCaseAction(input: unknown) {
  return await runSetting('crm_knowledge:write', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await noteArticleOnCase(drizzleDb, companyId, userId, idOf(raw.articleId), idOf(raw.caseId)));
    return { ok: true };
  }, { paths: ['/admin/crm/cases'], friendly });
}

/** A staff member says whether an article helped. */
export async function staffVoteAction(input: unknown) {
  return await runSetting('crm_knowledge:read', async ({ userId }) => {
    const raw = obj(input);
    await asked(async () => await vote(drizzleDb, idOf(raw.articleId), `u:${userId}`, raw.helpful === true));
    return { ok: true };
  }, { paths: PATHS, friendly });
}

export async function categoriesAction() {
  return await runSetting('crm_knowledge:manage', async ({ companyId }) => await listCategories(drizzleDb, companyId));
}

export async function addCategoryAction(input: unknown) {
  return await runSetting('crm_knowledge:manage', async ({ companyId }) => {
    await asked(async () => await addCategory(drizzleDb, companyId, typeof obj(input).name === 'string' ? (obj(input).name as string) : ''));
    return { ok: true };
  }, { paths: PATHS, friendly });
}

export async function setCategoryActiveAction(input: unknown) {
  return await runSetting('crm_knowledge:manage', async ({ companyId }) => {
    const raw = obj(input);
    await asked(async () => await setCategoryActive(drizzleDb, companyId, idOf(raw.id), raw.active === true));
    return { ok: true };
  }, { paths: PATHS, friendly });
}
