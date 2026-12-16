import { expect, test } from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { placementBounds } from '../../../apps/fjordfall/src/world/world-file.ts';

import { button, picture, worldFile } from './studio-controls.ts';

test('fit and switch on a crane after reopening the saved world', async ({ page }) => {
    test.setTimeout(90000);
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const machine = createObject(world, 'machine', { x: 0, z: 7.6 });
    const parcel = {
        ...machine,
        id: 'parcel',
        name: 'Parcel',
        scale: .5,
        height: placementBounds(machine, world.terrain).top,
        cargo: 'Lift'
    };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'crane.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [machine, parcel] }))
    });
    for (const name of ['Creation 1', 'Animate', 'Crane & gripper']) {
        await button(page, name).click();
    }
    await page.getByLabel('Lift in blocks').selectOption('40');
    await picture(page, 'gripper');
    for (const name of ['Fit gripper', 'Abilities', 'Advanced rules · 0', 'Add switch']) {
        await button(page, name).click();
    }
    await page.getByRole('checkbox', { name: /Whole creation/ }).check();
    await button(page, 'Connect switch').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Interact with Creation 1').click();
    await expect(page.getByText('Gripped Parcel', { exact: true })).toBeVisible();
    await picture(page, 'pickup');
    await button(page, 'Edit world').click();
    const saved = await worldFile(page);
    expect(saved.world.objects[0].parts?.[0].clip?.transport).toMatchObject({ kind: 'Gripper', rise: 40 });
    expect(saved.world.objects[1].x).toEqual(0);
});
