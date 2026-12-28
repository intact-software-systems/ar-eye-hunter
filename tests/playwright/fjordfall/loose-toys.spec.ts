import { expect, test } from '@playwright/test';
import { setAbility } from '../../../apps/fjordfall/src/abilities/ability.ts';
import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button, picture } from './studio-controls.ts';

test('aim a toy toss, undo and put it down directly on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const world = createWorld('toys');
    const ball = setAbility(
        {
            ...createObject(world, 'ball', { x: 0, z: 8 }),
            name: 'Bean',
            sketch: extrude([' 66 ', '6666', '6666', ' 66 '], 4),
            scale: 2
        },
        'Pick up',
        true
    );
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'toys.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [ball] }))
    });
    await button(page, 'Enter world').click();
    await page.keyboard.press('e');
    await expect(button(page, 'Toss')).toBeVisible({ timeout: 3000 });
    await button(page, 'Toss').click();
    await expect(button(page, 'Toss now')).toBeInViewport({ ratio: 1 });
    await picture(page, 'aim');
    await button(page, 'Toss now').click();
    await expect(button(page, 'Undo release')).toBeVisible();
    await picture(page, 'tossed');
    await button(page, 'Undo release').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Undo release')).toBeVisible();
});
