import PDFDocument from 'pdfkit';
import { usable } from '@/lib/values';
import { mmToPt, paperSize, type PaperChoice } from '@/lib/print-profiles';

/** A document reduced to what a narrow roll can carry: one column, no colour, nothing that needs width. */
export interface SlipModel {
  /** The business: the first line is the name, the rest are address and contact lines. */
  heading: string[];
  title: string;
  /** Label and value, one under another (number, date, customer ...). */
  facts: [string, string][];
  /** `unit` (the unit of measure) and `price` (per unit) give a line its own Unit and Price columns between Qty and Amount; without them it is detail and amount only. */
  items: { description: string; quantity: string; unit?: string; price?: string; amount: string }[];
  /** Label, value and whether it is the figure to read first. */
  totals: [string, string, boolean][];
  notes: string[];
  footer: string;
  /** Colours and logo for the full page version; a slip is always plain black. */
  /** Names of the two figure columns, when they are not detail and amount. */
  columns?: { detail: string; amount: string };
  look?: { primary: string; accent: string; logoPath: string | Buffer | null };
}

const INK = '#000000';
const MIN_PAGE_PT = 140;

interface Metrics {
  width: number;
  margin: number;
  body: number;
  small: number;
  big: number;
}

const metricsFor = (widthPt: number): Metrics => {
  const narrow = widthPt < mmToPt(66);
  const margin = Math.max(6, Math.round(widthPt * 0.05));
  return { width: widthPt, margin, body: narrow ? 7.5 : 8.5, small: narrow ? 6.5 : 7.5, big: narrow ? 10 : 12 };
};

type Doc = InstanceType<typeof PDFDocument>;

/** Draws one copy from the top of the current page and returns where it ended. */
function drawSlip(doc: Doc, model: SlipModel, mark: string, m: Metrics): number {
  const w = m.width - m.margin * 2;
  let y = m.margin;
  const centred = (text: string, size: number, bold: boolean) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(INK);
    doc.text(text, m.margin, y, { width: w, align: 'center' });
    y = doc.y + 1;
  };
  const rule = () => {
    y += 2;
    doc.moveTo(m.margin, y).lineTo(m.width - m.margin, y).dash(1.5, { space: 1.5 }).lineWidth(0.5).strokeColor(INK).stroke().undash();
    y += 4;
  };
  const pair = (left: string, right: string, size: number, bold: boolean) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(INK);
    const rightW = Math.min(doc.widthOfString(right), w * 0.6);
    const leftW = w - rightW - 4;
    const top = y;
    doc.text(left, m.margin, top, { width: leftW });
    const leftEnd = doc.y;
    doc.text(right, m.margin + w - rightW, top, { width: rightW, align: 'right' });
    y = Math.max(leftEnd, doc.y) + 1.5;
  };

  if (mark !== '') {
    doc.font('Helvetica-Bold').fontSize(m.body).fillColor(INK);
    const boxH = m.body + 6;
    doc.rect(m.margin, y, w, boxH).lineWidth(0.8).strokeColor(INK).stroke();
    doc.text(mark, m.margin, y + 3, { width: w, align: 'center', lineBreak: false });
    y += boxH + 5;
  }
  model.heading.forEach((line, i) => centred(line, i === 0 ? m.big : m.small, i === 0));
  rule();
  centred(model.title.toUpperCase(), m.body + 1, true);
  y += 2;
  for (const [label, value] of model.facts.filter(([, v]) => v.trim() !== '')) pair(label, value, m.body, false);
  if (model.items.length > 0) {
    rule();
    const separate = model.items.some((i) => i.unit !== undefined);
    // Qty, unit of measure and unit price are columns of their own, in that order, then the amount at the right edge.
    const at = { qty: 0, unit: 0.16, price: 0.34 };
    const figures = (qty: string, unit: string, price: string, amount: string, size: number, bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(INK);
      const top = y;
      doc.text(qty, m.margin, top, { width: w * 0.15, lineBreak: false });
      doc.text(unit, m.margin + w * at.unit, top, { width: w * 0.17, lineBreak: false });
      doc.text(price, m.margin + w * at.price, top, { width: w * 0.26, align: 'right', lineBreak: false });
      doc.text(amount, m.margin + w * 0.62, top, { width: w * 0.38, align: 'right', lineBreak: false });
      y = top + size + 2.5;
    };
    if (separate) {
      pair('Item', '', m.small, true);
      figures(model.columns?.detail ?? 'Qty', 'Unit', model.items.some((i) => i.price !== undefined) ? 'Price' : '', model.columns?.amount ?? 'Amount', m.small, true);
    } else pair(model.columns === undefined ? 'Item' : `Item (${model.columns.detail})`, model.columns?.amount ?? 'Amount', m.small, true);
    for (const item of model.items) {
      doc.font('Helvetica').fontSize(m.body).fillColor(INK).text(item.description, m.margin, y, { width: w });
      y = doc.y;
      if (separate) figures(item.quantity, item.unit ?? '', item.price ?? '', item.amount, m.body, false);
      else pair(`  ${item.quantity}`, item.amount, m.body, false);
    }
  }
  if (model.totals.length > 0) {
    rule();
    for (const [label, value, strong] of model.totals) pair(label, value, strong ? m.body + 1.5 : m.body, strong);
  }
  for (const note of model.notes.filter(usable)) {
    y += 2;
    doc.font('Helvetica').fontSize(m.small).fillColor(INK).text(note, m.margin, y, { width: w });
    y = doc.y;
  }
  if (usable(model.footer)) {
    rule();
    centred(model.footer, m.small, false);
  }
  return y + m.margin;
}

/**
 * Renders a slip for a roll or any narrow paper: one page per copy, each as long as it needs to be when the paper is a roll (the
 * height is measured first), or a fixed height when the paper has one. A copy that does not fit a fixed height continues on the next page.
 */
export function renderSlipPdf(model: SlipModel, paper: PaperChoice, marks: string[], title: string): Promise<Buffer> {
  const { widthMm, heightMm } = paperSize(paper);
  const m = metricsFor(mmToPt(widthMm));
  const copies = marks.length === 0 ? [''] : marks;
  // Measure on a very tall page so nothing breaks across pages, then cut the real page to that length.
  const probe = new PDFDocument({ size: [m.width, 20000], margin: 0 });
  probe.on('data', () => undefined);
  const needed = Math.max(...copies.map((mark, i) => {
    if (i > 0) probe.addPage();
    return drawSlip(probe, model, mark, m);
  }));
  probe.end();
  const pageHeight = heightMm === null ? Math.max(MIN_PAGE_PT, Math.ceil(needed)) : mmToPt(heightMm);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [m.width, pageHeight], margin: 0, info: { Title: title } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    copies.forEach((mark, i) => {
      if (i > 0) doc.addPage();
      drawSlip(doc, model, mark, m);
    });
    doc.end();
  });
}
