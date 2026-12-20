import { expect, test } from '@playwright/test';

import {
    button,
    place,
    worldFile
} from './studio-controls.ts';

for (const action of ['Move', 'Make another']) {
    test(action + ' from Play leaves the original untouched on Cancel', async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Try the trout').click();
        await place(page);
        const before = (await worldFile(page)).world.objects;
        await button(page, 'Close').click();
        await button(page, 'Enter world').click();
        await button(page, 'Actions for Creation 1').click();
        await button(page, action).click({ timeout: 3000 });
        await button(page, 'Cancel').click();
        expect((await worldFile(page)).world.objects).toEqual(before);
        await button(page, 'Close').click();
        await button(page, 'Resume play').click();
        await expect(button(page, 'Actions for Creation 1')).toBeVisible();
    });
}

test('changing one copy preserves the original through Undo', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    const [original] = (await worldFile(page)).world.objects;
    for (const name of ['Close', 'Enter world', 'Actions for Creation 1', 'Make another', 'Land', 'Place']) {
        await button(page, name).click();
    }
    const objects = (await worldFile(page)).world.objects;
    expect(objects).toHaveLength(2);
    expect(objects).toContainEqual(original);
    const copy = objects.find((item) => item.id !== original.id)!;
    for (const name of ['Close', 'Move again', 'Rotate', 'Place']) {
        await button(page, name).click();
    }
    const revised = (await worldFile(page)).world.objects;
    expect(revised).toContainEqual(original);
    expect(revised.find((item) => item.id === copy.id)?.turns).not.toBe(copy.turns);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual(objects);
});
