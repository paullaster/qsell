import { expect, test, type Locator, type Page } from '@playwright/test';
import { resultIn, saidIn } from './support/messages';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect } from './support/page';
import { gotoAdmin } from './support/quotes';
import { receivedTool } from './support/received-fixtures';
import { makeProduct } from './support/storefront-fixtures';
import { amountOf, closeCart, closeShiftRight, openCart, openShiftOnNewTill, tapProduct } from './support/till-kit';

/** Chooses an option of a picker once its list has loaded (the page is drawn before it is wired up, so try until it takes). */
async function choose(page: Page, field: Locator, option: RegExp): Promise<void> {
  await expect(async () => {
    await field.click();
    await page.getByRole('option', { name: option }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
}

/** The cash sales card on the settings page (the sidebar has a list item of the same name, so the card is the one with its Change button). */
const cashSaleCard = (page: Page): Locator => page.getByRole('listitem').filter({ hasText: 'Cash sales' }).filter({ has: page.getByRole('button', { name: /^Change Cash sales/ }) }).first();

/** Opens the cash sale settings card and returns its form. */
async function openCashSaleSettings(page: Page): Promise<Locator> {
  await gotoAdmin(page, '/admin/settings/selling-documents', 'Selling documents');
  const form = page.getByRole('form', { name: /^Change Cash sales/ });
  // A click before the page has hydrated is lost, so it is repeated until the form opens.
  await expect(async () => {
    await cashSaleCard(page).getByRole('button', { name: /^Change Cash sales/ }).click({ timeout: 5_000 });
    await expect(form).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000 });
  return form;
}

async function saveWithReason(page: Page, form: Locator): Promise<void> {
  await form.getByRole('combobox', { name: /Reason/ }).click();
  await page.getByRole('option').first().click();
  await form.getByRole('button', { name: 'Save' }).click();
}

/** Puts the cash sales selling settings back to how they were built in, so the other specs sell at list. */
async function putCashSaleSettingsBack(page: Page): Promise<void> {
  const last = await openCashSaleSettings(page);
  await last.getByRole('combobox', { name: /Reason/ }).click();
  await page.getByRole('option').first().click();
  await last.getByRole('button', { name: /^Put .* back to how it was built in/ }).click();
  await last.getByRole('button', { name: /^Confirm: Put / }).click();
  await expect(page.getByText('Put back to how it was built in.')).toBeVisible({ timeout: 30_000 });
}

/** The Save button of the card that sets how the counter is shown. The receipt heading card on the same screen has its own Save. */
const tillSave = (page: Page): Locator =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'How the counter is shown' }) })
    .getByRole('button', { name: 'Save', exact: true });

test.describe('the till screen', () => {
  test('products are tiles: tapping adds and counts, a sale is held and brought back, a payment is split with a number pad, and the receipt shows the change', async ({ page }, testInfo) => {
    test.slow();
    const tag = `tl${String(Date.now()).slice(-6)}`;
    const first = makeProduct(`${tag}a`);
    const second = makeProduct(`${tag}b`);
    const tillName = await openShiftOnNewTill(page, testInfo, tag);

    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('shift-bar')).toContainText(tillName, { timeout: 60_000 });
    await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // Tapping a tile adds it; tapping again adds one more, and the tile says how many are in the sale.
    await tapProduct(page, first);
    await page.getByTestId('till-tile').filter({ hasText: first }).first().click();
    await expect(page.getByTestId('tile-count').first()).toHaveText('2');
    await openCart(page);
    await expect(page.getByTestId('sale-line')).toHaveCount(1);
    await expect(page.getByLabel(`Quantity of ${first}`)).toHaveValue('2');
    await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
    const priceOfTwo = amountOf(await page.getByTestId('sale-total').innerText());
    await page.getByRole('button', { name: `One more ${first}` }).click();
    await expect(page.getByLabel(`Quantity of ${first}`)).toHaveValue('3');
    await page.getByRole('button', { name: `One less ${first}` }).click();
    await expect(page.getByLabel(`Quantity of ${first}`)).toHaveValue('2');

    // Hold it, serve someone else, and bring it back; a held sale cannot be brought back over another.
    const heldButton = page.getByTestId('till-held-button').or(page.getByTestId('till-held-bar')).first();
    // With the sale sheet open on a phone, the sheet's own button is the one in reach.
    const openHeld = async () => {
      const sheet = page.getByRole('dialog', { name: 'The sale' });
      if (await sheet.isVisible()) await sheet.getByTestId('till-held-button').click();
      else await heldButton.click();
    };
    await page.getByRole('button', { name: /^Hold/ }).click();
    await closeCart(page);
    await expect(heldButton).toContainText('1', { timeout: 30_000 });
    await tapProduct(page, second);
    await openCart(page);
    await openHeld();
    await page.getByRole('button', { name: /Bring back/ }).click();
    await expect(resultIn(page.getByRole('dialog', { name: 'Sales on hold' }), 'alert').filter({ hasText: 'Finish or put aside' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTestId('till-clear').click();
    await openCart(page);
    await expect(page.getByTestId('sale-empty')).toBeVisible();
    await openHeld();
    await expect(page.getByTestId('held-row')).toHaveCount(1);
    await page.getByRole('button', { name: /Bring back/ }).click();
    await expect(page.getByTestId('sale-line')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByLabel(`Quantity of ${first}`)).toHaveValue('2');
    await expect(page.getByTestId('till-held-button')).not.toContainText('1');
    await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
    expect(amountOf(await page.getByTestId('sale-total').innerText())).toBe(priceOfTwo);

    // Pay: 100 in cash from the number pad, the rest by M-Pesa with its code; the change is nil and the sale completes.
    await page.getByTestId('till-pay').click();
    await expect(page.getByTestId('pay-total')).toContainText('KES');
    await page.getByTestId('pay-method').filter({ hasText: 'E2E Cash' }).click();
    for (const key of ['1', '00']) await page.getByRole('group', { name: 'Number pad' }).getByRole('button', { name: key, exact: true }).click();
    await expect(page.getByTestId('pay-amount')).toHaveValue('100');
    await page.getByTestId('pay-add').click();
    await expect(page.getByTestId('pay-state')).toContainText('Still to pay');
    // M-Pesa is never taken on a typed code: the payment Safaricom confirmed is picked from what came in.
    const payer = `Payer ${tag}`;
    const sent = receivedTool('pay', (priceOfTwo - 100).toFixed(2), payer);
    await page.getByTestId('pay-method').filter({ hasText: 'M-Pesa' }).click();
    await expect(page.getByTestId('pay-full')).toHaveCount(0);
    await page.getByTestId('received-item').filter({ hasText: payer }).click({ timeout: 30_000 });
    await expect(page.getByTestId('payment-confirmed')).toContainText(payer);
    await expect(page.getByTestId('pay-state')).toContainText('Paid in full');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await page.getByTestId('pay-complete').click();
    const receipt = page.getByTestId('receipt');
    await expect(receipt).toContainText('Receipt RCT-', { timeout: 60_000 });
    await expect(receipt).toContainText('M-Pesa');
    await expect(page.getByTestId('receipt-change')).toContainText('0.00');
    expect(receivedTool('state', sent.code)).toMatchObject({ state: 'consumed', consumedType: 'counter_sale' });
    // What is printed is its own slip: the shop, the items and the total, not the page.
    const slip = page.getByTestId('receipt-print');
    await expect(slip).toHaveCount(1);
    await expect(slip).toContainText('TOTAL');
    await expect(slip.locator('.row')).not.toHaveCount(0);
    await receipt.getByRole('button', { name: 'New sale' }).click();
    await closeCart(page);
    await expect(page.getByTestId('shift-bar')).toContainText('1 sale(s) so far', { timeout: 30_000 });

    await closeShiftRight(page);
  });

  test('the full-screen setting gives the whole screen to the till, with its own top bar and an Exit, and can be set back', async ({ page }, testInfo) => {
    test.slow();
    const tag = `fs${String(Date.now()).slice(-6)}`;
    await openShiftOnNewTill(page, testInfo, tag);

    await gotoAdmin(page, '/admin/settings/sales/cash-sales', 'Cash Sales');
    await noNativeSelect(page);
    const choose = async (label: string) => {
      await expect(async () => {
        await page.locator('label', { hasText: label }).click({ timeout: 3000 });
        const save = tillSave(page);
        await expect(save).toBeEnabled({ timeout: 3000 });
        await save.click();
        await expect(page.getByText(/Saved\. Tills show this/)).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 60_000 });
    };
    await choose('Full-screen till');

    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('till-fullscreen')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('till-exit')).toBeVisible();
    await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await page.getByTestId('till-sales-button').click();
    await expect(page.getByRole('dialog', { name: 'Sales' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTestId('till-exit').click();
    await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });

    await gotoAdmin(page, '/admin/settings/sales/cash-sales', 'Cash Sales');
    await choose('Inside the admin page');
    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('till-inline')).toBeVisible({ timeout: 60_000 });

    await closeShiftRight(page);
  });

  test('a person who may change prices can type a new price for an item in the sale, and go back to the list price', async ({ page }, testInfo) => {
    test.slow();
    const tag = `pr${String(Date.now()).slice(-6)}`;
    const item = makeProduct(`${tag}a`);
    await openShiftOnNewTill(page, testInfo, tag);
    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });
    await tapProduct(page, item);
    await openCart(page);
    await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
    const listed = amountOf(await page.getByTestId('sale-total').innerText());

    await page.getByTestId('price-edit').click();
    await page.getByTestId('price-input').fill('1.00');
    await page.getByTestId('price-apply').click();
    await expect(page.getByTestId('sale-total')).toContainText('1.00', { timeout: 30_000 });
    await expect(page.getByTestId('price-edit')).toContainText('price changed');

    await page.getByTestId('price-reset').click();
    await expect(page.getByTestId('sale-total')).toContainText(listed.toFixed(2), { timeout: 30_000 });
    await expect(page.getByTestId('price-edit')).not.toContainText('price changed');
    await page.getByTestId('till-clear').click();
    await closeCart(page);
    await closeShiftRight(page);
  });
  test('a discount can be typed at the till only where the company has allowed it, by the branch, and it takes the price down', async ({ page }, testInfo) => {
    test.setTimeout(360_000);
    const tag = `dc${String(Date.now()).slice(-6)}`;
    const item = makeProduct(`${tag}a`);

    // The company chooses where staff may offer a discount: choosing "only some branches" needs at least one.
    const form = await openCashSaleSettings(page);
    try {
      await choose(page, form.getByRole('combobox', { name: 'Discount typed by staff' }), /Only at the branches chosen/);
      await expect(form.getByTestId('discount-branches')).toBeVisible();
      await saveWithReason(page, form);
      await expect(resultIn(form, 'alert').filter({ hasText: 'Choose at least one branch' })).toBeVisible();
      await choose(page, form.getByRole('combobox', { name: 'Add a branch where a discount may be offered' }), /./);
      await expect(form.getByRole('list', { name: 'Branches where a discount may be offered' }).getByRole('listitem')).toHaveCount(1);
      await noNativeSelect(page);
      await noHorizontalScroll(page);
      await saveWithReason(page, form);
      await expect(page.getByText('Saved. It applies to the next document.')).toBeVisible({ timeout: 30_000 });
      await expect(cashSaleCard(page)).toContainText('Discount offered at');

      // Offered at every branch: the till shows the discount input.
      const again = await openCashSaleSettings(page);
      await choose(page, again.getByRole('combobox', { name: 'Discount typed by staff' }), /At every branch/);
      await expect(again.getByTestId('discount-branches')).toHaveCount(0);
      await saveWithReason(page, again);
      await expect(page.getByText('Saved. It applies to the next document.')).toBeVisible({ timeout: 30_000 });

      await openShiftOnNewTill(page, testInfo, tag);
      await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
      await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });
      await tapProduct(page, item);
      await openCart(page);
      await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
      const listed = amountOf(await page.getByTestId('sale-total').innerText());

      await page.getByTestId('discount-edit').click();
      await page.getByTestId('discount-input').fill('150');
      await page.getByTestId('discount-apply').click();
      await expect(saidIn(page.getByTestId('discount-form'), 'percentage above 0 and under 100')).toBeVisible();
      await page.getByTestId('discount-input').fill('10');
      await page.getByTestId('discount-apply').click();
      await expect(page.getByTestId('discount-edit')).toContainText('10% off');
      await expect.poll(async () => amountOf(await page.getByTestId('sale-total').innerText()), { timeout: 30_000 }).toBeCloseTo(listed * 0.9, 1);

      await page.getByTestId('discount-remove').click();
      await expect(page.getByTestId('discount-edit')).not.toContainText('off');
      await expect.poll(async () => amountOf(await page.getByTestId('sale-total').innerText()), { timeout: 30_000 }).toBeCloseTo(listed, 1);
      await noHorizontalScroll(page);
      await page.getByTestId('till-clear').click();
      await closeCart(page);
      await closeShiftRight(page);
    } finally {
      // Back to nobody offering a discount, so the other specs sell at list.
      await putCashSaleSettingsBack(page);
    }
  });
  test('a discount shows on the receipt only as the company chose: not at all, one total at the end, or under each item', async ({ page }, testInfo) => {
    test.setTimeout(420_000);
    const tag = `rd${String(Date.now()).slice(-6)}`;
    const item = makeProduct(`${tag}a`);
    const setReceipt = async (label: string) => {
      await gotoAdmin(page, '/admin/settings/sales/cash-sales', 'Cash Sales');
      await noNativeSelect(page);
      await expect(async () => {
        await page.locator('label', { hasText: label }).click({ timeout: 3000 });
        const save = tillSave(page);
        if (await save.isEnabled()) await save.click();
        await expect(page.getByText(/Saved\. Tills show this/).or(page.getByText(/receipts show/)).first()).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 60_000 });
    };
    const sellDiscounted = async () => {
      await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
      await expect(page.getByTestId('till-tile').first()).toBeVisible({ timeout: 60_000 });
      await tapProduct(page, item);
      await openCart(page);
      await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
      await page.getByTestId('discount-edit').click();
      await page.getByTestId('discount-input').fill('10');
      await page.getByTestId('discount-apply').click();
      await expect(page.getByTestId('discount-edit')).toContainText('10% off');
      await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 30_000 });
      await page.getByTestId('till-pay').click();
      await page.getByTestId('pay-method').filter({ hasText: /^E2E Cash$/ }).click();
      await page.getByTestId('quick-cash').getByRole('button').first().click();
      await expect(page.getByTestId('pay-state')).toContainText('Paid in full');
      await page.getByTestId('pay-complete').click();
      await expect(page.getByTestId('receipt')).toContainText('Receipt RCT-', { timeout: 60_000 });
    };
    const finish = async () => {
      await page.getByTestId('receipt').getByRole('button', { name: 'New sale' }).click();
      await closeCart(page);
    };

    const form = await openCashSaleSettings(page);
    try {
      await choose(page, form.getByRole('combobox', { name: 'Discount typed by staff' }), /At every branch/);
      await saveWithReason(page, form);
      await expect(page.getByText('Saved. It applies to the next document.')).toBeVisible({ timeout: 30_000 });
      await openShiftOnNewTill(page, testInfo, tag);

      // As built in: only the price charged.
      await sellDiscounted();
      await expect(page.getByTestId('receipt-discount')).toHaveCount(0);
      await expect(page.getByTestId('receipt-print')).not.toContainText('Discount');
      await finish();

      // One total near the end.
      await setReceipt('Total discount at the end');
      await sellDiscounted();
      await expect(page.getByTestId('receipt-discount')).toContainText('You saved');
      await expect(page.getByTestId('receipt-total-discount')).toContainText('Discount');
      await expect(page.getByTestId('receipt-line-discount')).toHaveCount(0);
      await finish();

      // Under each item.
      await setReceipt('Discount on each item');
      await sellDiscounted();
      await expect(page.getByTestId('receipt-line-discount')).toHaveCount(1);
      await expect(page.getByTestId('receipt-total-discount')).toHaveCount(0);
      await noHorizontalScroll(page);
      await finish();
      await closeShiftRight(page);
    } finally {
      await setReceipt('Price charged only');
      await putCashSaleSettingsBack(page);
    }
  });
});
