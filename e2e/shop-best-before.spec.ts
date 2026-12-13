import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect } from './support/page';
import { batchItem, forgetWarehouse } from './support/warehouse-fixtures';

test.afterAll(() => forgetWarehouse());

/** "12 Mar 2027" said in a way both the test and the browser can match, whatever they call September. */
const datePattern = (iso: string): RegExp => {
  const [y, , d] = iso.split('-');
  return new RegExp(`${String(Number(d))} \\w+ ${y ?? ''}`);
};

test.describe('choosing a best-before date in the web shop', () => {
  test('a shopper chooses the later date, sees it in the cart and the checkout summary, and the shop never shows a batch number', async ({ page }, testInfo) => {
    test.slow();
    const tag = `bb${String(Date.now()).slice(-6)}${testInfo.project.name === 'phone' ? 'p' : 'd'}`;
    const item = batchItem(tag);
    await page.goto(`/product/${item.slug}`);
    await expect(page.getByRole('heading', { name: item.name, level: 1 })).toBeVisible({ timeout: 60_000 });
    const group = page.getByRole('radiogroup', { name: 'Best before' });
    await expect(group).toBeVisible({ timeout: 60_000 });
    await expect(group.getByRole('radio', { name: /As it comes/ })).toHaveAttribute('aria-checked', 'true');
    await expect(group.getByRole('radio')).toHaveCount(3);
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    expect(await page.content()).not.toContain(item.late);
    expect(await page.content()).not.toContain(item.early);

    await group.locator(`[data-best-before="${item.lateOn}"]`).click();
    await expect(group.locator(`[data-best-before="${item.lateOn}"]`)).toHaveAttribute('aria-checked', 'true');
    await expect(group.locator(`[data-best-before="${item.lateOn}"]`)).toContainText('5 available');
    await page.getByRole('button', { name: 'Buy now' }).click();
    await expect(page).toHaveURL(/\/checkout/, { timeout: 60_000 });
    await expect(page.getByText(datePattern(item.lateOn)).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/best before/i).first()).toBeVisible();
    expect(await page.content()).not.toContain(item.late);
    await noHorizontalScroll(page);
  });
});
