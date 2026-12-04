'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { runSetting } from '@/server/domains/settings/action-runner';
import { EmailTemplateService, TemplateError, type TemplateDetail, type TemplateListItem, type TemplatePreview, type TemplateRevision } from './service';

const PERMISSION = 'email_templates:manage';
const friendly = (error: unknown): string | null => (error instanceof TemplateError ? error.message : null);
const service = (): EmailTemplateService => new EmailTemplateService(drizzleDb);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const version = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : -1);

/** Every email the system sends, with whether the company has changed its words. */
export async function emailTemplatesListAction() {
  return await runSetting(PERMISSION, async ({ companyId }): Promise<TemplateListItem[]> => await service().list(companyId), { friendly });
}

/** One email with its original and current words, the values it can use, and its earlier changes. */
export async function emailTemplateAction(key: unknown) {
  return await runSetting(
    PERMISSION,
    async ({ companyId }): Promise<{ detail: TemplateDetail; revisions: TemplateRevision[] } | null> => {
      const detail = await service().detail(companyId, text(key));
      return detail === null ? null : { detail, revisions: await service().revisions(companyId, detail.key) };
    },
    { friendly },
  );
}

/** What the message would look like with the words typed so far, drawn with example values. */
export async function previewEmailTemplateAction(key: unknown, content: unknown) {
  return await runSetting(PERMISSION, ({ company }): Promise<TemplatePreview> => Promise.resolve(service().preview(text(key), content, company.tradingName.trim() === '' ? 'Your business' : company.tradingName)), { friendly });
}

export async function saveEmailTemplateAction(key: unknown, content: unknown, expectedVersion: unknown) {
  return await runSetting(
    PERMISSION,
    async ({ companyId, userId }): Promise<{ detail: TemplateDetail; revisions: TemplateRevision[] }> => {
      const detail = await service().save(companyId, userId, text(key), { content, expectedVersion: version(expectedVersion) });
      return { detail, revisions: await service().revisions(companyId, detail.key) };
    },
    { paths: ['/admin/settings/email/templates'], friendly },
  );
}

/** Puts an email back to the words the system wrote. */
export async function restoreEmailTemplateAction(key: unknown, expectedVersion: unknown) {
  return await runSetting(
    PERMISSION,
    async ({ companyId, userId }): Promise<{ detail: TemplateDetail; revisions: TemplateRevision[] }> => {
      const detail = await service().restore(companyId, userId, text(key), version(expectedVersion));
      return { detail, revisions: await service().revisions(companyId, detail.key) };
    },
    { paths: ['/admin/settings/email/templates'], friendly },
  );
}
