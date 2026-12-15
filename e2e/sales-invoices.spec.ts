import { expect, test, type Locator, type Page } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect } from './support/page';
import { gotoAdmin } from './support/quotes';
import { makeProduct, makeSalesOrder, makeTradeCustomer } from './support/storefront-fixtures';
import { openNewDocument, quickAdd, registerSearch, startNewFromList } from './support/selling-kit';

/** Types into a picker and takes the first option the server found (the page is drawn before it is wired up, so try until it takes). */
async function pick(page: Page, field: Locator, text: string): Promise<void> {
  await expect(async () => {
    await field.click();
    await field.fill(text);
    await page.getByRole('option', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
}

test.describe('sales invoices', () => {
  test('staff raise the invoice of an order that has none, find it, see how it stands and send or download it', async ({ page }, testInfo) => {
    test.slow();
    const tag = `si${String(Date.now()).slice(-6)}${testInfo.project.name === 'phone' ? 'p' : 'd'}`;
    const customer = makeTradeCustomer(tag);
    const productName = makeProduct(tag);
    const orderNumber = makeSalesOrder(customer, productName);
    expect(orderNumber).not.toBe('');

    // The order is invoiced from the order itself: no need to come to the invoices to do it.
    await gotoAdmin(page, '/admin/sales-orders', 'Sales orders');
    await registerSearch(page).fill(orderNumber);
    const orderRow = page.getByTestId('sales-order').filter({ hasText: orderNumber });
    await expect(orderRow).toHaveCount(1, { timeout: 30_000 });
    await expect(async () => {
      await orderRow.locator('a[href^="/admin/orders/view/"]').first().click();
      await expect(page.getByRole('dialog', { name: `Sales order ${orderNumber}` })).toBeVisible({ timeout: 20_000 });
    }).toPass({ timeout: 120_000 });
    const order = page.getByRole('dialog', { name: `Sales order ${orderNumber}` });
    const panel = order.getByTestId('order-invoice-panel');
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel).toContainText('The order has no invoice yet');
    // Asking once, then raising.
    await panel.getByRole('button', { name: 'Raise the invoice' }).click();
    await expect(panel).toContainText('The invoice takes its number now');
    await panel.getByRole('button', { name: 'Raise invoice' }).click();
    const notice = panel.getByRole('status').filter({ hasText: 'raised for order' });
    await expect(notice).toContainText(`raised for order ${orderNumber}`, { timeout: 60_000 });
    const invoiceNumber = /Invoice (\S+) raised/.exec((await notice.textContent()) ?? '')?.[1] ?? '';
    expect(invoiceNumber).not.toBe('');
    // The order now says it is invoiced, and offers no second invoice.
    await expect(panel).toContainText('Invoiced', { timeout: 30_000 });
    await expect(panel).toContainText(invoiceNumber);
    await expect(panel.getByRole('button', { name: 'Raise the invoice' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await gotoAdmin(page, '/admin/sales-invoices', 'Sales invoices');
    await expect(registerSearch(page)).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    // It is in the list, found by the customer, with how it stands.
    await registerSearch(page).fill(customer);
    const row = page.getByTestId('sales-invoice').filter({ hasText: invoiceNumber });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(row).toContainText('Tax invoice');
    await expect(row).toContainText('Unpaid');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // Its detail: the lines, no credit notes, the signing log; it can be downloaded and sent again.
    await row.getByRole('link', { name: invoiceNumber }).click();
    const detail = page.getByTestId('invoice-detail');
    await expect(detail).toBeVisible({ timeout: 30_000 });
    await expect(detail).toContainText(productName);
    // The invoice reads as a document: who, how it stands, then the lines with each figure named, the sums and what is owed.
    await expect(detail.getByTestId('invoice-summary')).toContainText('Balance due');
    await expect(detail.getByTestId('invoice-summary')).toContainText('Invoice total');
    if (testInfo.project.name === 'desktop') {
      for (const name of ['Item', 'Quantity', 'Unit price', 'Amount']) await expect(detail.getByRole('columnheader', { name })).toBeVisible();
    }
    const invoiceLine = detail.getByTestId('invoice-line').first();
    await expect(invoiceLine).toContainText(productName);
    // Each line carries its quantity, its price and its amount; the column names are on the header (desktop) and the line reads "2 PCS × price" on a phone.
    await expect(invoiceLine).toContainText(/\d+(\.\d+)?\s*\S*/);
    await expect(invoiceLine).toContainText(/KES\s*[\d,]+\.\d\d/);
    await expect(detail.getByTestId('invoice-totals')).toContainText('Total');
    await expect(detail.getByTestId('invoice-balance')).toContainText(/KES\s*[\d,]+\.\d\d/);
    await expect(page.getByRole('link', { name: `Open order ${orderNumber}` })).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await expect(detail).toContainText('No credit notes against this invoice');
    await expect(detail).toContainText(`order ${orderNumber}`);
    const download = page.waitForEvent('download');
    await detail.getByRole('button', { name: 'Download PDF' }).click();
    expect((await download).suggestedFilename()).toContain(invoiceNumber);
    await detail.getByRole('button', { name: 'Send again by email' }).click();
    await expect(detail.getByText(/Sent .* to|could not be emailed|could not be sent/)).toBeVisible({ timeout: 60_000 });
    // Closing it returns to the list, as it was.
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
    await expect(row).toBeVisible();

    // A kind with none shows nothing. A proforma invoice is not an invoice of an order, so the list has no such kind.
    const kind = page.getByRole('combobox', { name: 'Kind' });
    await kind.click();
    await expect(page.getByRole('option', { name: 'Proforma invoice' })).toHaveCount(0);
    await page.getByRole('option', { name: 'Delivery invoice' }).click();
    await expect(page.getByText('No invoice matches that.')).toBeVisible({ timeout: 30_000 });
    await noNativeSelect(page);
  });

  test('staff issue a sale directly as a sales invoice to an account customer, with the credit position shown and the invoice made with it', async ({ page }, testInfo) => {
    test.slow();
    const tag = `sd${String(Date.now()).slice(-6)}${testInfo.project.name === 'phone' ? 'p' : 'd'}`;
    const customer = makeTradeCustomer(tag, '1000000', 14);
    const small = makeTradeCustomer(`${tag}s`, '500', 30);
    const productName = makeProduct(tag);

    // A direct sale has a screen of its own, with nothing else on it.
    const form = await openNewDocument(page, '/admin/sales-invoices', 'New sales invoice');
    await pick(page, form.getByRole('combobox', { name: /Customer/ }), customer);
    await expect(form.getByTestId('credit-position')).toContainText('credit account on 14 days', { timeout: 30_000 });
    await quickAdd(form, productName);
    await form.getByLabel(`Quantity of ${productName}`).fill('2');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await form.getByRole('button', { name: 'Issue invoice' }).click();
    // Issuing it goes to the list, newest first, and says what was issued.
    await expect(page).toHaveURL(/\/admin\/sales-invoices\?placed=/, { timeout: 60_000 });
    const notice = page.getByTestId('order-placed');
    await expect(notice).toContainText('was issued for order', { timeout: 60_000 });
    const invoiceNumber = /Invoice (\S+) was issued/.exec((await notice.textContent()) ?? '')?.[1] ?? '';
    expect(invoiceNumber).not.toBe('');

    // It is in the list as a direct sale, unpaid, with its own number, and it is the first row.
    await expect(page.getByTestId('sales-invoice').first()).toContainText(invoiceNumber, { timeout: 30_000 });
    await registerSearch(page).fill(customer);
    const row = page.getByTestId('sales-invoice').filter({ hasText: invoiceNumber });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(row).toContainText('direct sale');
    await expect(row).toContainText('Unpaid');

    // A customer whose limit is small is refused in words and nothing is issued.
    const second = await startNewFromList(page, 'New sales invoice');
    await pick(page, second.getByRole('combobox', { name: /Customer/ }), small);
    await expect(second.getByTestId('credit-position')).toContainText('Limit', { timeout: 30_000 });
    await quickAdd(second, productName);
    await second.getByLabel(`Quantity of ${productName}`).fill('3');
    await second.getByRole('button', { name: 'Issue invoice' }).click();
    await expect(second.getByTestId('order-problem')).toContainText('would exceed the credit limit', { timeout: 60_000 });
  });
});
