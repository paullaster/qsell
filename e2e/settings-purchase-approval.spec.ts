import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noNativeSelect } from './support/page';
import { gotoAdmin } from './support/quotes';

test.describe('who may approve a purchase order', () => {
  test('the Purchases settings open on their list, and the writer rule is switched on, saved and switched off again', async ({ page }) => {
    test.slow();
    await gotoAdmin(page, '/admin/settings/purchases', 'Purchases');
    await expect(page.getByRole('link', { name: /Approval/ }).first()).toBeVisible({ timeout: 30_000 });

    await gotoAdmin(page, '/admin/settings/purchases/approval', 'Approval');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    // The page also lists the company's other controls, with Save buttons and checkboxes of their own.
    const form = page.getByRole('form', { name: 'Purchase approval' });
    const box = form.getByRole('checkbox', { name: /may also approve it/ });
    const save = form.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    const was = await box.isChecked();
    await expect(async () => {
      await box.setChecked(!was);
      await expect(save).toBeEnabled({ timeout: 2000 });
    }).toPass({ timeout: 60_000 });
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });

    await page.reload();
    await expect(form.getByRole('checkbox', { name: /may also approve it/ })).toBeChecked({ checked: !was, timeout: 60_000 });

    await box.setChecked(was);
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });
  });
});
