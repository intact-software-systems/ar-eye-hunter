import { expect, test } from '@playwright/test';

import { setAbility } from '../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { button, picture } from './studio-controls.ts';

test('fit a manual gripper and drive a parcel away', async ({ page }) => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const truck = setAbility(createObject(world, 'truck', { x: 0, z: 8 }), 'Drive', true);
    const parcel = { ...createObject(world, 'crate', { x: 0, z: 5 }), name: 'Parcel', scale: .5, cargo: 'Lift' };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'mobile.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [truck, parcel] }))
    });
    for (const name of ['Creation 1', 'Animate', 'Crane & gripper', 'Fit gripper', 'Enter world', 'Drive Creation 1']) {
        await button(page, name).click();
    }
    await page.keyboard.down('w');
    await expect(button(page, 'Grip Parcel')).toBeVisible();
    await page.keyboard.up('w');
    await button(page, 'Grip Parcel').click();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    await picture(page, 'mobile');
    await button(page, 'Deliver Parcel').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

test('winch a drawing underneath a flying crane and deliver without landing', async ({ page }) => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const flyer = { ...setAbility(createObject(world, 'flyer', { x: 0, z: 8 }), 'Fly', true), height: 1.6 };
    const parcel = { ...createObject(world, 'crate', { x: 0, z: 8 }), name: 'Parcel', scale: .5, cargo: 'Lift' };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'hover.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [flyer, parcel] }))
    });
    for (const name of ['Creation 1', 'Animate', 'Crane & gripper', 'Fit gripper']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    for (const name of ['Enter world', 'Drive Creation 1', 'Grip Parcel']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Ascend')).toBeVisible();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    // The hint lasts 120 simulation ticks. Software rendering can take longer than five wall-clock seconds.
    await expect(page.getByText('Gripped Parcel', { exact: true })).toBeHidden({ timeout: 20000 });
    await picture(page, 'hover');
    await button(page, 'Deliver Parcel').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});
