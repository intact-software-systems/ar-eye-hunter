import { expect, test } from '@playwright/test';

import { button, place, worldFile } from './studio-controls.ts';

test('paint a rotor, protect it and replay its animation without saving a pose', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Parts').click();
    await page.getByLabel('Select painted columns').click();
    await page.getByLabel('Part name').fill('Rotor');
    await button(page, 'Create part').click();
    await button(page, 'Spin').click();
    for (let i = 0; i < 2; i++) {
        await button(page, 'Preview clip').click();
        await button(page, 'Stop preview').click();
    }
    await button(page, 'Lock').click();
    await expect(button(page, 'Unlock')).toBeEnabled();
    await button(page, 'Hide').click();
    await expect(button(page, 'Show')).toBeEnabled();
    await button(page, 'Show').click();
    const { world } = await worldFile(page);
    const rotor = world.objects[0].parts?.[0];
    expect(rotor).toMatchObject({ name: 'Rotor', hidden: false, locked: true, clip: { name: 'Spin' } });
    expect(rotor?.blocks).toHaveLength(54);
    expect(rotor).not.toHaveProperty('pose');
});

test('retain unsaved membership across preset changes and record the displayed rest pose', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Parts').click();
    const columns = page.getByLabel('Select painted columns');
    await columns.click();
    await page.getByLabel('Part name').fill('Blade');
    await button(page, 'Create part').click();
    await button(page, 'Rectangle').click();
    await button(page, 'Subtract').click();
    await columns.click();
    await expect(page.getByText('✓ 48 blocks selected')).toBeVisible();
    await button(page, 'Spin').click();
    await button(page, 'Save selection and name').click();
    await button(page, '1.00s').click();
    await page.getByLabel('Move X').fill('5');
    await button(page, 'Rest pose').click();
    await button(page, 'Update key').click();
    const { world } = await worldFile(page);
    const blade = world.objects[0].parts?.[0];
    expect.soft(blade?.blocks).toHaveLength(48);
    expect(blade?.clip?.keys[1]).toEqual({ time: 1, translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 });
});

test('a second finger does not extend the brush stroke', { tag: '@chromium-touch' }, async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Parts').click();
    const field = page.getByLabel('Select painted columns');
    await field.scrollIntoViewIfNeeded();
    const rect = (await field.boundingBox())!;
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const primary = { id: 1, x, y };
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [primary, { id: 2, x: x + 30, y }]
    });
    await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [primary, { id: 2, x: x + 50, y }]
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByText('✓ 54 blocks selected')).toBeVisible();
});
