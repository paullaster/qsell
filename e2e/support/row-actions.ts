import { expect, type Locator, type Page } from '@playwright/test';

/** A step kept in a row's three-dot menu: open the menu, check it sits inside the window, press the step. */
export async function inMenu(page: Page, row: Locator, name: string): Promise<void> {
  await row.getByRole('button', { name: /^More actions/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const size = page.viewportSize();
  expect(box !== null && size !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true);
  await menu.getByRole('menuitem', { name }).click();
}
