import { expect, test } from '@playwright/test';

import { setAbility } from '../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('save a drawing as pushable cargo and reopen the world', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await page.getByText('Advanced', { exact: true }).click();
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

test('drive a drawing up to a parcel, lift it and unload it', async ({ page }) => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const truck = setAbility(createObject(world, 'truck', { x: 0, z: 8 }), 'Drive', true);
    const parcel = { ...createObject(world, 'crate', { x: 0, z: 5 }), name: 'Parcel', scale: .5 };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'delivery.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [truck, parcel] }))
    });
    await button(page, 'Parcel').click();
    await button(page, 'Shape').click();
    await page.getByText('Advanced', { exact: true }).click();
    await page.getByText('Physics', { exact: true }).click();
    await page.getByLabel('Invention cargo').selectOption('Lift');
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await page.keyboard.down('w');
    await expect(button(page, 'Lift Parcel')).toBeVisible();
    await page.keyboard.up('w');
    await button(page, 'Lift Parcel').click();
    await expect(button(page, 'Unload Parcel')).toBeVisible();
    await picture(page, 'loaded');
    await button(page, 'Unload Parcel').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});
