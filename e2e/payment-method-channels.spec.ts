import { expect, test, type Locator, type Page } from '@playwright/test';
import { resultIn } from './support/messages';
import { open, clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect } from './support/page';

const PLACES = ['Cash sales at the till', 'Web shop checkout', 'Van sales', 'Payment at the door on delivery', 'Receipts recorded by staff'];

async function openEditor(page: Page): Promise<Locator> {
  await open(page, '/admin/settings/payments', 'Payments');
  // The cash and manual methods sit under the built-in provider, whose card starts closed.
  const card = page.locator('section').filter({ hasText: 'Built in' }).filter({ has: page.getByRole('button', { expanded: false }) }).first();
  const edit = page.getByRole('button', { name: 'Edit E2E Till cash' });
  await expect(async () => {
    if ((await edit.count()) === 0) await card.getByRole('button', { expanded: false }).first().click({ timeout: 3000 });
    await expect(edit).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  const form = page.getByRole('form', { name: 'Edit E2E Till cash' });
  await clickUntilVisible(edit, form);
  return form;
}

test.describe('where a payment method can be used', () => {
  test('the method form lists the places, keeps at least one, and saves the choice', async ({ page }) => {
    test.slow();
    const form = await openEditor(page);
    await noNativeSelect(page);
    const places = form.getByRole('group', { name: 'Where it can be used' });
    for (const place of PLACES) await expect(places.getByRole('checkbox', { name: place })).toBeChecked();
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);

    // None at all is refused before it is sent.
    for (const place of PLACES) await places.getByRole('checkbox', { name: place }).uncheck();
    await expect(resultIn(places, 'alert').filter({ hasText: 'Choose at least one place' })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();

    // One place taken off, saved, and found again when the form is opened afresh.
    await places.getByRole('checkbox', { name: 'Payment at the door on delivery' }).uncheck();
    for (const place of PLACES.filter((p) => p !== 'Payment at the door on delivery')) await places.getByRole('checkbox', { name: place }).check();
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('E2E Till cash saved.')).toBeVisible({ timeout: 30_000 });

    const again = await openEditor(page);
    await expect(again.getByRole('checkbox', { name: 'Payment at the door on delivery' })).not.toBeChecked();
    await expect(again.getByRole('checkbox', { name: 'Cash sales at the till' })).toBeChecked();

    // And put back, so the other screens see the method as before.
    await again.getByRole('checkbox', { name: 'Payment at the door on delivery' }).check();
    await again.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('E2E Till cash saved.')).toBeVisible({ timeout: 30_000 });
  });

  test('the form fits a 1280 by 720 window, and paying on approval follows whether vendors can be paid', async ({ page }, testInfo) => {
    test.slow();
    const form = await openEditor(page);
    if (testInfo.project.name === 'desktop') {
      const box = await form.boundingBox();
      expect(box?.height ?? 9999).toBeLessThanOrEqual(700);
    }
    const vendors = form.getByRole('checkbox', { name: 'Vendors can be paid through this method' });
    const onApproval = form.getByRole('checkbox', { name: 'Pay as soon as the payment is approved' });
    if (await vendors.isChecked()) await vendors.uncheck();
    await expect(onApproval).toBeDisabled();
    await vendors.check();
    await expect(onApproval).toBeEnabled();
    await vendors.uncheck();
  });
});
