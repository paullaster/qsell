import PDFDocument from 'pdfkit';
import { labelled, orElse, usable } from '@/lib/values';
import { isSlipPaper } from '@/lib/print-profiles';
import type { TransferNoteDocument } from '@/server/domains/stock/transfer-note';
import { resolveLocalLogoPath } from './pdfkit-invoice.adapter';
import { A4_OPTIONS, markEachPage, pageSizePt, type PrintOptions } from './print-options';
import { renderSlipPdf, type SlipModel } from './pdfkit-slip.adapter';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

/**
 * A clear stock transfer note, drawn from a plain {@link TransferNoteDocument}. It travels with the stock: from where, to where,
 * what and how many in which unit, with no prices, and a place for the sender and the receiver to sign. Quantity, then unit, as
 * everywhere in the system. The sent, received and difference columns appear only when they say something.
 */
export function renderTransferNotePdf(note: TransferNoteDocument, options: PrintOptions = A4_OPTIONS): Promise<Buffer> {
  if (isSlipPaper(options.paper)) return renderSlipPdf(transferNoteSlip(note), options.paper, options.marks, `Stock transfer ${note.number}`);
  return new Promise((resolve, reject) => {
    const { company } = note;
    const doc = new PDFDocument({ size: pageSizePt(options.paper), margin: 0, info: { Title: `Stock transfer ${note.number}`, Author: company.legalName, Subject: `From ${note.from.name} to ${note.to.name}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;
    const H = doc.page.height;
    const M = Math.round(Math.min(42, W * 0.07));
    const CW = W - M * 2;
    const primary = usable(company.primaryColor) ? company.primaryColor : INK;
    const accent = usable(company.accentColor) ? company.accentColor : '#4F46E5';
    const marks = options.marks.length === 0 ? [''] : options.marks;
    const stamp = markEachPage(doc);

    const showSent = note.lines.some((l) => l.sent !== null);
    const showReceived = note.lines.some((l) => l.received !== null);
    const showDiff = note.lines.some((l) => l.difference !== null);
    const numeric: { key: 'quantity' | 'sent' | 'received' | 'difference'; label: string; w: number }[] = [{ key: 'quantity', label: 'ASKED', w: 0.1 }];
    if (showSent) numeric.push({ key: 'sent', label: 'SENT', w: 0.1 });
    if (showReceived) numeric.push({ key: 'received', label: 'RECEIVED', w: 0.12 });
    if (showDiff) numeric.push({ key: 'difference', label: 'SHORT', w: 0.1 });
    const unitW = 0.1;
    const skuW = 0.18;
    const nameW = 1 - unitW - skuW - numeric.reduce((s, c) => s + c.w, 0);
    const cols: { label: string; at: number; w: number; align: 'left' | 'right'; get: (l: TransferNoteDocument['lines'][number]) => string }[] = [];
    let at = 0;
    cols.push({ label: 'ITEM', at, w: nameW, align: 'left', get: (l) => l.name });
    at += nameW;
    cols.push({ label: 'CODE', at, w: skuW, align: 'left', get: (l) => l.sku });
    at += skuW;
    for (const c of numeric) {
      cols.push({ label: c.label, at, w: c.w, align: 'right', get: (l) => l[c.key] ?? '' });
      at += c.w;
    }
    cols.push({ label: 'UNIT', at, w: unitW, align: 'left', get: (l) => l.unit });

    const drawCopy = () => {
      doc.rect(0, 0, W, 6).fill(accent);
      let brandX = M;
      const logo = resolveLocalLogoPath(company.logoUrl);
      if (logo !== null) {
        try {
          doc.image(logo, M, 28, { fit: [48, 48] });
          brandX = M + 56;
        } catch {
          // A logo that cannot be read is left out; the name still heads the page.
        }
      }
      const leftW = CW * 0.55;
      doc.fillColor(primary).font('Helvetica-Bold').fontSize(16).text(orElse(company.tradingName, company.legalName), brandX, 28, { width: leftW - (brandX - M) });
      let leftY = Math.max(doc.y + 6, logo === null ? 0 : 88);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8);
      for (const row of [company.streetAddress, [company.city, company.countyOrState].filter(usable).join(', '), labelled('Tel: ', orElse(company.tel, company.phone)), labelled('Email: ', company.email)].filter(usable)) {
        doc.text(row, M, leftY, { width: leftW, lineBreak: false });
        leftY += 11;
      }
      const rightW = CW * 0.4;
      const rightX = M + CW - rightW;
      doc.fillColor(accent).font('Helvetica-Bold').fontSize(18).text('STOCK TRANSFER', rightX, 28, { width: rightW, align: 'right', lineBreak: false });
      let rightY = 56;
      const facts: [string, string | null][] = [['Transfer No.', note.number], ['Status', note.status], ['Raised on', note.createdOn], ['Sent on', note.sentOn], ['Received on', note.receivedOn], ['Printed on', note.printedOn]];
      for (const [label, value] of facts) {
        if (!usable(value)) continue;
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label, rightX, rightY, { width: rightW * 0.45, lineBreak: false });
        doc.fillColor(INK).font('Helvetica-Bold').text(value, rightX + rightW * 0.45, rightY, { width: rightW * 0.55, align: 'right', lineBreak: false });
        rightY += 13;
      }
      let y = Math.max(leftY, rightY) + 14;
      doc.moveTo(M, y).lineTo(M + CW, y).strokeColor(LINE).lineWidth(1).stroke();
      y += 18;

      // Two panels side by side: where the stock leaves and where it goes.
      const gap = 14;
      const panelW = (CW - gap) / 2;
      const panelH = 58;
      for (const [heading, place, x] of [['SENDING LOCATION', note.from, M], ['RECEIVING LOCATION', note.to, M + panelW + gap]] as const) {
        doc.roundedRect(x, y, panelW, panelH, 4).lineWidth(0.8).strokeColor(LINE).stroke();
        doc.rect(x, y + 8, 3, panelH - 16).fill(accent);
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7.5).text(heading, x + 14, y + 10, { width: panelW - 24, lineBreak: false, characterSpacing: 0.6 });
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text(place.name, x + 14, y + 23, { width: panelW - 24, lineBreak: false, ellipsis: true });
        doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(place.code, x + 14, y + 40, { width: panelW - 24, lineBreak: false, ellipsis: true });
      }
      const bottom = y + panelH;
      y = bottom + 16;
      if (usable(note.note)) {
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`Note: ${note.note}`, M, y, { width: CW });
        y = doc.y + 10;
      }
      if (usable(note.cancelReason)) {
        doc.fillColor('#B91C1C').font('Helvetica-Bold').fontSize(9).text(`Cancelled: ${note.cancelReason}`, M, y, { width: CW });
        y = doc.y + 10;
      }

      const head = () => {
        doc.rect(M, y, CW, 20).fill(primary);
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
        for (const c of cols) doc.text(c.label, M + CW * c.at + 8, y + 6, { width: CW * c.w - 12, align: c.align, lineBreak: false });
        y += 20;
      };
      head();
      for (const [i, l] of note.lines.entries()) {
        const rowH = usable(l.entered) ? 32 : 22;
        if (y + rowH > H - 150) {
          doc.addPage();
          y = 42;
          head();
        }
        if (i % 2 === 1) doc.rect(M, y, CW, rowH).fill('#F9FAFB');
        for (const c of cols) {
          const strong = c.align === 'right';
          doc.fillColor(c.label === 'CODE' ? MUTED : INK).font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(c.get(l), M + CW * c.at + 8, y + 6, { width: CW * c.w - 12, align: c.align, lineBreak: false, ellipsis: true });
        }
        if (usable(l.entered)) doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(`Written as ${l.entered}`, M + 8, y + 18, { width: CW * nameW - 12, lineBreak: false, ellipsis: true });
        y += rowH;
      }
      doc.moveTo(M, y).lineTo(M + CW, y).strokeColor(LINE).lineWidth(0.5).stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`${note.lines.length.toLocaleString('en-KE')} ${note.lines.length === 1 ? 'product' : 'products'}`, M, y + 6, { width: CW - 8, align: 'right', lineBreak: false });
      y += 34;

      if (y + 100 > H - 40) {
        doc.addPage();
        y = 60;
      }
      const half = CW / 2 - 16;
      for (const [heading, name, on, x] of [['SENT BY', note.sentBy ?? note.preparedBy, note.sentOn, M], ['RECEIVED IN GOOD ORDER BY', note.receivedBy, note.receivedOn, M + CW / 2 + 16]] as const) {
        doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text(heading, x, y, { lineBreak: false });
        let ly = y + 40;
        for (const [label, value, lx, lw] of [['Name', name ?? '', x, half * 0.5], ['Signature', '', x + half * 0.55, half * 0.45]] as [string, string, number, number][]) {
          if (value !== '') doc.fillColor(INK).font('Helvetica').fontSize(10).text(value, lx, ly - 14, { width: lw, lineBreak: false, ellipsis: true });
          doc.moveTo(lx, ly).lineTo(lx + lw, ly).strokeColor(MUTED).lineWidth(0.7).stroke();
          doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(label, lx, ly + 3, { lineBreak: false });
        }
        ly += 34;
        if (usable(on)) doc.fillColor(INK).font('Helvetica').fontSize(10).text(on, x, ly - 14, { width: half * 0.5, lineBreak: false });
        doc.moveTo(x, ly).lineTo(x + half * 0.5, ly).strokeColor(MUTED).lineWidth(0.7).stroke();
        doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('Date', x, ly + 3, { lineBreak: false });
      }
    };
    for (const [i, mark] of marks.entries()) {
      stamp.begin(mark, i === 0);
      drawCopy();
    }
    doc.end();
  });
}

/** The note as it reads on a roll. */
export function transferNoteSlip(note: TransferNoteDocument): SlipModel {
  const { company } = note;
  return {
    heading: [orElse(company.tradingName, company.legalName), [company.streetAddress, company.city].filter(usable).join(', '), labelled('Tel ', orElse(company.tel, company.phone)) ?? ''].filter(usable),
    title: 'Stock transfer',
    facts: [['Transfer', note.number], ['Status', note.status], ['From', note.from.name], ['To', note.to.name], ['Sent on', note.sentOn ?? '']],
    items: note.lines.map((l) => ({ description: usable(l.sku) ? `${l.name} (${l.sku})` : l.name, quantity: l.sent ?? l.quantity, unit: l.unit, amount: '' })),
    columns: { detail: 'Qty', amount: '' },
    totals: [],
    notes: [note.note === null ? '' : `Note: ${note.note}`, 'Received in good order by:\n\nName ____________________\n\nSignature _______________'].filter(usable),
    footer: '',
  };
}
