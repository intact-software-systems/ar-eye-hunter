import { expect, test } from '@playwright/test';

import { button, picture, place, worldFile } from './studio-controls.ts';

test('download one drawing offline and edit a gift without changing its author’s world', async ({ page, browser, baseURL }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await worldFile(page);
    await page.context().setOffline(true);
    await button(page, 'Together').click();
    await button(page, 'Make a gift').click();
    await page.getByRole('dialog').getByRole('button', { name: /Fjordfall.*Creation 1/ }).click();
    await button(page, 'Preview gift').click();
    await expect(page.getByLabel('Username')).toHaveCount(0);
    await picture(page, 'gift');
    const download = page.waitForEvent('download');
    await button(page, 'Download gift').click();
    const file = await (await download).path();
    await button(page, 'Done').click();
    await page.keyboard.press('Escape');
    const recipient = await browser.newPage({ baseURL });
    await recipient.goto('/#studio');
    await button(recipient, 'Worlds').click();
    await recipient.context().setOffline(true);
    await recipient.getByLabel('Import world').setInputFiles(file);
    await button(recipient, 'Gift').click();
    await button(recipient, 'Drive').click();
    await button(recipient, 'Keep ability').click();
    const edited = await worldFile(recipient);
    expect(edited.world.objects).toHaveLength(1);
    expect(edited.world.objects[0].abilities?.enabled).toContain('Drive');
    expect(edited.world.objects[0].sketch).toEqual(original.world.objects[0].sketch);
    expect(edited.world.sketch.grid.some(Boolean)).toBe(false);
    expect((await worldFile(page)).world).toEqual(original.world);
    await recipient.close();
});
