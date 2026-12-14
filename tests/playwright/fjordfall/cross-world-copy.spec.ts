import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('place a workshop creation in another local world via My library', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Abilities').click();
    await button(page, 'Springboard').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    const library = page.getByText('My library', { exact: true });
    await library.click();
    await button(page, 'Save creation').click();
    await expect(button(page, 'Place a copy')).toBeVisible();
    await button(page, 'New world').click();
    await expect(button(page, 'Try the trout')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await library.click();
    }
    await button(page, 'Place a copy').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ abilities: { enabled: ['Bounce'] } }]);
});
