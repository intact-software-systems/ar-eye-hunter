import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('save a terrain stroke and undo it', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Landscape').click();
    await page.getByLabel('Landscape type').selectOption('Sky Islands');
    await page.getByLabel('World size').selectOption('2000');
    await button(page, 'Create terrain').click();
    await page.getByLabel('Terrain X').fill('-16');
    await button(page, 'Apply brush').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.terrain?.size).toBe(2000);
    expect(Object.keys(world.terrain!.edits).length).toBeGreaterThan(0);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.terrain?.edits).toEqual({});
});
