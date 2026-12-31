import { expect, type Locator, type Page } from '@playwright/test';

/**
 * A step kept in a row's three-dot menu: open the menu, check it sits inside the window, press the step.
 * A list that draws its rows again (after a move, a refetch) takes an open menu with it, so a person opens it again; so does this.
 */
export async function inMenu(page: Page, row: Locator, name: string): Promise<void> {
  await expect(async () => {
    await row.getByRole('button', { name: /^More actions/ }).click({ timeout: 5_000 });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5_000 });
    const box = await menu.boundingBox();
    const size = page.viewportSize();
    expect(box !== null && size !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true);
    await menu.getByRole('menuitem', { name }).click({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
}
