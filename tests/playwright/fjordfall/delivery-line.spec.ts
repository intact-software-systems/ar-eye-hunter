import { expect, test } from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { wholeCreation } from '../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { SELF } from '../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { placementBounds } from '../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('wire an idle belt, reload and watch it take a gripper delivery without interaction', async ({ page }) => {
    test.setTimeout(90000);
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const base = createObject(world, 'crane', { x: -5, z: -4 });
    const part = { ...wholeCreation(base), id: 'tool' };
    const hook = transportClip({ kind: 'Gripper', axis: 'x', distance: 60, rise: 20 });
    const tread = transportClip({ kind: 'Conveyor', axis: 'x', distance: 5 });
    const crane = {
        ...base,
        name: 'Crane',
        parts: [{ ...part, clip: hook }],
        rules: [{
            id: 'pickup',
            trigger: 'Cargo arrives',
            actions: [{ kind: 'Switch on', target: SELF, name: part.id }]
        }]
    };
    const belt = { ...base, name: 'Belt', id: 'belt', x: 1, parts: [{ ...part, clip: tread }] };
    const parcel = {
        ...base,
        name: 'Parcel',
        id: 'parcel',
        scale: .5,
        height: placementBounds(base, world.terrain).top,
        cargo: 'Lift'
    };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'line.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [crane, belt, parcel] }))
    });
    for (const name of ['Belt', 'Abilities', 'Advanced rules · 0', 'Add switch']) {
        await button(page, name).click();
    }
    await page.getByLabel('Switch trigger').selectOption('Cargo arrives');
    await expect(page.getByLabel('On arrival')).toHaveValue('Switch on');
    await page.getByRole('checkbox', { name: /Conveyor/ }).check();
    await picture(page, 'sensor');
    await button(page, 'Connect switch').click();
    await expect(page.getByText(/When cargo arrives, switch on Whole creation on Belt/)).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(page.getByText('Gripped Parcel', { exact: true })).toBeVisible();
    await expect(page.getByText('Conveying Parcel', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Conveying Parcel', { exact: true })).toBeHidden({ timeout: 20000 });
    await picture(page, 'handoff');
    await button(page, 'Edit world').click();
    const saved = await worldFile(page);
    expect(saved.world.objects[1].rules).toMatchObject([{
        trigger: 'Cargo arrives',
        actions: [{ kind: 'Switch on', target: SELF, name: 'tool' }]
    }]);
    expect(saved.world.objects[2].x).toBe(-5);
});
