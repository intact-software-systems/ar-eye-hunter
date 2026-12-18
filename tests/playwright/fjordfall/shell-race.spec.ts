import { expect, test } from '@playwright/test';

import { button, drawBoot, picture, worldFile } from './studio-controls.ts';

test('turn my island into a shell race and give a friend another turn', async ({ page }) => {
    test.slow();
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    page.once('dialog', (dialog) => dialog.accept());
    for (const name of ['Build', 'Games', 'Sandbox']) {
        await button(page, name).click();
    }
    const before = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'Make shell race').click();
    await page.getByLabel('Time limit').fill('75');
    await button(page, 'Test game').click();
    for (let turn = 0; turn < 2; turn++) {
        if (turn) {
            await button(page, 'Play again').click();
        }
        await expect(page.getByText(/Quest 0 \/ 5 · Reach Shell Harbour/)).toBeVisible();
        await picture(page, 'start-' + turn);
        await page.keyboard.down('w');
        try {
            await expect(page.getByText(/solo won/)).toBeVisible({ timeout: 60000 });
        }
        finally {
            await page.keyboard.up('w');
        }
        await picture(page, 'finish-' + turn);
    }
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.sketch).toEqual(before.sketch);
    expect(world.objects).toEqual(before.objects);
    expect(world.terrain).toEqual(before.terrain);
    expect(world.game?.seconds).toBe(75);
});
