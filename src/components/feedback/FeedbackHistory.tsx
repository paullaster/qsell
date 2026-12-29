'use client';

import { Modal } from '@/components/ui/Modal';
import { KIND_LABEL, type FeedbackOutcome, type FeedbackRecord } from '@/lib/feedback/model';
import { KIND_STYLE } from './kind-style';

const OUTCOME: Record<FeedbackOutcome, string> = { closed: 'Closed', expired: 'Went by itself', acted: 'Acted on', answered: 'Answered' };

/** Every message that has gone, newest first, so nothing a person did not get to read is lost. */
export function FeedbackHistory({ records, onClose, onClear }: { records: FeedbackRecord[]; onClose: () => void; onClear: () => void }) {
  return (
    <Modal title="Recent messages" onClose={onClose}>
      {records.length === 0 ? (
        <p className="text-sm text-fg-muted">Nothing yet. Messages you have seen appear here.</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {records.map((record) => {
              const { Icon, icon, label } = KIND_STYLE[record.kind];
              return (
                <li key={`${record.id}-${String(record.at)}`} className="flex items-start gap-3 py-3">
                  <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${icon}`} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-semibold uppercase tracking-wide ${label}`}>{KIND_LABEL[record.kind]}</p>
                    <p className="text-sm font-semibold text-fg-strong">{record.title}</p>
                    {record.message === undefined ? null : <p className="text-sm text-fg-muted">{record.message}</p>}
                    <p className="mt-0.5 text-xs text-fg-muted">
                      {new Date(record.at).toLocaleTimeString()}
                      {record.count > 1 ? `, ${String(record.count)} times` : ''}, {OUTCOME[record.outcome].toLowerCase()}
                      {record.reference === undefined ? '' : `, reference ${record.reference}`}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex justify-end">
            <button type="button" onClick={onClear} className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-indigo-500">
              Clear the list
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
