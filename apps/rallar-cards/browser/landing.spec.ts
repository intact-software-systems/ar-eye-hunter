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
