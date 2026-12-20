import { expect, test, type Page } from '@playwright/test';

import { setAbility } from '../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { button, picture } from './studio-controls.ts';

async function driveToParcel(page: Page) {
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
}

test('leave the truck beside a parcel without picking it up', async ({ page }) => {
    await driveToParcel(page);
    await button(page, 'Play menu').click();
    await button(page, 'Exit Creation 1').click();
    await expect(button(page, 'Gas')).toBeHidden();
    await expect(page.getByRole('dialog')).toBeHidden();
});

test('fit a manual gripper and drive a parcel away', async ({ page }) => {
    await driveToParcel(page);
    await button(page, 'Grip Parcel').click();
    await button(page, 'Play menu').click();
    await button(page, 'Exit Creation 1').click();
    await expect(page.getByText('Deliver the cargo before getting out.')).toBeVisible();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    await picture(page, 'mobile');
    await button(page, 'Deliver Parcel').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

async function fitFlyingCrane(page: Page, name: string) {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const flyer = { ...setAbility(createObject(world, 'flyer', { x: 0, z: 8 }), 'Fly', true), height: 1.6 };
    const parcel = { ...createObject(world, 'crate', { x: 0, z: 8 }), name, scale: .5, cargo: 'Lift' };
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
}

test('winch a drawing underneath a flying crane and deliver without landing', async ({ page }) => {
    await fitFlyingCrane(page, 'Parcel');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    for (const name of ['Enter world', 'Drive Creation 1']) {
        await button(page, name).click();
    }
    await button(page, 'Play menu').click();
    await button(page, 'Exit Creation 1').click();
    await expect(page.getByText('Land before getting out.')).toBeVisible();
    await button(page, 'Grip Parcel').click();
    await expect(button(page, 'Ascend')).toBeVisible();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    // The hint lasts 120 simulation ticks. Software rendering can take longer than five wall-clock seconds.
    await expect(page.getByText('Gripped Parcel', { exact: true })).toBeHidden({ timeout: 20000 });
    await picture(page, 'hover');
    await button(page, 'Deliver Parcel').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

test.describe('Two thumbs', { tag: '@chromium-touch' }, () => {
    test.use({ hasTouch: true });
    test('steer and grip from rest', async ({ page }) => {
        const name = 'GoldenRainbowTreasureChest';
        await fitFlyingCrane(page, name);
        await button(page, 'Enter world').tap();
        await button(page, 'Drive Creation 1').tap();
        // Rotation cancels pending input. Wait for the pilot to take control first.
        await expect(button(page, 'Ascend')).toBeVisible();
        await page.setViewportSize({ width: 480, height: 320 });
        const grip = button(page, 'Grip ' + name);
        await expect(grip).toBeVisible();
        const pedal = await button(page, 'Forward').boundingBox();
        const stick = await button(page, 'Movement stick').boundingBox();
        const target = await grip.boundingBox();
        if (!stick || !target || !pedal) {
            throw new Error('Missing touch controls');
        }
        expect(target.height).toBe(pedal.height);
        const first = { id: 1, x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 };
        const steering = { ...first, x: first.x + 23, y: first.y - 41 };
        const second = { id: 2, x: target.x + target.width / 2, y: target.y + target.height / 2 };
        const touch = await page.context().newCDPSession(page);
        try {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [steering] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [steering, second] });
            const deliver = button(page, 'Deliver ' + name);
            await expect(deliver).toBeVisible();
            await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
            expect(await deliver.boundingBox()).toEqual(target);
            expect(await button(page, 'Forward').boundingBox()).toEqual(pedal);
        }
        finally {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await touch.detach();
        }
        await button(page, 'Play menu').tap();
        await expect(page.getByRole('dialog').getByText('Deliver ' + name)).toBeVisible();
        await button(page, 'Close').tap();
        await button(page, 'Deliver ' + name).tap();
        await expect(button(page, 'Exit Creation 1')).toBeVisible();
    });
});
