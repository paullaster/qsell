import { expect, test, type Page } from '@playwright/test';
import { gotoAdmin } from './support/quotes';
import { noHorizontalScroll, noNativeSelect } from './support/page';
import { sentQuoteFor } from './support/quote-fixture';

/** Finds the quote in the list by its number and opens its window. */
async function openQuote(page: Page, number: string) {
  await gotoAdmin(page, '/admin/quotes', 'Sales Quotes');
  await page.getByRole('searchbox', { name: 'Search quotes' }).fill(number);
  const view = page.getByRole('button', { name: `View ${number}` }).first();
  await expect(async () => {
    await view.click();
    await expect(page.getByRole('dialog', { name: new RegExp(`^${number}`) })).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
  return page.getByRole('dialog', { name: new RegExp(`^${number}`) });
}

/** Opens Proforma invoices from its own menu page, then New proforma invoice, as a person would. */
async function openNewProforma(page: Page) {
  await page.goto('/admin/proforma-invoices');
  // The menu also lists it (out of sight on a phone); the card on the page comes after the menu.
  const link = page.getByRole('link', { name: /New proforma invoice/ }).last();
  await expect(link).toBeVisible({ timeout: 60_000 });
  const editor = page.getByRole('dialog', { name: 'New proforma invoice' });
  // One press: a second would start the page over while the first is still being compiled and its data fetched.
  await link.click();
  await expect(editor).toBeVisible({ timeout: 150_000 });
  return editor;
}

test.describe('proforma invoices', () => {
  test('the module opens on its own list of screens, and a quotation can still give a proforma', async ({ page }, info) => {
    await page.goto('/admin/proforma-invoices');
    await expect(page.getByRole('link', { name: /All proforma invoices/ }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('link', { name: /New proforma invoice/ }).first()).toBeVisible();
    await noHorizontalScroll(page);

    const quote = sentQuoteFor(`${info.project.name}${String(Date.now()).slice(-6)}`, 'credit');
    const dialog = await openQuote(page, quote.number);
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Proforma invoice PDF' }).dispatchEvent('click');
    expect((await download).suggestedFilename()).toMatch(/^PRO-\d{2}-\d+\.pdf$/);
    await expect(page.getByText(/Proforma invoice PRO-\d{2}-\d+ downloaded\./)).toBeVisible({ timeout: 30_000 });

    await gotoAdmin(page, '/admin/proforma-invoices/list', 'Proforma invoices');
    await page.getByRole('searchbox', { name: 'Find a proforma invoice' }).fill(quote.number);
    const row = page.getByTestId('proforma-row').first();
    await expect(row).toContainText(`from quotation ${quote.number}`, { timeout: 30_000 });
    await expect(row).toContainText('Awaiting payment');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
  });

  test('is raised on its own, kept out of the quotes, and becomes a sales order, closing the proforma', async ({ page }, info) => {
    const buyer = `Proforma ${info.project.name} ${String(Date.now()).slice(-6)}`;
    // A product to sell: the quote fixture makes one, named Quote tea.
    sentQuoteFor(`${info.project.name}${String(Date.now()).slice(-6)}`, 'cash');
    const editor = await openNewProforma(page);
    const search = editor.getByRole('combobox', { name: /Quick add/ });
    await search.fill('Quote tea');
    await editor.getByRole('option', { name: /Quote tea/ }).first().click();
    await editor.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(editor.getByRole('spinbutton', { name: /Quantity of Quote tea/ }).first()).toBeVisible({ timeout: 30_000 });
    await editor.getByLabel('Customer name').fill(buyer);
    // The address is optional on a proforma, but a sales order needs one: it is typed here so the proforma can become that.
    for (const field of ['Street', 'City', 'County / State', 'Country']) await editor.getByPlaceholder(field, { exact: true }).last().fill('Nairobi');
    await noHorizontalScroll(page);
    await editor.getByRole('button', { name: 'Make proforma invoice' }).click();
    await expect(editor).toBeHidden({ timeout: 30_000 });
    const made = page.getByText(/Proforma invoice PRO-\d{2}-\d+ is ready/);
    await expect(made).toBeVisible({ timeout: 30_000 });
    const number = /PRO-\d{2}-\d+/.exec((await made.textContent()) ?? '')?.[0] ?? '';

    // It is in the proforma list, and nowhere in the quotes.
    await page.getByRole('searchbox', { name: 'Find a proforma invoice' }).fill(number);
    const row = page.getByTestId('proforma-row').first();
    await expect(row).toContainText(buyer, { timeout: 30_000 });
    await expect(row).toContainText('Awaiting payment');
    await expect(row).not.toContainText('from quotation');
    await gotoAdmin(page, '/admin/quotes', 'Sales Quotes');
    await page.getByRole('searchbox', { name: 'Search quotes' }).fill(number);
    await expect(page.getByText('No quotes match those filters.')).toBeVisible({ timeout: 30_000 });

    // Back in the module: open it and turn it into a sales order.
    await gotoAdmin(page, '/admin/proforma-invoices/list', 'Proforma invoices');
    await page.getByRole('searchbox', { name: 'Find a proforma invoice' }).fill(number);
    const open = page.getByRole('button', { name: `Open proforma invoice ${number}` });
    const details = page.getByTestId('proforma-details');
    await expect(async () => {
      await open.dispatchEvent('click');
      await expect(details).toBeVisible({ timeout: 4_000 });
    }).toPass({ timeout: 60_000 });
    await expect(details.getByRole('button', { name: 'Proforma invoice PDF' })).toBeVisible();
    await details.getByRole('button', { name: /Convert/ }).dispatchEvent('click');
    const convert = page.getByRole('dialog', { name: `Convert ${number}` });
    await expect(convert.getByRole('radio')).toHaveCount(4, { timeout: 30_000 });
    await convert.getByTestId('convert-sales_order').dispatchEvent('click');
    await convert.getByTestId('convert-confirm').dispatchEvent('click');
    const done = page.getByRole('dialog', { name: 'Sales order created' });
    await expect(done).toBeVisible({ timeout: 60_000 });
    const orderNumber = (await done.getByTestId('convert-order-number').textContent()) ?? '';
    await done.getByTestId('convert-close').dispatchEvent('click');

    await expect(page.getByTestId('proforma-row').first()).toContainText('Order placed', { timeout: 30_000 });
    await expect(page.getByTestId('proforma-settlement').first()).toContainText(`Became order ${orderNumber}`);
    await page.getByRole('button', { name: `Open proforma invoice ${number}` }).dispatchEvent('click');
    const closed = page.getByTestId('proforma-details');
    await expect(closed.getByTestId('proforma-details-settlement')).toContainText(orderNumber);
    await expect(closed.getByRole('button', { name: 'Proforma invoice PDF' })).toHaveCount(0);
    await expect(closed.getByRole('button', { name: 'Email proforma invoice' })).toHaveCount(0);
  });

  test('the orders screen offers no proforma button', async ({ page }) => {
    await gotoAdmin(page, '/admin/orders', /Orders/);
    await expect(page.getByRole('button', { name: /Proforma/ })).toHaveCount(0);
  });
});
