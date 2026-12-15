import { expect, test, type Locator, type Page } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { gotoAdmin } from './support/quotes';
import { holdOrderForApproval, makeProduct, makeProductByTheBox, makeSalesOrder, makeTradeCustomer, raiseOrderInvoice } from './support/storefront-fixtures';
import { openNewDocument, quickAdd, registerSearch } from './support/selling-kit';

/** Types into a picker and takes the first option the server found (the page is drawn before it is wired up, so try until it takes). */
async function pick(page: Page, field: Locator, text: string, option = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))): Promise<void> {
  await expect(async () => {
    await field.click();
    await field.fill(text);
    await page.getByRole('option', { name: option }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 60_000 });
}

/** Turns the list over: by the head of the date on a wide screen, and by the Sort choice on a phone, where the list is cards and has no heads. */
async function turnOver(page: Page, project: string, to: 'Oldest first' | 'Newest first'): Promise<void> {
  if (project === 'phone') {
    await pick(page, page.getByRole('combobox', { name: 'Sort' }), to.split(' ')[0] ?? to, new RegExp(`^${to}`));
    return;
  }
  await page.getByRole('button', { name: 'Sort by date' }).click();
}

const tagOf = (prefix: string, project: string): string => `${prefix}${String(Date.now()).slice(-6)}${project === 'phone' ? 'p' : 'd'}`;

test.describe('the sales order list', () => {
  test('shows the newest first, turns over to the oldest, narrows by what a person asks, adds up what it matches and gives it as a file', async ({ page, request }, testInfo) => {
    test.slow();
    const tag = tagOf('rg', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const product = makeProduct(tag);
    const first = makeSalesOrder(customer, product);
    const second = makeSalesOrder(customer, product);
    const third = makeSalesOrder(customer, product);
    holdOrderForApproval(second);

    await open(page, '/admin/sales-orders', 'Sales orders');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await registerSearch(page).fill(customer);
    const rows = page.getByTestId('sales-order');
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    // Newest first, as it opens.
    await expect(rows.nth(0)).toContainText(third);
    await expect(rows.nth(2)).toContainText(first);

    // The figures are over everything the search matches, and one that needs attention is shown as such.
    const figures = page.getByLabel('Figures for this list');
    await expect(figures).toContainText('3', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Show the orders waiting for approval' })).toContainText('1', { timeout: 30_000 });

    // The head of the date column turns the list over (on a phone the Sort choice does), and again.
    await turnOver(page, testInfo.project.name, 'Oldest first');
    await expect(rows.nth(0)).toContainText(first, { timeout: 30_000 });
    await expect(rows.nth(2)).toContainText(third);
    await turnOver(page, testInfo.project.name, 'Newest first');
    await expect(rows.nth(0)).toContainText(third, { timeout: 30_000 });

    // A view narrows at one tap and says how many choices are in use; Clear all puts them back.
    // (A view replaces what was chosen before it, the search too, so the customer is asked for again; other runs may hold orders for approval too.)
    await page.getByRole('button', { name: 'Waiting for approval', exact: true }).click();
    await registerSearch(page).fill(customer);
    await expect(rows).toHaveCount(1, { timeout: 30_000 });
    await expect(rows.first()).toContainText(second);
    await expect(rows.first()).toContainText('Waiting for approval');
    await expect(page.getByText('1 in use')).toBeVisible();
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.getByTestId('sales-order').first()).toBeVisible({ timeout: 30_000 });

    // A choice that matches nothing says so in a sentence.
    await registerSearch(page).fill(customer);
    await page.getByRole('button', { name: 'More filters' }).click();
    await page.getByLabel('Total at least').fill('99999999');
    await expect(page.getByText('No sales order matches that.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Clear all' }).click();
    await registerSearch(page).fill(customer);
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // What is on the screen is the file: CSV, Excel and PDF, with the search in the address.
    const csv = page.getByTestId('selling-download-csv');
    const href = (await csv.getAttribute('href')) ?? '';
    expect(href).toContain('kind=sales_order');
    expect(href).toContain('format=csv');
    const response = await request.get(href);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-disposition']).toContain('.csv');
    const text = await response.text();
    expect(text).toContain(first);
    expect(text).toContain(third);
    await expect(page.getByTestId('selling-download-xlsx')).toBeVisible();
    await expect(page.getByTestId('selling-download-pdf')).toBeVisible();
  });
});

test.describe('the sales invoice list', () => {
  test('is the shared list: newest first, turned over by its heads, narrowed by what is asked, with the invoices ticked and sent again together', async ({ page, request }, testInfo) => {
    test.slow();
    const tag = tagOf('il', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const product = makeProduct(tag);
    const firstInvoice = raiseOrderInvoice(makeSalesOrder(customer, product));
    const secondInvoice = raiseOrderInvoice(makeSalesOrder(customer, product));

    await open(page, '/admin/sales-invoices', 'Sales invoices');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await registerSearch(page).fill(customer);
    const rows = page.getByTestId('sales-invoice');
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    // Newest first, as it opens, and the head of the date turns it over.
    await expect(rows.nth(0)).toContainText(secondInvoice);
    await turnOver(page, testInfo.project.name, 'Oldest first');
    await expect(rows.nth(0)).toContainText(firstInvoice, { timeout: 30_000 });
    await turnOver(page, testInfo.project.name, 'Newest first');
    await expect(rows.nth(0)).toContainText(secondInvoice, { timeout: 30_000 });
    await expect(page.getByLabel('Figures for this list')).toContainText('2', { timeout: 30_000 });

    // Views and filters narrow it, and say so when nothing matches.
    // (A view replaces what was chosen before it, the search too, so the customer is asked for again.)
    await page.getByRole('button', { name: 'Credited', exact: true }).click();
    await registerSearch(page).fill(customer);
    await expect(page.getByText('No invoice matches that.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Unpaid', exact: true }).click();
    await registerSearch(page).fill(customer);
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The invoices are ticked and sent again together; the bar says how many, and what went.
    await rows.nth(0).getByRole('checkbox').check();
    await rows.nth(1).getByRole('checkbox').check();
    const bar = page.getByTestId('bulk-bar');
    await expect(bar).toContainText('2 invoices chosen');
    await bar.getByRole('button', { name: 'Send again by email (2)' }).click();
    await expect(bar.getByRole('status')).toContainText('2 of 2 invoices were sent again', { timeout: 90_000 });
    // Everything went, so nothing stays ticked; the answer can be closed.
    await bar.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('bulk-bar')).toHaveCount(0);

    // The file is what is on the screen.
    const href = (await page.getByTestId('selling-download-csv').getAttribute('href')) ?? '';
    expect(href).toContain('kind=sales_invoice');
    const response = await request.get(href);
    expect(response.status()).toBe(200);
    const text = await response.text();
    expect(text).toContain(firstInvoice);
    expect(text).toContain(secondInvoice);
  });
});

test.describe('invoicing from the order itself', () => {
  test('an order that cannot be invoiced yet says why, to the person who may invoice, and offers no button', async ({ page }, testInfo) => {
    test.slow();
    const tag = tagOf('ia', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const orderNumber = makeSalesOrder(customer, makeProduct(tag));
    holdOrderForApproval(orderNumber);

    await gotoAdmin(page, '/admin/sales-orders', 'Sales orders');
    await registerSearch(page).fill(orderNumber);
    const row = page.getByTestId('sales-order').filter({ hasText: orderNumber });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(async () => {
      await row.locator('a[href^="/admin/orders/view/"]').first().click();
      await expect(page.getByRole('dialog', { name: `Sales order ${orderNumber}` })).toBeVisible({ timeout: 20_000 });
    }).toPass({ timeout: 120_000 });
    const panel = page.getByRole('dialog', { name: `Sales order ${orderNumber}` }).getByTestId('order-invoice-panel');
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel).toContainText('waiting for approval');
    await expect(panel.getByRole('button', { name: 'Raise the invoice' })).toHaveCount(0);
    await noHorizontalScroll(page);
  });
});

test.describe('the catalogue and the lines already on a document', () => {
  test('an item already on the document is shown in the unit it is held in, and the next entry starts in that unit', async ({ page }, testInfo) => {
    test.slow();
    const tag = tagOf('cu', testInfo.project.name);
    const customer = makeTradeCustomer(tag);
    const product = makeProductByTheBox(tag);
    const form = await openNewDocument(page, '/admin/sales-orders', 'New sales order');
    await pick(page, form.getByRole('combobox', { name: /Customer/ }), customer);

    // The item is added by the box from the catalogue.
    await quickAdd(form, product);
    const line = form.getByTestId('order-line');
    await expect(line).toHaveCount(1);
    await pick(page, line.getByRole('combobox', { name: /Unit of/ }), 'BOX', /BOX/);
    await expect(line.getByLabel(`Quantity of ${product}`)).toHaveValue('1');

    // The catalogue shows it as it is held: how many, and in which unit, and the unit box starts there.
    await form.getByRole('button', { name: 'Browse catalogue' }).click();
    const catalogue = page.getByRole('dialog', { name: 'Product catalogue' });
    await expect(catalogue).toBeVisible({ timeout: 30_000 });
    await catalogue.getByRole('searchbox', { name: /Search products/ }).fill(product);
    await expect(catalogue.getByText(/Already here: 1 BOX/)).toBeVisible({ timeout: 30_000 });
    await expect(catalogue.getByRole('combobox', { name: `Unit of ${product}` })).toHaveValue('BOX');
    await noHorizontalScroll(page);

    // Adding more goes into the same line, in the same unit.
    await catalogue.getByRole('button', { name: `Add ${product}` }).click();
    await page.keyboard.press('Escape');
    await expect(form.getByTestId('order-line')).toHaveCount(1);
    await expect(line.getByLabel(`Quantity of ${product}`)).toHaveValue('2', { timeout: 30_000 });
  });
});
