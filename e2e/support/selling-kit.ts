import { expect, type Locator, type Page } from '@playwright/test';
import { open } from './page';

/** Adds one of an item to a sales order, credit sale or sales invoice the way a person does: type in the quick add, pick the result, press Add. */
export async function quickAdd(form: Locator, name: string): Promise<void> {
  const box = form.getByRole('combobox', { name: /Quick add to/ });
  const wanted = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // The catalogue is read when the screen opens; until it arrives the list is empty, so typing again asks again.
  await expect(async () => {
    await box.click();
    await box.fill(name);
    await form.getByRole('option', { name: wanted }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
  await form.getByRole('button', { name: 'Add', exact: true }).click();
}

/** The search box of a register of sales orders, credit sales or sales invoices. */
export const registerSearch = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search' });

/** Opens the screen that makes one new sales order, credit sale or sales invoice, and gives its form. */
export async function openNewDocument(page: Page, listPath: string, title: string): Promise<Locator> {
  await open(page, `${listPath}/new`, title);
  const form = page.getByRole('form', { name: title });
  await expect(form).toBeVisible({ timeout: 30_000 });
  return form;
}

/** From a register, goes to the screen that makes a new document (the link at the top of the list), and gives its form. */
export async function startNewFromList(page: Page, title: string): Promise<Locator> {
  await page.getByRole('link', { name: title, exact: true }).click();
  const form = page.getByRole('form', { name: title });
  await expect(form).toBeVisible({ timeout: 60_000 });
  return form;
}

/** Widens a list from the person's own documents to everyone's (the choice is there only for a person who may see them). */
export async function showEveryone(page: Page): Promise<void> {
  await page.getByText('Everyone', { exact: true }).click();
}

/** Turns a list over to the oldest first or the newest first (the one button beside the search). */
export async function turnListOver(page: Page, to: 'Oldest first' | 'Newest first'): Promise<void> {
  const other = to === 'Oldest first' ? 'Newest first' : 'Oldest first';
  await page.getByRole('button', { name: other, exact: true }).click();
}
