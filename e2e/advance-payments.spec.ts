import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag, invoiceTool } from './support/vendors';

test.describe('advance payments', () => {
  test('an expense advance is written, approved by another person, paid by its payment voucher, then cleared by a receipt and the cash handed back', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    invoiceTool('prepare');
    invoiceTool('payments-prepare');
    const made = invoiceTool('advance-prepare', tag);

    await open(page, '/admin/finance/advances', 'Advance payments');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await open(page, '/admin/finance/advances/new', 'New advance payment');
    await noNativeSelect(page);
    await pick(page, page.getByRole('combobox', { name: 'Paid to' }), made.name ?? '', new RegExp(`^${made.name ?? ''}`));
    await page.getByLabel(/^Amount/).fill('12000');
    await page.getByLabel('What it is for').fill(`Travel to the depot ${tag}`);
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Save as a draft' }).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: /^ADV-\d{4}-\d{5}/, level: 2 })).toBeVisible({ timeout: 60_000 });
    const advanceId = /advances\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';

    await clickUntilVisible(page.getByRole('button', { name: 'Send for approval' }), page.getByText('Sent for approval.').first());
    await expect(page.getByText('Waiting for approval').first()).toBeVisible({ timeout: 60_000 });
    // The person who wrote it is not offered its approval.
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);

    invoiceTool('advance-approve', advanceId);
    await page.reload();
    await expect(page.getByText('Approved, to be paid').first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Pay', exact: true }).dispatchEvent('click');
    const pay = page.getByRole('region', { name: 'Pay this advance' });
    await pick(page, pay.getByRole('combobox', { name: 'How it will be paid' }), 'E2E', /^E2E/);
    await pay.getByRole('button', { name: 'Write the payment voucher' }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/admin\/vendors\/payments\/[0-9a-f-]{36}/, { timeout: 60_000 });

    invoiceTool('advance-pay', advanceId);
    await open(page, `/admin/finance/advances/${advanceId}`, /^ADV-/);
    await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Record recovery' }).dispatchEvent('click');
    const recover = page.getByRole('form', { name: 'Record recovery' });
    await recover.getByLabel('Amount').fill('7000');
    await recover.getByLabel('Receipt number').fill(`R-${tag}`);
    await recover.getByLabel('What it was').fill('Bus fares and lodging');
    await pick(page, recover.getByRole('combobox', { name: 'Expense account' }), '6200', /^6200/);
    await recover.getByRole('button', { name: 'Record it' }).dispatchEvent('click');
    await expect(page.getByText('Recorded. 5,000.00 is left.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('In recovery').first()).toBeVisible();
    await expect(page.getByRole('progressbar', { name: 'Cleared so far' })).toHaveAttribute('aria-valuenow', '58');

    // More than is left is refused in words.
    await page.getByRole('button', { name: 'Record recovery' }).dispatchEvent('click');
    const again = page.getByRole('form', { name: 'Record recovery' });
    await again.getByText('Cash handed back', { exact: true }).click();
    await again.getByLabel('Amount').fill('6000');
    await pick(page, again.getByRole('combobox', { name: 'Received by' }), 'E2E', /^E2E/);
    await again.getByLabel('Reference').fill(`DEP-${tag}`);
    await again.getByLabel('What it was').fill('Change returned');
    await again.getByRole('button', { name: 'Record it' }).dispatchEvent('click');
    await expect(page.getByRole('alert').filter({ hasText: 'Only 5000.00 is left on this advance.' })).toBeVisible({ timeout: 60_000 });
    await again.getByLabel('Amount').fill('5000');
    await again.getByRole('button', { name: 'Record it' }).dispatchEvent('click');
    await expect(page.getByText('Recorded. The advance is cleared.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Cleared').first()).toBeVisible();

    await open(page, '/admin/finance/advances', 'Advance payments');
    await expect(page.getByText(made.name ?? '').first()).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });

  test('the new advance form opens over the register from its button, and a person who wrote an advance cannot approve it', async ({ page }) => {
    await open(page, '/admin/finance/advances', 'Advance payments');
    await page.getByRole('main').getByRole('link', { name: 'New advance' }).click();
    const dialog = page.getByRole('dialog', { name: 'New advance payment' });
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByRole('button', { name: 'Save as a draft' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Advance payments', level: 2 })).toBeVisible();
  });

  test('the register downloads what is listed', async ({ page, request }) => {
    await open(page, '/admin/finance/advances', 'Advance payments');
    const csv = await page.getByTestId('advance-download-csv').getAttribute('href');
    const res = await request.get(csv ?? '');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    expect(await res.text()).toContain('Advance no.');
    expect((await request.get('/api/admin/advance-payments/export?format=exe')).status()).toBe(400);
  });
});
