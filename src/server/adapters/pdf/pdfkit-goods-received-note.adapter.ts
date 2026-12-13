import PDFDocument from 'pdfkit';
import { orElse, usable } from '@/lib/values';
import type { GoodsReceivedNoteDocument } from '@/server/domains/vendors/rgn-document';
import { resolveLocalLogoPath } from './pdfkit-invoice.adapter';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

/**
 * A clear A4 goods received note: what the vendor's delivery brought, what was taken and what was refused and why, with a line
 * for the receiver and the driver to sign. Drawn from a plain {@link GoodsReceivedNoteDocument}; a detail that is missing is left out.
 */
export function renderGoodsReceivedNotePdf(note: GoodsReceivedNoteDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const { company } = note;
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Goods received note ${note.number}`, Author: company.legalName, Subject: `Delivery from ${note.vendorName}` } });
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
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(18).text('Goods received note', M + CW * 0.5, 28, { width: CW * 0.5, align: 'right' });
    doc.fillColor(INK).font('Helvetica').fontSize(9).text(note.number, M + CW * 0.5, doc.y + 2, { width: CW * 0.5, align: 'right' });

    let y = Math.max(doc.y, 96) + 14;
    const facts: [string, string | null][] = [['Vendor', note.vendorName], ['Delivery note', note.deliveryNoteNo], ['Order', note.orderNumber], ['Received on', note.receivedDate], ['Vehicle or driver', note.vehicle], ['Received into', note.place]];
    const shown = facts.filter((f): f is [string, string] => usable(f[1]));
    for (const [n, [label, value]] of shown.entries()) {
      const col = n % 2;
      const row = Math.floor(n / 2);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label, M + col * (CW / 2), y + row * 30, { width: CW / 2 - 8 });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(value, M + col * (CW / 2), y + row * 30 + 11, { width: CW / 2 - 8 });
    }
    y += Math.ceil(shown.length / 2) * 30 + 10;

    const cols = [{ at: 0, w: 0.36, label: 'Item', align: 'left' as const }, { at: 0.36, w: 0.11, label: 'Arrived', align: 'right' as const }, { at: 0.47, w: 0.11, label: 'Accepted', align: 'right' as const }, { at: 0.58, w: 0.1, label: 'Unit', align: 'left' as const }, { at: 0.68, w: 0.32, label: 'Refused and held', align: 'left' as const }];
    const head = () => {
      doc.rect(M, y, CW, 18).fill(primary);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
      for (const c of cols) doc.text(c.label, M + CW * c.at + 6, y + 5, { width: CW * c.w - 12, align: c.align });
      y += 22;
    };
    head();
    for (const l of note.lines) {
      const aside = [l.rejected === null ? null : `${l.rejected} refused${l.reason === null ? '' : `: ${l.reason}`}`, l.held === null ? null : `${l.held} held for inspection`, l.batch].filter(usable).join('\n');
      const h = Math.max(doc.font('Helvetica').fontSize(9).heightOfString(l.description, { width: CW * 0.36 - 12 }), aside === '' ? 0 : doc.fontSize(8).heightOfString(aside, { width: CW * 0.32 - 12 })) + 10;
      if (y + h > doc.page.height - 120) {
        doc.addPage({ size: 'A4', margin: 0 });
        y = 42;
        head();
      }
      doc.fillColor(INK).font('Helvetica').fontSize(9).text(l.description, M + 6, y + 4, { width: CW * 0.36 - 12 });
      doc.text(l.delivered, M + CW * 0.36 + 6, y + 4, { width: CW * 0.11 - 12, align: 'right' });
      doc.font('Helvetica-Bold').text(l.accepted, M + CW * 0.47 + 6, y + 4, { width: CW * 0.11 - 12, align: 'right' });
      doc.font('Helvetica').text(l.unit, M + CW * 0.58 + 6, y + 4, { width: CW * 0.1 - 12 });
      if (aside !== '') doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(aside, M + CW * 0.68 + 6, y + 4, { width: CW * 0.32 - 12 });
      y += h;
      doc.moveTo(M, y).lineTo(M + CW, y).strokeColor(LINE).lineWidth(0.5).stroke();
    }

    if (note.charges.length > 0) {
      y += 12;
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('Charges that came with the goods', M, y);
      y += 12;
      for (const c of note.charges) {
        doc.fillColor(INK).font('Helvetica').fontSize(9).text(`${c.kind} · ${c.reference}`, M, y, { width: CW * 0.7 });
        doc.text(c.amount, M + CW * 0.7, y, { width: CW * 0.3, align: 'right' });
        y += 14;
      }
    }
    if (note.notes !== null) {
      y += 8;
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('Notes', M, y);
      doc.fillColor(INK).fontSize(9).text(note.notes, M, doc.y + 2, { width: CW });
      y = doc.y;
    }

    y = Math.max(y + 36, doc.page.height - 100);
    if (y > doc.page.height - 70) {
      doc.addPage({ size: 'A4', margin: 0 });
      y = 60;
    }
    for (const [n, label] of ['Received by', 'Driver'].entries()) {
      const left = M + n * (CW / 2);
      doc.moveTo(left, y).lineTo(left + CW / 2 - 24, y).strokeColor(MUTED).lineWidth(0.5).stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`${label}: name and signature`, left, y + 4, { width: CW / 2 - 24 });
    }
    doc.end();
  });
}
