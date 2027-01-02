import { expect, type Locator, type Page } from '@playwright/test';
import { saidIn } from './messages';
import { open } from './page';
import { inMenu } from './row-actions';

const LIST = '/admin/settings/branches';

/** The register's row (a table row or a card) for a branch, by its name. */
export const branchRow = (page: Page, name: string): Locator => page.locator('[data-row]').filter({ hasText: name });

/** Opens the branches list and searches for a code, so only that branch is in view. */
export async function findBranch(page: Page, code: string, name: string): Promise<Locator> {
  await open(page, LIST, 'Branches');
  await page.getByRole('region', { name: 'Find and narrow' }).getByLabel('Search').fill(code);
  const row = branchRow(page, name);
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

/** A branch of the test's own, made on the form's own page so what follows touches nothing else. */
export async function addBranch(page: Page, code: string, name: string): Promise<void> {
  await open(page, `${LIST}/new`, 'New branch');
  const form = page.getByRole('form', { name: 'New branch' });
  await form.getByLabel('Code').fill(code);
  await form.getByLabel('Name').fill(name);
  await form.getByRole('button', { name: 'Add branch' }).click();
  await expect(saidIn(page, `${name} added.`)).toBeVisible({ timeout: 30_000 });
}

/** Opens a branch's edit window from its row. */
export async function editBranch(page: Page, row: Locator, name: string): Promise<Locator> {
  await row.getByRole('button', { name: `Edit: ${name}` }).or(row.getByRole('link', { name })).first().click();
  const form = page.getByRole('form', { name: `Edit ${name}` });
  await expect(form).toBeVisible({ timeout: 30_000 });
  return form;
}

/** Puts a branch on the map by typing the numbers, from its edit window. */
export async function pinBranch(page: Page, code: string, name: string, point: { latitude: number; longitude: number }): Promise<void> {
  const row = await findBranch(page, code, name);
  const form = await editBranch(page, row, name);
  await form.getByLabel('Latitude').fill(String(point.latitude));
  await form.getByLabel('Longitude').fill(String(point.longitude));
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(saidIn(page, `${name} saved.`)).toBeVisible({ timeout: 30_000 });
}

export { inMenu };
