import type { EmailMessage } from '@/server/ports/communications';
import { composeEmail, composeParts } from '@/server/domains/email-templates/compose';
import { newsletterBodyHtml } from '@/lib/newsletter';

/** The message that asks the person to confirm. Nothing else is sent until they do. */
export async function newsletterConfirmEmail(input: { to: string; storeName: string; confirmUrl: string }): Promise<EmailMessage> {
  const message = await composeEmail({ key: 'newsletter_confirm', vars: { tradingName: input.storeName }, actionUrl: input.confirmUrl });
  return { to: input.to, ...message };
}

/** One message of the news, with the way to stop receiving it. The text is the company's own, escaped; nothing in it runs as markup. */
export async function newsletterMessageEmail(input: { to: string; storeName: string; subject: string; body: string; unsubscribeUrl: string }): Promise<EmailMessage> {
  const parts = await composeParts({ key: 'newsletter_message', vars: { tradingName: input.storeName, campaignSubject: input.subject } });
  const url = input.unsubscribeUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const unsubscribe = parts.cta.trim() === '' ? '' : ` <a href="${url}" style="color:#4f46e5">${escape(parts.cta)}</a>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:560px;margin:0 auto;padding:24px"><h2 style="margin:0 0 16px">${escape(input.subject)}</h2>${newsletterBodyHtml(input.body)}<p style="margin:24px 0 0;font-size:12px;color:#6b7280">${escape(parts.footer)}${unsubscribe}</p></div>`;
  return { to: input.to, subject: parts.subject, html, text: `${input.subject}\n\n${input.body}\n\n${parts.footer}${parts.cta.trim() === '' ? '' : `\n${parts.cta}: ${input.unsubscribeUrl}`}` };
}
