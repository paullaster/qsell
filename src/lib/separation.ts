/**
 * Who may take a step on a document they prepared themselves is the company's choice (rule 28), and where an approval workflow covers the step the
 * workflow decides (rule 26). This is the one place that says how that is read and how it is worded, for the server's refusals and for every screen.
 * Pure: the server answers `Separation` for a document and the screen only reads it.
 */
export type SeparationConcern = 'purchasing' | 'payments' | 'petty_cash' | 'stock' | 'receivables' | 'advances';

export interface Separation {
  /** The person asking is the one who prepared the document (wrote, asked for, entered, picked up or evaluated it). */
  own: boolean;
  /** The company has allowed the person who prepared it to take this step too. */
  allowed: boolean;
  /**
   * `none`: no workflow covers the step. `covered`: one does, nothing is asked yet. `waiting`: asked, not decided. `approved`: approved, not yet used.
   * `held`: the workflow holds the document itself and the Approvals inbox decides it, so the screen offers no step at all.
   */
  workflow: 'none' | 'covered' | 'waiting' | 'approved' | 'held';
  concern: SeparationConcern;
}

export type SeparationState = 'button' | 'waiting' | 'blocked' | 'held';

/** What the screen offers: the step itself, a note that the approvers are deciding, or a note that another person has to take it. */
export function separationState(s: Separation): SeparationState {
  if (s.workflow === 'held') return 'held';
  if (s.workflow === 'waiting') return 'waiting';
  // Where a workflow covers the step, anyone may take it: the first attempt asks the approvers, and once they agree it goes ahead.
  if (s.workflow === 'covered' || s.workflow === 'approved') return 'button';
  return s.own && !s.allowed ? 'blocked' : 'button';
}

/** Where the company changes the rule, by concern, in the words of the navigation. */
export const SEPARATION_PLACES: Record<SeparationConcern, { words: string; href: string }> = {
  purchasing: { words: 'Settings, Purchases, Approval', href: '/admin/settings/purchases/approval' },
  payments: { words: 'Settings, Payment Voucher', href: '/admin/settings/finance/payment-voucher' },
  petty_cash: { words: 'Settings, Petty Cash', href: '/admin/settings/finance/petty-cash' },
  stock: { words: 'Settings, Inventory, Approvals', href: '/admin/settings/inventory/approvals' },
  receivables: { words: 'Settings, Refunds and credits', href: '/admin/settings/finance/refunds' },
  advances: { words: 'Settings, Advance Payment', href: '/admin/settings/finance/advance-payments' },
};
export const WORKFLOWS_PLACE = { words: 'Approval workflows', href: '/admin/settings/approvals/workflows' } as const;

/** The step in the form that completes "who ___ it". */
export const STEP_VERBS = { approve: 'approves', post: 'posts', book: 'books', decide: 'decides', confirm: 'confirms', pay: 'pays', send: 'sends' } as const;
export type StepVerb = keyof typeof STEP_VERBS;

/** What the server says when it refuses: the same in every service, naming the setting and the workflow. `did` completes "You ___" ("wrote this contract"). */
export function refusalText(did: string, verb: StepVerb, concern: SeparationConcern): string {
  return `You ${did}, so another person must ${verb} it. Turn that rule off under ${SEPARATION_PLACES[concern].words}, or set up an approval workflow for it.`;
}

/** What the screen says in place of the button when another person has to take the step: plain text, for tests and for places that cannot hold a link. */
export function separationNoteText(did: string, verb: StepVerb, concern: SeparationConcern): string {
  return `You ${did}, so another person ${STEP_VERBS[verb]} it. To ${verb} it yourself, turn that on under ${SEPARATION_PLACES[concern].words}, or set up who ${STEP_VERBS[verb]} it under ${WORKFLOWS_PLACE.words}.`;
}

/** What the screen says when the workflow holds the document and its inbox decides it. */
export const HELD_NOTE = 'An approval workflow covers this, so it is decided in the Approvals inbox.';

/** What the screen says while the approvers decide. */
export const WAITING_NOTE = 'Sent to the approvers. It goes ahead once they agree: they decide it in the Approvals inbox, and you take the step again afterwards.';
