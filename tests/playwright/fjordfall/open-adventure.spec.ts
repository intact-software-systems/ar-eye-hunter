import { expect, test, type Page } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

async function adventure(page: Page, title: string) {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Open adventures']) {
        await button(page, name).click({ timeout: 4500 });
    }
    await page.getByLabel('Adventure idea').selectOption(title);
}
test('ride the lift to deliver a villager then keep a clean course', async ({ page }) => {
    await adventure(page, 'The Floating Village');
    await button(page, 'Rehearse adventure').click();
    await page.keyboard.down('w');
    await expect(page.getByText('Together won')).toBeVisible({ timeout: 16000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await button(page, 'Keep adventure').click();
    expect((await worldFile(page)).world.game?.outcome).toBe('The Floating Village');
});
test('a song wakes the giant, and only a real visit can keep a new ending world', async ({ page }) => {
    await adventure(page, 'The Sleeping Mountain');
    await page.getByLabel('Song ending').fill('The giant sang back');
    for (const action of ['Rehearse adventure', 'Keep adventure']) {
        await button(page, action).click();
        if (action === 'Keep adventure') {
            await expect(button(page, 'Saved')).toBeVisible();
            await button(page, 'Enter world').click();
        }
        await page.keyboard.down('w');
        await expect(page.getByText('The giant sang back', { exact: true })).toBeVisible({ timeout: 14000 });
        await page.keyboard.up('w');
        if (action === 'Rehearse adventure') {
            await expect(button(page, 'Keep ending')).toHaveCount(0);
            await button(page, 'Edit world').click();
        }
    }
    await button(page, 'Keep ending').click();
    await expect(button(page, 'Enter world')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.game).toBeUndefined();
    expect(world.objects[2].name).toContain('The giant sang back');
});
