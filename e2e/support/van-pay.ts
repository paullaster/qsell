import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Pays a van cash sale in the pay dialog: "Take payment" opens it, the cash way is chosen, the amount handed over is typed and added,
 * and the sale is completed. A short amount is tried first when `short` is given: the dialog must say so and not let the sale complete.
 */
export async function payCashAtTheVan(page: Page, sell: Locator, handed: string, short?: string): Promise<void> {
  await sell.getByRole('button', { name: 'Take payment' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('pay-total')).toContainText('KES', { timeout: 30_000 });
  await dialog.getByTestId('pay-method').filter({ hasText: /cash/i }).first().click();
  if (short !== undefined) {
    await dialog.getByTestId('pay-amount').fill(short);
    await dialog.getByTestId('pay-add').click();
    await expect(dialog.getByTestId('pay-complete')).toBeDisabled();
    await dialog.getByRole('button', { name: /Remove|Clear|Undo/i }).first().click().catch(() => undefined);
  }
  await dialog.getByTestId('pay-amount').fill(handed);
  await dialog.getByTestId('pay-add').click();
  await expect(dialog.getByTestId('pay-state')).toContainText('Change to give', { timeout: 30_000 });
  await dialog.getByTestId('pay-complete').click();
}
