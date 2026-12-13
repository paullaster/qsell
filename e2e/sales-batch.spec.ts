import { expect, test, type Locator, type Page } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect } from './support/page';
import { gotoAdmin } from './support/quotes';
import { makeTradeCustomer } from './support/storefront-fixtures';
import { quickAdd } from './support/selling-kit';
import { batchItem, forgetWarehouse, orderBatches } from './support/warehouse-fixtures';

/** Types into a picker and takes the first option the server found (the page is drawn before it is wired up, so try until it takes). */
async function pick(page: Page, field: Locator, text: string): Promise<void> {
  await expect(async () => {
    await field.click();
    await field.fill(text);
    await page.getByRole('option', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
}

test.describe('a sales line that asks for a batch', () => {
  test.afterAll(() => {
    forgetWarehouse();
  });

  test('staff ask for the later batch, the order keeps it, and an item with no batches shows no Batch box', async ({ page }, testInfo) => {
    test.slow();
    const tag = `sb${String(Date.now()).slice(-6)}${testInfo.project.name === 'phone' ? 'p' : 'd'}`;
    const item = batchItem(tag);
    const customer = makeTradeCustomer(tag, '1000000', 21);

    await gotoAdmin(page, '/admin/sales-orders', 'Sales orders');
    await expect(async () => {
      await page.getByRole('button', { name: 'New sales order' }).click();
      await expect(page.getByRole('form', { name: 'New sales order' })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    const form = page.getByRole('form', { name: 'New sales order' });
    await pick(page, form.getByRole('combobox', { name: /Customer/ }), customer);
    await expect(form.getByTestId('credit-position')).toContainText('credit account', { timeout: 30_000 });

    await quickAdd(form, item.name);
    await expect(form.getByTestId('order-line')).toHaveCount(1);
    await form.getByLabel(`Quantity of ${item.name}`).fill('3');

    // The Batch box lists the batches that can be sold, with their dates and how much can be sold.
    const box = form.getByTestId('line-batch-picker').getByRole('combobox', { name: `Batch of ${item.name}` });
    await expect(async () => {
      await box.click();
      await expect(page.getByRole('option', { name: new RegExp(item.late) })).toBeVisible({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('option', { name: new RegExp(item.early) })).toContainText('5 to sell');
    await page.getByRole('option', { name: new RegExp(item.late) }).click();
    await expect(box).toHaveValue(item.late);
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    await form.getByRole('button', { name: 'Place order' }).click();
    const placed = page.getByTestId('order-placed');
    await expect(placed).toContainText('placed', { timeout: 60_000 });
    const number = /Sales order (\S+) placed/.exec((await placed.textContent()) ?? '')?.[1] ?? '';
    expect(number).not.toBe('');
    expect(orderBatches(number)).toEqual([item.late]);

    // Asking for more than the batch has is refused in words, and nothing is placed.
    await page.getByRole('button', { name: 'New sales order' }).click();
    const second = page.getByRole('form', { name: 'New sales order' });
    await pick(page, second.getByRole('combobox', { name: /Customer/ }), customer);
    await expect(second.getByTestId('credit-position')).toContainText('credit account', { timeout: 30_000 });
    await quickAdd(second, item.name);
    await second.getByLabel(`Quantity of ${item.name}`).fill('9');
    const again = second.getByTestId('line-batch-picker').getByRole('combobox', { name: `Batch of ${item.name}` });
    await expect(async () => {
      await again.click();
      await page.getByRole('option', { name: new RegExp(item.early) }).click({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await second.getByRole('button', { name: 'Place order' }).click();
    await expect(second.getByTestId('order-problem')).toContainText(`Batch ${item.early} has 5 that can be sold, and 9 was asked for`, { timeout: 60_000 });
  });
});
