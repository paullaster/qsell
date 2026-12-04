/** The shared look of the system's emails. The words come from the email templates (see src/lib/email-templates). */

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function layout(args: {
  heading: string;
  greeting: string;
  body: string;
  cta: string;
  actionUrl: string;
  footer: string;
  /** Label/value rows shown in a box under the body, e.g. sign-in details. */
  details?: readonly (readonly [label: string, value: string])[];
}): string {
  const url = escapeHtml(args.actionUrl);
  const details =
    args.details === undefined
      ? ''
      : `<table role="presentation" style="margin:0 0 20px;border-collapse:collapse;background:#f3f4f6;border-radius:8px;width:100%">${args.details
          .map(
            ([label, value]) =>
              `<tr><td style="padding:8px 12px;font-size:13px;color:#4b5563;white-space:nowrap">${escapeHtml(label)}</td><td style="padding:8px 12px;font-family:Consolas,Menlo,monospace;font-size:14px;color:#111827;word-break:break-all">${escapeHtml(value)}</td></tr>`,
          )
          .join('')}</table>`;
  const paragraphs = args.body
    .split(/\n{2,}/)
    .filter((p) => p.trim() !== '')
    .map((p) => `<p style="margin:0 0 20px">${escapeHtml(p).replaceAll('\n', '<br>')}</p>`)
    .join('\n');
  const greeting = args.greeting.trim() === '' ? '' : `<p style="margin:0 0 12px">${escapeHtml(args.greeting)}</p>\n`;
  const button =
    args.cta.trim() === '' || args.actionUrl === ''
      ? ''
      : `<p style="margin:0 0 20px"><a href="${url}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${escapeHtml(args.cta)}</a></p>
<p style="margin:0 0 12px;font-size:13px;color:#4b5563">If the button doesn't work, paste this link into your browser:<br><a href="${url}" style="color:#4f46e5;word-break:break-all">${url}</a></p>
`;
  const footer = args.footer.trim() === '' ? '' : `<p style="margin:16px 0 0;font-size:12px;color:#6b7280">${escapeHtml(args.footer)}</p>\n`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:520px;margin:0 auto;padding:24px">
<h2 style="margin:0 0 16px">${escapeHtml(args.heading)}</h2>
${greeting}${paragraphs}
${details}
${button}${footer}</div>`;
}
