import { resultIn } from './support/messages';
import { expect, test, type Page } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { makePlace, quantityAt, setLedger, stockedProduct } from './support/stock-fixtures';
import { attemptTag } from './support/vendors';

// Transfers work only on the new stock ledger, which these tests switch on for themselves and off again at the end.
test.describe.configure({ mode: 'serial' });
test.beforeAll(() => setLedger('on'));
test.afterAll(() => setLedger('off'));

const listed = (page: Page, text: string) => page.locator('[data-row]:visible').filter({ hasText: text });

test.describe('moving stock between locations', () => {
  test('a transfer is made, sent, received in two parts and the rest settled, and the screens fit every width', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const toCode = `E2ETO${tag}`.slice(0, 20).toUpperCase();
    const product = stockedProduct(tag, 10);
    makePlace(toCode, `Receiving ${tag}`);

    // The list is there, with a way to start a transfer.
    await open(page, '/admin/inventory/transfers', /Stock transfers/);
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await page.getByRole('link', { name: 'New transfer' }).click();
    await expect(page.getByRole('heading', { name: 'New stock transfer', level: 2 })).toBeVisible({ timeout: 60_000 });

    // Two different places are needed; the products are added on the transfer itself.
    const form = page.getByRole('form', { name: 'New stock transfer' });
    await pick(page, form.getByRole('combobox', { name: 'Send from' }), 'MAIN', /MAIN/);
    await pick(page, form.getByRole('combobox', { name: 'Send to' }), toCode, new RegExp(toCode));
    await form.getByRole('button', { name: 'Start the transfer' }).click();
    await expect(page.getByRole('heading', { name: /^Transfer TRF-/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Draft', { exact: true })).toBeVisible();
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    // A transfer with nothing on it cannot be asked for.
    await page.getByRole('button', { name: 'Ask for this transfer' }).click();
    await expect(resultIn(page, 'alert').filter({ hasText: /at least one product/i })).toBeVisible({ timeout: 30_000 });

    // Add the product by search; the row shows how it stands at both places.
    await pick(page, page.getByRole('combobox', { name: 'Add a product' }), product.name, new RegExp(product.name));
    const line = page.locator('[data-line]:visible').first();
    await expect(line).toBeVisible({ timeout: 30_000 });
    for (const label of ['On hand', 'Reserved', 'On order', 'Available']) await expect(line.getByText(label, { exact: true }).first()).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // Asking for more than the sender has free is said in words, beside the line.
    await line.getByLabel('Quantity of line 1').fill('11');
    await expect(page.getByRole('alert').filter({ hasText: /can send 10/ })).toBeVisible({ timeout: 30_000 });
    await line.getByLabel('Quantity of line 1').fill('10');
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Everything asked for is free/)).toBeVisible({ timeout: 30_000 });
    expect(quantityAt(product.name, 'MAIN')).toBe(10);

    // The note that travels with the stock is a PDF.
    const note = await page.request.get(`${new URL(page.url()).pathname.replace('/admin/inventory/transfers/', '/api/admin/inventory/transfers/')}/note`);
    expect(note.status()).toBe(200);
    expect(note.headers()['content-type']).toBe('application/pdf');
    expect((await note.body()).subarray(0, 4).toString()).toBe('%PDF');
    await expect(page.getByRole('link', { name: 'Print the note' })).toBeVisible();

    // Ask for it, then send it: the stock leaves the sender and is not at the receiver yet.
    await page.getByRole('button', { name: 'Ask for this transfer' }).click();
    await expect(page.getByText('Asked for. It can be sent now.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('region', { name: 'Send the stock' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Send the stock' }).click();
    await expect(page.getByText('Sent. The stock is on its way.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('On its way', { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
    // The sent line shows what was sent, in its unit, with the stock unit in its own column.
    const sent = page.locator('[data-line]:visible').first();
    await expect(sent).toContainText('10');
    await expect(sent).toContainText(/PCS|pcs|[A-Z]{2,}/);
    expect(quantityAt(product.name, 'MAIN')).toBe(0);
    expect(quantityAt(product.name, toCode)).toBe(0);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The item card says what is on its way, as one line, with the transfer behind it; no place of its own is listed for the transfer.
    const card = await page.context().newPage();
    await card.goto(`/admin/products/${product.id}/card`);
    const transit = card.locator('[data-box="ic-transit"]');
    await expect(transit).toContainText(/10\s+\S* ?on its way, in 1 transfer/, { timeout: 90_000 });
    await expect(transit.locator('[data-row]:visible').first()).toContainText('TRF-');
    await expect(card.locator('[data-box="ic-locations"]')).not.toContainText('In transit TRF-');
    await card.close();

    // What arrived is counted on the line. More than is on its way is refused; part of it works and is recorded.
    const counting = page.getByRole('region', { name: 'Count what arrived' });
    const countRow = page.locator('[data-line]:visible').first();
    await expect(counting).toBeVisible({ timeout: 30_000 });
    await countRow.getByLabel('Arriving of line 1').fill('11');
    await expect(page.getByRole('alert').filter({ hasText: /Only 10/ }).first()).toBeVisible({ timeout: 30_000 });
    await countRow.getByLabel('Arriving of line 1').fill('6');
    await expect(page.getByText(/1 product is short by 4 units/)).toBeVisible({ timeout: 30_000 });
    await expect(countRow.getByText('4 short')).toBeVisible();
    await page.getByRole('button', { name: 'Record 6 units arriving' }).click();
    await expect(page.getByText(`Recorded. The stock is now at ${toCode}.`)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Partly received', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(quantityAt(product.name, toCode)).toBe(6);

    // The rest did not come: it is counted as none, then settled with a reason.
    await countRow.getByLabel('Arriving of line 1').fill('0');
    await expect(page.getByText(/1 product is short by 4 units/)).toBeVisible({ timeout: 30_000 });
    await pick(page, page.getByRole('combobox', { name: 'What became of what is short' }), 'lost', /lost: write it off/i);
    await page.getByRole('button', { name: /^Record 0 units arriving$/ }).click();
    await expect(resultIn(page, 'alert').filter({ hasText: /Say why/ })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Why').fill('The van was stopped on the highway');
    await page.getByRole('button', { name: /^Record 0 units arriving$/ }).click();
    await expect(page.getByText('Recorded and settled.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Closed, some stock lost or sent back').first()).toBeVisible({ timeout: 30_000 });

    // The history says who did what, in order.
    const history = page.getByRole('region', { name: 'History' });
    await expect(history.getByRole('listitem')).toHaveCount(5);
    await expect(history).toContainText('Settled what did not arrive');
    await expect(history).toContainText('The van was stopped on the highway');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // It is in the list, with figures over the whole list, quick views, filters, dates and downloads.
    await open(page, '/admin/inventory/transfers', /Stock transfers/);
    await expect(page.getByRole('group', { name: 'Quick views' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByLabel('Figures for this list')).toContainText('Waiting to be sent');
    await page.getByRole('searchbox', { name: 'Search' }).fill(toCode);
    await expect(listed(page, toCode).first()).toBeVisible({ timeout: 60_000 });
    await expect(listed(page, toCode).first()).toContainText('Closed, some stock lost or sent back');
    await expect(listed(page, toCode).first()).toContainText('MAIN');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // A quick view narrows: this one is closed, not on its way, so it leaves.
    await page.getByRole('button', { name: 'On its way', exact: true }).click();
    await expect(listed(page, toCode)).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText('No transfer matches that.')).toBeVisible();
    await page.getByRole('button', { name: 'Clear all' }).click();

    // A date range in the business's days: nothing was sent after today, so a start tomorrow finds nothing.
    await page.getByRole('searchbox', { name: 'Search' }).fill(toCode);
    await page.getByRole('button', { name: 'More filters' }).click();
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel('Sent from', { exact: true }).fill(tomorrow);
    await expect(listed(page, toCode)).toHaveCount(0, { timeout: 30_000 });
    await page.getByLabel('Sent from', { exact: true }).fill('');
    await expect(listed(page, toCode).first()).toBeVisible({ timeout: 30_000 });

    // The list can be downloaded as it stands.
    const csv = page.getByTestId('transfer-download-csv');
    await expect(csv).toBeVisible();
    const file = await page.request.get((await csv.getAttribute('href')) ?? '');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toContain('text/csv');
    expect(await file.text()).toContain(toCode);
  });

  test('a transfer can be cancelled before it is sent, with a reason', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const toCode = `E2ETC${tag}`.slice(0, 20).toUpperCase();
    const product = stockedProduct(`c${tag}`, 5);
    makePlace(toCode, `Cancel ${tag}`);
    await open(page, '/admin/inventory/transfers/new', /New stock transfer/);
    const form = page.getByRole('form', { name: 'New stock transfer' });
    await pick(page, form.getByRole('combobox', { name: 'Send from' }), 'MAIN', /MAIN/);
    await pick(page, form.getByRole('combobox', { name: 'Send to' }), toCode, new RegExp(toCode));
    await form.getByRole('button', { name: 'Start the transfer' }).click();
    await expect(page.getByRole('heading', { name: /^Transfer TRF-/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await pick(page, page.getByRole('combobox', { name: 'Add a product' }), product.name, new RegExp(product.name));
    const line = page.locator('[data-line]:visible').first();
    await expect(line).toBeVisible({ timeout: 30_000 });
    await line.getByLabel('Quantity of line 1').fill('2');
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 30_000 });
    const cancel = page.getByRole('region', { name: 'Cancel the transfer' });
    await cancel.getByRole('button', { name: 'Cancel the transfer' }).click();
    await expect(resultIn(page, 'alert').filter({ hasText: /Say why/ })).toBeVisible({ timeout: 30_000 });
    await cancel.getByLabel('Cancel this transfer').fill('Plans changed');
    await cancel.getByRole('button', { name: 'Cancel the transfer' }).click();
    await expect(page.getByText('Cancelled.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Cancelled: Plans changed')).toBeVisible({ timeout: 30_000 });
    expect(quantityAt(product.name, 'MAIN')).toBe(5);
  });

  test('a made-up address shows the not-found page', async ({ page }) => {
    await page.goto('/admin/inventory/transfers/not-a-real-transfer');
    await expect(page.getByText(/could not be found|not found|doesn.t exist/i).first()).toBeVisible({ timeout: 60_000 });
  });
});
