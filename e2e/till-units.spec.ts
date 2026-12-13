import { expect, test } from '@playwright/test';
import { openShiftOnNewTill, openCart, sellOtherUnits } from './support/till-kit';
import { noHorizontalScroll, noInnerHorizontalScroll, open } from './support/page';

test.describe('units at the till', () => {
  test('sells pieces only until the setting is turned on', async ({ page }, testInfo) => {
    test.slow();
    await sellOtherUnits(page, false);
    await open(page, '/admin/cash-sales', 'Cash Sales');
    const noShift = page.getByTestId('no-shift');
    await expect(noShift.or(page.getByTestId('shift-bar'))).toBeVisible({ timeout: 60_000 });
    if (await noShift.isVisible()) {
      await openShiftOnNewTill(page, testInfo, 'uf');
      await open(page, '/admin/cash-sales', 'Cash Sales');
    }
    await expect(page.getByTestId('shift-bar')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('till-search').fill('Salt 500g');
    await expect(page.getByTestId('till-tile').filter({ hasText: 'Salt 500g' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('tile-units')).toHaveCount(0);
    await noHorizontalScroll(page);
  });

  test('rings an item up by the box from its tile, and changes the line back to pieces', async ({ page }, testInfo) => {
    test.slow();
    await sellOtherUnits(page, true);
    await open(page, '/admin/cash-sales', 'Cash Sales');
    const noShift = page.getByTestId('no-shift');
    await expect(noShift.or(page.getByTestId('shift-bar'))).toBeVisible({ timeout: 60_000 });
    if (await noShift.isVisible()) {
      await openShiftOnNewTill(page, testInfo, 'un');
      await open(page, '/admin/cash-sales', 'Cash Sales');
    }
    await expect(page.getByTestId('shift-bar')).toBeVisible({ timeout: 60_000 });

    await page.getByTestId('till-search').fill('Salt 500g');
    const units = page.getByRole('group', { name: 'Sell Salt 500g by the' });
    await expect(units).toBeVisible({ timeout: 60_000 });
    await expect(units.getByRole('button')).toContainText('of 12');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    await units.getByRole('button', { name: /^Add one .* of 12 of Salt 500g/ }).click();
    await openCart(page);
    const cart = page.getByTestId('till-cart');
    const line = cart.getByTestId('sale-line');
    const choice = line.getByRole('group', { name: 'Unit of Salt 500g' });
    await expect(choice.getByRole('button', { pressed: true })).toContainText('of 12', { timeout: 30_000 });
    const total = page.getByTestId('sale-total');
    await expect(total).toContainText('KES', { timeout: 60_000 });
    const asBox = await total.innerText();

    // The same line back in pieces: one piece, at the piece price.
    await choice.getByRole('button').first().click();
    await expect(choice.getByRole('button', { pressed: true })).not.toContainText('of 12', { timeout: 30_000 });
    await expect(line).toContainText('each');
    await expect(total).toContainText('50.00', { timeout: 60_000 });
    expect(asBox).not.toBe(await total.innerText());

    // And a box again.
    await choice.getByRole('button', { name: /of 12/ }).click();
    await expect(choice.getByRole('button', { pressed: true })).toContainText('of 12', { timeout: 30_000 });
    await expect(total).toHaveText(asBox, { timeout: 60_000 });
    await noHorizontalScroll(page);
    await sellOtherUnits(page, false);
  });
});
