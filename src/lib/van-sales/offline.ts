/**
 * Working from a van with no connection (docs/architecture/van-sales.md §9): the documents the rep's phone writes, how each is signed so a change after
 * it was written is seen, and the limits that keep it honest. Pure: no clock, no database; the phone and the server both use it, each computing the
 * signature its own way over the same text.
 */
export const OFFLINE_KINDS = ['arrive', 'finish', 'skip', 'closed_shop', 'sale', 'order', 'collect', 'return'] as const;
export type OfflineKind = (typeof OFFLINE_KINDS)[number];

export const OFFLINE_DEFAULTS = { maxCreditPerDay: 20_000, maxHours: 24 } as const;
export const MAX_DOC_LINES = 100;
export const MAX_DOC_TENDERS = 4;

export interface DocLine {
  productId: string;
  quantity: number;
  /** The price of one, tax included, as the phone showed it. */
  unitPrice: number;
}
export interface DocTender {
  methodId: string;
  amount: number;
  reference: string;
}

/** Goods given back, as the phone wrote them: from an earlier cash sale from this van, paid back in cash. */
export interface DocReturnLine {
  productId: string;
  quantity: number;
}

export type DocBody =
  | { kind: 'arrive'; position: { lat: number; lng: number } | null }
  | { kind: 'finish'; outcome: 'sold' | 'no_sale'; reason: string }
  | { kind: 'skip'; reason: string }
  | { kind: 'closed_shop' }
  | { kind: 'sale'; sale: 'cash' | 'credit'; lines: DocLine[]; tenders: DocTender[]; total: number }
  | { kind: 'order'; lines: DocLine[]; neededOn: string; total: number }
  | { kind: 'collect'; methodId: string; amount: number; reference: string }
  | { kind: 'return'; orderId: string; lines: DocReturnLine[]; reasonCode: string; reasonText: string; restock: boolean; refundMethodId: string; total: number };

export interface OfflineDoc {
  /** One key for one document: a repeat of it changes nothing. */
  key: string;
  dayId: string;
  visitId: string;
  /** What the customer was given, or the phone's own reference (the real documents follow on sync). */
  deviceRef: string;
  /** The time on the phone's clock, ISO. */
  deviceTime: string;
  body: DocBody;
}
export interface SignedOfflineDoc extends OfflineDoc {
  signature: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const cents = (amount: number): number => Math.round(amount * 100);
const money2 = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);
const isMoney = (amount: unknown): amount is number => typeof amount === 'number' && Number.isFinite(amount) && amount > 0 && amount <= 100_000_000 && Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6;
const isQuantity = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000_000 && Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6;
const isDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** What lines come to, in cents: each line's price times its quantity, rounded to the cent. */
export const docLinesCents = (lines: readonly DocLine[]): number => lines.reduce((sum, l) => sum + Math.round(l.unitPrice * l.quantity * 100), 0);

function canonicalBody(body: DocBody): unknown[] {
  switch (body.kind) {
    case 'arrive': return ['arrive', body.position === null ? null : [body.position.lat.toFixed(6), body.position.lng.toFixed(6)]];
    case 'finish': return ['finish', body.outcome, body.reason];
    case 'skip': return ['skip', body.reason];
    case 'closed_shop': return ['closed_shop'];
    case 'sale': return ['sale', body.sale, body.lines.map((l) => [l.productId, (Math.round(l.quantity * 1000) / 1000).toFixed(3), money2(l.unitPrice)]), body.tenders.map((t) => [t.methodId, money2(t.amount), t.reference]), money2(body.total)];
    case 'order': return ['order', body.lines.map((l) => [l.productId, (Math.round(l.quantity * 1000) / 1000).toFixed(3), money2(l.unitPrice)]), body.neededOn, money2(body.total)];
    case 'collect': return ['collect', body.methodId, money2(body.amount), body.reference];
    case 'return': return ['return', body.orderId, body.lines.map((l) => [l.productId, (Math.round(l.quantity * 1000) / 1000).toFixed(3)]), body.reasonCode, body.reasonText, body.restock ? 1 : 0, body.refundMethodId, money2(body.total)];
  }
}

/** The text a document is signed over: the same on the phone and the server, field by field in a fixed order, so a number written two ways cannot make two signatures. */
export function canonicalDoc(doc: OfflineDoc): string {
  return JSON.stringify(['qsell-offline-van-v1', doc.key, doc.dayId, doc.visitId, doc.deviceRef, doc.deviceTime, canonicalBody(doc.body)]);
}

/** Compares two signatures without stopping at the first difference. */
export function sameSignature(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readLines(raw: unknown): { ok: true; lines: DocLine[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_DOC_LINES) return { ok: false, error: 'The document has no lines, or too many.' };
  const lines: DocLine[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return { ok: false, error: 'A line could not be read.' };
    const productId = text(entry.productId, 100);
    if (productId === '' || !isQuantity(entry.quantity) || !isMoney(entry.unitPrice)) return { ok: false, error: 'A line has no product, a bad quantity or a bad price.' };
    if (lines.some((l) => l.productId === productId)) return { ok: false, error: 'A product is on the document twice.' };
    lines.push({ productId, quantity: entry.quantity, unitPrice: entry.unitPrice });
  }
  return { ok: true, lines };
}

function readBody(raw: unknown): { ok: true; body: DocBody } | { ok: false; error: string } {
  const b = isRecord(raw) ? raw : {};
  switch (b.kind) {
    case 'arrive': {
      if (b.position === null || b.position === undefined) return { ok: true, body: { kind: 'arrive', position: null } };
      const p = isRecord(b.position) ? b.position : {};
      const lat = p.lat;
      const lng = p.lng;
      if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, error: 'The position is not a place.' };
      return { ok: true, body: { kind: 'arrive', position: { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 } } };
    }
    case 'finish': {
      const reason = text(b.reason, 300).replace(/\s+/g, ' ');
      if (b.outcome !== 'sold' && b.outcome !== 'no_sale') return { ok: false, error: 'Say how the visit ended.' };
      if (b.outcome === 'no_sale' && reason.length < 3) return { ok: false, error: 'A visit with no sale needs its reason.' };
      return { ok: true, body: { kind: 'finish', outcome: b.outcome, reason: b.outcome === 'sold' ? '' : reason } };
    }
    case 'skip': {
      const reason = text(b.reason, 300).replace(/\s+/g, ' ');
      return reason.length < 3 ? { ok: false, error: 'Skipping a customer needs its reason.' } : { ok: true, body: { kind: 'skip', reason } };
    }
    case 'closed_shop':
      return { ok: true, body: { kind: 'closed_shop' } };
    case 'sale': {
      if (b.sale !== 'cash' && b.sale !== 'credit') return { ok: false, error: 'Say whether the sale was paid now or on account.' };
      const lines = readLines(b.lines);
      if (!lines.ok) return lines;
      if (!isMoney(b.total) || docLinesCents(lines.lines) !== cents(b.total)) return { ok: false, error: 'The total is not what the lines come to.' };
      const tenders: DocTender[] = [];
      if (b.sale === 'cash') {
        if (!Array.isArray(b.tenders) || b.tenders.length === 0 || b.tenders.length > MAX_DOC_TENDERS) return { ok: false, error: 'A sale paid now has no payment, or too many.' };
        for (const entry of b.tenders) {
          if (!isRecord(entry)) return { ok: false, error: 'A payment could not be read.' };
          const methodId = text(entry.methodId, 40);
          if (!UUID.test(methodId) || !isMoney(entry.amount)) return { ok: false, error: 'A payment has no valid way of paying or amount.' };
          tenders.push({ methodId, amount: entry.amount, reference: text(entry.reference, 60) });
        }
      }
      return { ok: true, body: { kind: 'sale', sale: b.sale, lines: lines.lines, tenders, total: b.total } };
    }
    case 'order': {
      const lines = readLines(b.lines);
      if (!lines.ok) return lines;
      const neededOn = text(b.neededOn, 10);
      if (neededOn !== '' && !isDay(neededOn)) return { ok: false, error: 'The day the customer needs the order is not a date.' };
      if (!isMoney(b.total) || docLinesCents(lines.lines) !== cents(b.total)) return { ok: false, error: 'The total is not what the lines come to.' };
      return { ok: true, body: { kind: 'order', lines: lines.lines, neededOn, total: b.total } };
    }
    case 'collect': {
      const methodId = text(b.methodId, 40);
      if (!UUID.test(methodId) || !isMoney(b.amount)) return { ok: false, error: 'A payment has no valid way of paying or amount.' };
      return { ok: true, body: { kind: 'collect', methodId, amount: b.amount, reference: text(b.reference, 80) } };
    }
    case 'return': {
      const orderId = text(b.orderId, 100);
      const refundMethodId = text(b.refundMethodId, 40);
      const reasonCode = text(b.reasonCode, 60);
      if (orderId === '' || reasonCode === '') return { ok: false, error: 'A return needs the sale it is from and a reason.' };
      if (!UUID.test(refundMethodId)) return { ok: false, error: 'A return has no valid way of paying the customer back.' };
      if (!Array.isArray(b.lines) || b.lines.length === 0 || b.lines.length > MAX_DOC_LINES) return { ok: false, error: 'The return has no lines, or too many.' };
      const lines: DocReturnLine[] = [];
      for (const entry of b.lines) {
        const e = isRecord(entry) ? entry : {};
        const productId = text(e.productId, 100);
        if (productId === '' || !isQuantity(e.quantity)) return { ok: false, error: 'A line has no product or a bad quantity.' };
        if (lines.some((l) => l.productId === productId)) return { ok: false, error: 'A product is on the return twice.' };
        lines.push({ productId, quantity: e.quantity });
      }
      if (!isMoney(b.total)) return { ok: false, error: 'The return has no valid total.' };
      return { ok: true, body: { kind: 'return', orderId, lines, reasonCode, reasonText: text(b.reasonText, 200).replace(/\s+/g, ' '), restock: b.restock === true, refundMethodId, total: b.total } };
    }
    default:
      return { ok: false, error: 'This kind of document is not one the phone can send.' };
  }
}

/** Reads a document as the phone sent it (untrusted): the shape and the sums, never the prices' truth. */
export function parseOfflineDoc(raw: unknown): { ok: true; doc: SignedOfflineDoc } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: 'The document could not be read.' };
  const key = text(raw.key, 40);
  const dayId = text(raw.dayId, 40);
  const visitId = text(raw.visitId, 40);
  const deviceRef = text(raw.deviceRef, 60);
  const deviceTime = text(raw.deviceTime, 40);
  const signature = text(raw.signature, 128);
  if (!UUID.test(key) || !UUID.test(dayId) || !UUID.test(visitId)) return { ok: false, error: 'The document has no valid key, day or visit.' };
  if (deviceRef === '' || Number.isNaN(Date.parse(deviceTime))) return { ok: false, error: 'The document has no device reference or time.' };
  if (!/^[0-9a-f]{64}$/.test(signature)) return { ok: false, error: 'The document is not signed.' };
  const body = readBody(raw.body);
  if (!body.ok) return body;
  return { ok: true, doc: { key, dayId, visitId, deviceRef, deviceTime, body: body.body, signature } };
}

export interface OfflineLimits {
  maxCreditPerDay: number;
  maxHours: number;
}

export const limitsProblem = (limits: OfflineLimits): string | null => {
  if (!Number.isFinite(limits.maxCreditPerDay) || limits.maxCreditPerDay < 0 || limits.maxCreditPerDay > 10_000_000) return 'The most that may be put on accounts with no signal in a day must be from 0 to 10,000,000.';
  if (!Number.isInteger(limits.maxHours) || limits.maxHours < 1 || limits.maxHours > 168) return 'The longest a document may wait on the phone must be a whole number of hours from 1 to 168.';
  return null;
};

/** Whether a document waited longer on the phone than allowed, or null. */
export const waitProblem = (waitedMs: number, maxHours: number): string | null => (waitedMs > maxHours * 3_600_000 ? `This waited more than ${String(maxHours)} hours on the phone to be sent, which is the longest allowed.` : null);

/** Whether another sale on account may still be written with no signal: not past the day's offline credit allowance. `soFar` is what the day's other offline credit sales came to. */
export function creditRoomProblem(input: { limit: number; soFar: number; total: number }): string | null {
  if (input.soFar + input.total > input.limit + 1e-9) return `${String(Math.round(input.soFar))} has already been put on accounts with no signal today and the most allowed is ${String(input.limit)}.`;
  return null;
}

/** What is left of the day's offline credit allowance. */
export const creditRoom = (limit: number, soFar: number): number => Math.max(0, Math.round((limit - soFar) * 100) / 100);

/** What a flag on an accepted document means, in words, for the people who look at it. */
const FLAG_WORDS: Record<string, string> = {
  price_differs: 'The price now is not the price the customer was charged.',
  customer_blocked: 'The customer was blocked by the time this was sent.',
  over_credit_limit: 'The sale took the customer over their credit limit.',
  over_rep_credit_limit: 'The sale went past what the rep may give on account in a day.',
  clock_ahead: 'The phone\'s clock was ahead of the server\'s.',
  paid_more_than_owed: 'The customer paid more than they owed by the time this was sent; the extra is held on their account.',
  amount_differs: 'The amount paid back is not the amount the phone showed.',
};
export const flagWords = (flag: string): string => FLAG_WORDS[flag] ?? flag;
