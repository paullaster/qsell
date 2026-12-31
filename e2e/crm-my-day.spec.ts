import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { clickUntilVisible, noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';

test.describe('CRM my day', () => {
  test('an activity is added, moved, finished with what came of it, and a repeating one makes the next', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-7)}`;
    await open(page, '/admin/hub/crm', /CRM/);
    await expect(page.getByRole('link', { name: /My day/ }).first()).toBeVisible({ timeout: 30_000 });
    await open(page, '/admin/crm/my-day', 'My day');
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await clickUntilVisible(page.getByRole('button', { name: 'Add an activity' }), page.getByRole('dialog', { name: 'Add an activity' }));
    const dialog = page.getByRole('dialog', { name: 'Add an activity' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /Write what has to be done/ })).toBeVisible({ timeout: 30_000 });
    await pick(page, dialog.getByRole('combobox', { name: 'Kind' }), 'Call', 'Call');
    await dialog.getByLabel('What to do').fill(`Call the buyer ${tag}`);
    await dialog.getByLabel('Repeat after (days)').fill('30');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(resultIn(dialog, 'alert').filter({ hasText: /needs a day to count from/ })).toBeVisible({ timeout: 30_000 });
    await dialog.getByLabel('Day', { exact: true }).fill('2099-03-10');
    if (testInfo.project.name === 'desktop') {
      const box = await dialog.getByRole('button', { name: 'Save' }).boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(720);
    }
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The activity was added' })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(tag);
    const row = page.getByTestId('activity-row').filter({ hasText: `Call the buyer ${tag}` }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Later');

    await row.getByRole('button', { name: 'Move' }).click();
    const move = page.getByRole('dialog', { name: new RegExp(`Move: Call the buyer ${tag}`) });
    await move.getByLabel('New day').fill('2099-03-12');
    await move.getByRole('button', { name: 'Move' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The activity was moved' })).toBeVisible({ timeout: 30_000 });

    await page.getByTestId('activity-row').filter({ hasText: `Call the buyer ${tag}` }).first().getByRole('button', { name: 'Done' }).click();
    const done = page.getByRole('dialog', { name: new RegExp(`Done: Call the buyer ${tag}`) });
    await done.getByLabel('What came of it').fill('Spoke to Njeri, order on Friday');
    await done.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'the next one is made' })).toBeVisible({ timeout: 30_000 });
    // The next of the series is open, 30 days after the day it was due.
    await expect(page.getByTestId('activity-row').filter({ hasText: `Call the buyer ${tag}` }).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Finished' }).click();
    await expect(page.getByTestId('activity-row').filter({ hasText: 'Spoke to Njeri' }).first()).toBeVisible({ timeout: 30_000 });
    await noInnerHorizontalScroll(page);
  });

  test('the settings keep the follow-ups made for you', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/crm', 'CRM settings');
    const form = page.getByRole('form', { name: 'Add a follow-up rule' });
    await expect(form).toBeVisible({ timeout: 30_000 });
    await pick(page, form.getByRole('combobox', { name: 'When' }), 'quote', /quote is raised/);
    await pick(page, form.getByRole('combobox', { name: 'Make a' }), 'Follow', 'Follow-up');
    await form.getByLabel('Saying').fill(`Ask about the quote ${tag}`);
    await form.getByLabel('Days after').fill('900');
    await form.getByRole('button', { name: 'Add the rule' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /0 to 365/ })).toBeVisible({ timeout: 30_000 });
    await form.getByLabel('Days after').fill('3');
    await form.getByRole('button', { name: 'Add the rule' }).click();
    await expect(page.getByRole('region', { name: 'Follow-up rules' })).toContainText(`Ask about the quote ${tag}`, { timeout: 30_000 });
    await page.getByRole('button', { name: `Remove the rule Ask about the quote ${tag}` }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The rule was removed' })).toBeVisible({ timeout: 30_000 });
    await noNativeSelect(page);
  });
});
