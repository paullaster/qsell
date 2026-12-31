import { expect, test, type Locator, type Page } from '@playwright/test';
import { countCash } from './support/cash-count';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect } from './support/page';
import { gotoAdmin } from './support/quotes';
import { makeProduct } from './support/storefront-fixtures';
import { closeCart, openCart, tapProduct } from './support/till-kit';

/** Types into a picker and takes the first option the server found (the page is drawn before it is wired up, so try until it takes). */
async function pick(page: Page, field: Locator, text: string): Promise<void> {
  await expect(async () => {
    await field.click();
    await field.fill(text);
    await page.getByRole('option', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
}

const amountOf = (text: string): number => Number(/KES\s*([\d,]+\.\d{2})/.exec(text)?.[1]?.replace(/,/g, '') ?? Number.NaN);

test.describe('cash sales at the counter', () => {
  test('a sale is rung up in an open shift: the total is priced by the server, cash is taken with change, the receipt is on the POS series, and the till and the shift report show it', async ({ page }, testInfo) => {
    test.slow();
    const tag = `cs${String(Date.now()).slice(-6)}${testInfo.project.name === 'phone' ? 'p' : 'd'}`;
    const tillName = `Counter ${tag}`;
    const productName = makeProduct(tag);

    // A till, then no sale without a shift.
    await gotoAdmin(page, '/admin/settings/sales/registers', 'Registers');
    await expect(async () => {
      await page.getByRole('button', { name: 'Add a till' }).click();
      await expect(page.getByRole('form', { name: 'Add a till' })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    const add = page.getByRole('form', { name: 'Add a till' });
    await add.getByLabel('Name of the till').fill(tillName);
    await expect(async () => {
      const branch = add.getByRole('combobox', { name: /Branch/ });
      await branch.click();
      await page.getByRole('option').first().click({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await add.getByRole('combobox', { name: /Reason/ }).click();
    await page.getByRole('option').first().click();
    await add.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Till added.')).toBeVisible({ timeout: 30_000 });

    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('no-shift')).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);

    // Open the shift with 5,000 in the drawer.
    await gotoAdmin(page, '/admin/shifts', 'Shifts');
    const open = page.getByRole('form', { name: 'Open a shift' });
    await expect(open).toBeVisible({ timeout: 60_000 });
    await pick(page, open.getByRole('combobox', { name: /Till/ }), tillName);
    await countCash(open, [[1000, 5]]);
    await open.getByRole('button', { name: 'Open shift' }).click();
    await expect(page.getByTestId('shift-notice').filter({ hasText: 'Shift opened.' }).first()).toBeVisible({ timeout: 30_000 });

    // The counter: add the product, see the total the server works out.
    await gotoAdmin(page, '/admin/cash-sales', 'Cash Sales');
    await expect(page.getByTestId('shift-bar')).toContainText(tillName, { timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await tapProduct(page, productName);
    await openCart(page);
    await page.getByLabel(`Quantity of ${productName}`).fill('2');
    await expect(page.getByTestId('sale-total')).toContainText('KES', { timeout: 60_000 });
    await expect(page.getByTestId('till-pay')).toBeEnabled({ timeout: 60_000 });
    const total = amountOf(await page.getByTestId('sale-total').innerText());
    expect(total).toBeGreaterThan(0);

    // Cash that is short is refused on the screen, with the amount; enough cash shows the change.
    await page.getByTestId('till-pay').click();
    await page.getByTestId('pay-method').filter({ hasText: 'E2E Cash' }).click();
    await page.getByTestId('pay-amount').fill('1');
    await page.getByTestId('pay-add').click();
    await expect(page.getByTestId('sale-plan-problem').filter({ hasText: 'The cash is short' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('pay-complete')).toBeDisabled();
    await page.getByTestId('pay-row').getByRole('button', { name: /Remove/ }).click();
    await page.getByTestId('pay-amount').fill('1000000');
    await page.getByTestId('pay-add').click();
    await expect(page.getByTestId('pay-state')).toContainText('Change to give', { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await noNativeSelect(page);
    await page.getByTestId('pay-complete').click();

    // The receipt: on the POS series, with the change, and the sale is in the list.
    const receipt = page.getByTestId('receipt');
    await expect(receipt).toContainText('Receipt RCT-', { timeout: 60_000 });
    await expect(page.getByTestId('receipt-change')).toContainText(/KES\s*999,/);
    await expect(page.getByTestId('sale-row').first()).toContainText('RCT-', { timeout: 30_000 });
    await expect(page.getByTestId('shift-bar')).toContainText('1 sale(s) so far');
    await receipt.getByRole('button', { name: 'New sale' }).click();
    await openCart(page);
    await expect(page.getByTestId('sale-empty')).toBeVisible();
    await closeCart(page);

    // Receipt from the sales list goes straight to the printer: no "Sale complete" window opens on top of the list.
    await page.evaluate(() => { (window as unknown as { printed: number }).printed = 0; window.print = () => { (window as unknown as { printed: number }).printed += 1; }; });
    await page.getByTestId('sale-row').first().getByRole('button', { name: /^Receipt for/ }).click();
    // The server records the printout first, then the dialog is asked for.
    await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed), { timeout: 30_000 }).toBe(1);
    await expect(page.getByTestId('receipt-print')).toHaveCount(1);
    await expect(page.getByTestId('receipt-print').locator('.mark')).toHaveText('ORIGINAL');
    await expect(page.getByTestId('receipt')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.getByTestId('receipt-print')).toHaveCount(0);

    // A return: one of the two comes back, goes back into stock, and the cash is handed back from the shift.
    await page.getByTestId('sale-row').first().getByRole('button', { name: /Return goods from/ }).click();
    const panel = page.getByTestId('return-panel');
    await expect(panel.getByTestId('return-line')).toHaveCount(1, { timeout: 60_000 });
    await panel.getByLabel(/Quantity of .* returned/).fill('1');
    await pick(page, panel.getByRole('combobox', { name: /Why/ }), '');
    await pick(page, panel.getByRole('combobox', { name: /Pay the customer back by/ }), 'E2E Cash');
    await expect(panel.getByTestId('return-total')).toContainText('KES');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await panel.getByRole('button', { name: 'Return and refund' }).click();
    const done = page.getByTestId('return-result');
    await expect(done).toContainText('credited', { timeout: 60_000 });
    await expect(done).toContainText('goods back in stock');
    await expect(done).toContainText('handed back');
    await done.getByRole('button', { name: 'Done' }).click();

    // The return is in the cash sale returns: its goods are back, the refund is paid, and the dates narrow the list.
    await gotoAdmin(page, '/admin/sales-returns/cash', 'Cash sale returns');
    const returned = page.getByTestId('sales-return').first();
    await expect(returned).toContainText('Goods received', { timeout: 60_000 });
    await expect(returned).toContainText('Refunded');
    await expect(returned).toContainText('Back in stock');
    await expect(page.getByTestId('returns-totals')).toContainText('Value credited', { timeout: 30_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await expect(async () => {
      await page.getByLabel('To', { exact: true }).fill('2000-01-31');
      await expect(page.getByLabel('To', { exact: true })).toHaveValue('2000-01-31', { timeout: 2000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByTestId('returns-empty')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Show all dates' }).click();
    await expect(page.getByTestId('sales-return').first()).toBeVisible({ timeout: 30_000 });
    await gotoAdmin(page, '/admin/sales-returns/web', 'Web shop returns');
    await expect(page.getByTestId('sales-return')).toHaveCount(0);

    // The shift's X report shows the cash taken; close it counting exactly what the till should hold.
    await gotoAdmin(page, '/admin/shifts', 'Shifts');
    const x = page.getByTestId('x-report');
    await expect(x).toContainText('Cash sales', { timeout: 60_000 });
    const shouldHold = amountOf((await x.innerText()).split('The till should hold')[1] ?? '');
    expect(shouldHold).toBeLessThan(5000 + total);
    await expect(x).toContainText('Cash handed back for returns');
    const close = page.getByRole('form', { name: 'Close the shift' });
    await close.getByText('I only have a total').click();
    await close.getByLabel('Total counted (KES)').fill(String(shouldHold));
    await close.getByRole('button', { name: 'Close shift' }).click();
    await expect(page.getByTestId('shift-notice').filter({ hasText: 'Shift closed. Z report' }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('z-report')).toContainText('Cash sales');
  });
});
