import { expect, test, type Page } from '@playwright/test';
import { resultIn } from './support/messages';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { arrived, openDetails, refused, startCounting } from './support/receiving';
import { attemptTag, makePo, makeVendor, signedOutPage, signInAsVendor } from './support/vendors';

/** Types, then waits for the answer to the save that follows a moment later. */
async function saved(page: Page, type: () => Promise<void>): Promise<void> {
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(page.url().split('?')[0] ?? ''), { timeout: 30_000 });
  await type();
  await answered;
  await expect(page.getByText(/Saving…|Changes not saved yet/)).toHaveCount(0, { timeout: 30_000 });
}


/** Opens the receiving settings, lets the test change something, saves, and waits for the answer. */
async function settings(page: Page, change: () => Promise<void>): Promise<void> {
  await open(page, '/admin/settings/inventory/receiving', 'Receiving goods');
  await expect(page.getByRole('region', { name: 'Receiving settings' })).toBeVisible({ timeout: 60_000 });
  await change();
  const save = page.getByRole('region', { name: 'Receiving settings' }).getByRole('button', { name: 'Save', exact: true });
  if (await save.isEnabled()) {
    await save.click();
    await expect(page.getByText(/^Saved\. It applies/)).toBeVisible({ timeout: 30_000 });
  }
}

test.describe('the receiving worksheet', () => {
  test('a delivery is counted in cases, shown in the item’s own unit, and posted as pieces', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
    await noNativeSelect(page);
    await startCounting(page, `DN-${tag}`);
    await arrived(page).fill('1');
    const details = await openDetails(page);
    await pick(page, details.getByRole('combobox', { name: 'Counted in' }), po.caseName ?? '', new RegExp(`^${po.caseName ?? ''}`));
    await expect(details.getByText(new RegExp(`1 ${po.caseName ?? ''} = 5 `))).toBeVisible();
    await details.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('lines-workspace')).toContainText(new RegExp(`1 ${po.caseName ?? ''}`));
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    await expect(arrived(page)).toHaveValue('1');
    await open(page, `/admin/vendors/orders/${po.poId ?? ''}`, /PO-/);
    await expect(page.getByText('Partly received').first()).toBeVisible({ timeout: 60_000 });
  });

  test('a count in a unit the item cannot hold is refused with the reason', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
    await startCounting(page, `DN-${tag}`);
    await arrived(page).fill('0.5');
    const details = await openDetails(page);
    await pick(page, details.getByRole('combobox', { name: 'Counted in' }), po.caseName ?? '', new RegExp(`^${po.caseName ?? ''}`));
    await details.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText(/must be a whole number/).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
  });

  test('the receiving settings are found under Settings, Inventory; counting blind hides the order until the note is posted', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, '/admin/settings/inventory', /Inventory/);
    await page.getByRole('main').getByRole('link', { name: /Receiving goods/ }).click();
    await expect(page.getByRole('region', { name: 'Receiving settings' })).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    const blind = page.getByLabel(/Count without seeing the order/);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();
    try {
      await blind.check();
      await save.click();
      await expect(page.getByText(/^Saved\. It applies/)).toBeVisible({ timeout: 30_000 });
      await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
      await startCounting(page, `DN-${tag}`);
      await expect(arrived(page)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/Ordered 10/)).toHaveCount(0);
      await expect(page.getByText(/still to come/)).toHaveCount(0);
    } finally {
      await open(page, '/admin/settings/inventory/receiving', 'Receiving goods');
      await expect(page.getByRole('region', { name: 'Receiving settings' })).toBeVisible({ timeout: 60_000 });
      if (await blind.isChecked()) {
        await blind.uncheck();
        await save.click();
        await expect(page.getByText(/^Saved\. It applies/)).toBeVisible({ timeout: 30_000 });
      }
    }
  });
  test('more than the order allows waits for a second person, and the person who handed it in cannot agree to it', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    try {
      await settings(page, async () => {
        await page.getByText('A second person may accept it', { exact: true }).click();
      });
      await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
      await startCounting(page, `DN-${tag}`);
      await arrived(page).fill('12');
      const check = page.getByRole('region', { name: 'Before you post' });
      await expect(check).toContainText('A second person must agree to take it');
      await page.getByRole('button', { name: 'Post the note' }).click();
      const waiting = page.getByRole('region', { name: 'Waiting for a second person' });
      await expect(waiting).toBeVisible({ timeout: 60_000 });
      await expect(waiting).toContainText('more than the order allows');
      await page.getByRole('button', { name: 'Agree and post' }).click();
      await expect(page.getByText(/A second person has to agree to this note, not the one who handed it in/)).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Send back…' }).click();
      await page.getByLabel('What has to change?').fill('Refuse the two extra');
      await page.getByRole('button', { name: 'Send it back' }).click();
      await expect(page.getByText('Sent back: Refuse the two extra')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('region', { name: 'Waiting for a second person' })).toHaveCount(0);
    } finally {
      await settings(page, async () => {
        await page.getByText('Refuse the extra', { exact: true }).click();
      });
    }
  });

  test('stamps and a charge are written on the note, the stamps are counted off on the register, and the note prints', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const series = `E${tag.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 10).toUpperCase();
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
    await startCounting(page, `DN-${tag}`);
    await arrived(page).fill('10');
    const details = await openDetails(page);
    await details.getByRole('button', { name: 'Add a range of stamps' }).click();
    await details.getByLabel('Series', { exact: true }).fill(series);
    await details.getByLabel('First serial').fill('1000');
    await details.getByLabel('Last serial').fill('1009');
    await details.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Add a charge' }).click();
    await page.getByLabel('Amount', { exact: true }).fill('1250');
    await page.getByLabel('Invoice or document number').fill(`FR-${tag}`);
    await page.getByLabel('What it is for').fill('Truck from the depot');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    const charges = page.getByRole('region', { name: 'Charges on this delivery' });
    await expect(charges).toContainText('Freight 1250.00', { timeout: 30_000 });
    await expect(charges).toContainText('Draft');
    const id = /receipts\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
    const pdf = await page.request.get(`/api/admin/vendors/receipts/${id}/note`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toBe('application/pdf');
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');

    await open(page, '/admin/vendors/receipts/registers', 'Stamps and containers');
    await page.getByRole('searchbox', { name: 'Search the stamps' }).fill(series);
    const range = page.locator('[data-range]').first();
    await expect(range).toContainText('10 left', { timeout: 60_000 });
    await range.getByRole('button', { name: 'Count stamps off' }).click();
    await range.getByLabel('Used').fill('4');
    await range.getByRole('button', { name: 'Save' }).click();
    await expect(range).toContainText('4 used', { timeout: 30_000 });
    await expect(range).toContainText('6 left');
    await noHorizontalScroll(page);
  });

  test('goods that arrive with no order are listed, an order is made at the dock, and the note posts', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    try {
      await settings(page, async () => {
        await page.getByLabel(/Allow receiving goods with no order/).check();
      });
      await open(page, '/admin/vendors/receipts/new', 'Receive goods');
      await page.getByRole('link', { name: 'Goods with no order' }).click();
      await expect(page.getByRole('heading', { name: 'Goods with no order', level: 2 })).toBeVisible({ timeout: 60_000 });
      await noNativeSelect(page);
      await pick(page, page.getByRole('combobox', { name: 'Vendor' }), vendor.legalName, new RegExp(vendor.legalName));
      await pick(page, page.getByRole('combobox', { name: 'Category of the order' }), po.categoryName, new RegExp(po.categoryName));
      await page.getByLabel('Vendor’s delivery note number').fill(`NO-${tag}`);
      await pick(page, page.getByRole('combobox', { name: 'Item' }), po.productName ?? '', new RegExp(po.productName ?? ''));
      await page.getByLabel('Quantity').fill('5');
      await page.getByLabel('Cost each').fill('20');
      await expect(page.getByText('Worth 100.00')).toBeVisible();
      await noHorizontalScroll(page);
      await page.getByRole('button', { name: 'Write the note' }).click();
      await expect(page.getByRole('heading', { name: 'New received goods note', level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(arrived(page)).toHaveValue('5');
      await page.getByRole('button', { name: 'Post the note' }).click();
      await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    } finally {
      await settings(page, async () => {
        await page.getByLabel(/Allow receiving goods with no order/).uncheck();
      });
    }
  });

  test('one delivery carries goods for two orders: the note is received once for each, and each note shows the other', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const first = makePo(tag, vendor.vendorId, 'stocked');
    const second = makePo(`${tag}b`, vendor.vendorId, 'stocked');
    await open(page, `/admin/vendors/receipts/new?po=${first.poId ?? ''}`, 'New received goods note');
    await startCounting(page, `DN-${tag}`);
    await arrived(page).fill('10');
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('link', { name: 'Another order on this delivery…' }).click();
    await expect(page.getByText(new RegExp(`Another order on the delivery of ${vendor.legalName}`))).toBeVisible({ timeout: 60_000 });
    const order = page.locator(`[data-order="${second.number ?? ''}"]`);
    await expect(order).toBeVisible({ timeout: 60_000 });
    await clickUntilVisible(order.getByRole('link', { name: /Receive goods on order/ }), page.getByRole('heading', { name: 'New received goods note', level: 2 }));
    await expect(page.getByLabel('Vendor’s delivery note number')).toHaveValue(`DN-${tag}`);
    await startCounting(page, `DN-${tag}`);
    await arrived(page).fill('4');
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Same delivery, other orders: RGN-/)).toBeVisible({ timeout: 30_000 });
  });

  test('the settings keep a reason for refusing goods, and a rule for one vendor', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const code = `broken_${tag.replace(/[^a-z0-9]/gi, '').toLowerCase()}`.slice(0, 28);
    const vendor = makeVendor(tag, 'approved');
    await open(page, '/admin/settings/inventory/receiving', 'Receiving goods');
    const reasons = page.getByRole('region', { name: 'Reasons for refusing goods' });
    await expect(reasons).toContainText('Damaged', { timeout: 60_000 });
    await reasons.getByRole('button', { name: 'Add a reason' }).click();
    const form = page.getByRole('form', { name: 'New reason' });
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Name').fill(`Broken in transit ${tag}`);
    await form.getByText('We destroy them and claim', { exact: true }).click();
    await form.getByRole('button', { name: 'Save the reason' }).click();
    await expect(reasons).toContainText(`Broken in transit ${tag}`, { timeout: 30_000 });
    const rules = page.getByRole('region', { name: 'Rules for a vendor or a category' });
    await rules.getByRole('button', { name: 'Add a rule' }).click();
    const rule = page.getByRole('form', { name: 'New rule' });
    await pick(page, rule.getByRole('combobox', { name: 'Vendor' }), vendor.legalName, new RegExp(vendor.legalName));
    await rule.getByLabel('Extra allowed over the order (%)').fill('3');
    await rule.getByRole('button', { name: 'Save the rule' }).click();
    await expect(rules).toContainText('3% extra allowed', { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await noNativeSelect(page);
  });
  test('two orders of one vendor are received on one worksheet, with one delivery note, and each order is posted', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const first = makePo(tag, vendor.vendorId, 'stocked');
    const second = makePo(`${tag}c`, vendor.vendorId, 'stocked');
    await open(page, '/admin/vendors/receipts/new', 'Receive goods');
    await page.getByRole('searchbox', { name: 'Search orders' }).fill(vendor.legalName);
    await expect(page.locator(`[data-order="${first.number ?? ''}"]`)).toBeVisible({ timeout: 60_000 });
    await page.getByLabel(`Receive order ${first.number ?? ''} together with others`).check();
    await page.getByLabel(`Receive order ${second.number ?? ''} together with others`).check();
    await page.getByRole('link', { name: 'Receive them together' }).click();
    await expect(page.getByRole('heading', { name: 'One delivery, several orders', level: 2 })).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
    await expect(page.getByLabel('Vendor’s delivery note number')).toHaveCount(1);
    await page.getByLabel('Vendor’s delivery note number').fill(`DN-${tag}`);
    await page.getByRole('button', { name: 'Start counting the delivery' }).click();
    await expect(page).toHaveURL(/\/admin\/vendors\/receipts\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByText(/Same delivery, other orders: /)).toBeVisible({ timeout: 60_000 });
    // The words "All changes saved" go when the page draws itself again after the save, so a check can miss them; the save
    // is what is waited for.
    await saved(page, async () => await arrived(page).fill('10'));
    const firstUrl = page.url();
    // A page drawn before it is wired up loses a click; a person taps again, and so does this.
    await expect(async () => {
      if (page.url() === firstUrl) await page.getByRole('link', { name: /a draft note/ }).click({ timeout: 5_000 });
      await expect(page).not.toHaveURL(firstUrl, { timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByText(/Same delivery, other orders: /).first()).toBeVisible({ timeout: 60_000 });
    await saved(page, async () => await arrived(page).fill('4'));
    await page.getByRole('button', { name: 'Post the whole delivery' }).click();
    await expect(page.getByText('The whole delivery is posted.')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(/Same delivery, other orders: RGN-/)).toBeVisible({ timeout: 30_000 });
  });

  test('how vendors delivered opens from the receiving screen, lists a vendor that delivered, and refuses a period the wrong way round', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
    await startCounting(page, `DN-${tag}`);
    await arrived(page).fill('3');
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    await open(page, '/admin/vendors/receipts/performance', 'How vendors delivered');
    await noHorizontalScroll(page);
    await noNativeSelect(page);
    await expect(page.getByRole('list', { name: 'Vendors' })).toContainText(vendor.legalName, { timeout: 60_000 });
    await page.getByLabel('First day').fill('2999-01-01');
    await expect(resultIn(page.getByRole('main'), 'alert').filter({ hasText: 'first day comes after the last day' })).toBeVisible();
  });

  test('a photograph is kept with the note, opens from it, and goods cannot be refused without one when the company asks', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    try {
      await settings(page, async () => {
        await page.getByLabel(/A photograph or paper is needed to refuse goods/).check();
      });
      await open(page, `/admin/vendors/receipts/new?po=${po.poId ?? ''}`, 'New received goods note');
      await startCounting(page, `DN-${tag}`);
      await arrived(page).fill('10');
      await refused(page).fill('2');
      await pick(page, page.getByRole('combobox', { name: 'Why refused' }), 'Damaged', /^Damaged/);
      await expect(page.getByRole('region', { name: 'Before you post' })).toContainText('attach a photograph or the paper');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page.getByRole('heading', { name: 'New received goods note', level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(page).toHaveURL(/receipts\/[0-9a-f-]{36}$/, { timeout: 60_000 });
      const photo = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
      await page.getByLabel('Attach a photograph or PDF').setInputFiles({ name: 'crates.jpg', mimeType: 'image/jpeg', buffer: photo });
      const link = page.getByRole('link', { name: 'crates.jpg' });
      await expect(link).toBeVisible({ timeout: 60_000 });
      const opened = await page.request.get((await link.getAttribute('href')) ?? '');
      expect(opened.status()).toBe(200);
      expect(opened.headers()['content-type']).toBe('image/jpeg');
      await expect(page.getByRole('region', { name: 'Before you post' })).not.toContainText('attach a photograph or the paper');
      await page.getByRole('button', { name: 'Post the note' }).click();
      await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
    } finally {
      await settings(page, async () => {
        await page.getByLabel(/A photograph or paper is needed to refuse goods/).uncheck();
      });
    }
  });

  test('a vendor tells us what is on its way and the clerk fills the note in from it', async ({ page, browser }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const po = makePo(tag, vendor.vendorId, 'stocked');
    const w = await signedOutPage(browser, testInfo);
    try {
      await signInAsVendor(w.page, vendor);
      await w.page.goto(`/vendor/orders/${po.poId ?? ''}`);
      await w.page.getByRole('button', { name: 'Tell us what is on its way' }).click();
      await w.page.getByLabel('Your delivery note number').fill(`VN-${tag}`);
      await w.page.getByLabel(/^On its way:/).fill('7');
      await w.page.getByRole('button', { name: 'Send the notice' }).click();
      await expect(w.page.getByLabel('Notices sent', { exact: true }).filter({ visible: true }).getByText(`VN-${tag}`).first()).toBeVisible({ timeout: 60_000 });
    } finally {
      await w.close();
    }
    await open(page, '/admin/vendors/receipts/new', 'Receive goods');
    await page.getByRole('searchbox', { name: 'Search orders' }).fill(po.number ?? '');
    await expect(page.locator(`[data-order="${po.number ?? ''}"]`)).toContainText(`On the way: VN-${tag}`, { timeout: 60_000 });
    await page.locator(`[data-order="${po.number ?? ''}"]`).getByRole('link', { name: /Receive goods on order/ }).click();
    await expect(page.getByRole('region', { name: 'What the vendor says is on its way' })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Use its delivery note number' }).click();
    await expect(page.getByLabel('Vendor’s delivery note number')).toHaveValue(`VN-${tag}`);
    await page.getByRole('button', { name: 'Start counting' }).click();
    await expect(page).toHaveURL(/\/admin\/vendors\/receipts\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await page.getByRole('button', { name: 'Fill in from this notice' }).click();
    await expect(arrived(page)).toHaveValue('7', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Post the note' }).click();
    await expect(page.getByText('Posted. The accepted goods are in stock.')).toBeVisible({ timeout: 60_000 });
  });
});
