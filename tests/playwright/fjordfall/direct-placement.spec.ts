import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, place, worldFile } from './studio-controls.ts';

for (const action of ['Move', 'Make another']) {
    test(action + ' from Play leaves the original untouched on Cancel', async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    const [original] = (await worldFile(page)).world.objects;
    for (const name of ['Close', 'Enter world', 'Actions for Creation 1', 'Make another', 'Land', 'Place here']) {
        await button(page, name).click();
    }
    const objects = (await worldFile(page)).world.objects;
    expect(objects).toHaveLength(2);
    expect(objects).toContainEqual(original);
    const copy = objects.find((item) => item.id !== original.id)!;
    for (const name of ['Close', 'Move again', 'Rotate', 'Move here']) {
        await button(page, name).click();
    }
    const revised = (await worldFile(page)).world.objects;
    expect(revised).toContainEqual(original);
    expect(revised.find((item) => item.id === copy.id)?.turns).not.toBe(copy.turns);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual(objects);
});

test('Retry saves each placement once after a double tap and preserves the moved drawing offline', async ({ page, context }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Place here')).toBeEnabled();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Place here').dblclick();
    await page.evaluate(holdWorldSave, true);
    await expect(button(page, 'Move again')).toBeDisabled({ timeout: 3000 });
    await failDatabaseOpen(page, 'fjordfall', 'until-restored');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Retry')).toBeEnabled();
    await expect(button(page, 'Move again')).toBeDisabled();
    await page.evaluate(() => document.dispatchEvent(new Event('restore-storage')));
    await button(page, 'Retry').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [original] = (await worldFile(page)).world.objects;
    for (const name of ['Close', 'Move again', 'Rotate', 'Land']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Move Creation 1')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Move here').dblclick();
    await expect(button(page, 'Saving')).toHaveText('Moving', { timeout: 2500 });
    await expect(button(page, 'Cancel')).toBeDisabled();
    await failDatabaseOpen(page, 'fjordfall', 'until-restored');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(page.getByText(/Could not save the move/)).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('restore-storage')));
    expect((await worldFile(page)).world.objects).toEqual([original]);
    await button(page, 'Close').click();
    await button(page, 'Move here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const objects = (await worldFile(page)).world.objects;
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({ id: original.id, libraryVersion: original.libraryVersion });
    expect(objects[0].turns).not.toBe(original.turns);
});
