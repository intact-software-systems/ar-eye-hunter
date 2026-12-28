import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('raise my own ink into one eye and keep the original drawing beneath', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #455366').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await page.getByRole('dialog', { name: 'Bring to life' }).getByRole('button', { name: 'Face', exact: true })
        .click();
    await button(page, 'Pick spot').click();
    await button(page, 'This is an eye').click({ timeout: 3000 });
    await page.getByLabel('Face position blocks').click();
    await expect(button(page, 'Eye')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'my-eye');
    await button(page, 'Keep face').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.faceDesign).toMatchObject({ style: 'Eye', eyeDepth: 'Raised', highlight: 'Gleam', tint: 0x455366 });
    expect(item.sketch.grid.filter(Boolean)).toHaveLength(1);
});
