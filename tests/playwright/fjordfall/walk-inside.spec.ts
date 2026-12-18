import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';
test('turn a fresh drawing into an editable walk-in room and undo', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Build', 'Landscape', 'Create terrain', 'Make enterable']) {
        await button(page, name).click({ timeout: 4500 });
    }
    await expect(page.getByLabel('Front view')).toBeVisible();
    await button(page, 'Build room').click();
    await button(page, 'Done').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.terrain?.edits).toEqual({});
});
