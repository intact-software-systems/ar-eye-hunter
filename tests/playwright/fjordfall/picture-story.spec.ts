import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('rehearse a picture story privately, fix the key order and keep only on request', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'My story']) {
        await button(page, name).click({ timeout: 4500 });
    }
    await page.getByLabel('Story idea').selectOption({ label: 'Treasure hunt' });
    await button(page, 'Move Treasure earlier').click();
    await expect(page.getByRole('alert')).toContainText(/key.*before/i);
    await expect(button(page, 'Play my adventure')).toBeDisabled();
    await button(page, 'Move Key earlier').click();
    await button(page, 'Expand tools').click();
    await page.getByLabel('Story idea').scrollIntoViewIfNeeded();
    await picture(page, 'cards');
    await button(page, 'Play my adventure').click();
    await expect(page.getByText(/Quest 0 \/ 3/)).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(page.getByLabel('Story idea')).toHaveValue('Treasure hunt');
    await button(page, 'Keep story').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});

test('pick a cast from the world and cancel without replacing an existing game', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Delivery']) {
        await button(page, name).click({ timeout: 5500 });
    }
    for (const name of ['My story', 'Open adventures', 'Adventures', 'Done']) {
        const action = button(page, name);
        await expect(action).toBeVisible();
        expect(await action.evaluate((node) => node.scrollWidth <= node.clientWidth), name).toBe(true);
    }
    await button(page, 'My story').click();
    await button(page, 'Pick Helper on map').click();
    await expect(button(page, 'Cancel pick')).toBeVisible();
    await button(page, 'Cancel pick').click();
    await button(page, 'Back to games').click();
    await expect(button(page, 'Test game')).toBeVisible();
});

test('rehearse freely and remix an underwater search offline', async ({ page, context }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'My story']) {
        await button(page, name).click();
    }
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.getByLabel('Any route').check({ timeout: 3000 });
    await button(page, 'Play my adventure').click();
    await expect(page.getByText(/Quest 0 \/ 2/)).toBeVisible();
    await button(page, 'Edit world').click();
    await page.getByLabel('Story idea').selectOption('Underwater search');
    await button(page, 'Keep story').click();
    const { world } = await worldFile(page);
    expect(world.game?.diving).toBe(true);
    expect(world.game?.objectives.map((o) => o.kind)).toEqual(['Collect', 'Collect', 'Collect']);
});

test('practise the end with its parcel then start again from the beginning', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'My story']) {
        await button(page, name).click();
    }
    await page.getByLabel('Practise from').selectOption('2', { timeout: 3500 });
    await button(page, 'Practise scene').click();
    await expect(page.getByText(/Quest 0 \/ 2/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(button(page, 'Ending postcard')).toBeVisible({ timeout: 15000 });
    await page.keyboard.up('w');
    await button(page, 'Ending postcard').click();
    await expect(page.getByLabel('Photo preview')).toBeVisible();
    await page.keyboard.press('Escape');
    await button(page, 'Edit world').click();
    await button(page, 'Play my adventure').click();
    await expect(page.getByText(/Quest 0 \/ 3/)).toBeVisible();
});
