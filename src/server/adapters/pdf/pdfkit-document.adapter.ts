import PDFDocument from 'pdfkit';
import { usable } from '@/lib/values';
import { isSlipPaper } from '@/lib/print-profiles';
import { A4_OPTIONS, markEachPage, pageSizePt, type PrintOptions } from './print-options';
import { renderSlipPdf, type SlipModel } from './pdfkit-slip.adapter';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

/**
 * Draws a plain document (credit note, return note) for the paper it was set to print on: the single-column slip for a narrow roll,
 * a full page otherwise, once for each copy, each copy marked. Only what the model holds is drawn; nothing is invented for what is missing.
 */
export function renderDocumentPdf(model: SlipModel, options: PrintOptions = A4_OPTIONS, title = model.title): Promise<Buffer> {
  if (isSlipPaper(options.paper)) return renderSlipPdf(model, options.paper, options.marks, title);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: pageSizePt(options.paper), margin: 0, info: { Title: title } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width;
    const H = doc.page.height;
    const M = Math.round(Math.min(42, W * 0.07));
    const CW = W - M * 2;
    const primary = model.look?.primary ?? INK;
    const accent = model.look?.accent ?? '#4F46E5';
    const scale = Math.min(1, W / 595);
    const marks = options.marks.length === 0 ? [''] : options.marks;
    const stamp = markEachPage(doc);

    const drawCopy = () => {
      doc.rect(0, 0, W, 6).fill(accent);
      let brandX = M;
      if (model.look?.logoPath != null) {
        try {
          doc.image(model.look.logoPath, M, 28, { fit: [48, 48] });
          brandX = M + 56;
        } catch {
          // A logo that cannot be decoded is left out; the name still heads the page.
        }
      }
      const leftW = CW * 0.55;
      const [name = '', ...rest] = model.heading;
      doc.fillColor(primary).font('Helvetica-Bold').fontSize(16).text(name, brandX, 28, { width: leftW - (brandX - M) });
      let leftY = Math.max(doc.y + 6, model.look?.logoPath == null ? 0 : 80);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8);
      for (const row of rest) {
        doc.text(row, M, leftY, { width: leftW, lineBreak: false });
        leftY += 11;
      }
      const rightW = CW * 0.4;
      const rightX = M + CW - rightW;
      doc.fillColor(accent).font('Helvetica-Bold').fontSize(Math.round(18 * scale)).text(model.title.toUpperCase(), rightX, 28, { width: rightW, align: 'right', lineBreak: false });
      let y = 56;
      const facts = model.facts.filter(([, v]) => v.trim() !== '');
      for (const [label, value] of facts) {
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label, rightX, y, { width: rightW * 0.4, lineBreak: false });
        doc.fillColor(INK).font('Helvetica-Bold').text(value, rightX + rightW * 0.4, y, { width: rightW * 0.6, align: 'right', lineBreak: false });
        y += 13;
      }
      y = Math.max(leftY, y) + 14;
      doc.moveTo(M, y).lineTo(M + CW, y).strokeColor(LINE).lineWidth(1).stroke();
      y += 16;

      if (model.items.length > 0) {
        // Quantity, unit of measure and price are columns of their own, in that order, then the amount; a document with no unit keeps detail and amount.
        const separate = model.items.some((i) => i.unit !== undefined);
        const priced = model.items.some((i) => i.price !== undefined);
        const col = separate
          ? { item: CW * 0.4, qty: CW * 0.4, qtyW: CW * 0.1, uom: CW * 0.52, uomW: CW * 0.1, price: CW * 0.62, priceW: CW * 0.18, amount: CW * 0.8, amountW: CW * 0.2 }
          : { item: CW * 0.55, qty: CW * 0.55, qtyW: CW * 0.23, uom: 0, uomW: 0, price: 0, priceW: 0, amount: CW * 0.78, amountW: CW * 0.22 };
        const head = () => {
          doc.rect(M, y, CW, 20).fill(primary);
          doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
          doc.text('ITEM', M + 8, y + 6, { lineBreak: false });
          doc.text((model.columns?.detail ?? (separate ? 'QTY' : 'DETAIL')).toUpperCase(), M + col.qty, y + 6, { width: col.qtyW - 8, align: 'right', lineBreak: false });
          if (separate) doc.text('UNIT', M + col.uom + 8, y + 6, { width: col.uomW - 8, lineBreak: false });
          if (separate && priced) doc.text('UNIT PRICE', M + col.price, y + 6, { width: col.priceW - 8, align: 'right', lineBreak: false });
          doc.text((model.columns?.amount ?? 'AMOUNT').toUpperCase(), M + col.amount, y + 6, { width: col.amountW - 8, align: 'right', lineBreak: false });
          y += 20;
        };
        head();
        for (const [i, item] of model.items.entries()) {
          doc.font('Helvetica').fontSize(9);
          const height = Math.max(doc.heightOfString(item.description, { width: col.item - 16 }), 11) + 10;
          if (y + height > H - 110) {
            doc.addPage();
            y = 30;
            head();
          }
          if (i % 2 === 0) doc.rect(M, y, CW, height).fill('#F9FAFB');
          doc.fillColor(INK).text(item.description, M + 8, y + 5, { width: col.item - 16 });
          doc.text(item.quantity, M + col.qty, y + 5, { width: col.qtyW - 8, align: 'right', lineBreak: false });
          if (separate) doc.text(item.unit ?? '', M + col.uom + 8, y + 5, { width: col.uomW - 8, lineBreak: false });
          if (separate && priced) doc.text(item.price ?? '', M + col.price, y + 5, { width: col.priceW - 8, align: 'right', lineBreak: false });
          doc.text(item.amount, M + col.amount, y + 5, { width: col.amountW - 8, align: 'right', lineBreak: false });
          y += height;
        }
        doc.moveTo(M, y).lineTo(M + CW, y).strokeColor(LINE).lineWidth(1).stroke();
        y += 10;
      }
      for (const [label, value, strong] of model.totals) {
        if (y + 18 > H - 90) {
          doc.addPage();
          y = 30;
        }
        doc.fillColor(strong ? INK : MUTED).font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 10 : 9);
        doc.text(label, M + CW * 0.5, y, { width: CW * 0.28, lineBreak: false });
        doc.text(value, M + CW * 0.78, y, { width: CW * 0.22 - 8, align: 'right', lineBreak: false });
        y += 16;
      }
      for (const note of model.notes.filter(usable)) {
        y += 8;
        if (y + 40 > H - 80) {
          doc.addPage();
          y = 30;
        }
        doc.fillColor(INK).font('Helvetica').fontSize(9).text(note, M, y, { width: CW, lineGap: 2 });
        y = doc.y;
      }
      if (usable(model.footer)) {
        doc.moveTo(M, H - 60).lineTo(M + CW, H - 60).strokeColor(LINE).lineWidth(0.5).stroke();
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(model.footer, M, H - 52, { width: CW });
      }
    };
    for (const [i, mark] of marks.entries()) {
      stamp.begin(mark, i === 0);
      drawCopy();
    }
    doc.end();
  });
}
