/**
 * The vendor's own account of its application, in its own words: what it sent, what the buyer decided and why, what it asked for
 * afterwards. Built from the vendor's history and its requests for a second look; internal steps (a reviewer picking a file up,
 * a section saved) are left out because they mean nothing to the vendor.
 */
export interface JourneyEvent {
  id: number;
  event: string;
  at: string;
  reasonText: string | null;
  /** The words of the reason the buyer chose, when one was chosen from the list. */
  reasonLabel: string | null;
  data: Record<string, unknown>;
  by: string | null;
}

export interface JourneyRequest {
  message: string;
  files: { id: string; fileName: string }[];
}

export type JourneyTone = 'neutral' | 'good' | 'bad' | 'info';

export interface JourneyItem {
  id: string;
  at: string;
  title: string;
  tone: JourneyTone;
  /** What the buyer decided or the reason, in plain words. */
  detail: string | null;
  /** What a person wrote (the vendor's message, the buyer's note). */
  quote: string | null;
  files: { id: string; fileName: string }[];
  by: string | null;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** The history as the vendor reads it, oldest first. `requests` are the vendor's requests for a second look, oldest first. */
export function buildJourney(events: readonly JourneyEvent[], requests: readonly JourneyRequest[]): JourneyItem[] {
  const out: JourneyItem[] = [];
  let asked = 0;
  for (const e of events) {
    const base = { id: String(e.id), at: e.at, files: [] as JourneyItem['files'], detail: null as string | null, quote: null as string | null, by: e.by };
    switch (e.event) {
      case 'registered':
        out.push({ ...base, title: 'You registered your business', tone: 'neutral' });
        break;
      case 'created_by_staff':
        out.push({ ...base, title: 'The buyer added your business', tone: 'neutral' });
        break;
      case 'profile_submitted': {
        const version = typeof e.data.version === 'number' && e.data.version > 1 ? ` (sent again, version ${String(e.data.version)})` : '';
        out.push({ ...base, title: `You sent your profile for review${version}`, tone: 'info' });
        break;
      }
      case 'revision_requested': {
        const sections = Array.isArray(e.data.sections) ? e.data.sections.filter((s): s is string => typeof s === 'string') : [];
        out.push({ ...base, title: 'We asked for changes to your profile', tone: 'neutral', detail: sections.length === 0 ? null : `Sections to change: ${sections.join(', ')}`, quote: text(e.reasonText) });
        break;
      }
      case 'rejected': {
        const label = text(e.reasonLabel);
        const comment = text(e.reasonText);
        out.push({ ...base, title: 'Your application was not accepted', tone: 'bad', detail: label ?? comment, quote: label === null ? null : comment, by: e.by });
        break;
      }
      case 'review_requested': {
        const request = requests[asked];
        asked += 1;
        out.push({ ...base, title: 'You asked for a second look', tone: 'info', quote: request?.message ?? text(e.reasonText), files: request?.files ?? [], by: 'the vendor' });
        break;
      }
      case 'review_reopened':
        out.push({ ...base, title: 'We opened your application again', tone: 'good', detail: 'You can update your profile and send it for review.', quote: text(e.reasonText) });
        break;
      case 'review_upheld':
        out.push({ ...base, title: 'We kept our decision', tone: 'bad', quote: text(e.reasonText) });
        break;
      case 'activated': {
        const number = text(e.data.number);
        out.push({ ...base, title: 'Your application was approved', tone: 'good', detail: number === null ? null : `Vendor number ${number}` });
        break;
      }
      case 'document_uploaded': {
        const name = text(e.data.type) ?? text(e.data.fileName);
        out.push({ ...base, title: name === null ? 'You uploaded a document' : `You uploaded ${name}`, tone: 'info', by: 'the vendor' });
        break;
      }
      case 'document_rejected': {
        const name = text(e.data.documentName);
        out.push({ ...base, title: name === null ? 'A document was rejected' : `${name} was rejected`, tone: 'bad', quote: text(e.reasonText) });
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** The latest refusal with its reason, for the card that tells the vendor where it stands. */
export function latestRejection(items: readonly JourneyItem[]): { reason: string | null; comment: string | null } | null {
  const last = [...items].reverse().find((i) => i.title === 'Your application was not accepted');
  return last === undefined ? null : { reason: last.detail, comment: last.quote };
}
