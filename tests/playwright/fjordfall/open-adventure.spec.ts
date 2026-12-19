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
    await expect(page.getByText('You brought Villager home')).toBeVisible({ timeout: 2000 });
    await expect(page.getByText('Home 1 / 1', { exact: true })).toBeVisible();
    const resume = button(page, 'Back to play');
    await resume.click();
    await expect(resume).toBeHidden();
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

test('offline firefly trail lights the kept world in daylight', async ({ page, context }) => {
    await adventure(page, 'The Last Firefly');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await button(page, 'Keep adventure').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Enter world').click();
    await page.keyboard.down('w');
    await expect(button(page, 'Keep ending')).toBeVisible({ timeout: 15000 });
    await page.keyboard.up('w');
    await button(page, 'Keep ending').click();
    await expect(button(page, 'Enter world')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.terrain?.night).toBe(false);
    expect(world.objects.filter((o) => Object.values(o.surfaceEffects ?? {}).includes('Lights'))).toHaveLength(3);
});
