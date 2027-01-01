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

test('players can check the rules and paste an invitation without hosting', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Party games' })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'How to play' }).click();
    await expect(page.getByRole('dialog')).toContainText('one point for each correct answer');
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
    await expect(page.getByRole('button', { name: 'Host Trivia' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    for (
        const link of ['/#applicationId=rallar-party' + fields.slice(0, -9), '/#applicationId=rallar-cards' + fields]
    ) {
        await page.goto('about:blank');
        await page.goto(link);
        await expect(page.getByRole('alert')).toContainText('cut off or is for another game', { timeout: 20000 });
        await expect(page).toHaveURL('/');
    }
});
