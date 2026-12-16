import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('save a drawing as pushable cargo and reopen the world', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await page.getByText('Physics', { exact: true }).click();
    const cargo = page.getByLabel('Invention cargo');
    await expect(cargo).toHaveValue('');
    await cargo.selectOption('Push');
    await picture(page, 'cargo');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0]).toMatchObject({ cargo: 'Push', solid: true });
});
