import { saidIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { pick } from './support/quotes';
import { attemptTag, makePriceList, makeRfq, makeVendor } from './support/vendors';
import { openShiftOnNewTill, openCart, sellOtherUnits } from './support/till-kit';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('the item card', () => {
  test('opens from the product list and shows the stock, the cost and the prices of one item', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    await expect(page).toHaveURL(/\/admin\/products\/.+\/card$/);

    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The four figures people look at first.
    const header = page.locator('header').filter({ hasText: 'Card tea 250g' });
    await expect(header.locator('dt', { hasText: 'On hand' }).locator('xpath=following-sibling::dd[1]')).toHaveText('40', { timeout: 60_000 });
    await expect(header.locator('dt', { hasText: 'Available' }).locator('xpath=following-sibling::dd[1]')).toHaveText('40');

    // Stock at the place it was received, and the cost it came in at.
    const places = page.locator('[data-box="ic-locations"]');
    await expect(places.locator('[data-location]:visible').first()).toBeVisible();
    await expect(places).toContainText('40');
    await expect(page.locator('[data-box="ic-cost"]')).toContainText('Last receipt', { timeout: 60_000 });
    await expect(page.locator('[data-box="ic-onorder"]')).toContainText('Nothing is on order');
    await expect(page.locator('[data-box="ic-coverage"]')).toContainText('It is on no price list');
  });

  test('shows the selling, standard and cost prices, and every price list that prices the item', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Place tea' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Place tea', level: 2 }));
    const prices = page.locator('[data-box="ic-prices"]');
    const figure = (label: string) => prices.locator(`[data-figure="${label}"]`);
    await expect(figure('Selling price')).toContainText('116.00', { timeout: 60_000 });
    await expect(figure('Selling price')).toContainText('Margin 50%');
    await expect(figure('Standard price')).toContainText('110.00');
    await expect(figure('Cost price')).toContainText('50.00');

    // Every price list that prices the item, whoever it is for, with its unit, currency and tax said.
    await expect(prices.getByRole('heading', { name: 'Prices in price lists' })).toBeVisible();
    const branch = prices.locator('[data-row]:visible').filter({ hasText: 'E2E-BRANCH-PRICE' });
    await expect(branch).toContainText('Branch');
    await expect(branch).toContainText('125.00');
    await expect(branch).toContainText('KES');
    await expect(branch).toContainText(/with tax|before tax/);
    const route = prices.locator('[data-row]:visible').filter({ hasText: 'E2E-ROUTE-PRICE' });
    await expect(route).toContainText('Route E2E Kisumu round');
    await expect(route).toContainText('120.00');

    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('shows the HS code the item takes from its category and the code KRA gave it', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Place tea' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Place tea', level: 2 }));
    const codes = page.locator('[data-box="ic-codes"]');
    await expect(codes.locator('[data-code="hs"]')).toContainText('2106', { timeout: 60_000 });
    await expect(codes.locator('[data-code="hs"]')).toContainText('from the category E2E Pantry');
    await expect(codes.locator('[data-kra-code="KE2E0001PLACE"]')).toContainText('The whole company');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('lists the movements of the item, newest first, in a tab of its own', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    await clickUntilVisible(page.getByRole('tab', { name: 'Movements' }), page.getByRole('tabpanel'));
    const first = page.locator('[data-row]:visible').first();
    await expect(first).toContainText('Goods received', { timeout: 60_000 });
    await expect(first).toContainText('+40');
    await noHorizontalScroll(page);
  });

  test('says an item that is not there is not there', async ({ page }) => {
    test.slow();
    const response = await page.goto('/admin/products/prod_nobody_here/card').catch(() => null);
    expect(response).not.toBeNull();
    await expect(page.getByText(/could not be found|not found|404/i).first()).toBeVisible({ timeout: 60_000 });
  });

  test('takes a barcode for the item, refuses a mistyped one, and lets it go again', async ({ page }, testInfo) => {
    test.slow();
    // Each project adds its own code, so the two do not meet on the one the database keeps.
    const good = testInfo.project.name === 'phone' ? '036000291452' : '4006381333931';
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-barcodes"]');
    await expect(box).toContainText('This item has no barcode yet', { timeout: 60_000 });
    await noNativeSelect(page);

    const field = box.getByLabel('Barcode', { exact: true });
    const add = box.getByRole('button', { name: 'Add barcode' });
    // A wrong last digit is a typing slip: it is refused in words, and nothing is kept.
    await expect(async () => {
      await field.fill(`${good.slice(0, -1)}9`);
      await add.click();
      await expect(resultIn(box, 'alert').filter({ hasText: 'last digit looks wrong' })).toBeVisible({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await expect(box).toContainText('This item has no barcode yet');

    await field.fill(good);
    await add.click();
    const row = box.locator(`[data-barcode="${good}"]`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Main');
    await expect(row).toContainText(good.length === 13 ? 'EAN-13' : 'UPC-A');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The same code on the same item is refused, not added twice.
    await field.fill(good);
    await add.click();
    await expect(resultIn(box, 'alert').filter({ hasText: 'already has that barcode' })).toBeVisible();

    // The product list finds the item by the barcode typed into its search box, though no name or SKU contains it.
    await open(page, '/admin/products', 'Product Catalog Master');
    await page.getByPlaceholder('Search by SKU, title or barcode...').fill(good);
    await expect(page.getByRole('link', { name: 'Open the item card of Card tea 250g' }).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: 'Open the item card of Card tea 250g' }).first().click();
    await expect(page.getByRole('heading', { name: 'Card tea 250g', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(`[data-barcode="${good}"]`)).toBeVisible({ timeout: 60_000 });

    await row.getByRole('button', { name: `Remove barcode ${good}` }).click();
    await row.getByRole('button', { name: `Confirm: Remove barcode ${good}` }).click();
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    await expect(box).toContainText('This item has no barcode yet');
  });

  test('sets when the item is reordered and who it is bought from, and the reorder list says so', async ({ page }, testInfo) => {
    test.slow();
    // Each project names its own vendor, so the two do not meet on the one vendor line an item can hold.
    const vendor = testInfo.project.name === 'phone' ? 'E2E Vendor Bravo' : 'E2E Vendor Alpha';
    const code = testInfo.project.name === 'phone' ? 'TEA-PH-250' : 'TEA-DT-250';
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-replenishment"]');
    await expect(box.getByLabel('Reorder point').first()).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);

    const item = box.locator('[data-numbers="This item"]');
    await item.getByLabel('Reorder point').fill('100');
    await item.getByLabel('Most to hold').fill('50');
    await item.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(item, 'alert').filter({ hasText: 'maximum cannot be below the reorder point' })).toBeVisible();

    await item.getByLabel('Most to hold').fill('200');
    await item.getByLabel('Lead time (days)').fill('6');
    await item.getByRole('button', { name: 'Save' }).click();
    await expect(saidIn(item, 'Saved.')).toBeVisible({ timeout: 30_000 });

    const add = box.getByRole('form', { name: 'Add a vendor' });
    await pick(page, add.getByRole('combobox', { name: 'Vendor' }), vendor.slice(-5), new RegExp(vendor));
    await add.getByLabel("The vendor's code for this item").fill(code);
    await add.getByLabel('Last cost per unit').fill('95');
    await add.getByRole('button', { name: 'Add vendor' }).click();
    const row = box.locator(`[data-item-vendor="${vendor}"]`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText(`Code ${code}`);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // 40 on hand against a point of 100: the item is on the list, with how many to order.
    await open(page, '/admin/inventory/reorder', 'Items to reorder');
    const line = page.locator('[data-reorder]:visible', { hasText: 'Card tea 250g' }).first();
    await expect(line).toBeVisible({ timeout: 60_000 });
    await expect(line).toContainText('160');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // The list becomes a draft order to the preferred vendor, in the category chosen.
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const cat = makeRfq(tag, [makeVendor(tag, 'approved').vendorId], 'category');
    await page.locator('[data-reorder]:visible', { hasText: 'Card tea 250g' }).first().getByRole('checkbox').check();
    await pick(page, page.getByRole('combobox', { name: 'Category of the orders' }), cat.categoryName.slice(-10), new RegExp(cat.categoryName));
    await page.getByRole('button', { name: /Make draft orders \(1\)/ }).click();
    const drafts = page.locator('[data-drafts]');
    // The preferred vendor is the first one added to the item, which the other browser project may have done: either way an order is
    // made, or the item is left out because that vendor already has a draft for it, and the screen says which.
    await expect(drafts).toContainText(/Draft order to E2E Vendor|Already on a draft order/, { timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('lists the documents of the item in a tab of its own', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    await clickUntilVisible(page.getByRole('tab', { name: 'Documents' }), page.getByRole('tabpanel'));
    // The item was received by the stock ledger and sold on no order, so the tab says so rather than staying blank; when the reorder
    // test ran first it has made a draft purchase order, which the tab lists.
    await expect(page.locator('[data-tab="documents"]')).toContainText(/This item is on no document yet|Purchase order/, { timeout: 60_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('shows the posting group the item posts under and opens the form that changes it from a date', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-posting"]');
    await expect(box.getByTestId('posting-group-name')).toBeVisible({ timeout: 60_000 });
    await expect(box).toContainText('Default');
    await noNativeSelect(page);

    // The group is changed from a date, so the form asks for one and can be put away without changing anything.
    await box.getByRole('button', { name: 'Change' }).click();
    const form = box.getByRole('form', { name: /posting group/ });
    await expect(form.getByRole('combobox', { name: 'New group' })).toBeVisible();
    await expect(form.getByLabel('From')).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
    await expect(box).toContainText('Default');
  });

  test('makes a code of the shop\'s own and prints labels with its bars', async ({ page }) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-barcodes"]');
    await expect(box.getByRole('button', { name: 'Make a code for me' })).toBeVisible({ timeout: 60_000 });
    await box.getByRole('button', { name: 'Make a code for me' }).click();
    const made = box.locator('[data-barcode^="20"]').first();
    await expect(made).toBeVisible({ timeout: 30_000 });
    await expect(made).toContainText('EAN-13');
    const code = (await made.getAttribute('data-barcode')) ?? '';
    expect(code).toMatch(/^20\d{11}$/);

    await box.getByRole('link', { name: 'Print labels' }).click();
    await expect(page.getByRole('heading', { name: 'Labels for Card tea 250g', level: 2 })).toBeVisible({ timeout: 60_000 });
    const sheet = page.locator('[data-label-sheet]');
    await expect(sheet.locator('[data-label]')).toHaveCount(24);
    await expect(sheet.locator('svg').first()).toBeVisible();
    await expect(sheet.locator('[data-label]').first()).toContainText(code);
    await page.getByLabel('How many').fill('3');
    await expect(sheet.locator('[data-label]')).toHaveCount(3);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // Put the item back as it was found.
    await page.getByRole('link', { name: 'Back to the item' }).click();
    const row = page.locator(`[data-barcode="${code}"]`);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: `Remove barcode ${code}` }).click();
    await row.getByRole('button', { name: `Confirm: Remove barcode ${code}` }).click();
    await expect(row).toHaveCount(0, { timeout: 30_000 });
  });

  test('prices a box of the item on its own, and the till sells a scanned box at that price', async ({ page }, testInfo) => {
    test.slow();
    await open(page, '/admin/products', 'Product Catalog Master');
    const link = page.getByRole('link', { name: 'Open the item card of Card tea 250g' });
    await clickUntilVisible(link, page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const box = page.locator('[data-box="ic-unit-prices"]');
    const row = box.locator('[data-unit="BOX"]');
    await expect(row).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    // A run that failed half way may have left a price: start from none.
    if ((await row.innerText()).includes('Price set')) await row.getByRole('button', { name: 'Price as pieces' }).click();
    // With no price set, a box of 12 is 12 pieces at 250.
    await expect(row).toContainText('Priced as 12', { timeout: 30_000 });
    await expect(row).toContainText('3,000.00');
    await row.getByRole('textbox', { name: 'Price of one BOX' }).fill('2500');
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(row).toContainText('Price set: 2,500.00', { timeout: 30_000 });
    await row.getByRole('textbox', { name: 'Price of one BOX' }).fill('-5');
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(row, 'alert').filter({ hasText: 'zero or more' })).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // A code of its own for the box (made for the box unit), which the till finds as one box.
    const codes = page.locator('[data-box="ic-barcodes"]');
    await expect(codes.getByRole('button', { name: 'Make a code for me' })).toBeVisible({ timeout: 60_000 });
    await codes.getByText(/One BOX/).click();
    await codes.getByRole('button', { name: 'Make a code for me' }).click();
    const made = codes.locator('[data-barcode^="20"]', { hasText: 'BOX' }).first();
    await expect(made).toBeVisible({ timeout: 30_000 });
    const code = (await made.getAttribute('data-barcode')) ?? '';

    // The counter sells pieces only unless it is set to sell other units.
    await sellOtherUnits(page, true);
    // One person has one open shift: the other project's test may have opened it already, and it will do.
    await open(page, '/admin/cash-sales', 'Cash Sales');
    const noShift = page.getByTestId('no-shift');
    await expect(noShift.or(page.getByTestId('shift-bar'))).toBeVisible({ timeout: 60_000 });
    if (await noShift.isVisible()) {
      await openShiftOnNewTill(page, testInfo, 'bx');
      await open(page, '/admin/cash-sales', 'Cash Sales');
    }
    await expect(page.getByTestId('shift-bar')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('till-search').fill(code);
    await page.getByTestId('till-search').press('Enter');
    await openCart(page);
    const line = page.getByTestId('till-cart');
    await expect(line).toContainText('BOX of 12', { timeout: 30_000 });
    // A box at its own price, not twelve pieces: 2,500 and not 3,000.
    await expect(page.getByTestId('sale-total')).toContainText('2,500.00', { timeout: 60_000 });
    await expect(line).toContainText('per BOX');
    await noHorizontalScroll(page);
    await sellOtherUnits(page, false);

    // Put it back as it was found.
    await open(page, '/admin/products', 'Product Catalog Master');
    await clickUntilVisible(page.getByRole('link', { name: 'Open the item card of Card tea 250g' }), page.getByRole('heading', { name: 'Card tea 250g', level: 2 }));
    const again = page.locator('[data-box="ic-unit-prices"] [data-unit="BOX"]');
    await expect(again).toContainText('Price set: 2,500.00', { timeout: 60_000 });
    await again.getByRole('button', { name: 'Price as pieces' }).click();
    await expect(again).toContainText('Priced as 12', { timeout: 30_000 });
    const mine = page.locator(`[data-barcode="${code}"]`);
    await mine.getByRole('button', { name: `Remove barcode ${code}` }).click();
    await mine.getByRole('button', { name: `Confirm: Remove barcode ${code}` }).click();
    await expect(mine).toHaveCount(0, { timeout: 30_000 });
  });

  test('lets a company choose how price lists meet a carton price, and explains each way', async ({ page }) => {
    test.slow();
    await open(page, '/admin/pricing/unit-prices', 'Carton prices');
    await noNativeSelect(page);
    const first = page.getByRole('radio', { name: /A carton price is the carton/ });
    const second = page.getByRole('radio', { name: /Count the pieces inside the cartons/ });
    await expect(first).toBeVisible({ timeout: 60_000 });
    // Each way says what it does, gives an example, says when to use it and what to expect.
    for (const word of ['What it does.', 'Example.', 'Use it when.', 'What to expect.']) await expect(page.getByText(word).first()).toBeVisible();
    await expect(page.getByText('Usual choice').first()).toBeVisible();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    if (await first.isChecked()) {
      await second.check();
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText(/Saved\. It applies to prices from now on/)).toBeVisible({ timeout: 30_000 });
      // Put it back for the next project.
      await first.check();
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText(/Saved\. It applies to prices from now on/)).toBeVisible({ timeout: 30_000 });
    }
  });

  test('puts a carton price in a price list, says what it is for, counts its breaks in cartons, and takes it out again', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const made = makePriceList(`ct${tag}`);
    await open(page, `/admin/pricing/lists/${made.listId}`, made.name);
    await expect(page.getByText('No prices in this list yet')).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await page.getByRole('button', { name: 'Set a price' }).click();
    const form = page.getByRole('form', { name: 'Set a price' });
    // The list's currency and tax are said where the price is typed.
    await expect(form).toContainText(/In KES, prices (include|exclude) tax/);
    await expect(async () => {
      await form.getByLabel('Product', { exact: true }).fill('Card tea');
      await form.getByRole('button', { name: /Card tea 250g/ }).first().click({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    // The item's units are offered with what each holds and its standard price; the carton is chosen.
    const box = form.getByRole('radio', { name: /BOX/ });
    await expect(box).toBeVisible({ timeout: 30_000 });
    await expect(form).toContainText('Holds 12');
    await box.check();
    await form.getByLabel(/^Price of one/).fill('2400');
    await expect(form).toContainText(/per BOX/);
    await expect(form).toContainText(/per [A-Z]+/);
    await form.getByRole('button', { name: 'Add a quantity break' }).click();
    await form.getByLabel(/^From \(BOX\)/).fill('5');
    await form.getByLabel(/^KES per BOX/).fill('2300');
    await pick(page, form.getByRole('combobox', { name: /Reason/ }), 'a', /./);
    await form.getByRole('button', { name: 'Save price' }).click();
    const row = page.locator('[data-row]:visible').filter({ hasText: 'E2E-CARDTEA' }).filter({ hasText: 'BOX' });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('BOX');
    await expect(row).toContainText('holds 12');
    await expect(row).toContainText('2,400.00');
    await expect(row).toContainText('5+ BOX: 2,300.00');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    await row.getByRole('button', { name: 'Remove' }).click();
    await pick(page, page.getByRole('combobox', { name: /Reason/ }), 'a', /./);
    await page.getByRole('button', { name: 'Remove from this list' }).click();
    await expect(row).toHaveCount(0, { timeout: 30_000 });
  });

  test('shows a carton in the price check and in the price book, as its pieces when it has no price of its own', async ({ page }) => {
    test.slow();
    await open(page, '/admin/pricing/check', 'Price check');
    const form = page.getByRole('form', { name: 'Sale to check' });
    await expect(async () => {
      await form.getByLabel('Product', { exact: true }).fill('Card tea');
      await form.getByRole('button', { name: /Card tea 250g/ }).first().click({ timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await pick(page, form.getByRole('combobox', { name: /Unit/ }), 'BOX', /BOX/);
    await form.getByLabel('Quantity').fill('2');
    await form.getByRole('button', { name: 'Check the price' }).click();
    const result = page.getByRole('region', { name: 'Result' });
    // 250 a piece, 12 in a box: 3,000 a box, 6,000 for two.
    await expect(result.getByTestId('check-unit-price')).toContainText('3,000.00', { timeout: 60_000 });
    await expect(result.getByTestId('check-unit-price')).toContainText('per BOX');
    await expect(result).toContainText('6,000.00 for 2 BOX (24 pieces)');
    await expect(result).toContainText('priced as 12 pieces');
    await noHorizontalScroll(page);

    await open(page, '/admin/pricing/book', 'Price book');
    await page.getByLabel('Find a product (name or SKU)').fill('Card tea');
    const line = page.locator('[data-unit-price="E2E-CARDTEA:BOX"]');
    await expect(line).toBeVisible({ timeout: 60_000 });
    await expect(line).toContainText('One BOX of 12');
    await expect(line).toContainText('One BOX of 12: 3,000');
    await expect(line).toContainText('As pieces');
  });

  test('sells a box on the web shop: switched on from the item card, chosen on the product page, a line of its own in the cart and at checkout', async ({ page }, testInfo) => {
    test.slow();
    const tea = testInfo.project.name.startsWith('phone') ? 'Shop tea Phone' : 'Shop tea Desktop';
    await open(page, '/admin/products', 'Product Catalog Master');
    await clickUntilVisible(page.getByRole('link', { name: `Open the item card of ${tea}` }), page.getByRole('heading', { name: tea, level: 2 }));
    const row = page.locator('[data-box="ic-unit-prices"] [data-unit="BOX"]');
    await expect(row).toBeVisible({ timeout: 60_000 });
    // A run that failed half way may have left a price or the switch: start from none.
    if ((await row.innerText()).includes('Price set')) await row.getByRole('button', { name: 'Price as pieces' }).click();
    await expect(row).toContainText('Priced as 12', { timeout: 30_000 });
    const sold = row.getByRole('checkbox', { name: 'Sold on the web shop' });
    if (await sold.isChecked()) await sold.uncheck();
    await expect(sold).not.toBeChecked({ timeout: 30_000 });
    await row.getByRole('textbox', { name: 'Price of one BOX' }).fill('1300');
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(row).toContainText('Price set: 1,300.00', { timeout: 30_000 });
    await row.getByRole('checkbox', { name: 'Sold on the web shop' }).check();
    await expect(row.getByRole('checkbox', { name: 'Sold on the web shop' })).toBeChecked({ timeout: 30_000 });

    // The product page offers the box beside the piece, with its price and what it saves.
    await page.goto(`/?q=${tea}`);
    const product = page.getByRole('heading', { name: tea, level: 3 }).getByRole('link');
    await expect(product).toBeVisible({ timeout: 60_000 });
    const choice = page.getByRole('radiogroup', { name: 'Buy it as' });
    const href = (await product.getAttribute('href')) ?? '/';
    await page.goto(href);
    await expect(page, `opened ${href}`).toHaveURL(/\/product\//);
    await expect(page.getByRole('heading', { name: tea, level: 1 })).toBeVisible({ timeout: 60_000 });
    await expect(choice).toBeVisible({ timeout: 60_000 });
    await choice.locator('[data-unit="BOX"]').click();
    await expect(choice.locator('[data-unit="BOX"]')).toHaveAttribute('aria-checked', 'true');
    await expect(choice.locator('[data-unit="BOX"]')).toContainText('1,300');
    // The price at the top follows the unit chosen, and the line under it names what one piece costs.
    await expect(page.getByTestId('unit-price')).toContainText('1,300');
    await expect(page.getByTestId('unit-words')).toContainText(/108\.33 per \w+/);
    await expect(page.getByTestId('unit-words')).not.toContainText('each');
    await expect(page.getByTestId('unit-words')).toContainText('Saves');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await noNativeSelect(page);

    // Two boxes go into the cart as one line of boxes.
    await page.getByRole('button', { name: new RegExp(`^More quantity of ${tea}`) }).click();
    await expect(async () => {
      await page.getByRole('button', { name: 'Add to cart' }).click();
      await expect(page.getByRole('button', { name: 'Shopping Cart' })).toContainText('2', { timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Shopping Cart' }).click();
    const drawer = page.getByRole('dialog', { name: 'Your Cart' });
    await expect(drawer.getByTestId('cart-unit')).toContainText('of 12, 24', { timeout: 30_000 });
    await expect(drawer).toContainText('2,600');
    await noHorizontalScroll(page);

    // And at checkout the line reads in boxes, at the box price.
    await page.goto('/checkout');
    await expect(page.getByRole('heading', { name: 'Checkout', level: 1 })).toBeVisible({ timeout: 30_000 });
    const summary = page.getByRole('list', { name: 'Items in your order' });
    await expect(summary).toContainText(/2\s+Box of 12/, { timeout: 30_000 });
    await expect(summary).toContainText('2,600');
    await noHorizontalScroll(page);

    // Put it back as it was found.
    await open(page, '/admin/products', 'Product Catalog Master');
    await clickUntilVisible(page.getByRole('link', { name: `Open the item card of ${tea}` }), page.getByRole('heading', { name: tea, level: 2 }));
    const again = page.locator('[data-box="ic-unit-prices"] [data-unit="BOX"]');
    await expect(again).toContainText('Price set: 1,300.00', { timeout: 60_000 });
    await again.getByRole('checkbox', { name: 'Sold on the web shop' }).uncheck();
    await expect(again.getByRole('checkbox', { name: 'Sold on the web shop' })).not.toBeChecked({ timeout: 30_000 });
    await again.getByRole('button', { name: 'Price as pieces' }).click();
    await expect(again).toContainText('Priced as 12', { timeout: 30_000 });
  });

  test('lets a company choose how the weight of a carton is worked out for a delivery', async ({ page }) => {
    test.slow();
    await open(page, '/admin/pricing/unit-prices', 'Carton prices');
    await expect(page.getByRole('heading', { name: 'Weight of a carton on a delivery' })).toBeVisible({ timeout: 60_000 });
    const own = page.getByRole('radio', { name: /The carton.s own weight/ });
    const pieces = page.getByRole('radio', { name: /The pieces inside/ });
    await expect(own).toBeChecked();
    await pieces.check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(saidIn(page, 'Saved.')).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(page.getByRole('radio', { name: /The pieces inside/ })).toBeChecked({ timeout: 60_000 });
    // Back to the usual way.
    await page.getByRole('radio', { name: /The carton.s own weight/ }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(saidIn(page, 'Saved.')).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });
});
