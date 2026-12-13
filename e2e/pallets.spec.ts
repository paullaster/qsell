import { expect, test, type Page } from '@playwright/test';
import { noHorizontalScroll, noInnerHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { forgetWarehouse, palletFixture, palletState } from './support/warehouse-fixtures';
import { attemptTag } from './support/vendors';

test.describe.configure({ mode: 'serial' });
test.afterAll(() => forgetWarehouse());

/** What a phone with a camera and a code reader does, said in the page before it loads: a camera that shows one frame, and a reader that finds this text. */
async function fakeCamera(page: Page, text: string): Promise<void> {
  await page.addInitScript((found) => {
    class Detector {
      detect(): Promise<{ rawValue: string }[]> {
        return Promise.resolve([{ rawValue: found }]);
      }
    }
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = Detector;
    navigator.mediaDevices.getUserMedia = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 48;
      canvas.getContext('2d')?.fillRect(0, 0, 64, 48);
      return Promise.resolve(canvas.captureStream(5));
    };
  }, text);
}

test.describe('pallets and cases', () => {
  test('a supervisor opens a pallet, sees what is on it, moves it whole and takes a line off', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const fixture = palletFixture(`a${tag}`);
    await open(page, '/admin/inventory/bins', 'Bins and layout');
    await noNativeSelect(page);
    await pick(page, page.getByRole('combobox', { name: 'Location' }), fixture.code, new RegExp(fixture.code));
    await page.getByRole('tab', { name: 'Pallets' }).click();
    await page.getByLabel('Find a pallet or a bin').fill(fixture.unit);
    await page.getByRole('list', { name: 'Pallets in this place' }).getByRole('button').first().click();
    const detail = page.getByRole('region', { name: `Pallet ${fixture.unit}` });
    await expect(detail).toBeVisible({ timeout: 60_000 });
    const table = detail.getByRole('table', { name: `What is on ${fixture.unit}` });
    await expect(table).toContainText(fixture.name, { timeout: 30_000 });
    await expect(table).toContainText('20');
    await noHorizontalScroll(page);
    await noInnerHorizontalScroll(page);
    // The main job, moving the pallet, is in view without scrolling on a desktop window.
    if (testInfo.project.name === 'desktop') {
      await page.setViewportSize({ width: 1280, height: 720 });
      const box = await detail.getByRole('button', { name: 'Move it' }).boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThan(720);
    }

    // Four of the 24 in the bin are not on any pallet, and can be put on this one.
    const put = detail.getByRole('form', { name: 'Put stock on the pallet' });
    await put.getByRole('button', { name: new RegExp(fixture.name) }).click();
    await expect(put.getByLabel(/How many/)).toHaveValue('4');
    await put.getByLabel(/How many/).fill('3');
    await put.getByRole('button', { name: 'Put it on' }).click();
    await expect(table).toContainText('23', { timeout: 30_000 });

    const move = detail.getByRole('form', { name: 'Move the pallet' });
    await pick(page, move.getByRole('combobox', { name: 'Move the whole pallet to' }), 'A-3', /A-3/);
    await move.getByRole('button', { name: 'Move it' }).click();
    await expect(detail).toContainText('in A-3', { timeout: 30_000 });
    expect(palletState(fixture.unit)).toEqual({ bin: 'A-3', lines: `${fixture.name}:23` });
    await noHorizontalScroll(page);
  });

  test('a loader scans a pallet with the phone camera, types the bin, and the whole pallet moves', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const fixture = palletFixture(`b${tag}`);
    await fakeCamera(page, `qsell:hu:${fixture.unit}`);
    await page.goto('/warehouse/pallets');
    await expect(page.getByRole('heading', { name: 'Move a pallet' })).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);

    // The camera is used where the phone can read codes: its reading finds the pallet with no typing.
    await page.getByRole('button', { name: 'Scan with the camera' }).first().click();
    const found = page.getByRole('region', { name: `Pallet ${fixture.unit}` });
    await expect(found).toBeVisible({ timeout: 60_000 });
    await expect(found).toContainText(fixture.name);
    await expect(found).toContainText('In A-1');

    // A bin that is not there is refused in words; the right one is confirmed before anything moves.
    const bin = found.getByLabel('Scan or type the bin it goes to');
    await bin.fill('Z-9');
    await found.getByRole('button', { name: 'Use this bin' }).click();
    await found.getByRole('button', { name: 'Yes, move it' }).click();
    await expect(page.getByText('No bin Z-9 could be found in this place.')).toBeVisible({ timeout: 30_000 });
    await bin.fill('a-4');
    await found.getByRole('button', { name: 'Use this bin' }).click();
    await expect(found).toContainText('from A-1 to A-4');
    await found.getByRole('button', { name: 'Yes, move it' }).click();
    await expect(page.getByText(`${fixture.unit} is now in A-4.`)).toBeVisible({ timeout: 30_000 });
    expect(palletState(fixture.unit).bin).toBe('A-4');
    await noHorizontalScroll(page);
  });

  test('an unknown pallet code is refused in words', async ({ page }) => {
    await page.goto('/warehouse/pallets');
    await expect(page.getByRole('heading', { name: 'Move a pallet' })).toBeVisible({ timeout: 60_000 });
    await page.getByLabel('Scan or type the pallet').fill('HU-9999999');
    await page.getByRole('button', { name: 'Find it' }).click();
    await expect(page.getByText('No pallet HU-9999999 could be found.')).toBeVisible({ timeout: 30_000 });
  });
});
