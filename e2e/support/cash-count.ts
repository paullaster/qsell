import type { Locator } from '@playwright/test';

/**
 * Counts the cash in a drawer on the shift screens: each kind of note or coin the drawer holds and how many there are. The screen has no
 * list of notes of its own (rule 29), so the test says which it counted.
 */
export async function countCash(form: Locator, kinds: readonly (readonly [value: number, count: number])[]): Promise<void> {
  for (const [n, [value, count]] of kinds.entries()) {
    if (n > 0) await form.getByRole('button', { name: 'Add another kind' }).click();
    await form.getByLabel('Note or coin').nth(n).fill(String(value));
    await form.getByLabel('How many').nth(n).fill(String(count));
  }
}
