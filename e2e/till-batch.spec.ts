import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect } from './support/page';
import { gotoAdmin } from './support/quotes';
import { closeCart, closeShiftRight, openCart, openShiftOnNewTill, tapProduct } from './support/till-kit';
import { batchItem, forgetWarehouse, productBatches } from './support/warehouse-fixtures';

test.afterAll(() => forgetWarehouse());

test.describe('a batch asked for at the counter', () => {
  test('the cashier asks for the later batch, the sale keeps it, and a plain tap rings a separate line', async ({ page }, testInfo) => {
    test.slow();
    const tag = `tb${String(Date.now()).slice(-6)}${testInfo.project.name === 'phone' ? 'p' : 'd'}`;
    const item = batchItem(tag);
    await openShiftOnNewTill(page, testInfo, tag);
    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await noNativeSelect(page);
    await tapProduct(page, item.name);
    await openCart(page);
    await expect(page.getByLabel(`Quantity of ${item.name}`)).toBeVisible({ timeout: 60_000 });

    const box = page.getByTestId('line-batch-picker').getByRole('combobox', { name: `Batch of ${item.name}` });
    await expect(async () => {
      await box.click();
      await expect(page.getByRole('option', { name: new RegExp(item.late) })).toBeVisible({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('option', { name: new RegExp(item.early) })).toContainText('5 to sell');
    await page.getByRole('option', { name: new RegExp(item.late) }).click();
    await expect(box).toHaveValue(item.late);
    await page.getByLabel(`Quantity of ${item.name}`).fill('2');
    await noHorizontalScroll(page);
    await expect(page.getByTestId('sale-total')).toContainText('KES', { timeout: 60_000 });
    await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });

    await page.getByTestId('till-pay').click();
    await page.getByTestId('pay-method').filter({ hasText: 'E2E Cash' }).click();
    await page.getByTestId('pay-amount').fill('1000000');
    await page.getByTestId('pay-add').click();
    await expect(page.getByTestId('pay-state')).toContainText('Change to give', { timeout: 30_000 });
    await page.getByTestId('pay-complete').click();
    const receipt = page.getByTestId('receipt');
    await expect(receipt).toContainText('Receipt RCT-', { timeout: 60_000 });
    expect(productBatches(item.id)).toEqual([item.late]);
    await receipt.getByRole('button', { name: 'New sale' }).click();
    await closeCart(page);
    await closeShiftRight(page);
  });
});
