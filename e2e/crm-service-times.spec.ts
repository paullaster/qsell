import { expect, test } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';

test.describe('CRM service times', () => {
  test('a calendar, a policy and its times are set up, a bad time is refused, and the report opens', async ({ page }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name === 'phone' ? 'P' : 'D'}${String(Date.now()).slice(-6)}`;
    await open(page, '/admin/settings/crm', 'CRM settings');
    await noNativeSelect(page);

    const addCalendar = page.getByRole('form', { name: 'Add a calendar' });
    await expect(addCalendar).toBeVisible({ timeout: 30_000 });
    await addCalendar.getByLabel('New calendar').fill(`Office ${tag}`);
    await addCalendar.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Office ${tag} was added` })).toBeVisible({ timeout: 30_000 });
    const calendar = page.getByRole('region', { name: `Calendar Office ${tag}` });
    await calendar.getByRole('button', { name: 'Open' }).first().click();
    await calendar.getByRole('button', { name: 'Save the hours' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The hours were saved' })).toBeVisible({ timeout: 30_000 });
    const holiday = calendar.getByRole('form', { name: `Add a holiday to Office ${tag}` });
    // The card is drawn again just after the hours are saved, which clears what was typed; type again until it holds.
    await expect(async () => {
      await holiday.getByLabel('Day', { exact: true }).fill('2099-12-25');
      await holiday.getByLabel('Holiday').fill('Christmas Day');
      await holiday.getByLabel('Holiday').press('Enter');
      await expect(calendar).toContainText('Christmas Day', { timeout: 8_000 });
    }).toPass({ timeout: 60_000 });

    const policyForm = page.getByRole('form', { name: 'Add a policy' });
    await policyForm.getByLabel('Name').fill(`Standard ${tag}`);
    await pick(page, policyForm.getByRole('combobox', { name: 'Counted in' }), `Office ${tag}`, new RegExp(`Office ${tag}`));
    // Enter in the name field sends the form: on a phone the open list of the picker above still sits over the button when it is clicked.
    await policyForm.getByLabel('Name').press('Enter');
    await expect(page.getByRole('status').filter({ hasText: `Standard ${tag} was added` })).toBeVisible({ timeout: 30_000 });

    const policy = page.getByRole('region', { name: `Policy Standard ${tag}` });
    const target = policy.getByRole('form', { name: `Set a time on Standard ${tag}` });
    await pick(page, target.getByRole('combobox', { name: 'Time' }), 'Resolution', 'Resolution');
    await target.getByLabel('Minutes').fill('0');
    await target.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /whole number of working minutes/ })).toBeVisible({ timeout: 30_000 });
    await target.getByLabel('Minutes').fill('480');
    await target.getByLabel('Warn at %').fill('75');
    await target.getByRole('button', { name: 'Save' }).click();
    await expect(policy).toContainText('480 working minutes, warn at 75%', { timeout: 30_000 });
    await noHorizontalScroll(page);

    await open(page, '/admin/crm/service-levels', 'Service times');
    await expect(page.getByRole('form', { name: 'Choose the period' })).toBeVisible({ timeout: 30_000 });
    await noInnerHorizontalScroll(page);
  });
});
