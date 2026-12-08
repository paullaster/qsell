import { mostAcceptable } from '@/lib/rgn';

/** What a delivery line says against the order and the company's rules, before the note is posted. Pure: the form and the server use the same words. */

export type FindingLevel = 'note' | 'approval' | 'blocked';
export type OverDeliveryAction = 'refuse' | 'approval';

export interface Finding {
  kind: 'over' | 'under' | 'refused' | 'held' | 'short_life' | 'temperature' | 'evidence';
  level: FindingLevel;
  text: string;
}

export interface ReviewLine {
  description: string;
  unit: string;
  ordered: number;
  received: number;
  cancelled: number;
  delivered: number;
  rejected: number;
  held: number;
  /** What happens to the refused goods, in words the person reading will know: "go back to the vendor", "are destroyed". */
  refusedGoes: string;
  tolerancePercent: number;
  overAction: OverDeliveryAction;
  expiresOn: string | null;
  minShelfLifeDays: number;
  today: string;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Whole days from one date to another, both as YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)));
  const b = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
  return Math.round((b - a) / 86_400_000);
}

export function reviewLine(l: ReviewLine): Finding[] {
  const out: Finding[] = [];
  const accepted = round3(l.delivered - l.rejected);
  const toCome = round3(l.ordered - l.cancelled - l.received);
  const name = l.description;
  if (accepted > toCome + 1e-9) {
    const extra = round3(accepted - toCome);
    if (accepted <= mostAcceptable(l.ordered, l.received, l.cancelled, l.tolerancePercent) + 1e-9) {
      out.push({ kind: 'over', level: 'note', text: `${name}: ${String(extra)} ${l.unit} more than the order, within the ${String(l.tolerancePercent)}% allowed.` });
    } else if (l.overAction === 'approval') {
      out.push({ kind: 'over', level: 'approval', text: `${name}: ${String(extra)} ${l.unit} more than the order allows. A second person must agree to take it.` });
    } else {
      out.push({ kind: 'over', level: 'blocked', text: `${name}: ${String(extra)} ${l.unit} more than the order allows. Refuse the extra, or amend the order first.` });
    }
  } else if (accepted < toCome - 1e-9 && l.delivered > 0) {
    out.push({ kind: 'under', level: 'note', text: `${name}: ${String(round3(toCome - accepted))} ${l.unit} still to come.` });
  }
  if (l.rejected > 0) out.push({ kind: 'refused', level: 'note', text: `${name}: ${String(l.rejected)} ${l.unit} refused; they ${l.refusedGoes}.` });
  if (l.held > 0) out.push({ kind: 'held', level: 'note', text: `${name}: ${String(l.held)} ${l.unit} held for inspection, not for sale until released.` });
  if (l.expiresOn !== null && accepted > 0) {
    const days = daysBetween(l.today, l.expiresOn);
    if (days < 0) out.push({ kind: 'short_life', level: 'blocked', text: `${name}: already past its expiry date. Refuse it.` });
    else if (l.minShelfLifeDays > 0 && days < l.minShelfLifeDays) out.push({ kind: 'short_life', level: 'approval', text: `${name}: ${String(days)} days of life left, and the minimum is ${String(l.minShelfLifeDays)}. A second person must agree to take it.` });
  }
  return out;
}

/** Whether the note has to wait for a second person: a finding that asks for one, or a value over the company's limit (0 means no limit). */
export function needsApproval(findings: readonly Finding[], value: number, limit: number): { needed: boolean; reasons: string[] } {
  const reasons = findings.filter((f) => f.level === 'approval').map((f) => f.text);
  if (limit > 0 && value > limit) reasons.push(`The note is worth ${value.toFixed(2)}, and the limit without a second person is ${limit.toFixed(2)}.`);
  return { needed: reasons.length > 0, reasons };
}

export const blockedBy = (findings: readonly Finding[]): string | null => findings.find((f) => f.level === 'blocked')?.text ?? null;

/** What the delivery as a whole says: goods that arrived too warm, and refused goods with nothing attached to show why. */
export function reviewDelivery(i: { temperatureC: number | null; temperatureLimitC: number | null; anyRefused: boolean; photoRequired: boolean; attachments: number }): Finding[] {
  const out: Finding[] = [];
  if (i.temperatureC !== null && i.temperatureLimitC !== null && i.temperatureC > i.temperatureLimitC) {
    out.push({ kind: 'temperature', level: 'approval', text: `The goods arrived at ${String(i.temperatureC)}°C, and the limit is ${String(i.temperatureLimitC)}°C. A second person must agree to take them.` });
  }
  if (i.anyRefused && i.photoRequired && i.attachments === 0) {
    out.push({ kind: 'evidence', level: 'blocked', text: 'Goods are refused, so attach a photograph or the paper that shows why before posting.' });
  }
  return out;
}
