import { expect, type Locator } from '@playwright/test';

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
