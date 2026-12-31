import { expect, test } from '@playwright/test';

test('Matches explains an empty search result and keeps hidden accounts intact', async ({ page }) => {
    await page.goto('/');
    const username = page.getByRole('region', { name: 'Hearts matches' }).getByLabel('Username');
    await username.fill('guest');
    const search = page.getByRole('searchbox', { name: 'Search games' });
    await search.fill('Checkers');
    await expect(page.getByRole('heading', { name: 'Checkers' })).toBeVisible();
    await page.getByRole('link', { name: 'Matches', exact: true }).press('Enter');
    await expect(page).toHaveURL('/?q=Checkers#matches');
    const empty = page.getByRole('status').filter({ hasText: 'No live listings for these games.' });
    await expect(empty).toBeInViewport();
    await expect(page.getByRole('region', { name: / matches$/ })).toHaveCount(0);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Back to games' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(search).toBeInViewport();
    await search.fill('Hearts');
    await expect(username).toBeVisible();
    await expect(username).toHaveValue('guest');
    await expect(empty).toHaveCount(0);
});
