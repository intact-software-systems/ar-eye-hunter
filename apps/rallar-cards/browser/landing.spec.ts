import { expect, test } from '@playwright/test';

import { checkPublicEntry } from './check-public-entry.ts';

test('public entry ignores caller-supplied return targets and cannot redeem a court', async ({ page }) => {
    await checkPublicEntry(page);
});

test('direct links open only the configured titles', async ({ page }) => {
    if (!process.env.CARDS_RECOVERY) {
        await page.goto('/eights');
        await expect(page.getByRole('button', { name: 'Host Crazy Eights' })).toBeVisible();
        return;
    }
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Host Hearts' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Crazy Eights' })).toHaveCount(0);
    await page.goto('/eights');
    await expect(page.getByRole('alert')).toContainText('unavailable');
    await page.getByRole('link', { name: 'Hearts' }).click();
    await expect(page.getByRole('button', { name: 'Host Hearts' })).toBeVisible();
});

test('players can check the rules and paste an invitation without hosting', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Card library' })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'How to play' }).click();
    await expect(page.getByRole('dialog')).toContainText('queen of spades');
    await expect(page.getByRole('dialog').getByText(/2 of clubs/)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Join with link' }).click();
    await expect(page.getByLabel('Private invitation')).toBeFocused();
    await page.getByRole('button', { name: 'Join game' }).click();
    await expect(page.getByRole('alert')).toContainText('private invitation');
    await expect(page).toHaveURL('/');
});
