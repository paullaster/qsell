import type { WorkflowFilter } from './config-service';

export const str = (v: unknown, max = 100): string => (typeof v === 'string' ? v.slice(0, max) : '');
const SORTS = ['newest', 'oldest', 'code', 'name'] as const;

/** What a person asked of the list, read again here: nothing sent from the screen is believed. */
export function readWorkflowFilter(input: unknown): WorkflowFilter {
  const raw = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const sort = SORTS.find((x) => x === raw.sort);
  const branch = str(raw.branchId, 40);
  return {
    query: str(raw.query),
    cursor: typeof raw.cursor === 'string' ? raw.cursor.slice(0, 400) : null,
    module: str(raw.module, 60),
    trigger: str(raw.trigger, 80),
    status: ['draft', 'enabled', 'disabled', 'retired'].includes(str(raw.status, 20)) ? str(raw.status, 20) : '',
    branchId: /^[0-9a-f-]{36}$/i.test(branch) ? branch : '',
    unpublished: raw.unpublished === true,
    ...(sort === undefined ? {} : { sort }),
  };
}
