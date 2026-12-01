import { expect, test, type Page } from '@playwright/test';
import { pick } from './support/quotes';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';

const pages = (body: Buffer): number => (body.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
const widthMm = (body: Buffer): number => {
  const box = /\/MediaBox \[([^\]]+)\]/.exec(body.toString('latin1'))?.[1] ?? '';
  return Math.round((Number(box.trim().split(/\s+/)[2] ?? 0) * 25.4) / 72);
};

async function setReceiptPrinting(page: Page, paper: string, paperOption: RegExp, copies: string): Promise<void> {
  await open(page, '/admin/settings/printing', 'Printing');
  const card = page.getByRole('region', { name: 'Payment receipt' });
  await pick(page, card.getByRole('combobox', { name: 'Paper' }), paper, paperOption);
  await card.getByLabel('Copies when it is first printed').fill(copies);
  await page.getByRole('button', { name: 'Save changes' }).first().click();
  await expect(page.getByText('Saved. The next printout follows these settings.')).toBeVisible({ timeout: 30_000 });
}

test.describe('printing settings', () => {
  test('each document has its own printer, paper and copies, kept after a reload, with no horizontal scrolling', async ({ page }) => {
    test.slow();
    await open(page, '/admin/settings/printing', 'Printing');
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    for (const name of ['Tax invoice', 'Proforma invoice', 'Quotation', 'Receipt for a cash sale', 'Payment receipt', 'Credit note', 'Return note', 'Delivery note']) {
      await expect(page.getByRole('region', { name })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Save changes' }).first()).toBeDisabled();

    const card = page.getByRole('region', { name: 'Credit note' });
    await pick(page, card.getByRole('combobox', { name: 'Printer type' }), 'ETR', /ETR/);
    await pick(page, card.getByRole('combobox', { name: 'Paper' }), 'Another', /Another size/);
    await card.getByLabel('Paper width (mm)').fill('112');
    await card.getByLabel('A roll: cut to the length of what is printed').check();
    await card.getByLabel('Printer name').fill('Gate ETR');
    await card.getByLabel('Most copies at one time').fill('4');
    await card.getByLabel('Copies when it is first printed').fill('3');
    await card.getByLabel('Word that marks a copy').fill('duplicate');
    await expect(card).toContainText('Prints as “DUPLICATE 2”.');
    await expect(card).toContainText('112 × roll mm');
    await page.getByRole('button', { name: 'Save changes' }).first().click();
    await expect(page.getByText('Saved. The next printout follows these settings.')).toBeVisible({ timeout: 30_000 });

    await open(page, '/admin/settings/printing', 'Printing');
    const again = page.getByRole('region', { name: 'Credit note' });
    await expect(again).toContainText('112 × roll mm · ETR / fiscal printer · 3 copies');
    await expect(again.getByLabel('Printer name')).toHaveValue('Gate ETR');
    await expect(again.getByLabel('Word that marks a copy')).toHaveValue('DUPLICATE');
    await noHorizontalScroll(page);

    // Put the standard back so no other test meets a roll for credit notes.
    await pick(page, again.getByRole('combobox', { name: 'Paper' }), 'A4', /A4/);
    await pick(page, again.getByRole('combobox', { name: 'Printer type' }), 'Office', /Office printer/);
    await again.getByLabel('Copies when it is first printed').fill('1');
    await again.getByLabel('Printer name').fill('');
    await again.getByLabel('Word that marks a copy').fill('COPY');
    await page.getByRole('button', { name: 'Save changes' }).first().click();
    await expect(page.getByText('Saved. The next printout follows these settings.')).toBeVisible({ timeout: 30_000 });
  });

  test('a receipt comes out as the original with its copies on the chosen paper, and a later printout is the next copy', async ({ page }, testInfo) => {
    test.slow();
    await setReceiptPrinting(page, '80', /80 mm roll/, '2');
    try {
      const amount = testInfo.project.name === 'phone' ? '81.00' : '82.00';
      await open(page, '/admin/finance/receipts/new', 'New receipt');
      await pick(page, page.getByRole('combobox', { name: 'Customer' }), 'Alice', /Alice Cash/);
      await pick(page, page.getByRole('combobox', { name: 'Payment method' }), 'E2E', /E2E Cash/);
      await page.getByLabel(/^Amount/).fill(amount);
      await page.getByRole('button', { name: 'Save as draft' }).click();
      await expect(page).toHaveURL(/\/admin\/finance\/receipts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
      const id = /receipts\/([0-9a-f-]{36})$/.exec(page.url())?.[1] ?? '';
      await page.getByRole('button', { name: 'Post receipt' }).click();
      await expect(page.getByText(/^Posted/).first()).toBeVisible({ timeout: 30_000 });

      const url = `/api/admin/finance/receipts/${id}/pdf`;
      const first = await page.request.get(`${url}?inline=1`);
      expect(first.status()).toBe(200);
      const original = await first.body();
      expect(pages(original)).toBe(2);
      expect(widthMm(original)).toBe(80);

      // Printing it again is a copy, one more, and the number carries on.
      const next = await page.request.get(`${url}?inline=1`);
      expect(pages(await next.body())).toBe(1);
      const several = await page.request.get(`${url}?copies=3`);
      expect(pages(await several.body())).toBe(3);
      // More than the document allows at once is refused, and nothing is printed.
      const tooMany = await page.request.get(`${url}?copies=11`);
      expect(tooMany.status()).toBe(400);
      expect(((await tooMany.json()) as { error: string }).error).toMatch(/At most/);
    } finally {
      await setReceiptPrinting(page, 'A4', /A4/, '1');
    }
  });

  test('the history shows who printed what, with dates and totals, and narrows to nothing for a day long ago', async ({ page }) => {
    test.slow();
    await open(page, '/admin/settings/printing', 'Printing');
    await page.getByRole('link', { name: 'Who printed what' }).click();
    await expect(page.getByRole('heading', { name: 'Who printed what', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('prints-totals')).toContainText('Documents printed again', { timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    // The page is drawn before it is wired up, so the date is typed again until it is kept.
    await expect(async () => {
      await page.getByLabel('To', { exact: true }).fill('2000-01-31');
      await expect(page.getByLabel('To', { exact: true })).toHaveValue('2000-01-31', { timeout: 2000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByTestId('prints-empty')).toContainText('No printouts match', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Show all dates' }).click();
    await expect(page.getByLabel('To', { exact: true })).toHaveValue('');
  });
});
