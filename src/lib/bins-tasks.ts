/**
 * The rules of warehouse job lists that need no database: the kinds, the states a list goes through, and what state a list is in
 * once its jobs are known. Pure. Design: docs/architecture/bins-and-putaway.md §4.10.
 */

export const TASK_KINDS = ['put_away', 'pick', 'replenish', 'move', 'count'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const isTaskKind = (v: unknown): v is TaskKind => typeof v === 'string' && (TASK_KINDS as readonly string[]).includes(v);

export const TASK_KIND_WORDS: Record<TaskKind, string> = {
  put_away: 'Put away',
  pick: 'Pick',
  replenish: 'Refill',
  move: 'Move',
  count: 'Count',
};

export const TASK_LIST_STATES = ['open', 'assigned', 'in_progress', 'done', 'partly_done', 'cancelled'] as const;
export type TaskListState = (typeof TASK_LIST_STATES)[number];

export const TASK_LIST_STATE_WORDS: Record<TaskListState, string> = {
  open: 'Waiting',
  assigned: 'Given out',
  in_progress: 'Being done',
  done: 'Done',
  partly_done: 'Done in part',
  cancelled: 'Cancelled',
};

export const TASK_STATE_WORDS: Record<string, string> = {
  open: 'To do',
  done: 'Done',
  short: 'Less than asked',
  skipped: 'Set aside',
  cancelled: 'Cancelled',
};

export const SHORT_REASON_WORDS: Record<string, string> = {
  not_found: 'Not found',
  damaged: 'Damaged',
  expired: 'Expired',
  other: 'Other',
};

export const OVERRIDE_REASON_WORDS: Record<string, string> = {
  bin_full: 'The bin is full',
  bin_blocked: 'The bin is blocked',
  closer: 'Another bin is closer',
  wrong_class: 'Does not suit the bin',
  other: 'Other',
};

export interface JobCounts {
  open: number;
  done: number;
  short: number;
  skipped: number;
  cancelled: number;
}

/** The state a list reaches when no job is open, or null while one still is. Done when every job was done; partly done otherwise. */
export function listOutcome(c: JobCounts): 'done' | 'partly_done' | 'cancelled' | null {
  if (c.open > 0) return null;
  if (c.done === 0 && c.short === 0 && c.skipped === 0) return 'cancelled';
  return c.short === 0 && c.skipped === 0 ? 'done' : 'partly_done';
}

export const canCancel = (state: TaskListState): boolean => state === 'open' || state === 'assigned' || state === 'in_progress';

/** Giving a list to someone moves a waiting list to given out; taking it back moves it to waiting. A list being done stays so. */
export function nextStateAfterAssign(state: TaskListState, hasAssignee: boolean): TaskListState {
  if (state === 'in_progress') return state;
  return hasAssignee ? 'assigned' : 'open';
}
