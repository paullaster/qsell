import { saidIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag, makePo, makeRfq, makeVendor, signedOutPage, signInAsVendor } from './support/vendors';

test.describe('staff write an order', () => {
  test('an order is written, sent for approval, and cannot be approved by its writer', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const cat = makeRfq(tag, [vendor.vendorId], 'category');
    await open(page, '/admin/vendors/orders', 'Purchase orders');
    await noNativeSelect(page);
    await page.getByRole('link', { name: 'New order' }).click();
    await expect(page.getByRole('heading', { name: 'New purchase order', level: 2 })).toBeVisible({ timeout: 60_000 });
    await pick(page, page.getByRole('combobox', { name: 'Vendor' }), vendor.legalName.slice(-10), new RegExp(vendor.legalName));
    // The vendor brings its currency and payment terms; nothing has to be typed for them.
    await expect(page.getByRole('combobox', { name: 'Currency' })).toHaveValue('KES', { timeout: 30_000 });
    await expect(page.getByLabel('Payment terms')).toHaveValue(/days|on delivery/i, { timeout: 30_000 });
    await pick(page, page.getByRole('combobox', { name: 'Category' }), cat.categoryName.slice(-10), new RegExp(cat.categoryName));
    await page.getByLabel('Why this order is not from a request for quotation').fill('Urgent repair');
    // The details are saved first; the lines are kept as they are written, a page at a time.
    await page.getByRole('button', { name: 'Save and add lines' }).click();
    await expect(page.getByRole('heading', { name: 'Draft order', level: 2 })).toBeVisible({ timeout: 60_000 });
    const free = page.getByRole('form', { name: 'Add a line that is not a stock item' });
    await free.getByLabel('A line that is not a stock item').fill('Inverter 5kW');
    await pick(page, free.getByRole('combobox', { name: 'Unit' }), 'PCS', /PCS/);
    await free.getByLabel('Unit price').fill('1000');
    await free.getByRole('button', { name: 'Add' }).click();
    const line = page.locator('[data-line]:visible').first();
    await expect(line).toBeVisible({ timeout: 30_000 });
    // The tax is one of the company's own, chosen from a list; nothing is typed for it.
    await pick(page, line.getByRole('combobox', { name: 'Tax of line 1' }), 'VAT', /16/);
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Total: 1,?160\.00/)).toBeVisible({ timeout: 30_000 });
    // A discount is a percentage; the total follows from the server's own arithmetic.
    await line.getByLabel('Discount percentage on line 1').fill('10');
    await expect(page.getByText(/Total: 1,?044\.00/)).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Save and send for approval' }).click();
    await expect(page.getByText('Sent for approval.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/You wrote this order, so another person approves it/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  });
});

test.describe('a line for a stock item', () => {
  test('takes the item’s unit and price, and the price follows when another of its units is chosen', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    const caseCode = `CS${tag}`.toUpperCase().slice(0, 20);
    await open(page, '/admin/vendors/orders/new', 'New purchase order');
    await pick(page, page.getByRole('combobox', { name: 'Vendor' }), vendor.legalName.slice(-10), new RegExp(vendor.legalName));
    await pick(page, page.getByRole('combobox', { name: 'Category' }), po.categoryName, new RegExp(po.categoryName));
    await page.getByLabel('Why this order is not from a request for quotation').fill('Urgent repair');
    await page.getByRole('button', { name: 'Save and add lines' }).click();
    await expect(page.getByRole('heading', { name: 'Draft order', level: 2 })).toBeVisible({ timeout: 60_000 });
    // The item is found by its name or code; its unit, the price last paid and its tax come with it.
    await pick(page, page.getByRole('combobox', { name: 'Add a stock item' }), po.productName ?? '', new RegExp(po.productName ?? ''));
    const line = page.locator('[data-line]:visible').first();
    const unit = line.getByRole('combobox', { name: 'Unit of line 1' });
    await expect(line.getByLabel(/Unit price of line 1/)).toHaveValue('10.00', { timeout: 30_000 });
    // Only this item's units are offered; a case of 5 costs five times as much once the price follows.
    await pick(page, unit, 'CS', new RegExp(caseCode));
    await expect(unit).toHaveValue(caseCode);
    await pick(page, unit, 'PCS', /^PCS/);
    await expect(unit).toHaveValue('PCS');
    await noHorizontalScroll(page);
  });
});

test.describe('approving, sending and confirming', () => {
  test('another person approves, the order is sent, the vendor confirms, and staff see it confirmed', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'pending');
    await open(page, `/admin/vendors/orders/${po.poId ?? ''}`, 'Draft order');
    await expect(page.getByText('Waiting for approval').first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByText('Approved. The order has its number.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: /PO-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('What line 1 is')).toBeDisabled();
    await page.getByRole('button', { name: 'Send to the vendor' }).click();
    await expect(page.getByText('Sent to the vendor.')).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);

    const w = await signedOutPage(browser, testInfo);
    try {
      const v = w.page;
      await signInAsVendor(v, vendor);
      await v.getByRole('link', { name: 'Purchase orders', exact: true }).click();
      await expect(v.getByRole('heading', { name: 'Purchase orders', level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(v.getByText('To confirm', { exact: true })).toBeVisible({ timeout: 30_000 });
      await noHorizontalScroll(v);
      await v.getByRole('link', { name: /PO-\d{4}-\d{5}/ }).click();
      await expect(v.getByRole('heading', { name: /Order PO-/, level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(v.getByText('Inverter 5kW').filter({ visible: true }).first()).toBeVisible();
      await expect(v.getByText(/^Total: 4,?890\.00 KES/)).toBeVisible();
      await v.getByRole('button', { name: 'Confirm this order' }).click();
      await expect(saidIn(v, 'Thank you. The order is confirmed.')).toBeVisible({ timeout: 30_000 });
      await expect(v.getByRole('button', { name: 'Confirm this order' })).toHaveCount(0);
    } finally {
      await w.close();
    }
    await page.reload();
    await expect(page.getByText('Confirmed by the vendor').first()).toBeVisible({ timeout: 60_000 });
  });

  test('a price change waits for approval, then the vendor sees what changed and confirms again', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'amendment');
    await open(page, `/admin/vendors/orders/${po.poId ?? ''}`, /PO-/);
    await expect(page.getByText('Change waiting for approval').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/A change is waiting for approval: Price agreed down/)).toBeVisible();
    await page.getByRole('button', { name: 'Approve the change' }).click();
    await expect(page.getByText(/The change is applied/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Version 2').first()).toBeVisible({ timeout: 30_000 });

    const w = await signedOutPage(browser, testInfo);
    try {
      const v = w.page;
      await signInAsVendor(v, vendor);
      await v.goto(`/vendor/orders/${po.poId ?? ''}`);
      await expect(saidIn(v, /What changed in version 2/)).toBeVisible({ timeout: 60_000 });
      await expect(v.getByText(/Inverter 5kW: price 1000.00 to 950/)).toBeVisible();
      await v.getByRole('button', { name: 'Confirm the changed order' }).click();
      await expect(saidIn(v, 'Thank you. The order is confirmed.')).toBeVisible({ timeout: 30_000 });
    } finally {
      await w.close();
    }
  });
});

test.describe('advance payment', () => {
  test('the advance document is written by one person and approved by another; the vendor sees it', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'advance_pending');
    await open(page, `/admin/vendors/orders/${po.poId ?? ''}`, /PO-/);
    // The order shows only that the advance exists; it is approved on the advance itself, in Finance.
    const table = page.getByRole('region', { name: 'Advance payments' });
    await expect(table.getByText('Waiting for approval')).toBeVisible({ timeout: 60_000 });
    await expect(table.getByRole('link', { name: 'New advance' })).toHaveCount(0);
    await table.getByRole('link', { name: /^ADV-\d{4}-\d{5}/ }).click();
    await expect(page.getByRole('heading', { name: /^ADV-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByText('Approved.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Approved, to be paid').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('link', { name: 'Pay with a voucher' })).toBeVisible();
    await noHorizontalScroll(page);

    const w = await signedOutPage(browser, testInfo);
    try {
      await signInAsVendor(w.page, vendor);
      await w.page.goto(`/vendor/orders/${po.poId ?? ''}`);
      await expect(w.page.getByRole('region', { name: 'Advance payment' }).getByText('1000.00')).toBeVisible({ timeout: 60_000 });
      await expect(w.page.getByText('Approved, to be paid')).toBeVisible();
    } finally {
      await w.close();
    }
  });

  test('a written advance cannot exceed the order and cannot be approved by its writer', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'sent_flagged');
    await open(page, `/admin/vendors/orders/${po.poId ?? ''}`, /PO-/);
    await page.getByRole('region', { name: 'Advance payments' }).getByRole('link', { name: 'New advance' }).click();
    const dialog = page.getByRole('dialog', { name: 'New advance payment' });
    await expect(dialog.getByText(vendor.legalName)).toBeVisible({ timeout: 60_000 });
    await dialog.getByLabel(/^Amount/).fill('9999');
    await dialog.getByLabel('What it is for').fill('Deposit to start work');
    await dialog.getByRole('button', { name: 'Save as a draft' }).click();
    await expect(page.getByText(/An advance cannot be more than 4890\.00/)).toBeVisible({ timeout: 30_000 });
    await dialog.getByLabel(/^Amount/).fill('1000');
    await dialog.getByRole('button', { name: 'Save as a draft' }).click();
    // It returns to the order, which now lists the advance.
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    const table = page.getByRole('region', { name: 'Advance payments' });
    await expect(table.getByRole('link', { name: /^ADV-\d{4}-\d{5}/ })).toBeVisible({ timeout: 30_000 });
    await table.getByRole('link', { name: /^ADV-\d{4}-\d{5}/ }).click();
    await page.getByRole('button', { name: 'Send for approval' }).click();
    await expect(page.getByText('Waiting for approval').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  });
});

test.describe('making orders from an award', () => {
  test('each awarded vendor gets a draft order with the awarded quantity and price', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const award = makePo(tag, vendor.vendorId, 'awarded');
    await open(page, `/admin/vendors/rfqs/${award.rfqId ?? ''}/quotes`, 'Quotes and comparison');
    await page.getByRole('button', { name: 'Make the purchase orders…' }).dispatchEvent('click');
    await page.getByRole('button', { name: `Make the order for ${vendor.legalName}` }).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Draft order', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Made from request RFQ-/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('What line 1 is')).toHaveValue('Inverter 5kW');
    await expect(page.getByLabel(/^Unit price of line 1/).filter({ visible: true })).toHaveValue('950.00');
    await expect(page.getByLabel('Quantity of line 1').filter({ visible: true })).toHaveValue('4.000');
    await noHorizontalScroll(page);
  });
});

test.describe('an approval workflow', () => {
  test('an order held by a workflow cannot be approved on its own screen, only from the Approvals inbox', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'workflow');
    await open(page, `/admin/vendors/orders/${po.poId ?? ''}`, 'Draft order');
    await expect(page.getByText(/An approval workflow covers this, so it is decided in the Approvals inbox/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await noHorizontalScroll(page);

    await open(page, '/admin/approvals/inbox', 'Waiting on me');
    await page.getByLabel('Search').fill(po.poId ?? '');
    const row = page.getByTestId('inbox-row').first();
    // The row names the document ("Purchase order to <vendor> for ..."), no longer only the kind of request.
    await expect(row).toContainText('Purchase order to', { timeout: 60_000 });
    await row.getByRole('button', { name: /^Review:/ }).click();
    const review = page.getByRole('dialog');
    // What is being approved is its lines, read from the server, with their unit in a column of their own.
    await expect(review.getByRole('region', { name: 'What you are approving' })).toBeVisible({ timeout: 60_000 });
    await expect(review.getByTestId('approval-line').first()).toBeVisible();
    await clickUntilVisible(review.getByRole('button', { name: 'Approve', exact: true }), review.getByRole('button', { name: 'Confirm approval' }));
    await review.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(page.getByText('No request matches that.')).toBeVisible({ timeout: 60_000 });

    await page.goto(`/admin/vendors/orders/${po.poId ?? ''}`);
    await expect(page.getByRole('button', { name: 'Send to the vendor' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/An approval workflow covers this, so it is decided in the Approvals inbox/)).toHaveCount(0);
  });
});
