import PDFDocument from 'pdfkit';
import { orElse, usable } from '@/lib/values';
import type { PaymentVoucherDocument } from '@/server/domains/vendors/payment-voucher-document';
import { resolveLocalLogoPath } from './pdfkit-invoice.adapter';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

/**
 * A clear A4 payment voucher, or the remittance advice the vendor receives. The voucher is the document that is signed and filed:
 * who is paid, what for, how the cash is worked out, and a line for each person who prepared, approved and paid it. The advice leaves
 * the internal steps out and says what was paid and how. Drawn from a plain {@link PaymentVoucherDocument}; a detail that is missing is left out.
 */
export function renderPaymentVoucherPdf(d: PaymentVoucherDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const { company } = d;
    const advice = d.mode === 'remittance';
    const title = advice ? 'Remittance advice' : 'Payment voucher';
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `${title} ${d.number}`, Author: company.legalName, Subject: `Payment to ${d.vendorName}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;
    const M = 42;
    const CW = W - M * 2;
    const primary = usable(company.primaryColor) ? company.primaryColor : INK;
    const accent = usable(company.accentColor) ? company.accentColor : '#4F46E5';
    doc.rect(0, 0, W, 6).fill(accent);

    let x = M;
    const logo = resolveLocalLogoPath(company.logoUrl);
    if (logo !== null) {
      try {
        doc.image(logo, M, 28, { fit: [48, 48] });
        x = M + 56;
      } catch {
        // A logo that cannot be read is left out; the name still heads the page.
      }
    }
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(16).text(orElse(company.tradingName, company.legalName), x, 28, { width: CW * 0.55 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8);
    for (const line of [company.streetAddress, [company.city, company.countyOrState].filter(usable).join(', '), company.phone, company.email]) if (usable(line)) doc.text(line, x, doc.y + 1, { width: CW * 0.55 });
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(18).text(title, M + CW * 0.5, 28, { width: CW * 0.5, align: 'right' });
    doc.fillColor(INK).font('Helvetica').fontSize(9).text(d.number, M + CW * 0.5, doc.y + 2, { width: CW * 0.5, align: 'right' });

    let y = Math.max(doc.y, 96) + 14;
    if (advice) {
      doc.fillColor(INK).font('Helvetica').fontSize(10).text(`This is to advise ${d.vendorName} that a payment has been made to it, as set out below.`, M, y, { width: CW });
      y = doc.y + 12;
    }
    const facts: [string, string | null][] = [
      ['Paid to', d.vendorName],
      ['For', d.kind],
      ['Written on', d.writtenOn],
      ['Paid on', d.paidOn],
      ['Paid by', d.method],
      ['Goes to', d.destination],
      ['Cheque number', d.cheque],
      ['Payment reference', d.reference],
    ];
    const shown = facts.filter((f): f is [string, string] => usable(f[1]));
    for (const [n, [label, value]] of shown.entries()) {
      const col = n % 2;
      const row = Math.floor(n / 2);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label, M + col * (CW / 2), y + row * 30, { width: CW / 2 - 8 });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(value, M + col * (CW / 2), y + row * 30 + 11, { width: CW / 2 - 8 });
    }
    y += Math.ceil(shown.length / 2) * 30 + 10;

    if (d.advanceFor !== null) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('Advance payment', M, y);
      doc.fillColor(INK).font('Helvetica').fontSize(9).text(d.advanceFor, M, doc.y + 2, { width: CW });
      y = doc.y + 10;
    }

    if (d.lines.length > 0) {
      const items = d.layout === 'items';
      const cols = items
        ? [{ at: 0, w: 0.78, label: 'What it is for', align: 'left' as const }, { at: 0.78, w: 0.22, label: 'Amount', align: 'right' as const }]
        : [{ at: 0, w: 0.34, label: 'Vendor invoice', align: 'left' as const }, { at: 0.34, w: 0.22, label: 'Our reference', align: 'left' as const }, { at: 0.56, w: 0.22, label: 'Invoice total', align: 'right' as const }, { at: 0.78, w: 0.22, label: 'Paid', align: 'right' as const }];
      const head = () => {
        doc.rect(M, y, CW, 18).fill(primary);
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
        for (const c of cols) doc.text(c.label, M + CW * c.at + 6, y + 5, { width: CW * c.w - 12, align: c.align });
        y += 22;
      };
      head();
      for (const l of d.lines) {
        if (y + 22 > doc.page.height - 200) {
          doc.addPage({ size: 'A4', margin: 0 });
          y = 42;
          head();
        }
        doc.fillColor(INK).font('Helvetica').fontSize(9);
        doc.text(l.invoiceNo, M + 6, y + 3, { width: CW * (items ? 0.78 : 0.34) - 12 });
        if (!items) {
          doc.text(l.ours, M + CW * 0.34 + 6, y + 3, { width: CW * 0.22 - 12 });
          doc.text(l.total, M + CW * 0.56 + 6, y + 3, { width: CW * 0.22 - 12, align: 'right' });
        }
        doc.font('Helvetica-Bold').text(l.paid, M + CW * 0.78 + 6, y + 3, { width: CW * 0.22 - 12, align: 'right' });
        y += 20;
        doc.moveTo(M, y).lineTo(M + CW, y).strokeColor(LINE).lineWidth(0.5).stroke();
      }
      y += 12;
    }

    const sums: [string, string, boolean][] = [['Amount', d.amount, false]];
    if (d.discount !== null) sums.push(['Early-payment discount', `- ${d.discount}`, false]);
    if (d.withholding !== null) sums.push(['Tax withheld', `- ${d.withholding}`, false]);
    if (d.tolerance !== null) sums.push(['Leftover closed', `- ${d.tolerance}`, false]);
    sums.push([advice ? 'Amount paid to you' : 'Cash paid out', `${d.currency} ${d.cash}`, true]);
    for (const [label, value, strong] of sums) {
      doc.fillColor(strong ? INK : MUTED).font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 11 : 9).text(label, M + CW * 0.5, y, { width: CW * 0.28 });
      doc.fillColor(INK).font(strong ? 'Helvetica-Bold' : 'Helvetica').text(value, M + CW * 0.78, y, { width: CW * 0.22, align: 'right' });
      y += strong ? 18 : 14;
    }
    if (d.narration !== null) {
      y += 6;
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('Note', M, y);
      doc.fillColor(INK).fontSize(9).text(d.narration, M, doc.y + 2, { width: CW });
      y = doc.y;
    }

    if (!advice) {
      y = Math.max(y + 36, doc.page.height - 130);
      if (y > doc.page.height - 90) {
        doc.addPage({ size: 'A4', margin: 0 });
        y = 60;
      }
      const slots = [...d.steps.map((s) => ({ label: s.label, name: s.name, at: s.at })), { label: 'Received by payee', name: null, at: '' }];
      const width = CW / slots.length;
      for (const [n, s] of slots.entries()) {
        const left = M + n * width;
        doc.moveTo(left, y).lineTo(left + width - 14, y).strokeColor(MUTED).lineWidth(0.5).stroke();
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(s.label, left, y + 4, { width: width - 14 });
        if (usable(s.name)) doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(s.name, left, doc.y + 1, { width: width - 14 });
        if (s.at !== '') doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(s.at, left, doc.y + 1, { width: width - 14 });
      }
    }
    doc.end();
  });
}
