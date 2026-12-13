import { layout } from '@/server/domains/auth/emails';
import type { DetailRows, EmailTable } from '@/lib/email-templates/render';
import type { TemplateContent } from '@/lib/email-templates/types';

/** One message ready to send: the subject, and the same words as a web page and as plain text. */
export interface ComposedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Draws rendered parts into a message. Pure: the same parts give the same message. */
export function drawMessage(parts: TemplateContent, input: { actionUrl: string; details?: DetailRows; table?: EmailTable }): ComposedEmail {
  const details = input.details ?? [];
  const html = layout({
    heading: parts.heading,
    greeting: parts.greeting,
    body: parts.body,
    cta: parts.cta,
    actionUrl: input.actionUrl,
    footer: parts.footer,
    details: details.length === 0 ? undefined : details,
    ...(input.table === undefined ? {} : { table: input.table }),
  });
  const pieces = [
    parts.heading,
    parts.greeting,
    parts.body,
    input.table === undefined ? '' : [input.table.columns.map((c) => c.label).join('  '), ...input.table.rows.map((row) => row.join('  '))].join('\n'),
    details.map(([k, v]) => (v === '' ? k : `${k}: ${v}`)).join('\n'),
    parts.cta.trim() !== '' && input.actionUrl !== '' ? `${parts.cta}: ${input.actionUrl}` : '',
    parts.footer,
  ];
  return { subject: parts.subject.replace(/\s+/g, ' ').trim(), html, text: pieces.filter((p) => p.trim() !== '').join('\n\n') };
}
