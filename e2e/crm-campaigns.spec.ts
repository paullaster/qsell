import { saidIn } from './support/messages';
import { expect, test } from '@playwright/test';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';

test.describe('CRM campaigns', () => {
  test('a text campaign is written, shows who it would reach before it goes, is saved as a draft and refused when nobody has agreed', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    const name = `Weekend offer ${tag}`;
    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /Campaigns/ }).first()).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/crm/campaigns', 'Campaigns');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await clickUntilVisible(page.getByRole('button', { name: 'New campaign' }), page.getByRole('dialog', { name: 'New campaign' }));
    const dialog = page.getByRole('dialog', { name: 'New campaign' });
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Message', { exact: true }).fill('Hello {name}, fresh stock is in this weekend.');
    await dialog.getByLabel('Town').fill(`Nowhere${tag}`);
    await expect(saidIn(dialog, /people would get it/)).toBeVisible({ timeout: 30_000 });
    await expect(saidIn(dialog, /0 people would get it/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Save as draft' }).click();
    await expect(page.getByRole('status').filter({ hasText: `${name} was saved as a draft` })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const row = page.getByTestId('campaign-row').filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Nobody would receive/ })).toBeVisible({ timeout: 30_000 });
    await expect(row.getByText('Draft')).toBeVisible();
  });
});
