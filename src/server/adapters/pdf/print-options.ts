import { mmToPt, paperSize, type PaperChoice, type PrintOptions } from '@/lib/print-profiles';

export type { PrintOptions };

export const A4_OPTIONS: PrintOptions = {
  paper: { preset: 'a4', widthMm: 210, heightMm: 297 },
  marks: [],
};

/** The page size in points for a full-page design; a roll with no length is laid out on A4 length and is the slip renderer's business. */
export function pageSizePt(paper: PaperChoice): [number, number] {
  const { widthMm, heightMm } = paperSize(paper);
  return [mmToPt(widthMm), mmToPt(heightMm ?? 297)];
}

interface Stampable {
  page: { width: number; height: number };
  on(event: 'pageAdded', listener: () => void): unknown;
  save(): unknown;
  restore(): unknown;
  fillColor(color: string): Stampable;
  opacity(value: number): Stampable;
  font(name: string): Stampable;
  fontSize(size: number): Stampable;
  text(text: string, x: number, y: number, options: Record<string, unknown>): unknown;
  rect(x: number, y: number, w: number, h: number): Stampable;
  lineWidth(w: number): Stampable;
  strokeColor(c: string): Stampable;
  stroke(): unknown;
}

/** Writes the mark in the top right corner of the page it is called on. Quiet enough not to hide the document, plain enough to be seen. */
export function drawMark(doc: Stampable, mark: string): void {
  if (mark === '') return;
  const size = 8;
  const width = Math.min(doc.page.width * 0.4, mark.length * size * 0.75 + 14);
  const x = doc.page.width - width - 6;
  doc.save();
  doc.opacity(1).lineWidth(0.8).strokeColor('#111827').rect(x, 6, width, 14).stroke();
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(size)
    .text(mark, x, 10, { width, align: 'center', lineBreak: false });
  doc.restore();
}

/**
 * Keeps the mark of the copy being drawn on every page it takes. Call `begin` before drawing each copy; the first copy uses the
 * page the document starts with, later ones a new page.
 */
export function markEachPage(doc: Stampable & { addPage(): unknown }): {
  begin: (mark: string, first: boolean) => void;
} {
  let current = '';
  doc.on('pageAdded', () => drawMark(doc, current));
  return {
    begin(mark, first) {
      current = mark;
      if (first) drawMark(doc, mark);
      else doc.addPage();
    },
  };
}
