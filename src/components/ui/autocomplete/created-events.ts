import type { Choice } from '@/lib/payment-options';

const EVENT = 'qsell:record-created';

/** Told by the window that made a record (opened over another screen) so the picker that asked for it can take it at once. */
export function announceCreated(kind: string, choice: Choice): void {
  window.dispatchEvent(new CustomEvent<{ kind: string; choice: Choice }>(EVENT, { detail: { kind, choice } }));
}

/** Listens for a record of one kind being made; returns what stops listening. */
export function onCreated(kind: string, handler: (choice: Choice) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ kind: string; choice: Choice }>).detail;
    if (detail.kind === kind) handler(detail.choice);
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
