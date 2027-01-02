import type { RegisterSpec } from '@/lib/list-register';

export const BRANCH_SPEC = {
  sorts: { newest: 'Newest first', oldest: 'Oldest first', name: 'Name A to Z', code: 'Code A to Z' },
  states: { on: 'Open', off: 'Closed' },
  kinds: {
    independent: 'Acts independently',
    head: 'Head office',
    default: 'Default branch',
    pinned: 'On the map',
    nopin: 'Not on the map yet',
  },
} as const satisfies RegisterSpec;
