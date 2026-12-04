/**
 * Which product belongs in which bin: the rules that need no database. A pick face is the forward bin orders are picked from, with a
 * minimum that asks for a refill and a maximum it is filled to. A default bin is where a product's receipts go when no rule says
 * otherwise. A preferred bin is a hint. Design: docs/architecture/bins-and-putaway.md §4.5.
 */

export const ASSIGNMENT_ROLES = ['pick_face', 'default', 'preferred'] as const;
export type AssignmentRole = (typeof ASSIGNMENT_ROLES)[number];

export const ASSIGNMENT_ROLE_WORDS: Record<AssignmentRole, string> = {
  pick_face: 'Pick face',
  default: 'Default bin',
  preferred: 'Preferred bin',
};

export const ASSIGNMENT_ROLE_HINTS: Record<AssignmentRole, string> = {
  pick_face: 'Orders are picked from here, and it is refilled from the reserve',
  default: 'Where this product goes when it is received, if no rule says otherwise',
  preferred: 'A hint for where to put it; other bins may be used',
};

export const isAssignmentRole = (v: unknown): v is AssignmentRole =>
  typeof v === 'string' && (ASSIGNMENT_ROLES as readonly string[]).includes(v);

export interface AssignmentInput {
  role: unknown;
  minQuantity?: unknown;
  maxQuantity?: unknown;
  fixed?: unknown;
}

export interface CheckedAssignment {
  role: AssignmentRole;
  minQuantity: number | null;
  maxQuantity: number | null;
  fixed: boolean;
}

const MOST = 1_000_000_000;

const amount = (value: unknown): { ok: true; value: number | null } | { ok: false } => {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > MOST) return { ok: false };
  return { ok: true, value: Math.round(n * 1000) / 1000 };
};

/** Checks an assignment as typed. A pick face needs both numbers, because a refill needs a level to start at and a level to fill to. */
export function checkAssignment(
  input: AssignmentInput,
): { ok: true; assignment: CheckedAssignment } | { ok: false; error: string } {
  if (!isAssignmentRole(input.role))
    return { ok: false, error: 'Choose what the bin is for this product.' };
  const min = amount(input.minQuantity);
  const max = amount(input.maxQuantity);
  if (!min.ok)
    return { ok: false, error: 'The minimum is a number of zero or more, or left empty.' };
  if (!max.ok || max.value === 0)
    return { ok: false, error: 'The maximum is a number above zero, or left empty.' };
  if (input.role === 'pick_face') {
    if (min.value === null || max.value === null)
      return {
        ok: false,
        error: 'A pick face needs a minimum, to ask for a refill, and a maximum, to fill it to.',
      };
  } else if (min.value !== null || max.value !== null) {
    return {
      ok: false,
      error: `A ${ASSIGNMENT_ROLE_WORDS[input.role].toLowerCase()} has no minimum or maximum. Leave them empty.`,
    };
  }
  if (min.value !== null && max.value !== null && min.value > max.value)
    return { ok: false, error: 'The minimum cannot be more than the maximum.' };
  const fixed = input.fixed === undefined ? input.role === 'pick_face' : input.fixed;
  if (typeof fixed !== 'boolean')
    return { ok: false, error: 'Say whether the bin stays assigned when it is empty.' };
  return {
    ok: true,
    assignment: {
      role: input.role,
      minQuantity: min.value,
      maxQuantity: max.value,
      fixed: input.role === 'pick_face' && fixed,
    },
  };
}
