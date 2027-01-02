import type { RegisterSpec } from '@/lib/list-register';

export const DIMENSION_SPEC = {
  sorts: { newest: 'Newest first', oldest: 'Oldest first', code: 'Code A to Z', name: 'Name A to Z' },
  states: { on: 'In use', off: 'Switched off' },
  kinds: { default: 'Default', global: 'Global', shortcut: 'Shortcut', child: 'Under another dimension' },
} as const satisfies RegisterSpec;

export const VALUE_SPEC = {
  sorts: { newest: 'Newest first', oldest: 'Oldest first', code: 'Code A to Z', name: 'Name A to Z' },
  states: { on: 'In use', off: 'Switched off' },
  kinds: { blocked: 'Blocked', child: 'Under another value' },
} as const satisfies RegisterSpec;
