import { expect, test } from '@playwright/test';

import { checkPublicEntry } from './check-public-entry.ts';

test('public entry ignores caller-supplied return targets and cannot redeem a court', async ({ page }) => {
    await checkPublicEntry(page);
});

test('a direct Crazy Eights link offers temporary hosting', async ({ page }) => {
    await page.goto('/eights');
    await expect(page.getByRole('button', { name: 'Host Crazy Eights' })).toBeVisible();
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

test('a cut-off link or one for another game is explained on arrival', async ({ page }) => {
    const fields = '&workspaceId=default&groupId=demo&join=' + 'a'.repeat(64);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Host Hearts' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    for (
        const link of ['/#applicationId=rallar-cards' + fields.slice(0, -9), '/#applicationId=rallar-party' + fields]
    ) {
        await page.goto('about:blank');
        await page.goto(link);
        await expect(page.getByRole('alert')).toContainText('cut off or is for another game', { timeout: 20000 });
        await expect(page).toHaveURL('/');
    }
});
