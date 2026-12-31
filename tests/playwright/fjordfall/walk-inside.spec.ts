import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';
test('turn a fresh drawing into an editable walk-in room and undo', async ({ page }) => {
    await page.goto('/');
    for (
        const name of ['Start drawing', 'Ideas', 'Use starter', 'Build', 'Nature', 'Create terrain', 'Make enterable']
    ) {
        await button(page, name).click({ timeout: 4500 });
    }
    await expect(page.getByLabel('Front view')).toBeVisible();
    await button(page, 'Build room').click();
    await button(page, 'Done').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.terrain?.edits).toEqual({});
});

test('place a giant treehouse with a staircase then reopen it', async ({ page }) => {
    await page.goto('/');
    for (
        const name of ['Start drawing', 'Ideas', 'Use starter', 'Build', 'Nature', 'Create terrain', 'Make enterable']
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Room style').selectOption('Treehouse', { timeout: 3500 });
    await page.getByLabel('Room width').selectOption('12');
    await page.getByLabel('Approach').selectOption('Ramp', { timeout: 2500 });
    await page.getByLabel('Approach').selectOption('Stairs');
    await button(page, 'Paint windows').click();
    await page.getByLabel('Window brush').selectOption('Leaves');
    await button(page, 'Pane 2 · Air').click();
    await button(page, 'Build room').click();
    await button(page, 'Done').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.terrain?.edits['3,2,5']).toBe('Wood');
    expect(world.terrain?.edits['8,5,1']).toBe('Leaves');
});
test('send a trout on a cable car with a post parcel', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Build',
            'Nature',
            'Create terrain',
            'Post line',
            'Build cable car',
            'Done'
        ]
    ) {
        await button(page, name).click({ timeout: 5500 });
    }
    const { world } = await worldFile(page);
    expect(world.objects.find((o) => o.name === 'Cable car')?.abilities?.rideable).toBe(true);
    expect(world.objects.find((o) => o.name === 'Far stop')).toBeTruthy();
});
