import { dayText } from '@/lib/rfq';

export type HistoryTone = 'neutral' | 'good' | 'bad' | 'info';

export interface HistoryWords {
  title: string;
  tone: HistoryTone;
  detail: string | null;
  quote: string | null;
}

const when = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? dayText(v.slice(0, 10)) : null);

/**
 * What one step of a prequalification application reads like to the vendor. The reason is the company's own wording for the
 * reason code where there is one, and anything the evaluator wrote is the quote.
 */
export function historyWords(event: string, data: Record<string, unknown>, reason: { description: string | null; text: string | null }): HistoryWords {
  const quote = reason.text !== null && reason.text !== '' ? reason.text : null;
  const detail = reason.description;
  switch (event) {
    case 'prequalification_started':
      return { title: 'You started the application', tone: 'neutral', detail: null, quote: null };
    case 'prequalification_submitted':
      return { title: 'You sent the application', tone: 'info', detail: null, quote: null };
    case 'prequalification_review_started':
      return { title: 'We started to evaluate it', tone: 'info', detail: null, quote: null };
    case 'prequalification_revision_requested': {
      const due = when(data.due);
      return { title: 'We asked for changes', tone: 'info', detail: due === null ? null : `Send it again by ${due}`, quote };
    }
    // The date it holds until is already at the top of the page, so the step does not say it again.
    case 'prequalification_approved':
      return { title: 'You are qualified', tone: 'good', detail: null, quote };
    case 'prequalification_rejected':
      return { title: 'The application was not accepted', tone: 'bad', detail, quote };
    case 'prequalification_suspended':
      return { title: 'Your qualification was paused', tone: 'bad', detail, quote };
    case 'prequalification_reinstated':
      return { title: 'Your qualification was restored', tone: 'good', detail: null, quote: null };
    case 'prequalification_revoked':
      return { title: 'Your qualification was withdrawn by the buyer', tone: 'bad', detail, quote };
    case 'prequalification_withdrawn':
      return { title: 'You withdrew the application', tone: 'neutral', detail: null, quote: null };
    default:
      return { title: event.replace(/^prequalification_/, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), tone: 'neutral', detail, quote };
  }
}
