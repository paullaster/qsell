import { expect, test, type Page } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { forgetWarehouse, putAwayList, warehouseLayout, pickList } from './support/warehouse-fixtures';
import { attemptTag } from './support/vendors';

test.describe.configure({ mode: 'serial' });

/** The phone app has its own heading level, and its lists are read after the screen is up, so the page is opened and its first list waited for. */
async function openApp(page: Page, url: string, heading: string): Promise<void> {
  await page.goto(url);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible({ timeout: 60_000 });
}
test.afterAll(() => forgetWarehouse());

test.describe('the warehouse', () => {
  test('a supervisor makes a put-away list, sees its jobs, puts it first and cancels it with a reason', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const wh = warehouseLayout(`s${tag}`);
    await open(page, '/admin/inventory/tasks', 'Warehouse jobs');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    await pick(page, page.getByRole('combobox', { name: 'Place' }), wh.code, new RegExp(wh.code));
    await page.getByRole('button', { name: 'Make a put-away list' }).click();
    await expect(page.getByText(/^PUT-.* was made for \d+ jobs\.$/)).toBeVisible({ timeout: 60_000 });
    // The same stock does not make a second list.
    await page.getByRole('button', { name: 'Make a put-away list' }).click();
    await expect(page.getByText('Nothing is waiting to be put away.')).toBeVisible({ timeout: 60_000 });

    const lists = page.getByRole('list', { name: 'Job lists' });
    await lists.getByRole('button').first().click();
    const jobs = page.getByRole('table', { name: 'Jobs' });
    await expect(jobs).toContainText(wh.name, { timeout: 30_000 });
    await expect(jobs).toContainText('R-1');
    await noHorizontalScroll(page);

    await page.getByRole('button', { name: 'Do sooner' }).click();
    await expect(lists).toContainText('Priority +1', { timeout: 30_000 });

    await page.getByRole('button', { name: 'Cancel the list' }).click();
    const ask = page.getByRole('form', { name: 'Cancel the list' });
    await expect(ask.getByRole('button', { name: 'Yes, cancel it' })).toBeDisabled();
    await ask.getByLabel('Why is the list cancelled?').fill('Counted again first');
    await ask.getByRole('button', { name: 'Yes, cancel it' }).click();
    await expect(page.getByText(/was cancelled\.$/)).toBeVisible({ timeout: 30_000 });
  });

  test('a loader takes a list on the phone, is told off for the wrong bin, puts the goods away, and the confirmation survives no signal', async ({ page, context }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const wh = warehouseLayout(`p${tag}`, 6);
    const list = putAwayList(wh.code);
    expect(list.number).toMatch(/^PUT-/);

    await openApp(page, '/warehouse', 'My lists');
    await noHorizontalScroll(page);
    await expect(page.getByText(list.number, { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('listitem').filter({ hasText: list.number }).getByRole('button', { name: 'Take it' }).click();
    await page.getByRole('listitem').filter({ hasText: list.number }).getByRole('link', { name: 'Open' }).click();

    await expect(page.getByTestId('from-bin')).toHaveText('R-1', { timeout: 60_000 });
    const to = (await page.getByTestId('to-bin').textContent()) ?? '';
    expect(to).toMatch(/^A-\d$/);
    await noHorizontalScroll(page);
    await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled();

    // The wrong bin is refused in words; the right one is accepted.
    const bin = page.getByLabel(/Scan or type the bin you put it in/);
    await bin.fill('Z-9');
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Check the label on the bin' })).toBeVisible();
    await bin.fill(to.toLowerCase());
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByText('Right bin.')).toBeVisible();

    // No signal: the job is done on the phone and waits to be sent.
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Every job on this list is done.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/\d+ waiting to be sent/)).toBeVisible({ timeout: 30_000 });
    await context.setOffline(false);
    await page.getByRole('button', { name: /waiting to be sent/ }).click();
    await expect(page.getByText(/waiting to be sent/)).toBeHidden({ timeout: 60_000 });

    // The server has it: the supervisor sees the list done.
    await open(page, '/admin/inventory/tasks', 'Warehouse jobs');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Job lists' })).toContainText(list.number, { timeout: 60_000 });
  });

  test('a pick list holds the stock and the loader picks the right bin', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const wh = warehouseLayout(`k${tag}`, 9);
    const put = putAwayList(wh.code);
    await openApp(page, '/warehouse', 'My lists');
    await page.getByRole('listitem').filter({ hasText: put.number }).getByRole('button', { name: 'Take it' }).click();
    await page.getByRole('listitem').filter({ hasText: put.number }).getByRole('link', { name: 'Open' }).click();
    const to = (await page.getByTestId('to-bin').textContent()) ?? '';
    await page.getByLabel(/Scan or type the bin you put it in/).fill(to);
    await page.getByRole('button', { name: 'Check' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Every job on this list is done.')).toBeVisible({ timeout: 60_000 });

    const made = pickList(wh.code, wh.id, 4);
    await openApp(page, '/warehouse', 'My lists');
    await page.getByRole('listitem').filter({ hasText: made.number }).getByRole('button', { name: 'Take it' }).click();
    await page.getByRole('listitem').filter({ hasText: made.number }).getByRole('link', { name: 'Open' }).click();
    await expect(page.getByTestId('from-bin')).toHaveText(to, { timeout: 60_000 });
    await expect(page.getByText(/Pick\s+4/)).toBeVisible();
    // Finding less than asked needs a reason.
    await page.getByLabel(/^How many/).fill('3');
    await expect(page.getByRole('group', { name: 'Why less was found' })).toBeVisible();
    await page.getByLabel(/Scan or type the bin you are at/).fill(to);
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled();
    await page.getByRole('group', { name: 'Why less was found' }).getByRole('button', { name: 'Damaged' }).click();
    await expect(page.getByRole('button', { name: 'Done' })).toBeEnabled();
  });

  test('the reports, the removal rules and the checks open and say something useful', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const wh = warehouseLayout(`r${tag}`, 5);
    await open(page, '/admin/reports/warehouse-stock-by-bin', 'Warehouse reports');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await pick(page, page.getByRole('combobox', { name: 'Place' }), wh.code, new RegExp(wh.code));
    await page.getByRole('button', { name: 'Show the report' }).click();
    const table = page.getByRole('table', { name: 'Stock by bin' });
    await expect(table).toContainText(wh.name, { timeout: 60_000 });
    await expect(table).toContainText('Total');
    await noHorizontalScroll(page);

    await open(page, '/admin/inventory/bins', 'Bins and layout');
    await page.getByRole('tab', { name: 'Removal rules' }).click();
    await page.getByRole('button', { name: 'New rule' }).click();
    const form = page.getByRole('form', { name: 'Removal rule' });
    await form.getByLabel('Name').fill(`Oldest first ${tag}`);
    await pick(page, form.getByRole('combobox', { name: 'Which stock goes first' }), 'Oldest', /Oldest stock first/);
    await form.getByRole('button', { name: 'Save as a draft' }).click();
    await expect(page.getByText('The rule is saved as a draft. Publish it to use it.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list', { name: 'Removal rules' })).toContainText(`Oldest first ${tag}`);

    await page.getByRole('tab', { name: 'Checks' }).click();
    await page.getByRole('button', { name: 'Check now' }).click();
    await expect(page.getByRole('region', { name: 'Last check' })).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
  });

  test('the Reports page lists the warehouse reports and opens the warehouse screen on the one chosen', async ({ page }) => {
    test.slow();
    await page.goto('/admin/reports');
    await expect(page.getByRole('link', { name: /Stock that has not moved/ }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('link', { name: /Warehouse work/ }).first()).toBeVisible();
    await noHorizontalScroll(page);
    await page.goto('/admin/reports/warehouse-idle-stock');
    await expect(page).toHaveURL(/\/admin\/reports\/warehouse-idle-stock/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Stock that has not moved', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Not moved in 90 days' })).toHaveAttribute('aria-pressed', 'true');
  });
});
