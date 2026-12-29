import { expect, test } from '@playwright/test';

test('favorite games survive reload, respect search and can be removed without a profile', async ({ page }) => {
    await page.goto('/?watch=private');
    const favorite = page.getByRole('button', { name: 'Favorite Trivia' });
    await favorite.click();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    const first = page.getByRole('article').first();
    await expect(first.getByRole('heading')).toHaveText('Trivia');
    await expect(first.getByRole('link')).toHaveCount(0);
    await page.getByRole('searchbox').fill('Checkers');
    await expect(favorite).toHaveCount(0);
    await page.getByRole('searchbox').clear();
    await favorite.press('Enter');
    await expect(favorite).toHaveAttribute('aria-pressed', 'false');
    await page.reload();
    await expect(favorite).toBeEnabled();
    await expect(favorite).toHaveAttribute('aria-pressed', 'false');
});

test('discovery remains usable when local storage is unavailable', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    await page.goto('/');
    await expect(page.getByText('Favorites unavailable on this browser.')).toBeVisible();
    await page.getByRole('searchbox').fill('Checkers');
    await expect(page.getByRole('link', { name: 'Open Table' })).toBeVisible();
});
