import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('email templates', () => {
  test('Email opens on its two parts, and Templates lists every email by what it is about', async ({ page }) => {
    test.slow();
    await open(page, '/admin/settings/email', 'Email');
    await noHorizontalScroll(page);
    // The cards of the hub, not the menu's own links (on a phone the menu is slid off the screen).
    await expect(page.locator('a.group[href="/admin/settings/email/routing"]')).toBeVisible();
    await page.locator('a.group[href="/admin/settings/email/templates"]').click();
    await expect(page.getByRole('heading', { name: 'Email templates', level: 2 })).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    for (const domain of ['accounts', 'shop', 'quotes', 'invoices', 'delivery', 'vendors', 'newsletter', 'operations']) {
      await expect(page.getByTestId(`templates-${domain}`)).toBeVisible();
    }
    await page.getByLabel('Find an email').fill('password');
    await expect(page.getByRole('link', { name: /Reset your password/ })).toBeVisible();
    await expect(page.getByTestId('templates-vendors')).toHaveCount(0);
    await page.getByLabel('Find an email').fill('zzzz nothing');
    await expect(page.getByTestId('templates-empty')).toContainText('No email matches');
  });

  test('an email can be changed, shows how it will look, keeps the change, and goes back to the original', async ({ page }) => {
    test.slow();
    await open(page, '/admin/settings/email/templates/account_password_reset', 'Reset your password');
    await noHorizontalScroll(page);
    const subject = page.getByLabel('Subject');
    await expect(subject).toHaveValue('Reset your {{tradingName}} password');
    const original = await page.getByTestId('preview-subject').textContent({ timeout: 60_000 });
    expect(original).toMatch(/^Reset your .+ password$/);
    // The page is drawn before it is wired up, so typing is repeated until it is kept.
    await expect(async () => {
      await subject.fill('Choose a new {{tradingName}} password, {{recipientName}}');
      await expect(page.getByTestId('preview-subject')).toContainText('Choose a new', { timeout: 4000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByTestId('preview-subject')).toContainText('Wanjiku Mwangi');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved. The next email of this kind uses these words.')).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/settings/email/templates/account_password_reset', 'Reset your password');
    await expect(page.getByLabel('Subject')).toHaveValue('Choose a new {{tradingName}} password, {{recipientName}}');
    await expect(page.getByText(/^Changed/).first()).toBeVisible();

    // A value the email does not offer is refused, and nothing is saved.
    await page.getByLabel('Message').fill('Hello {{nobody}}');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'not offered' })).toBeVisible({ timeout: 30_000 });

    const confirm = page.getByRole('button', { name: /^Confirm: Go back to the original words/ });
    await clickUntilVisible(page.getByRole('button', { name: /^Go back to the original words/ }), confirm);
    await confirm.click();
    await expect(page.getByText('The original words are back.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Subject')).toHaveValue('Reset your {{tradingName}} password');
    await page.getByText(/^Earlier changes/).click();
    await expect(page.getByRole('list', { name: 'Earlier changes' }).getByText('Went back to the original').first()).toBeVisible();
  });
});
