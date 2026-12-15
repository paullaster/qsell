import { REGISTER_WORDS, type SellingRegisterKind } from '@/lib/selling-register';

/** What the person is told once, on the list, after a document was placed on its own screen. */
export interface PlacedNote {
  /** The order's number. */
  number: string;
  invoiceNumber: string | null;
  waitingForApproval: boolean;
}

const NUMBER = /^[A-Za-z0-9._/-]{1,80}$/;

/** The address of the list a placed document goes to, saying what was placed. Numbers only: nothing else about the document travels in an address. */
export function listAfterPlacing(kind: SellingRegisterKind, note: PlacedNote): string {
  const p = new URLSearchParams({ placed: note.number });
  if (note.invoiceNumber !== null) p.set('placedInvoice', note.invoiceNumber);
  if (note.waitingForApproval) p.set('waiting', '1');
  return `${REGISTER_WORDS[kind].listPath}?${p.toString()}`;
}

const one = (v: string | string[] | undefined): string | null => (typeof v === 'string' && NUMBER.test(v) ? v : null);

/** Reads the note back from the address. A value that is not a document number is ignored, so the address can say nothing else on the screen. */
export function placedFromSearch(params: Record<string, string | string[] | undefined>): PlacedNote | null {
  const number = one(params.placed);
  if (number === null) return null;
  return { number, invoiceNumber: one(params.placedInvoice), waitingForApproval: params.waiting === '1' };
}

/** The sentence the list says once. */
export function placedWords(kind: SellingRegisterKind, p: PlacedNote): string {
  const approval = p.waitingForApproval ? ' It is waiting for approval.' : '';
  if (kind === 'sales_invoice') {
    return p.invoiceNumber === null ? `The sales invoice for order ${p.number} was issued. Its invoice number follows once it is allowed to be numbered.${approval}` : `Invoice ${p.invoiceNumber} was issued for order ${p.number}.${approval}`;
  }
  const head = kind === 'credit_sale' ? `Credit sale ${p.number} was placed` : `Sales order ${p.number} was placed`;
  const invoice = p.invoiceNumber === null ? '' : ` with invoice ${p.invoiceNumber}`;
  return `${head}${invoice}.${approval}`;
}
