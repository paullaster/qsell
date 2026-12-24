import { expect, type Locator, type Page } from '@playwright/test';

/** The delivery note number is written and counting starts: the note is made and its lines come, so every count after this is kept as it is typed. */
export async function startCounting(page: Page, deliveryNote: string): Promise<void> {
  await page.getByLabel('Vendor’s delivery note number').fill(deliveryNote);
  await page.getByRole('button', { name: 'Start counting' }).click();
  await expect(page).toHaveURL(/\/admin\/vendors\/receipts\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(arrived(page)).toBeVisible({ timeout: 60_000 });
}

/** The lines are drawn once for a wide screen and once for a small one; only the one in use is seen. */
export const arrived = (page: Page, line = 0): Locator => page.getByLabel(/^Arrived: /).locator('visible=true').nth(line);
export const refused = (page: Page, line = 0): Locator => page.getByLabel(/^Refused: /).locator('visible=true').nth(line);

/** Opens what is rarely needed on a line (the unit counted in, the bin, the batch, excise stamps). */
export async function openDetails(page: Page, line = 0): Promise<Locator> {
  await page.getByRole('button', { name: /^Details/ }).locator('visible=true').nth(line).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}
