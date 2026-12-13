import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('recover offline edits then transfer a tested creation without carrying the private workspace', async ({ page, browser, baseURL }) => {
    await page.goto('/#studio');
    await expect(button(page, 'Try the trout')).toBeVisible();
    await page.context().setOffline(true);
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Top').click();
    await page.getByRole('slider', { name: /Depth/ }).press('End');
    await button(page, 'Abilities').click();
    await button(page, 'Drive').click();
    await button(page, 'Try Drive').click();
    await button(page, 'Restart').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.context().setOffline(false);
    await page.reload();
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Top');
    await expect(page.getByRole('slider', { name: /Depth/ })).toHaveValue('16');
    const privateCopy = await worldFile(page);
    expect(privateCopy.world.objects).toHaveLength(0);
    await button(page, 'Close').click();
    await button(page, 'Place in world').click();
    await page.getByRole('spinbutton', { name: 'Height' }).fill('1');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { file, world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ height: 1, abilities: { enabled: ['Drive'] }, sketch: { depth: 16 } }]);
    const other = await browser.newPage({ baseURL });
    try {
        await other.goto('/#studio');
        await button(other, 'Worlds').click();
        await other.getByLabel('Import world').setInputFiles(file);
        await button(other, 'Creation 1').click();
        await button(other, 'Edit creation').click();
        await expect(other.getByRole('slider', { name: /Depth/ })).toHaveValue('16');
        await button(other, 'Cancel').click();
        expect((await worldFile(other)).world.objects).toEqual(world.objects);
    }
    finally {
        await other.close();
    }
});
