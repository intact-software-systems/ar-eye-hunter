import { expect, test } from '@playwright/test';

test('the host can check scoring and player capacity before inviting friends', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/Host with a temporary account/)).toBeVisible({ timeout: 20000 });
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Host Trivia' }).click();
    await expect(page.getByRole('heading', { name: 'Trivia' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/Up to 6 players/)).toBeVisible();
    await expect(page.getByText(/one point for each correct answer/)).toBeVisible();
});
