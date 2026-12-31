import { expect, test, type Page } from '@playwright/test';
import { resultIn } from './support/messages';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { quantityAt, setLedger, stockedProduct } from './support/stock-fixtures';
import { attemptTag } from './support/vendors';

// Adjustments by location work on the new stock ledger, which these tests switch on for themselves and off again at the end.
test.describe.configure({ mode: 'serial' });
test.beforeAll(() => setLedger('on'));
test.afterAll(() => setLedger('off'));

const newAdjustment = async (page: Page): Promise<void> => {
  await open(page, '/admin/inventory/adjustments', /Stock adjustments/);
  await page.getByRole('link', { name: 'New adjustment' }).click();
  await expect(page.getByRole('heading', { name: 'New stock adjustment', level: 2 })).toBeVisible({ timeout: 60_000 });
};

const addItem = async (page: Page, name: string): Promise<void> => {
  await pick(page, page.getByRole('combobox', { name: 'Search an item' }), name, new RegExp(name));
  await expect(page.getByRole('listitem').filter({ hasText: name }).first()).toBeVisible({ timeout: 30_000 });
};

const rules = async (page: Page, set: (page: Page) => Promise<void>): Promise<void> => {
  await open(page, '/admin/settings/inventory/adjustments', /Adjustment rules/);
  await expect(page.getByRole('region', { name: 'Rules for stock adjustments' })).toBeVisible({ timeout: 60_000 });
  await set(page);
  await page.getByRole('button', { name: 'Save the rules' }).click();
  await expect(page.getByText(/^Saved\. It applies/)).toBeVisible({ timeout: 30_000 });
};

test.describe('adjusting the stock', () => {
  test('a loss is entered, shown before it moves, handed in and posted, and the screens fit every width', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const item = stockedProduct(`a${tag}`, 10);

    await newAdjustment(page);
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await expect(page.getByRole('link', { name: 'Back to adjustments' }).first()).toBeVisible();
    await pick(page, page.getByRole('combobox', { name: 'Where the stock is' }), 'MAIN', /MAIN/);
    await addItem(page, item.name);

    const line = page.getByRole('listitem').filter({ hasText: item.name }).first();
    await page.getByRole('radio', { name: 'Less' }).check();
    await line.getByLabel(`Quantity of ${item.name}`).fill('3');
    await pick(page, line.getByRole('combobox', { name: 'Reason' }), 'Damaged', /Damaged/);
    // What it will do is shown before anything moves.
    await expect(line.locator('[data-result]')).toContainText('10', { timeout: 30_000 });
    await expect(line.locator('[data-result]')).toContainText('7');
    await expect(line.locator('[data-result]')).toContainText('-3');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    expect(quantityAt(item.name, 'MAIN')).toBe(10);

    await page.getByTestId('adjust-hand-in').click();
    await expect(page.getByRole('heading', { name: /^Adjustment ADJ-/, level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Posted', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    expect(quantityAt(item.name, 'MAIN')).toBe(7);
    await expect(page.getByRole('region', { name: 'History' })).toContainText('Posted');
    await noHorizontalScroll(page);
  });

  test('a problem is said on the line, and nothing moves while it stands', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const item = stockedProduct(`p${tag}`, 4);
    await newAdjustment(page);
    await pick(page, page.getByRole('combobox', { name: 'Where the stock is' }), 'MAIN', /MAIN/);
    await addItem(page, item.name);
    const line = page.getByRole('listitem').filter({ hasText: item.name }).first();
    await page.getByRole('radio', { name: 'Less' }).check();
    await line.getByLabel(`Quantity of ${item.name}`).fill('9');
    await pick(page, line.getByRole('combobox', { name: 'Reason' }), 'Damaged', /Damaged/);
    await expect(resultIn(line, 'alert').filter({ hasText: 'cannot be taken out' })).toBeVisible({ timeout: 30_000 });
    await expect(resultIn(line, 'alert').filter({ hasText: 'cannot be taken out' })).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId('adjust-hand-in')).toBeDisabled();
    expect(quantityAt(item.name, 'MAIN')).toBe(4);
    // Leaving asks first, since there is something typed that is not saved; nothing was moved.
    await page.getByRole('button', { name: 'Leave this adjustment' }).first().click();
    await page.getByRole('button', { name: 'Confirm: Leave this adjustment' }).first().click();
    await expect(page.getByRole('heading', { name: 'Stock adjustments', level: 2 })).toBeVisible({ timeout: 30_000 });
    expect(quantityAt(item.name, 'MAIN')).toBe(4);
  });

  test('a large loss waits for a second person, who approves it, and the rules can be changed', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const item = stockedProduct(`w${tag}`, 10);
    await rules(page, async (p) => {
      await p.getByLabel('Stock lost worth more than').fill('100');
      await p.getByRole('checkbox', { name: /The approver must be someone else/ }).uncheck();
    });
    try {
      await newAdjustment(page);
      await pick(page, page.getByRole('combobox', { name: 'Where the stock is' }), 'MAIN', /MAIN/);
      await addItem(page, item.name);
      const line = page.getByRole('listitem').filter({ hasText: item.name }).first();
      await page.getByRole('radio', { name: 'Less' }).check();
      await line.getByLabel(`Quantity of ${item.name}`).fill('3');
      await pick(page, line.getByRole('combobox', { name: 'Reason' }), 'Damaged', /Damaged/);
      await expect(page.getByText('A second person will be asked to agree:')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/more than 100\.00/)).toBeVisible();
      await page.getByTestId('adjust-hand-in').click();
      await expect(page.getByText('Waiting for approval').first()).toBeVisible({ timeout: 60_000 });
      expect(quantityAt(item.name, 'MAIN')).toBe(10);
      await page.getByTestId('adjust-approve').click();
      await expect(page.getByText('Posted', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
      expect(quantityAt(item.name, 'MAIN')).toBe(7);
      await noHorizontalScroll(page);
    } finally {
      await rules(page, async (p) => {
        await p.getByLabel('Stock lost worth more than').fill('0');
        await p.getByRole('checkbox', { name: /The approver must be someone else/ }).check();
      });
    }
  });

  test('reasons can be added, changed and stopped', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const code = `DIP${tag}`.slice(0, 28);
    await open(page, '/admin/settings/inventory/adjustments', /Adjustment rules/);
    await expect(page.getByRole('region', { name: 'Reasons for stock adjustments' })).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await page.getByRole('button', { name: 'Add a reason' }).click();
    const form = page.getByRole('form', { name: 'New reason' });
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Name').fill(`Tank dip ${tag}`);
    await form.getByLabel(/Expected loss/).fill('0.5');
    await form.getByRole('button', { name: 'Save the reason' }).click();
    const row = page.locator(`[data-reason="${code}"]`);
    await expect(row).toContainText('0.5% expected', { timeout: 30_000 });
    await row.getByRole('button', { name: `Stop Tank dip ${tag}` }).click();
    await expect(row).toContainText('Stopped', { timeout: 30_000 });
    await row.getByRole('button', { name: `Use again Tank dip ${tag}` }).click();
    await expect(row).not.toContainText('Stopped', { timeout: 30_000 });
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
  });
});
