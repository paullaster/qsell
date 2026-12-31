import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';

// A person who is not signed in, so the sign-in screen is the one under test.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('a result is told by the feedback system', () => {
  test('a refused sign-in is an error message in view that stays until closed and never takes the cursor', async ({ page }) => {
    await page.goto('/login');
    await expect(async () => {
      await page.getByPlaceholder('Email').fill('nobody@example.test');
      await page.getByPlaceholder('Password').fill('not-the-password-1');
      await page.getByRole('button', { name: /sign in|log in/i }).click();
      const message = resultIn(page.getByRole('region', { name: 'Notifications' }), 'alert').first();
      await expect(message).toBeVisible({ timeout: 6000 });
      await expect(message).toContainText('Error');
      await expect(message).toBeInViewport();
      await expect(message).not.toBeFocused();
    }).toPass({ timeout: 60_000 });
    // An error is not timed out by default: it is still there after the time a success would have gone.
    await page.waitForTimeout(5000);
    const message = resultIn(page.getByRole('region', { name: 'Notifications' }), 'alert').first();
    await expect(message).toBeVisible();
    await message.getByRole('button', { name: 'Hide this message' }).click();
    await expect(message).toBeHidden();
  });
});
