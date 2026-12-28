import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmMessageTemplates } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { SmsSendError } from '@/server/ports/sms';
import { personalise, smsText } from '@/lib/crm-campaigns';
import { CrmError } from './contacts';
import type { Deliver } from './campaigns';
import { whatsappSender } from './whatsapp';

/** How a campaign message leaves: the company's default text connection, its own mail server in the wording of the campaign email template, or its WhatsApp number with an approved template. */
export async function campaignDeliver(db: DrizzleDb, companyId: string): Promise<Deliver> {
  const wa = await whatsappSender(db, companyId);
  const templates = new Map<string, { name: string; language: string }>();
  return async (r) => {
    const c = r.campaign;
    if (c.channel === 'sms') {
      const port = await getContainer().smsAccounts.defaultSender(companyId);
      if (port === null) throw new CrmError('No SMS provider is set up. Connect one in Settings and Configuration > SMS Providers.', 'CONFLICT');
      try {
        await port.send({ to: r.address, text: smsText(c.body ?? '', c.footer, r.name) });
      } catch (error) {
        throw error instanceof SmsSendError ? new CrmError(error.message, 'CONFLICT') : error;
      }
      return;
    }
    if (c.channel === 'email') {
      const composed = await composeEmail({ key: 'crm_campaign_message', vars: { name: r.name.trim().split(/\s+/)[0] ?? '', subject: personalise(c.subject ?? '', r.name), message: personalise(c.body ?? '', r.name) } });
      await getContainer().email.send({ to: r.address, subject: composed.subject, html: composed.html, text: composed.text });
      return;
    }
    if (wa === undefined) throw new CrmError('WhatsApp is not connected, or is switched off.', 'CONFLICT');
    const id = c.whatsappTemplateId ?? '';
    let t = templates.get(id);
    if (t === undefined) {
      const [row] = await db.select({ name: crmMessageTemplates.name, language: crmMessageTemplates.language, status: crmMessageTemplates.status }).from(crmMessageTemplates).where(and(eq(crmMessageTemplates.id, id), eq(crmMessageTemplates.companyId, companyId))).limit(1);
      if (row?.status !== 'approved') throw new CrmError('That WhatsApp message is no longer approved.', 'CONFLICT');
      t = { name: row.name, language: row.language };
      templates.set(id, t);
    }
    await wa(r.address, { template: { name: t.name, language: t.language, params: c.whatsappParams.map((p) => personalise(p, r.name)) } });
  };
}
