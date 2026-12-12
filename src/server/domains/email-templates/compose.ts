import type { DetailRows, EmailTable } from '@/lib/email-templates/render';
import { orElse } from '@/lib/values';
import type { TemplateContent } from '@/lib/email-templates/types';
import type { ComposedEmail } from './message';
import { EmailTemplateService } from './service';

/** The database and the container are reached when a message is made, not when this file is loaded, so a sender can be imported anywhere. */
async function context(): Promise<{ service: EmailTemplateService; company: { id: string; tradingName: string } }> {
  const [{ drizzleDb }, { getContainer }] = await Promise.all([import('@/server/db/drizzle/client'), import('@/server/di/container')]);
  return { service: new EmailTemplateService(drizzleDb), company: await getContainer().companySettings.ensureSeeded() };
}

/**
 * The one door every email's words go through (docs/PROJECT_RULES.md, section 15). A sender names the template and gives the values; what
 * comes back is the company's own wording, or the original wording when none was chosen. Nothing here sends: the caller does, with
 * whatever addressing, sender and attachments the message needs.
 *
 * `tradingName` is filled from the company's settings unless the caller has its own word for it ("the shop" for a delivery, "our store"
 * for a vendor).
 */
export async function composeEmail(input: { key: string; vars?: Record<string, string>; actionUrl?: string; details?: DetailRows; table?: EmailTable }): Promise<ComposedEmail> {
  const { service, company } = await context();
  const vars = { tradingName: orElse(company.tradingName, 'our shop'), ...input.vars };
  return await service.compose(company.id, { key: input.key, vars, actionUrl: input.actionUrl, details: input.details, ...(input.table === undefined ? {} : { table: input.table }) });
}

/** The rendered parts of a template, for the few emails that are drawn their own way (a newsletter's text is the company's own). */
export async function composeParts(input: { key: string; vars?: Record<string, string> }): Promise<TemplateContent> {
  const { service, company } = await context();
  const vars = { tradingName: orElse(company.tradingName, 'our shop'), ...input.vars };
  return await service.parts(company.id, input.key, vars);
}
